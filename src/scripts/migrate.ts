// Jalankan: npm run db:migrate  (membuat / memperbarui tabel di DATABASE_URL)
import { loadConfig } from "../config.ts";
import { createDb } from "../db/db.ts";
import { migrate } from "../db/schema.ts";

const config = loadConfig();
const db = await createDb(config.DATABASE_URL);
try {
  const applied = await migrate(db);
  console.log(applied.length ? `Migrasi diterapkan: ${applied.join(", ")}` : "Database sudah versi terbaru.");
} finally {
  await db.close();
}
