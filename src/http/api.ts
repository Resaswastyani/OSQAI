import { aiReady, modelOrder } from "../config.ts";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { canRead, ROLES } from "../../shared/access.ts";
import { handleIncomingWa } from "../agents/inbound-wa.ts";
import { handleStaffMessage } from "../agents/staff.ts";
import { isJobName, JOBS, runJob } from "../analysis/jobs.ts";
import { chatStats } from "../analysis/metrics.ts";
import { pengingatTagihan, poSupplier } from "../channels/templates.ts";
import { withinServiceWindow } from "../channels/whatsapp.ts";
import { ApprovalError, approveApproval, confirmApproval, pendingFor, rejectApproval } from "../core/approvals.ts";
import { verifySecret } from "../core/secrets.ts";
import { dateInTz } from "../core/util.ts";
import type { Deps } from "../deps.ts";
import * as catalog from "../data/catalog.ts";
import * as crm from "../data/crm.ts";
import * as ops from "../data/ops.ts";
import * as sales from "../data/sales.ts";
import * as sys from "../data/system.ts";
import { ms, type User } from "../data/types.ts";
import { activeMeeting, arahanTarget } from "../data/team.ts";
import * as users from "../data/users.ts";
import { PASSWORD, requireAccess, type AppEnv } from "./auth.ts";

const Role = z.enum(ROLES);
const Phone = z.string().regex(/^[\d\s+()-]{8,20}$/, "Nomor telepon tidak valid");
const Items = z.array(z.object({ sku: z.string().min(1), qty: z.number().int().positive() })).min(1);

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  return schema.parse(await c.req.json());
}

/** API untuk aplikasi web QDAI. Semua rute di sini butuh login (lihat sessionMiddleware). */
export function apiRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();
  const today = () => dateInTz(deps.now(), deps.config.TIMEZONE);
  const audit = (u: User, action: string, label: string, detail?: Record<string, unknown>) =>
    sys.addAudit(db, { actor: `staf:${u.id}`, actorRole: u.role, action, decision: "dijalankan", detail: { label, oleh: u.name, ...detail } });

  // ---------- Akun sendiri ----------

  r.get("/me", (c) => c.json(c.get("user")));

  r.patch("/me", async (c) => {
    const p = await body(c, z.object({ name: z.string().min(2).max(80), phone: Phone.nullable().or(z.literal("")) }));
    return c.json(await users.updateUser(db, c.get("user").id, { name: p.name, phone: p.phone || null }));
  });

  r.post("/me/password", async (c) => {
    const p = await body(c, z.object({ current: z.string(), next: PASSWORD }));
    const me = c.get("user");
    if (!verifySecret(p.current, (await users.secretsOf(db, me.id))?.passwordHash)) throw new ApprovalError("Password lama salah", 403);
    await users.setPassword(db, me.id, p.next);
    return c.json({ ok: true, catatan: "Silakan masuk lagi dengan password baru" });
  });

  r.post("/me/pin", async (c) => {
    const p = await body(c, z.object({ password: z.string(), pin: z.string().regex(/^\d{6}$/, "PIN harus 6 angka") }));
    const me = c.get("user");
    if (!verifySecret(p.password, (await users.secretsOf(db, me.id))?.passwordHash)) throw new ApprovalError("Password salah", 403);
    await users.setPin(db, me.id, p.pin);
    return c.json({ ok: true });
  });

  r.get("/status", (c) =>
    c.json({
      company: deps.config.COMPANY_NAME,
      ai: { configured: aiReady(deps.config), models: modelOrder(deps.config) },
      whatsapp: { live: deps.wa.live },
      email: { live: deps.email.live },
      stt: deps.stt.name,
      timezone: deps.config.TIMEZONE,
    }),
  );

  // ---------- Beranda ----------

  r.get("/dashboard", async (c) => {
    const u = c.get("user");
    const can = (m: Parameters<typeof canRead>[1]) => canRead(u.role, m);
    return c.json({
      sales7: can("penjualan") ? await sales.salesSummary(db, 7) : null,
      sales30: can("penjualan") ? await sales.salesSummary(db, 30) : null,
      daily: can("penjualan") ? await sales.dailyRevenue(db, 14, deps.config.TIMEZONE) : null,
      receivables: can("tagihan") ? await sales.receivables(db, today()) : null,
      lowStock: can("stok") ? await catalog.lowStock(db) : null,
      chats: can("whatsapp") ? await chatStats(db, 1) : null,
      waiting: can("whatsapp") ? (await crm.listConversations(db, "human")).slice(0, 5) : null,
      pending: await pendingFor(deps, u),
      report: u.role === "owner" || u.role === "manager" ? ((await sys.latestReport(db, "laporan_pagi")) ?? null) : null,
      activity: u.role === "owner" || u.role === "manager" ? await sys.listAudit(db, 12) : null,
    });
  });

  // ---------- Queen AI ----------

  r.get("/assistant/messages", async (c) => c.json(await sys.chatHistory(db, c.get("user").id, 60)));

  r.post("/assistant", async (c) => {
    const { text } = await body(c, z.object({ text: z.string().min(1).max(4_000) }));
    const out = await handleStaffMessage(deps, c.get("user"), text);
    return c.json({ ...out, pending: await pendingFor(deps, c.get("user")) });
  });

  r.delete("/assistant/messages", async (c) => {
    await sys.clearChat(db, c.get("user").id);
    return c.json({ ok: true });
  });

  // ---------- Persetujuan ----------

  r.get("/approvals", async (c) => {
    const u = c.get("user");
    if (c.req.query("scope") === "history") return c.json(await sys.approvalHistory(db, u.id, u.role, u.role === "owner"));
    return c.json(await pendingFor(deps, u));
  });
  // Tombol Ya/Batal di aplikasi juga dicatat di riwayat Queen AI, sama seperti membalas "ya" di chat.
  r.post("/approvals/:id/confirm", async (c) => {
    const u = c.get("user");
    const a = await confirmApproval(deps, c.req.param("id")!, u);
    const err = (a.result as { error?: string } | null)?.error;
    await sys.addChat(db, u.id, "assistant", a.status === "dijalankan" ? `Selesai. ${a.summary}` : `Gagal menjalankan (${a.id}): ${err ?? a.status}`);
    return c.json(a);
  });
  r.post("/approvals/:id/approve", async (c) => {
    const { pin } = await body(c, z.object({ pin: z.string().min(4) }));
    return c.json(await approveApproval(deps, c.req.param("id")!, c.get("user"), pin));
  });
  r.post("/approvals/:id/reject", async (c) => {
    const u = c.get("user");
    const a = await rejectApproval(deps, c.req.param("id")!, u);
    if (a.kind === "confirm" && a.requestedBy === u.id) await sys.addChat(db, u.id, "assistant", `Dibatalkan. ${a.summary}`);
    return c.json(a);
  });

  // ---------- Stok & supplier ----------

  const ProductBody = z.object({
    name: z.string().min(2).max(120),
    unit: z.string().min(1).max(20),
    price: z.number().int().min(0),
    cost: z.number().int().min(0),
    minStock: z.number().int().min(0),
    supplierId: z.string().nullable(),
  });

  r.get("/products", async (c) => {
    requireAccess(c.get("user"), "stok");
    return c.json(await catalog.listProducts(db, c.req.query("q") ?? ""));
  });
  r.post("/products", async (c) => {
    requireAccess(c.get("user"), "stok", true);
    const p = await body(c, ProductBody.extend({ sku: z.string().regex(/^[A-Za-z0-9-]{2,30}$/, "SKU huruf/angka/strip"), stock: z.number().int() }));
    if (await catalog.getProduct(db, p.sku.toUpperCase())) throw new ApprovalError(`SKU ${p.sku} sudah ada`);
    const created = await catalog.createProduct(db, p);
    await audit(c.get("user"), "tambah_produk", "Menambah produk", { sku: created.sku });
    return c.json(created);
  });
  r.patch("/products/:sku", async (c) => {
    requireAccess(c.get("user"), "stok", true);
    return c.json(await catalog.updateProduct(db, c.req.param("sku")!, await body(c, ProductBody)));
  });
  r.post("/products/:sku/adjust", async (c) => {
    requireAccess(c.get("user"), "stok", true);
    const p = await body(c, z.object({ delta: z.number().int().refine((n) => n !== 0, "Tidak boleh 0"), note: z.string().max(200).default("") }));
    const sku = c.req.param("sku")!;
    const updated = await catalog.adjustStock(db, sku, p.delta);
    if (!updated) throw new ApprovalError("Produk tidak ditemukan", 404);
    await audit(c.get("user"), "penyesuaian_stok", "Menyesuaikan stok", { sku, delta: p.delta, note: p.note });
    return c.json(updated);
  });

  const SupplierBody = z.object({ name: z.string().min(2), phone: z.string().nullable(), email: z.email().nullable().or(z.literal("").transform(() => null)) });
  r.get("/suppliers", async (c) => {
    requireAccess(c.get("user"), "stok");
    return c.json(await catalog.listSuppliers(db));
  });
  r.post("/suppliers", async (c) => {
    requireAccess(c.get("user"), "pembelian", true);
    return c.json(await catalog.createSupplier(db, await body(c, SupplierBody)));
  });
  r.patch("/suppliers/:id", async (c) => {
    requireAccess(c.get("user"), "pembelian", true);
    return c.json(await catalog.updateSupplier(db, c.req.param("id")!, await body(c, SupplierBody)));
  });

  // ---------- Pembelian ----------

  r.get("/purchase-orders", async (c) => {
    requireAccess(c.get("user"), "pembelian");
    return c.json(await ops.listPurchaseOrders(db));
  });
  r.post("/purchase-orders", async (c) => {
    requireAccess(c.get("user"), "pembelian", true);
    const { items } = await body(c, z.object({ items: Items }));
    const pos = await db.tx((q) => ops.createDraftPOs(q, items, c.get("user").id));
    await audit(c.get("user"), "buat_draft_po", "Membuat draft PO", { po: pos.map((p) => p.id) });
    return c.json(pos);
  });
  r.post("/purchase-orders/:id/send", async (c) => {
    requireAccess(c.get("user"), "pembelian", true);
    const po = await ops.getPurchaseOrder(db, c.req.param("id")!);
    if (!po || po.status !== "draft") throw new ApprovalError("Hanya PO draft yang bisa dikirim");
    if (!po.supplierEmail) throw new ApprovalError("Supplier belum punya email");
    const sent = await deps.email.sendNow(poSupplier(deps.config.COMPANY_NAME, po), `staf:${c.get("user").id}`);
    if (sent.status !== "terkirim") throw new ApprovalError(`Email gagal: ${sent.error}`);
    await ops.setPOStatus(db, po.id, "dikirim");
    await audit(c.get("user"), "kirim_po_ke_supplier", "Mengirim PO ke supplier", { po: po.id });
    return c.json(await ops.getPurchaseOrder(db, po.id));
  });
  r.post("/purchase-orders/:id/receive", async (c) => {
    const u = c.get("user");
    if (!["owner", "manager", "inventory", "purchasing"].includes(u.role)) throw new ApprovalError("Khusus gudang/purchasing", 403);
    await db.tx((q) => ops.receivePO(q, c.req.param("id")!));
    await audit(u, "terima_barang_po", "Menerima barang di gudang", { po: c.req.param("id") });
    return c.json(await ops.getPurchaseOrder(db, c.req.param("id")!));
  });
  r.post("/purchase-orders/:id/status", async (c) => {
    const u = c.get("user");
    const { status } = await body(c, z.object({ status: z.enum(["dibayar", "batal"]) }));
    const po = await ops.getPurchaseOrder(db, c.req.param("id")!);
    if (!po) throw new ApprovalError("PO tidak ditemukan", 404);
    if (status === "dibayar") {
      requireAccess(u, "tagihan", true);
      if (po.status !== "siap_dibayar") throw new ApprovalError("PO belum disetujui untuk dibayar");
    } else requireAccess(u, "pembelian", true);
    await ops.setPOStatus(db, po.id, status);
    await audit(u, `po_${status}`, status === "dibayar" ? "Mencatat pembayaran supplier" : "Membatalkan PO", { po: po.id });
    return c.json(await ops.getPurchaseOrder(db, po.id));
  });

  // ---------- Produksi ----------

  r.get("/work-orders", async (c) => {
    requireAccess(c.get("user"), "produksi");
    return c.json(await ops.listWorkOrders(db));
  });
  r.post("/work-orders", async (c) => {
    requireAccess(c.get("user"), "produksi", true);
    const p = await body(c, z.object({ sku: z.string(), qty: z.number().int().positive(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }));
    if (!(await catalog.getProduct(db, p.sku))) throw new ApprovalError("SKU tidak dikenal");
    const wo = await ops.createWorkOrder(db, { ...p, createdBy: c.get("user").id });
    await audit(c.get("user"), "buat_perintah_kerja", "Membuat perintah kerja", { wo: wo.id });
    return c.json(wo);
  });
  r.post("/work-orders/:id/status", async (c) => {
    requireAccess(c.get("user"), "produksi", true);
    const { status } = await body(c, z.object({ status: z.enum(["rencana", "berjalan", "selesai", "batal"]) }));
    await db.tx((q) => ops.setWorkOrderStatus(q, c.req.param("id")!, status));
    await audit(c.get("user"), "status_produksi", `Produksi ${status}`, { wo: c.req.param("id") });
    return c.json({ ok: true });
  });

  // ---------- Penjualan & tagihan ----------

  r.get("/orders", async (c) => {
    requireAccess(c.get("user"), "penjualan");
    return c.json(await sales.listOrders(db));
  });
  r.post("/orders", async (c) => {
    requireAccess(c.get("user"), "penjualan", true);
    const p = await body(c, z.object({ customerId: z.string(), items: Items, dueDays: z.number().int().min(0).max(120).default(14) }));
    if (!(await crm.getCustomer(db, p.customerId))) throw new ApprovalError("Pelanggan tidak ditemukan");
    const out = await db.tx((q) => sales.createOrder(q, { ...p, createdBy: c.get("user").id, today: today() }));
    await audit(c.get("user"), "buat_pesanan", "Mencatat pesanan baru", { order: out.order.id, total: out.order.total });
    return c.json(out);
  });
  r.post("/orders/:id/status", async (c) => {
    requireAccess(c.get("user"), "penjualan", true);
    const { status } = await body(c, z.object({ status: z.enum(["baru", "diproses", "dikirim", "selesai", "batal"]) }));
    const o = await db.tx((q) => sales.setOrderStatus(q, c.req.param("id")!, status));
    if (!o) throw new ApprovalError("Pesanan tidak ditemukan", 404);
    await audit(c.get("user"), "status_pesanan", `Pesanan ${status}`, { order: o.id });
    return c.json(o);
  });

  r.get("/invoices", async (c) => {
    requireAccess(c.get("user"), "tagihan");
    return c.json(await sales.listInvoices(db));
  });
  r.post("/invoices/:id/paid", async (c) => {
    requireAccess(c.get("user"), "tagihan", true);
    await sales.markInvoicePaid(db, c.req.param("id")!);
    await audit(c.get("user"), "tagihan_lunas", "Mencatat pelunasan", { invoice: c.req.param("id") });
    return c.json(await sales.getInvoice(db, c.req.param("id")!));
  });
  r.post("/invoices/:id/remind", async (c) => {
    requireAccess(c.get("user"), "tagihan", true);
    const inv = await sales.getInvoice(db, c.req.param("id")!);
    if (!inv || inv.paid) throw new ApprovalError("Tagihan tidak ditemukan atau sudah lunas");
    const draft = pengingatTagihan(deps.config.COMPANY_NAME, inv, today());
    if (!draft) throw new ApprovalError("Pelanggan belum punya email");
    const sent = await deps.email.sendNow(draft, `staf:${c.get("user").id}`);
    if (sent.status !== "terkirim") throw new ApprovalError(`Email gagal: ${sent.error}`);
    await sales.markReminded(db, inv.id);
    await audit(c.get("user"), "kirim_pengingat_tagihan", "Mengirim pengingat tagihan", { invoice: inv.id });
    return c.json(await sales.getInvoice(db, inv.id));
  });

  // ---------- Pelanggan (CRM) ----------

  const CustomerBody = z.object({
    name: z.string().min(2).max(120),
    phone: Phone,
    email: z.email().nullable().or(z.literal("").transform(() => null)),
    company: z.string().max(120).nullable(),
    stage: z.enum(["lead", "prospek", "pelanggan"]),
  });

  r.get("/customers", async (c) => {
    requireAccess(c.get("user"), "pelanggan");
    return c.json(await crm.listCustomers(db, c.req.query("q") ?? ""));
  });
  r.post("/customers", async (c) => {
    requireAccess(c.get("user"), "pelanggan", true);
    const p = await body(c, CustomerBody);
    if (await crm.customerByPhone(db, p.phone)) throw new ApprovalError("Nomor ini sudah terdaftar");
    return c.json(await crm.createCustomer(db, p));
  });
  r.get("/customers/:id", async (c) => {
    const u = c.get("user");
    requireAccess(u, "pelanggan");
    const id = c.req.param("id")!;
    const customer = await crm.getCustomer(db, id);
    if (!customer) throw new ApprovalError("Pelanggan tidak ditemukan", 404);
    return c.json({
      customer,
      notes: await crm.listNotes(db, id),
      orders: canRead(u.role, "penjualan") ? await sales.listOrders(db, id) : [],
      invoices: canRead(u.role, "tagihan") ? await sales.listInvoices(db, { customerId: id }) : [],
    });
  });
  r.patch("/customers/:id", async (c) => {
    requireAccess(c.get("user"), "pelanggan", true);
    return c.json(await crm.updateCustomer(db, c.req.param("id")!, await body(c, CustomerBody)));
  });
  r.post("/customers/:id/notes", async (c) => {
    requireAccess(c.get("user"), "pelanggan", true);
    const { text } = await body(c, z.object({ text: z.string().min(1).max(2_000) }));
    await crm.addNote(db, c.req.param("id")!, c.get("user").name, text);
    return c.json(await crm.listNotes(db, c.req.param("id")!));
  });

  // ---------- WhatsApp ----------

  r.get("/conversations", async (c) => {
    requireAccess(c.get("user"), "whatsapp");
    const mode = c.req.query("mode");
    return c.json(await crm.listConversations(db, mode === "ai" || mode === "human" ? mode : undefined));
  });
  r.get("/conversations/:id", async (c) => {
    requireAccess(c.get("user"), "whatsapp");
    const id = c.req.param("id")!;
    const customer = await crm.getCustomer(db, id);
    if (!customer) throw new ApprovalError("Pelanggan tidak ditemukan", 404);
    return c.json({
      customer,
      conversation: await crm.conversation(db, id),
      messages: await crm.listMessages(db, id, 200),
      canReply: withinServiceWindow(ms(customer.lastInboundAt), deps.now()),
    });
  });
  r.post("/conversations/:id/mode", async (c) => {
    requireAccess(c.get("user"), "whatsapp", true);
    const { mode } = await body(c, z.object({ mode: z.enum(["ai", "human"]) }));
    await crm.setMode(db, c.req.param("id")!, mode);
    await audit(c.get("user"), "atur_mode_percakapan", mode === "human" ? "Mengambil alih chat" : "Menyerahkan chat ke Queen AI", {
      customerId: c.req.param("id"),
    });
    return c.json({ ok: true });
  });
  r.post("/conversations/:id/reply", async (c) => {
    const u = c.get("user");
    requireAccess(u, "whatsapp", true);
    const { text } = await body(c, z.object({ text: z.string().min(1).max(4_000) }));
    const customer = await crm.getCustomer(db, c.req.param("id")!);
    if (!customer) throw new ApprovalError("Pelanggan tidak ditemukan", 404);
    if (!withinServiceWindow(ms(customer.lastInboundAt), deps.now())) throw new ApprovalError("Di luar jendela 24 jam WhatsApp: harus memakai template");
    await deps.wa.sendText(customer.phone, text);
    await crm.addMessage(db, { customerId: customer.id, sender: "staff", text, staffId: u.id });
    return c.json({ ok: true });
  });
  // Uji Queen AI sebagai pelanggan sebelum WhatsApp Business tersambung.
  r.post("/conversations/simulate", async (c) => {
    requireAccess(c.get("user"), "whatsapp", true);
    if (deps.wa.live) throw new ApprovalError("Simulasi hanya tersedia saat WhatsApp belum tersambung");
    const p = await body(c, z.object({ phone: Phone, name: z.string().max(80).default(""), text: z.string().min(1).max(2_000) }));
    const from = p.phone.replace(/\D/g, "").replace(/^0/, "62");
    if (await users.userByPhone(db, from)) throw new ApprovalError("Nomor ini milik pengguna QDAI; pakai nomor pelanggan");
    await handleIncomingWa(deps, {
      waId: `sim-${crypto.randomUUID()}`,
      from,
      name: p.name || undefined,
      timestamp: deps.now(),
      type: "text",
      text: p.text,
    });
    const customer = await crm.customerByPhone(db, from);
    return c.json({ customerId: customer?.id });
  });

  r.get("/tasks", async (c) => {
    requireAccess(c.get("user"), "pelanggan");
    return c.json(await crm.listOpenTasks(db));
  });
  r.post("/tasks/:id/close", async (c) => {
    requireAccess(c.get("user"), "pelanggan", true);
    await crm.closeTask(db, c.req.param("id")!);
    return c.json({ ok: true });
  });

  // ---------- Otomasi, email, audit ----------

  r.get("/jobs", async (c) => {
    requireAccess(c.get("user"), "otomasi");
    const last = await sys.lastJobRuns(db);
    return c.json(Object.entries(JOBS).map(([name, j]) => ({ name, cron: j.cron, label: j.label, last: last[name] ?? null })));
  });
  r.post("/jobs/:name/run", async (c) => {
    requireAccess(c.get("user"), "otomasi", true);
    const name = c.req.param("name")!;
    if (!isJobName(name)) throw new ApprovalError("Jadwal tidak dikenal", 404);
    return c.json({ name, result: await runJob(deps, name) });
  });
  r.get("/emails", async (c) => {
    requireAccess(c.get("user"), "otomasi");
    return c.json(await sys.listEmails(db, c.req.query("status") || undefined));
  });
  r.post("/emails/:id/send", async (c) => {
    requireAccess(c.get("user"), "otomasi", true);
    const item = await deps.email.deliver(c.req.param("id")!);
    await audit(c.get("user"), "kirim_email_draft", "Mengirim email draft", { email: item.id, status: item.status });
    return c.json(item);
  });
  r.get("/audit", async (c) => {
    requireAccess(c.get("user"), "otomasi");
    return c.json(await sys.listAudit(db, 200));
  });

  // ---------- Kantor (animasi) ----------

  r.get("/office", async (c) => {
    const after = Number(c.req.query("after") ?? 0) || 0;
    const afterMsg = Number(c.req.query("afterMsg") ?? 0) || 0;
    const everyone = await users.listUsers(db);
    const staff = everyone.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name, role: u.role }));
    const meeting = await activeMeeting(db);
    const events = await sys.listAudit(db, 40, after);
    // Hanya nama depan pelanggan dan pengirimnya; isi pesan tidak ditampilkan di layar kantor.
    const messages = await db.query<{ id: number; sender: string; name: string; createdAt: Date }>(
      `select m.id, m.sender, split_part(c.name, ' ', 1) as name, m.created_at from messages m join customers c on c.id = m.customer_id
        where m.id > $1 order by m.id desc limit 20`,
      [afterMsg],
    );
    const [stats] = await db.query<{ pending: number; waiting: number; low: number; chats: number }>(
      `select (select count(*)::int from approvals where status = 'menunggu') as pending,
              (select count(*)::int from conversations where mode = 'human') as waiting,
              (select count(*)::int from products where stock < min_stock) as low,
              (select count(distinct customer_id)::int from messages where created_at > now() - interval '1 hour') as chats`,
    );
    return c.json({
      staff,
      events: events.reverse().map((e) => ({
        id: e.id,
        at: e.at,
        role: e.actorRole,
        actor: e.actor,
        action: e.action,
        label: (e.detail as { label?: string } | null)?.label ?? e.action,
        decision: e.decision,
        // Isi arahan dan topik rapat tidak dikirim: layar kantor bisa dilihat semua peran.
        ...(e.action === "arahkan_tim" && arahanTarget(everyone, e.detail)),
      })),
      meeting: meeting ? { id: meeting.id, participants: meeting.participants } : null,
      messages: messages.reverse(),
      stats,
      ai: aiReady(deps.config),
    });
  });

  // ---------- Pengguna ----------

  r.get("/users", async (c) => {
    requireAccess(c.get("user"), "pengguna");
    return c.json(await users.listUsers(db));
  });
  r.post("/users", async (c) => {
    requireAccess(c.get("user"), "pengguna", true);
    const p = await body(c, z.object({ name: z.string().min(2), email: z.email(), role: Role, phone: Phone.nullable().or(z.literal("")), password: PASSWORD }));
    if (await users.authRow(db, p.email)) throw new ApprovalError("Email sudah dipakai");
    const created = await users.createUser(db, { ...p, phone: p.phone || null });
    await audit(c.get("user"), "tambah_pengguna", "Menambah pengguna", { userId: created.id, role: created.role });
    return c.json(created);
  });
  r.patch("/users/:id", async (c) => {
    const me = c.get("user");
    requireAccess(me, "pengguna", true);
    const id = c.req.param("id")!;
    const p = await body(c, z.object({ name: z.string().min(2).optional(), role: Role.optional(), phone: Phone.nullable().or(z.literal("")).optional(), active: z.boolean().optional() }));
    if (id === me.id && (p.active === false || (p.role && p.role !== me.role))) throw new ApprovalError("Tidak bisa menonaktifkan atau mengubah peran akun sendiri");
    const updated = await users.updateUser(db, id, { ...p, phone: p.phone === undefined ? undefined : p.phone || null });
    await audit(me, "ubah_pengguna", "Mengubah data pengguna", { userId: id });
    return c.json(updated);
  });
  r.post("/users/:id/password", async (c) => {
    requireAccess(c.get("user"), "pengguna", true);
    const { password } = await body(c, z.object({ password: PASSWORD }));
    await users.setPassword(db, c.req.param("id")!, password);
    await audit(c.get("user"), "reset_password", "Mereset password pengguna", { userId: c.req.param("id") });
    return c.json({ ok: true });
  });

  return r;
}
