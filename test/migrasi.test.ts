import assert from "node:assert/strict";
import { test } from "node:test";
import { createDb } from "../src/db/db.ts";
import { MIGRATIONS, migrate } from "../src/db/schema.ts";

test("migrasi 3: nama contoh lama diganti, nama yang sudah diubah pemilik dibiarkan, karyawan IT ditambah", async () => {
  const db = await createDb("pglite:memory");
  try {
    await db.exec("create table schema_migrations (version integer primary key, name text, applied_at timestamptz not null default now())");
    for (const m of MIGRATIONS.slice(0, 2)) {
      await db.exec(m.sql);
      await db.query("insert into schema_migrations (version, name) values ($1, $2)", [m.version, m.name]);
    }
    await db.exec(`
insert into users (id, name, email, role, password_hash) values
  ('1', 'Budi Santoso', 'owner@demo.qdai', 'owner', 'x'),
  ('2', 'Nama Asli', 'manager@demo.qdai', 'manager', 'x'),
  ('3', 'Budi Santoso', 'budi@perusahaan.example', 'sales', 'x'),
  ('4', 'Tono Wijaya', 'hr@demo.qdai', 'hr', 'HASH');
insert into customers (id, name, phone, company) values ('CUS-DEMO-02', 'Ratna Sari', '628000000202', 'Konveksi Ratna');`);
    assert.deepEqual(await migrate(db), [3]);
    assert.deepEqual(await migrate(db), []);
    const users = await db.query<{ name: string; role: string; passwordHash: string }>("select name, role, password_hash from users order by id");
    assert.deepEqual(users.map((u) => `${u.role}:${u.name}`), ["owner:Adhyaksa Wirabumi", "manager:Nama Asli", "sales:Budi Santoso", "hr:Tirta Abhinaya", "it:Bayanaka Pradipta"]);
    assert.equal(users[4]!.passwordHash, "HASH");
    assert.deepEqual(await db.query("select name, company from customers"), [{ name: "Galuh Candrakirana", company: "Konveksi Galuh" }]);
  } finally {
    await db.close();
  }
});

test("migrasi 3: database tanpa data contoh tidak mendapat akun tambahan", async () => {
  const db = await createDb("pglite:memory");
  try {
    await migrate(db);
    assert.deepEqual(await db.query("select id from users"), []);
  } finally {
    await db.close();
  }
});
