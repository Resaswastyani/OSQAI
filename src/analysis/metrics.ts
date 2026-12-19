import { dateInTz } from "../core/util.ts";
import type { Queryable } from "../db/db.ts";
import type { Deps } from "../deps.ts";
import { lowStock } from "../data/catalog.ts";
import { receivables, salesSummary } from "../data/sales.ts";

// Semua angka dihitung oleh kode (SQL) di sini. Queen AI hanya merangkum dan memberi saran dari
// angka ini, supaya laporan tidak berisi angka karangan.

export async function chatStats(q: Queryable, days: number) {
  const [r] = await q.query<{
    percakapanAktif: number;
    pesanMasuk: number;
    balasanAi: number;
    menungguAdmin: number;
  }>(
    `select
       (select count(distinct customer_id)::int from messages where created_at >= now() - make_interval(days => $1)) as percakapan_aktif,
       (select count(*)::int from messages where sender = 'customer' and created_at >= now() - make_interval(days => $1)) as pesan_masuk,
       (select count(*)::int from messages where sender = 'ai' and created_at >= now() - make_interval(days => $1)) as balasan_ai,
       (select count(*)::int from conversations where mode = 'human') as menunggu_admin`,
    [days],
  );
  const tasks = await q.query<{ type: string; n: number }>("select type, count(*)::int as n from tasks where status = 'terbuka' group by type");
  const n = (t: string) => tasks.find((x) => x.type === t)?.n ?? 0;
  return {
    periodeHari: days,
    ...r!,
    tugasTerbuka: { eskalasi: n("eskalasi"), permintaanPenawaran: n("permintaan_penawaran"), minat: n("minat") },
  };
}

export async function dailyData(deps: Deps) {
  const today = dateInTz(deps.now(), deps.config.TIMEZONE);
  const { db } = deps;
  return {
    tanggal: today,
    penjualan1Hari: await salesSummary(db, 1),
    penjualan7Hari: await salesSummary(db, 7),
    stokMenipis: (await lowStock(db)).map((p) => ({ sku: p.sku, nama: p.name, stok: p.stock, minimum: p.minStock, satuan: p.unit })),
    piutang: await receivables(db, today),
    whatsapp: await chatStats(db, 1),
  };
}

export type DailyData = Awaited<ReturnType<typeof dailyData>>;
