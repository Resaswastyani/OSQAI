import { z } from "zod";
import { chatStats } from "../analysis/metrics.ts";
import { pengingatTagihan, poSupplier, rupiah } from "../channels/templates.ts";
import { withinServiceWindow } from "../channels/whatsapp.ts";
import { defineTool, type Role, type ToolContext } from "../core/types.ts";
import { dateInTz } from "../core/util.ts";
import * as catalog from "../data/catalog.ts";
import * as crm from "../data/crm.ts";
import * as ops from "../data/ops.ts";
import * as sales from "../data/sales.ts";
import { ms } from "../data/types.ts";

// Alat untuk Queen AI saat membantu staf. `roles` = divisi yang boleh memakai; `level` = tingkat persetujuan.

const OPS: Role[] = ["owner", "manager", "purchasing", "ppic", "inventory", "sales", "finance"];
const today = (ctx: ToolContext) => dateInTz(ctx.deps.now(), ctx.deps.config.TIMEZONE);
const staffId = (ctx: ToolContext) => (ctx.actor.kind === "staff" ? ctx.actor.staffId : null);

// ---------- Inventory ----------

export const cekStok = defineTool({
  name: "cek_stok",
  label: "Mengecek stok",
  description: "Cari produk atau bahan baku dan lihat stok, stok minimum, satuan, harga. Query kosong = semua.",
  level: 0,
  audience: "staff",
  roles: OPS,
  schema: z.object({ query: z.string().default("").describe("Nama atau SKU, boleh sebagian") }),
  async run({ query }, { deps }) {
    return (await catalog.listProducts(deps.db, query)).map((p) => ({
      sku: p.sku,
      nama: p.name,
      stok: p.stock,
      minimum: p.minStock,
      satuan: p.unit,
      status: p.stock < p.minStock ? "di bawah minimum" : "aman",
      hargaJual: p.price,
      supplier: p.supplierName,
    }));
  },
});

export const stokMenipis = defineTool({
  name: "daftar_stok_menipis",
  label: "Memeriksa stok menipis",
  description: "Daftar barang yang stoknya di bawah minimum.",
  level: 0,
  audience: "staff",
  roles: OPS,
  schema: z.object({}),
  async run(_a, { deps }) {
    return (await catalog.lowStock(deps.db)).map((p) => ({ sku: p.sku, nama: p.name, stok: p.stock, minimum: p.minStock, satuan: p.unit }));
  },
});

// ---------- Purchasing ----------

export const buatDraftPo = defineTool({
  name: "buat_draft_po",
  label: "Membuat draft PO",
  description: "Buat draft purchase order (belum dikirim). Otomatis dipisah per supplier. Harga dari harga beli di master data.",
  level: 1,
  audience: "staff",
  roles: ["owner", "manager", "purchasing"],
  schema: z.object({ items: z.array(z.object({ sku: z.string(), qty: z.number().int().positive() })).min(1) }),
  async precheck({ items }, { deps }) {
    const missing: string[] = [];
    for (const it of items) if (!(await catalog.getProduct(deps.db, it.sku))) missing.push(it.sku);
    return missing.length ? `SKU tidak dikenal: ${missing.join(", ")}. Cek dengan cek_stok dulu.` : null;
  },
  async run({ items }, ctx) {
    const pos = await ctx.deps.db.tx((q) => ops.createDraftPOs(q, items, staffId(ctx)));
    return pos.map((po) => ({ poId: po.id, supplier: po.supplierName, total: po.total, status: po.status }));
  },
});

export const kirimPo = defineTool({
  name: "kirim_po_ke_supplier",
  label: "Mengirim PO ke supplier",
  description: "Kirim PO berstatus draft ke email supplier. Butuh konfirmasi pengguna.",
  level: 2,
  audience: "staff",
  roles: ["owner", "manager", "purchasing"],
  schema: z.object({ poId: z.string() }),
  async precheck({ poId }, { deps }) {
    const po = await ops.getPurchaseOrder(deps.db, poId);
    if (!po) return `PO ${poId} tidak ditemukan`;
    if (po.status !== "draft") return `PO ${poId} berstatus ${po.status}, bukan draft`;
    return po.supplierEmail ? null : "Supplier belum punya email";
  },
  async summarize({ poId }, { deps }) {
    const po = (await ops.getPurchaseOrder(deps.db, poId))!;
    const items = po.items.map((it) => `${it.qty} ${it.unit ?? ""} ${it.name ?? it.sku}`);
    return `Kirim PO ${po.id} ke ${po.supplierName} (${po.supplierEmail}): ${items.join(", ")}. Total ${rupiah(po.total)}.`;
  },
  async run({ poId }, ctx) {
    const { db, email, config } = ctx.deps;
    const po = (await ops.getPurchaseOrder(db, poId))!;
    const sent = await email.sendNow(poSupplier(config.COMPANY_NAME, po), `staf:${staffId(ctx)}`);
    if (sent.status !== "terkirim") throw new Error(`Email gagal: ${sent.error}`);
    await ops.setPOStatus(db, poId, "dikirim");
    return { poId, status: "dikirim", emailId: sent.id };
  },
});

// ---------- Finance ----------

export const ajukanPembayaran = defineTool({
  name: "ajukan_pembayaran_supplier",
  label: "Mengajukan pembayaran supplier",
  description: "Ajukan PO yang sudah dikirim untuk dibayar. Butuh persetujuan owner dengan PIN. Transfer bank tetap dilakukan manusia.",
  level: 3,
  audience: "staff",
  roles: ["owner", "manager", "finance"],
  schema: z.object({ poId: z.string() }),
  async precheck({ poId }, { deps }) {
    const po = await ops.getPurchaseOrder(deps.db, poId);
    if (!po) return `PO ${poId} tidak ditemukan`;
    return po.status === "dikirim" ? null : `PO ${poId} berstatus ${po.status}; hanya PO yang sudah dikirim yang bisa diajukan`;
  },
  async summarize({ poId }, { deps }) {
    const po = (await ops.getPurchaseOrder(deps.db, poId))!;
    return `Tandai PO ${po.id} (${po.supplierName}) senilai ${rupiah(po.total)} SIAP DIBAYAR.`;
  },
  async run({ poId }, { deps }) {
    await ops.setPOStatus(deps.db, poId, "siap_dibayar");
    return { poId, status: "siap_dibayar", catatan: "Silakan transfer lewat bank, lalu tandai dibayar di menu Pembelian." };
  },
});

export const cekPiutang = defineTool({
  name: "cek_piutang",
  label: "Mengecek piutang",
  description: "Tagihan pelanggan yang belum dibayar: lewat jatuh tempo dan jatuh tempo 3 hari ke depan.",
  level: 0,
  audience: "staff",
  roles: ["owner", "manager", "finance", "sales"],
  schema: z.object({}),
  async run(_a, ctx) {
    return sales.receivables(ctx.deps.db, today(ctx));
  },
});

export const kirimPengingatTagihan = defineTool({
  name: "kirim_pengingat_tagihan",
  label: "Mengirim pengingat tagihan",
  description: "Kirim email pengingat tagihan ke pelanggan (template resmi). Butuh konfirmasi pengguna.",
  level: 2,
  audience: "staff",
  roles: ["owner", "manager", "finance"],
  schema: z.object({ invoiceId: z.string() }),
  async precheck({ invoiceId }, { deps }) {
    const inv = await sales.getInvoice(deps.db, invoiceId);
    if (!inv) return `Invoice ${invoiceId} tidak ditemukan`;
    if (inv.paid) return `Invoice ${invoiceId} sudah lunas`;
    return inv.customerEmail ? null : "Pelanggan belum punya email";
  },
  async summarize({ invoiceId }, { deps }) {
    const inv = (await sales.getInvoice(deps.db, invoiceId))!;
    return `Kirim email pengingat tagihan ${inv.id} (${rupiah(inv.amount)}, jatuh tempo ${inv.dueDate}) ke ${inv.customerName} <${inv.customerEmail}>.`;
  },
  async run({ invoiceId }, ctx) {
    const { db, email, config } = ctx.deps;
    const inv = (await sales.getInvoice(db, invoiceId))!;
    const sent = await email.sendNow(pengingatTagihan(config.COMPANY_NAME, inv, today(ctx))!, `staf:${staffId(ctx)}`);
    if (sent.status !== "terkirim") throw new Error(`Email gagal: ${sent.error}`);
    await sales.markReminded(db, invoiceId);
    return { invoiceId, emailId: sent.id, status: "terkirim" };
  },
});

// ---------- PPIC ----------

export const jadwalProduksi = defineTool({
  name: "jadwal_produksi",
  label: "Melihat jadwal produksi",
  description: "Perintah kerja produksi yang direncanakan dan berjalan.",
  level: 0,
  audience: "staff",
  roles: ["owner", "manager", "ppic", "inventory", "purchasing"],
  schema: z.object({}),
  async run(_a, { deps }) {
    return ops.listWorkOrders(deps.db, true);
  },
});

export const buatPerintahKerja = defineTool({
  name: "buat_perintah_kerja",
  label: "Membuat perintah kerja",
  description: "Buat perintah kerja (work order) produksi berstatus rencana.",
  level: 1,
  audience: "staff",
  roles: ["owner", "manager", "ppic"],
  schema: z.object({
    sku: z.string(),
    qty: z.number().int().positive(),
    tanggalMulai: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD"),
  }),
  async precheck({ sku }, { deps }) {
    return (await catalog.getProduct(deps.db, sku)) ? null : `SKU ${sku} tidak dikenal`;
  },
  async run({ sku, qty, tanggalMulai }, ctx) {
    return ops.createWorkOrder(ctx.deps.db, { sku, qty, startDate: tanggalMulai, createdBy: staffId(ctx) });
  },
});

// ---------- Sales & CRM ----------

export const cariPelanggan = defineTool({
  name: "cari_pelanggan",
  label: "Mencari data pelanggan",
  description: "Cari pelanggan/lead berdasarkan nama, perusahaan, atau nomor. Menampilkan tahap, kontak, catatan terakhir.",
  level: 0,
  audience: "staff",
  roles: ["owner", "manager", "sales", "marketing", "digital_marketing", "finance"],
  schema: z.object({ query: z.string().default("") }),
  async run({ query }, { deps }) {
    const list = (await crm.listCustomers(deps.db, query)).slice(0, 15);
    return Promise.all(
      list.map(async (c) => ({
        id: c.id,
        nama: c.name,
        perusahaan: c.company,
        tahap: c.stage,
        telepon: c.phone,
        email: c.email,
        modePercakapan: c.mode ?? "ai",
        catatanTerakhir: (await crm.listNotes(deps.db, c.id, 3)).map((n) => n.text),
      })),
    );
  },
});

export const catatPelanggan = defineTool({
  name: "catat_pelanggan",
  label: "Mencatat di CRM",
  description: "Tambah catatan CRM untuk pelanggan dan (opsional) ubah tahapnya.",
  level: 1,
  audience: "staff",
  roles: ["owner", "manager", "sales"],
  schema: z.object({
    customerId: z.string(),
    catatan: z.string().min(1),
    tahap: z.enum(["lead", "prospek", "pelanggan"]).optional(),
  }),
  async precheck({ customerId }, { deps }) {
    return (await crm.getCustomer(deps.db, customerId)) ? null : `Pelanggan ${customerId} tidak ditemukan`;
  },
  async run({ customerId, catatan, tahap }, ctx) {
    const by = ctx.actor.kind === "staff" ? ctx.actor.name : "Queen AI";
    await crm.addNote(ctx.deps.db, customerId, by, catatan);
    if (tahap) await crm.setStage(ctx.deps.db, customerId, tahap);
    return { customerId, tersimpan: true, tahap };
  },
});

export const kirimWaPelanggan = defineTool({
  name: "kirim_whatsapp_pelanggan",
  label: "Mengirim WhatsApp ke pelanggan",
  description: "Kirim pesan WhatsApp teks ke pelanggan (hanya dalam 24 jam sejak pesan terakhir pelanggan). Butuh konfirmasi.",
  level: 2,
  audience: "staff",
  roles: ["owner", "manager", "sales"],
  schema: z.object({ customerId: z.string(), pesan: z.string().min(1).max(2000) }),
  async precheck({ customerId }, { deps }) {
    const c = await crm.getCustomer(deps.db, customerId);
    if (!c) return `Pelanggan ${customerId} tidak ditemukan`;
    return withinServiceWindow(ms(c.lastInboundAt), deps.now())
      ? null
      : "Di luar jendela 24 jam WhatsApp: pesan bebas tidak bisa dikirim, harus memakai template yang disetujui Meta.";
  },
  async summarize({ customerId, pesan }, { deps }) {
    const c = (await crm.getCustomer(deps.db, customerId))!;
    return `Kirim WhatsApp ke ${c.name} (${c.phone}):\n"${pesan}"`;
  },
  async run({ customerId, pesan }, ctx) {
    const c = (await crm.getCustomer(ctx.deps.db, customerId))!;
    await ctx.deps.wa.sendText(c.phone, pesan);
    await crm.addMessage(ctx.deps.db, { customerId, sender: "staff", text: pesan, staffId: staffId(ctx) });
    return { customerId, status: "terkirim" };
  },
});

export const kirimEmail = defineTool({
  name: "kirim_email",
  label: "Mengirim email",
  description: "Kirim email bebas (isi ditulis Queen AI dari perintah pengguna). Selalu butuh konfirmasi.",
  level: 2,
  audience: "staff",
  schema: z.object({ ke: z.email(), subjek: z.string().min(1).max(200), isi: z.string().min(1).max(10_000) }),
  async summarize({ ke, subjek, isi }) {
    return `Kirim email ke ${ke}\nSubjek: ${subjek}\n---\n${isi}`;
  },
  async run({ ke, subjek, isi }, ctx) {
    const sent = await ctx.deps.email.sendNow({ to: ke, subject: subjek, text: isi }, `staf:${staffId(ctx)}`);
    if (sent.status !== "terkirim") throw new Error(`Email gagal: ${sent.error}`);
    return { emailId: sent.id, status: sent.status };
  },
});

export const daftarTugasPelanggan = defineTool({
  name: "daftar_tugas_pelanggan",
  label: "Melihat tugas pelanggan",
  description: "Tugas dari agen WhatsApp yang belum selesai: eskalasi, permintaan penawaran, minat beli.",
  level: 0,
  audience: "staff",
  roles: ["owner", "manager", "sales", "marketing"],
  schema: z.object({}),
  async run(_a, { deps }) {
    return crm.listOpenTasks(deps.db);
  },
});

export const aturModePercakapan = defineTool({
  name: "atur_mode_percakapan",
  label: "Mengatur percakapan WhatsApp",
  description: "Ambil alih percakapan WhatsApp pelanggan (mode human: Queen AI berhenti membalas) atau serahkan kembali ke Queen AI.",
  level: 1,
  audience: "staff",
  roles: ["owner", "manager", "sales"],
  schema: z.object({ customerId: z.string(), mode: z.enum(["ai", "human"]) }),
  async precheck({ customerId }, { deps }) {
    return (await crm.getCustomer(deps.db, customerId)) ? null : `Pelanggan ${customerId} tidak ditemukan`;
  },
  async run({ customerId, mode }, { deps }) {
    await crm.setMode(deps.db, customerId, mode);
    return { customerId, mode };
  },
});

// ---------- Analisis ----------

export const ringkasanPenjualan = defineTool({
  name: "ringkasan_penjualan",
  label: "Menganalisis penjualan",
  description: "Omzet, jumlah pesanan, dan produk teratas untuk N hari terakhir.",
  level: 0,
  audience: "staff",
  roles: ["owner", "manager", "sales", "finance", "marketing", "digital_marketing"],
  schema: z.object({ hari: z.number().int().min(1).max(365).default(7) }),
  async run({ hari }, { deps }) {
    return sales.salesSummary(deps.db, hari);
  },
});

export const statistikWhatsapp = defineTool({
  name: "statistik_whatsapp",
  label: "Menganalisis WhatsApp",
  description: "Statistik percakapan WhatsApp pelanggan: pesan masuk, balasan AI, yang menunggu admin, tugas terbuka.",
  level: 0,
  audience: "staff",
  roles: ["owner", "manager", "sales", "marketing", "digital_marketing"],
  schema: z.object({ hari: z.number().int().min(1).max(90).default(7) }),
  async run({ hari }, { deps }) {
    return chatStats(deps.db, hari);
  },
});

export const internalTools = [
  cekStok,
  stokMenipis,
  buatDraftPo,
  kirimPo,
  ajukanPembayaran,
  cekPiutang,
  kirimPengingatTagihan,
  jadwalProduksi,
  buatPerintahKerja,
  cariPelanggan,
  catatPelanggan,
  kirimWaPelanggan,
  kirimEmail,
  daftarTugasPelanggan,
  aturModePercakapan,
  ringkasanPenjualan,
  statistikWhatsapp,
];
