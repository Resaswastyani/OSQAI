import assert from "node:assert/strict";
import { test } from "node:test";
import { handleIncomingWa } from "../src/agents/inbound-wa.ts";
import { handleStaffMessage } from "../src/agents/staff.ts";
import { approveApproval, ApprovalError, pendingFor } from "../src/core/approvals.ts";
import { decide } from "../src/core/policy.ts";
import * as crm from "../src/data/crm.ts";
import * as ops from "../src/data/ops.ts";
import { authRow, setPin } from "../src/data/users.ts";
import { findTool } from "../src/tools/registry.ts";
import { failingLlm, makeDeps, say, scripted, toolCall } from "./helpers.ts";

const incoming = (from: string, text: string, waId = `wamid.${Math.random()}`) => ({ waId, from, timestamp: Date.now(), type: "text", text });

async function staff(deps: Awaited<ReturnType<typeof makeDeps>>["deps"], email: string) {
  const { passwordHash: _p, ...u } = (await authRow(deps.db, email))!;
  return u;
}

test("aturan izin: pelanggan tidak bisa memakai alat internal, staf dibatasi peran dan tingkat", () => {
  const kirimPo = findTool("kirim_po_ke_supplier")!;
  const cariProduk = findTool("cari_produk")!;
  const ajukan = findTool("ajukan_pembayaran_supplier")!;
  const customer = { kind: "customer", customerId: "C", phone: "62" } as const;
  const purchasing = { kind: "staff", staffId: "U", role: "purchasing", name: "Sari" } as const;
  const sales = { kind: "staff", staffId: "U2", role: "sales", name: "Dewi" } as const;
  assert.equal(decide(kirimPo, customer).kind, "deny");
  assert.equal(decide(cariProduk, customer).kind, "run");
  assert.equal(decide(kirimPo, purchasing).kind, "confirm");
  assert.equal(decide(kirimPo, sales).kind, "deny");
  assert.deepEqual(decide(ajukan, { ...purchasing, role: "finance" }), { kind: "approve", approverRoles: ["owner"] });
});

test("pelanggan WhatsApp hanya melihat pesanan miliknya sendiri", async () => {
  const llm = scripted([toolCall("status_pesanan_saya", {}), say("Pesanan Kakak sedang diproses.")]);
  const { deps, close } = await makeDeps(llm);
  try {
    await handleIncomingWa(deps, incoming("628000000201", "pesanan saya gimana?"));
    const toolMsg = llm.calls[1]!.messages.find((m) => m.role === "tool");
    assert.ok(toolMsg && toolMsg.role === "tool");
    assert.match(toolMsg.content, /SO-DEMO-01/);
    assert.match(toolMsg.content, /SO-DEMO-03/);
    assert.doesNotMatch(toolMsg.content, /SO-DEMO-02/); // milik pelanggan lain
    assert.deepEqual(deps.wa.devOutbox.at(-1), { to: "628000000201", kind: "text", body: "Pesanan Kakak sedang diproses." });
    const msgs = await crm.listMessages(deps.db, "CUS-DEMO-01");
    assert.deepEqual(msgs.map((m) => m.sender), ["customer", "ai"]);
  } finally {
    await close();
  }
});

test("nomor baru otomatis jadi lead; minta admin -> AI berhenti membalas", async () => {
  const llm = scripted([toolCall("hubungkan_ke_admin", { alasan: "komplain barang" }), say("Saya sambungkan ke admin ya Kak.")]);
  const { deps, close } = await makeDeps(llm);
  try {
    await handleIncomingWa(deps, { ...incoming("628999000111", "barangnya rusak!"), name: "Pembeli Baru" });
    const c = (await crm.customerByPhone(deps.db, "628999000111"))!;
    assert.equal(c.stage, "lead");
    assert.equal((await crm.conversation(deps.db, c.id)).mode, "human");
    const before = deps.wa.devOutbox.length;
    await handleIncomingWa(deps, incoming("628999000111", "halo?"));
    assert.equal(llm.calls.length, 2, "AI tidak dipanggil lagi");
    assert.equal(deps.wa.devOutbox.filter((m) => m.to === "628999000111").length, before - deps.wa.devOutbox.filter((m) => m.to !== "628999000111").length);
  } finally {
    await close();
  }
});

test("webhook dobel diproses sekali; semua model gagal -> pelanggan tetap dibalas dan diserahkan ke admin", async () => {
  const { deps, close } = await makeDeps(failingLlm);
  try {
    const m = incoming("628000000203", "ada warna merah?", "wamid.dup");
    await handleIncomingWa(deps, m);
    await handleIncomingWa(deps, m);
    const replies = deps.wa.devOutbox.filter((x) => x.to === "628000000203");
    assert.equal(replies.length, 1);
    assert.match(replies[0]!.body, /sedang sibuk/);
    assert.equal((await crm.conversation(deps.db, "CUS-DEMO-03")).mode, "human");
  } finally {
    await close();
  }
});

test("kirim PO: AI menyiapkan, manusia konfirmasi 'ya', baru email terkirim", async () => {
  const llm = scripted([
    toolCall("buat_draft_po", { items: [{ sku: "BNG-PTH-01", qty: 30 }] }),
    (req) => {
      const tool = req.messages.findLast((m) => m.role === "tool")!;
      const poId = JSON.parse((tool as { content: string }).content)[0].poId;
      return toolCall("kirim_po_ke_supplier", { poId })();
    },
    say("Draft PO sudah dibuat dan menunggu konfirmasi Anda."),
  ]);
  const { deps, sentEmails, close } = await makeDeps(llm);
  try {
    const sari = await staff(deps, "purchasing@demo.qdai");
    const first = await handleStaffMessage(deps, sari, "pesan benang putih 30 lusin dan kirim ke supplier");
    assert.equal(first.created.length, 1);
    assert.match(first.reply, /Perlu konfirmasi/);
    assert.match(first.reply, /UD Benang Jaya/);
    assert.equal(sentEmails.length, 0, "belum ada email sebelum konfirmasi");

    const second = await handleStaffMessage(deps, sari, "ya");
    assert.match(second.reply, /^Selesai/);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0]!.to, "sales@benangjaya.example");
    const po = (await ops.listPurchaseOrders(deps.db))[0]!;
    assert.equal(po.status, "dikirim");
    assert.equal(llm.calls.length, 3, "'ya' ditangani kode, tanpa AI");
  } finally {
    await close();
  }
});

test("staf tidak bisa memakai alat di luar perannya walau AI mencoba", async () => {
  const llm = scripted([toolCall("kirim_po_ke_supplier", { poId: "PO-X" }), say("Maaf, itu wewenang Purchasing.")]);
  const { deps, close } = await makeDeps(llm);
  try {
    const dewi = await staff(deps, "sales@demo.qdai");
    await handleStaffMessage(deps, dewi, "kirim PO");
    const toolMsg = llm.calls[1]!.messages.findLast((m) => m.role === "tool") as { content: string };
    assert.match(toolMsg.content, /tidak tersedia/);
    assert.ok(!llm.calls[0]!.tools!.some((t) => t.function.name === "kirim_po_ke_supplier"));
  } finally {
    await close();
  }
});

test("pembayaran supplier (tingkat 3) butuh owner + PIN", async () => {
  const llm = scripted([(req) => toolCall("ajukan_pembayaran_supplier", { poId: (req.messages.at(-1) as { content: string }).content.split(" ").at(-1) })(), say("Diajukan ke owner.")]);
  const { deps, close } = await makeDeps(llm);
  try {
    const sari = await staff(deps, "purchasing@demo.qdai");
    const [po] = await ops.createDraftPOs(deps.db, [{ sku: "KTN-PTH-01", qty: 5 }], sari.id);
    await ops.setPOStatus(deps.db, po!.id, "dikirim");

    const rina = await staff(deps, "finance@demo.qdai");
    const out = await handleStaffMessage(deps, rina, `ajukan bayar ${po!.id}`);
    assert.match(out.reply, /Menunggu persetujuan owner/);

    const budi = await staff(deps, "owner@demo.qdai");
    const [pending] = await pendingFor(deps, budi);
    assert.ok(pending);
    await assert.rejects(approveApproval(deps, pending.id, budi, "123456"), ApprovalError); // PIN belum diatur
    await assert.rejects(approveApproval(deps, pending.id, rina, "123456"), /tidak bisa menyetujui/);
    await setPin(deps.db, budi.id, "246810");
    await assert.rejects(approveApproval(deps, pending.id, budi, "000000"), /PIN salah/);
    const done = await approveApproval(deps, pending.id, budi, "246810");
    assert.equal(done.status, "dijalankan");
    assert.equal((await ops.getPurchaseOrder(deps.db, po!.id))!.status, "siap_dibayar");
  } finally {
    await close();
  }
});
