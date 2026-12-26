import type { Db } from "./db.ts";

const ROLE_CHECK = `'owner','manager','purchasing','ppic','inventory','sales','marketing','digital_marketing','finance','hr'`;

// Akun contoh lama -> nama baru. Hanya baris contoh yang namanya belum diubah sendiri oleh pemilik.
const RENAMED: [table: "users" | "customers", key: string, from: string, to: string][] = [
  ["users", "owner@demo.qdai", "Budi Santoso", "Adhyaksa Wirabumi"],
  ["users", "manager@demo.qdai", "Lina Kartika", "Kinanthi Larasati"],
  ["users", "purchasing@demo.qdai", "Sari Wulandari", "Saskia Maheswari"],
  ["users", "ppic@demo.qdai", "Joko Prasetyo", "Jagadhita Wiratama"],
  ["users", "gudang@demo.qdai", "Andi Nugroho", "Arkana Bagaskara"],
  ["users", "sales@demo.qdai", "Dewi Lestari", "Davina Prameswari"],
  ["users", "marketing@demo.qdai", "Rudi Hartono", "Raksaka Danendra"],
  ["users", "digital@demo.qdai", "Nina Amalia", "Nayaka Anindita"],
  ["users", "finance@demo.qdai", "Rina Marlina", "Radmila Cahyaningrum"],
  ["users", "hr@demo.qdai", "Tono Wijaya", "Tirta Abhinaya"],
  ["customers", "CUS-DEMO-02", "Ratna Sari", "Galuh Candrakirana"],
  ["customers", "CUS-DEMO-03", "Fajar Ramadhan", "Elang Samudra"],
];

export const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: "struktur awal QDAI",
    sql: `
create table if not exists users (
  id text primary key,
  name text not null,
  email text not null unique,
  role text not null check (role in (${ROLE_CHECK})),
  phone text unique,
  password_hash text not null,
  pin_hash text,
  active boolean not null default true,
  last_inbound_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  token_hash text primary key,
  user_id text not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists sessions_user_idx on sessions(user_id);

create table if not exists suppliers (
  id text primary key,
  name text not null,
  phone text,
  email text,
  created_at timestamptz not null default now()
);

create table if not exists products (
  sku text primary key,
  name text not null,
  unit text not null default 'pcs',
  price bigint not null default 0 check (price >= 0),
  cost bigint not null default 0 check (cost >= 0),
  stock integer not null default 0,
  min_stock integer not null default 0,
  supplier_id text references suppliers(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists customers (
  id text primary key,
  name text not null,
  phone text not null unique,
  email text,
  company text,
  stage text not null default 'lead' check (stage in ('lead','prospek','pelanggan')),
  last_inbound_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists customer_notes (
  id bigserial primary key,
  customer_id text not null references customers(id) on delete cascade,
  by_label text not null,
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists customer_notes_idx on customer_notes(customer_id, id);

create table if not exists conversations (
  customer_id text primary key references customers(id) on delete cascade,
  mode text not null default 'ai' check (mode in ('ai','human')),
  analyzed_until timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists messages (
  id bigserial primary key,
  customer_id text not null references customers(id) on delete cascade,
  sender text not null check (sender in ('customer','ai','staff')),
  staff_id text references users(id) on delete set null,
  text text not null,
  wa_id text unique,
  created_at timestamptz not null default now()
);
create index if not exists messages_customer_idx on messages(customer_id, id);

create table if not exists orders (
  id text primary key,
  customer_id text not null references customers(id),
  status text not null default 'baru' check (status in ('baru','diproses','dikirim','selesai','batal')),
  total bigint not null default 0,
  created_by text references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists order_items (
  order_id text not null references orders(id) on delete cascade,
  sku text not null references products(sku),
  qty integer not null check (qty > 0),
  price bigint not null,
  primary key (order_id, sku)
);

create table if not exists invoices (
  id text primary key,
  order_id text references orders(id) on delete set null,
  customer_id text not null references customers(id),
  amount bigint not null,
  due_date date not null,
  paid boolean not null default false,
  paid_at timestamptz,
  last_reminder_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists purchase_orders (
  id text primary key,
  supplier_id text not null references suppliers(id),
  status text not null default 'draft' check (status in ('draft','dikirim','siap_dibayar','dibayar','batal')),
  total bigint not null default 0,
  received_at timestamptz,
  created_by text references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists purchase_order_items (
  po_id text not null references purchase_orders(id) on delete cascade,
  sku text not null references products(sku),
  qty integer not null check (qty > 0),
  cost bigint not null,
  primary key (po_id, sku)
);

create table if not exists work_orders (
  id text primary key,
  sku text not null references products(sku),
  qty integer not null check (qty > 0),
  start_date date not null,
  status text not null default 'rencana' check (status in ('rencana','berjalan','selesai','batal')),
  created_by text references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists tasks (
  id text primary key,
  type text not null check (type in ('eskalasi','permintaan_penawaran','minat')),
  customer_id text references customers(id) on delete cascade,
  note text not null,
  role text not null,
  status text not null default 'terbuka' check (status in ('terbuka','selesai')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create table if not exists approvals (
  id text primary key,
  kind text not null check (kind in ('confirm','approve')),
  tool_name text not null,
  args jsonb not null,
  summary text not null,
  actor jsonb not null,
  requested_by text references users(id) on delete set null,
  approver_roles text[] not null default '{}',
  status text not null default 'menunggu',
  result jsonb,
  decided_by text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists approvals_status_idx on approvals(status, created_at);

create table if not exists audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor text not null,
  actor_role text,
  action text not null,
  level smallint,
  decision text not null,
  detail jsonb
);
create index if not exists audit_at_idx on audit_log(at desc);

create table if not exists email_outbox (
  id text primary key,
  to_addr text not null,
  subject text not null,
  body text not null,
  template text,
  origin text not null,
  status text not null default 'draft' check (status in ('draft','terkirim','gagal')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create table if not exists assistant_messages (
  id bigserial primary key,
  user_id text not null references users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  model text,
  created_at timestamptz not null default now()
);
create index if not exists assistant_messages_idx on assistant_messages(user_id, id);

create table if not exists reports (
  id bigserial primary key,
  kind text not null,
  content text not null,
  data jsonb,
  model text,
  created_at timestamptz not null default now()
);

create table if not exists alerts_sent (
  key text primary key,
  sent_at timestamptz not null default now()
);

create table if not exists wa_seen (
  wa_id text primary key,
  seen_at timestamptz not null default now()
);
`,
  },
  {
    version: 2,
    name: "rapat",
    sql: `
create table if not exists meetings (
  id bigserial primary key,
  topic text not null,
  participants text[] not null,
  called_by text references users(id) on delete set null,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null
);
create index if not exists meetings_ends_idx on meetings(ends_at);
`,
  },
  {
    version: 3,
    name: "divisi IT dan nama karyawan contoh",
    sql: `
alter table users drop constraint if exists users_role_check;
alter table users add constraint users_role_check check (role in (${ROLE_CHECK},'it'));
${RENAMED.map(([t, key, from, to]) => `update ${t} set name = '${to}' where ${t === "users" ? "email" : "id"} = '${key}' and name = '${from}';`).join("\n")}
update customers set company = 'Konveksi Galuh' where id = 'CUS-DEMO-02' and company = 'Konveksi Ratna';
update messages set text = replace(text, 'Bu Ratna', 'Bu Galuh') where customer_id = 'CUS-DEMO-02';
update messages set text = replace(text, 'Kak Fajar', 'Kak Elang') where customer_id = 'CUS-DEMO-03';
-- Karyawan IT untuk data contoh; password-nya sama dengan akun contoh HR.
insert into users (id, name, email, role, phone, password_hash)
select 'USR-DEMO-IT', 'Bayanaka Pradipta', 'it@demo.qdai', 'it',
  case when exists (select 1 from users where phone = '628000000011') then null else '628000000011' end, password_hash
from users where email = 'hr@demo.qdai'
on conflict do nothing;
`,
  },
];

export async function migrate(db: Db): Promise<number[]> {
  await db.exec(
    "create table if not exists schema_migrations (version integer primary key, name text, applied_at timestamptz not null default now())",
  );
  const done = new Set((await db.query<{ version: number }>("select version from schema_migrations")).map((r) => r.version));
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    await db.tx(async (q) => {
      await q.exec(m.sql);
      await q.query("insert into schema_migrations (version, name) values ($1, $2)", [m.version, m.name]);
    });
    applied.push(m.version);
  }
  return applied;
}
