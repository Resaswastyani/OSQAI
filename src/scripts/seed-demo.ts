// Data contoh untuk mencoba QDAI di komputer sendiri.
// Jalankan: npm run demo:seed   (default ke database lokal pglite:./.data/demo)
// Sengaja menolak database sungguhan kecuali diberi --force, supaya data asli tidak tercampur.
import type { Role } from "../../shared/access.ts";
import { createDb, type Queryable } from "../db/db.ts";
import { migrate } from "../db/schema.ts";
import { createUser, countUsers } from "../data/users.ts";

/** Password semua akun demo diambil dari DEMO_PASSWORD di .env (tidak disimpan di kode). */
export function demoPassword(): string {
  const p = process.env.DEMO_PASSWORD?.trim();
  if (!p || p.length < 8) throw new Error("Isi DEMO_PASSWORD (minimal 8 karakter) di .env sebelum membuat data demo.");
  return p;
}

export const DEMO_USERS: { name: string; email: string; role: Role; phone: string }[] = [
  { name: "Adhyaksa Wirabumi", email: "owner@demo.qdai", role: "owner", phone: "628000000001" },
  { name: "Kinanthi Larasati", email: "manager@demo.qdai", role: "manager", phone: "628000000002" },
  { name: "Saskia Maheswari", email: "purchasing@demo.qdai", role: "purchasing", phone: "628000000003" },
  { name: "Jagadhita Wiratama", email: "ppic@demo.qdai", role: "ppic", phone: "628000000004" },
  { name: "Arkana Bagaskara", email: "gudang@demo.qdai", role: "inventory", phone: "628000000005" },
  { name: "Davina Prameswari", email: "sales@demo.qdai", role: "sales", phone: "628000000006" },
  { name: "Raksaka Danendra", email: "marketing@demo.qdai", role: "marketing", phone: "628000000007" },
  { name: "Nayaka Anindita", email: "digital@demo.qdai", role: "digital_marketing", phone: "628000000008" },
  { name: "Radmila Cahyaningrum", email: "finance@demo.qdai", role: "finance", phone: "628000000009" },
  { name: "Tirta Abhinaya", email: "hr@demo.qdai", role: "hr", phone: "628000000010" },
  { name: "Bayanaka Pradipta", email: "it@demo.qdai", role: "it", phone: "628000000011" },
];

export async function seedDemo(q: Queryable, password?: string) {
  if ((await countUsers(q)) > 0) return false;
  password ??= demoPassword();
  const ids: Record<string, string> = {};
  for (const u of DEMO_USERS) ids[u.role] = (await createUser(q, { ...u, password })).id;
  await seedDemoData(q, { sales: ids.sales!, ppic: ids.ppic! });
  return true;
}

/** Data usaha contoh (pemasok, produk, pelanggan, pesanan, tagihan, chat). `by` = id pengguna sales dan ppic. */
export async function seedDemoData(q: Queryable, by: { sales: string; ppic: string }) {
  await q.exec(`
insert into suppliers (id, name, phone, email) values
  ('SUP-DEMO-01', 'CV Tekstil Makmur', '628000000101', 'order@tekstilmakmur.example'),
  ('SUP-DEMO-02', 'UD Benang Jaya', '628000000102', 'sales@benangjaya.example');

insert into products (sku, name, unit, price, cost, stock, min_stock, supplier_id) values
  ('KTN-PTH-01', 'Kain katun putih', 'roll', 1450000, 1150000, 18, 25, 'SUP-DEMO-01'),
  ('KTN-HTM-01', 'Kain katun hitam', 'roll', 1500000, 1200000, 40, 20, 'SUP-DEMO-01'),
  ('BNG-PTH-01', 'Benang jahit putih', 'lusin', 85000, 60000, 9, 30, 'SUP-DEMO-02'),
  ('POLO-NVY-M', 'Kaos polo navy M', 'pcs', 95000, 52000, 320, 100, 'SUP-DEMO-01'),
  ('POLO-NVY-L', 'Kaos polo navy L', 'pcs', 95000, 52000, 60, 100, 'SUP-DEMO-01'),
  ('SRG-SMA-PTH', 'Seragam SMA putih', 'pcs', 120000, 68000, 210, 80, 'SUP-DEMO-01');

insert into customers (id, name, phone, email, company, stage, created_at) values
  ('CUS-DEMO-01', 'Toko Seragam Sinar', '628000000201', 'admin@sinar.example', 'Toko Seragam Sinar', 'pelanggan', now() - interval '90 days'),
  ('CUS-DEMO-02', 'Galuh Candrakirana', '628000000202', 'galuh@konveksi.example', 'Konveksi Galuh', 'pelanggan', now() - interval '40 days'),
  ('CUS-DEMO-03', 'Elang Samudra', '628000000203', null, null, 'lead', now() - interval '3 days'),
  ('CUS-DEMO-04', 'Yayasan Pendidikan Cendekia', '628000000204', 'tu@cendekia.example', 'Yayasan Cendekia', 'prospek', now() - interval '12 days');

insert into orders (id, customer_id, status, total, created_at) values
  ('SO-DEMO-01', 'CUS-DEMO-01', 'selesai', 19000000, now() - interval '12 days'),
  ('SO-DEMO-02', 'CUS-DEMO-02', 'dikirim', 14500000, now() - interval '6 days'),
  ('SO-DEMO-03', 'CUS-DEMO-01', 'diproses', 7600000, now() - interval '2 days'),
  ('SO-DEMO-04', 'CUS-DEMO-04', 'baru', 24000000, now() - interval '5 hours');
insert into order_items (order_id, sku, qty, price) values
  ('SO-DEMO-01', 'POLO-NVY-M', 200, 95000),
  ('SO-DEMO-02', 'KTN-PTH-01', 10, 1450000),
  ('SO-DEMO-03', 'POLO-NVY-L', 80, 95000),
  ('SO-DEMO-04', 'SRG-SMA-PTH', 200, 120000);

insert into invoices (id, order_id, customer_id, amount, due_date, paid, paid_at) values
  ('INV-DEMO-01', 'SO-DEMO-01', 'CUS-DEMO-01', 19000000, current_date - 9, true, now() - interval '8 days'),
  ('INV-DEMO-02', 'SO-DEMO-02', 'CUS-DEMO-02', 14500000, current_date - 2, false, null),
  ('INV-DEMO-03', 'SO-DEMO-03', 'CUS-DEMO-01', 7600000, current_date + 2, false, null),
  ('INV-DEMO-04', 'SO-DEMO-04', 'CUS-DEMO-04', 24000000, current_date + 14, false, null);

insert into work_orders (id, sku, qty, start_date, status) values
  ('WO-DEMO-01', 'POLO-NVY-L', 150, current_date + 1, 'rencana'),
  ('WO-DEMO-02', 'SRG-SMA-PTH', 200, current_date - 1, 'berjalan');

insert into conversations (customer_id, mode) values ('CUS-DEMO-03', 'ai'), ('CUS-DEMO-02', 'human');
insert into messages (customer_id, sender, text, created_at) values
  ('CUS-DEMO-03', 'customer', 'Halo kak, kaos polo navy ukuran L ready?', now() - interval '50 minutes'),
  ('CUS-DEMO-03', 'ai', 'Halo Kak Elang, kaos polo navy L tersedia dengan harga Rp95.000/pcs. Mau pesan berapa pcs?', now() - interval '49 minutes'),
  ('CUS-DEMO-03', 'customer', 'Kalau ambil 5 kodi bisa harga grosir?', now() - interval '45 minutes'),
  ('CUS-DEMO-03', 'ai', 'Untuk harga grosir 5 kodi saya teruskan ke tim sales ya Kak, nanti dihubungi hari ini.', now() - interval '44 minutes'),
  ('CUS-DEMO-02', 'customer', 'Kain yang kemarin ada yang cacat 2 roll, gimana ini?', now() - interval '20 minutes'),
  ('CUS-DEMO-02', 'ai', 'Mohon maaf atas kendalanya, Bu Galuh. Saya hubungkan ke admin kami sekarang.', now() - interval '19 minutes');
update customers set last_inbound_at = now() - interval '20 minutes' where id = 'CUS-DEMO-02';
update customers set last_inbound_at = now() - interval '45 minutes' where id = 'CUS-DEMO-03';

insert into tasks (id, type, customer_id, note, role) values
  ('TSK-DEMO-01', 'permintaan_penawaran', 'CUS-DEMO-03', 'Kaos polo navy L 5 kodi, minta harga grosir', 'sales'),
  ('TSK-DEMO-02', 'eskalasi', 'CUS-DEMO-02', 'Komplain 2 roll kain cacat', 'sales');
`);
  await q.query("update orders set created_by = $1 where id like 'SO-DEMO-%'", [by.sales]);
  await q.query("update work_orders set created_by = $1 where id like 'WO-DEMO-%'", [by.ppic]);
}

if (import.meta.main) {
  const url = process.env.DEMO_DATABASE_URL ?? "pglite:./.data/demo";
  if (!url.startsWith("pglite:") && !process.argv.includes("--force")) {
    console.error("Menolak mengisi data demo ke database sungguhan. Tambahkan --force kalau memang sengaja.");
    process.exit(1);
  }
  const db = await createDb(url);
  await migrate(db);
  const done = await db.tx((q) => seedDemo(q));
  console.log(done ? `Data demo dibuat di ${url}. Password semua akun demo = DEMO_PASSWORD di .env.` : "Database sudah berisi pengguna; data demo dilewati.");
  await db.close();
}
