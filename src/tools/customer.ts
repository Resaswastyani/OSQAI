import { z } from "zod";
import { notifyRole } from "../core/notify.ts";
import { defineTool, type ToolContext } from "../core/types.ts";
import * as catalog from "../data/catalog.ts";
import * as crm from "../data/crm.ts";
import * as sales from "../data/sales.ts";
import type { Task } from "../data/types.ts";

// Alat untuk Queen AI saat membalas pelanggan di WhatsApp.
// Aturan penting: tidak ada alat yang menerima ID atau nomor pelanggan sebagai argumen.
// Identitas pelanggan selalu diambil dari nomor pengirim WhatsApp (ctx.actor), jadi pelanggan
// tidak bisa melihat data pelanggan lain walau AI-nya dibujuk.

async function me(ctx: ToolContext) {
  if (ctx.actor.kind !== "customer") throw new Error("Alat ini hanya untuk percakapan pelanggan");
  const c = await crm.getCustomer(ctx.deps.db, ctx.actor.customerId);
  if (!c) throw new Error("Pelanggan tidak ditemukan");
  return c;
}

async function addTask(ctx: ToolContext, type: Task["type"], note: string): Promise<Task> {
  const c = await me(ctx);
  return crm.createTask(ctx.deps.db, { type, customerId: c.id, note, role: "sales" });
}

export const cariProduk = defineTool({
  name: "cari_produk",
  label: "Mencarikan produk untuk pelanggan",
  description: "Cari produk yang dijual: nama, harga satuan, dan ketersediaan (tanpa angka stok persis).",
  level: 0,
  audience: "customer",
  schema: z.object({ query: z.string().default("").describe("Nama produk, boleh sebagian") }),
  async run({ query }, { deps }) {
    return (await catalog.listProducts(deps.db, query)).slice(0, 15).map((p) => ({
      nama: p.name,
      harga: p.price,
      satuan: p.unit,
      ketersediaan: p.stock <= 0 ? "habis" : p.stock < p.minStock ? "stok terbatas" : "tersedia",
    }));
  },
});

export const statusPesananSaya = defineTool({
  name: "status_pesanan_saya",
  label: "Mengecek pesanan pelanggan",
  description: "Status pesanan dan tagihan milik pelanggan yang sedang chat.",
  level: 0,
  audience: "customer",
  schema: z.object({}),
  async run(_a, ctx) {
    const c = await me(ctx);
    const orders = (await sales.listOrders(ctx.deps.db, c.id)).slice(0, 5);
    const invoices = await sales.listInvoices(ctx.deps.db, { customerId: c.id, unpaidOnly: true });
    return {
      pesanan: orders.map((o) => ({
        nomor: o.id,
        tanggal: new Date(o.createdAt).toISOString().slice(0, 10),
        status: o.status,
        total: o.total,
        barang: o.items.map((it) => `${it.qty} ${it.name ?? it.sku}`),
      })),
      tagihanBelumLunas: invoices.map((i) => ({ nomor: i.id, jumlah: i.amount, jatuhTempo: i.dueDate })),
    };
  },
});

export const catatMinat = defineTool({
  name: "catat_minat",
  label: "Mencatat minat beli",
  description: "Catat minat beli pelanggan (produk, jumlah, kebutuhan) supaya ditindaklanjuti tim sales.",
  level: 1,
  audience: "customer",
  schema: z.object({
    produk: z.string().min(1),
    jumlah: z.string().optional().describe("Mis. '5 kodi' atau '200 pcs'"),
    catatan: z.string().optional(),
  }),
  async run({ produk, jumlah, catatan }, ctx) {
    const c = await me(ctx);
    const text = `Minat: ${produk}${jumlah ? `, ${jumlah}` : ""}${catatan ? ` (${catatan})` : ""}`;
    await crm.addNote(ctx.deps.db, c.id, "Queen AI (WhatsApp)", text);
    if (c.stage === "lead") await crm.setStage(ctx.deps.db, c.id, "prospek");
    await addTask(ctx, "minat", text);
    return { tercatat: true };
  },
});

export const mintaPenawaran = defineTool({
  name: "minta_penawaran",
  label: "Meneruskan permintaan penawaran",
  description: "Teruskan permintaan penawaran harga / harga grosir / diskon ke tim sales. Queen AI tidak boleh memberi harga khusus sendiri.",
  level: 1,
  audience: "customer",
  schema: z.object({ rincian: z.string().min(1).describe("Produk, jumlah, dan kebutuhan pelanggan") }),
  async run({ rincian }, ctx) {
    const c = await me(ctx);
    const t = await addTask(ctx, "permintaan_penawaran", rincian);
    await notifyRole(ctx.deps, "sales", `Permintaan penawaran dari ${c.name} (${c.phone}): ${rincian}. Tugas ${t.id}.`);
    return { diteruskan: true, perkiraanRespons: "hari kerja yang sama" };
  },
});

export const hubungkanAdmin = defineTool({
  name: "hubungkan_ke_admin",
  label: "Menyerahkan ke admin",
  description:
    "Serahkan percakapan ke admin manusia: komplain, pelanggan kesal, minta bicara dengan orang, atau pertanyaan di luar kemampuan. Queen AI berhenti membalas setelah ini.",
  level: 1,
  audience: "customer",
  schema: z.object({ alasan: z.string().min(1) }),
  async run({ alasan }, ctx) {
    const c = await me(ctx);
    await crm.setMode(ctx.deps.db, c.id, "human");
    const t = await addTask(ctx, "eskalasi", alasan);
    await notifyRole(ctx.deps, "sales", `Percakapan WA ${c.name} (${c.phone}) perlu admin: ${alasan}. Tugas ${t.id}.`);
    return { diteruskan: true };
  },
});

export const customerTools = [cariProduk, statusPesananSaya, catatMinat, mintaPenawaran, hubungkanAdmin];
