// Jalankan: npm run demo
// QDAI dengan database demo lokal (PGlite di folder .data/demo) berisi data contoh.
// Tidak pernah menyentuh DATABASE_URL di .env, jadi database produksi aman.
import { createDb } from "../db/db.ts";
import { migrate } from "../db/schema.ts";
import { seedDemo } from "./seed-demo.ts";

const url = process.env.DEMO_DATABASE_URL ?? "pglite:./.data/demo";
if (!url.startsWith("pglite:")) {
  console.error("Demo hanya untuk database lokal pglite:.");
  process.exit(1);
}
process.env.DATABASE_URL = url;
process.env.JOBS_ENABLED = process.env.DEMO_JOBS ?? "false"; // jadwal otomatis memanggil AI; matikan di demo

{
  const db = await createDb(url);
  await migrate(db);
  if (await db.tx((q) => seedDemo(q))) console.log("Data demo dibuat. Password akun demo = DEMO_PASSWORD di .env");
  await db.close();
}

await import("../main.ts");
