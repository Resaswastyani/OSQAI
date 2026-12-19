import type { Role } from "../../shared/access.ts";
import { newId, type Queryable } from "../db/db.ts";
import { normalizePhone, type Conversation, type Customer, type Message, type Note, type Stage, type Task } from "./types.ts";

const C_COLS = "id, name, phone, email, company, stage, last_inbound_at, created_at";

export function listCustomers(q: Queryable, search = ""): Promise<(Customer & { mode: string | null; lastMessageAt: Date | null })[]> {
  return q.query(
    `select c.${C_COLS.split(", ").join(", c.")}, v.mode,
            (select max(created_at) from messages m where m.customer_id = c.id) as last_message_at
       from customers c left join conversations v on v.customer_id = c.id
      where $1 = '' or c.name ilike '%' || $1 || '%' or coalesce(c.company,'') ilike '%' || $1 || '%' or c.phone like '%' || $1 || '%'
      order by c.created_at desc limit 500`,
    [search.trim()],
  );
}

export async function getCustomer(q: Queryable, id: string): Promise<Customer | undefined> {
  return (await q.query<Customer>(`select ${C_COLS} from customers where id = $1`, [id]))[0];
}

export async function customerByPhone(q: Queryable, phone: string): Promise<Customer | undefined> {
  return (await q.query<Customer>(`select ${C_COLS} from customers where phone = $1`, [normalizePhone(phone)]))[0];
}

export async function createCustomer(
  q: Queryable,
  c: { name: string; phone: string; email?: string | null; company?: string | null; stage?: Stage },
): Promise<Customer> {
  const id = newId("CUS");
  await q.query("insert into customers (id, name, phone, email, company, stage) values ($1,$2,$3,$4,$5,$6)", [
    id,
    c.name.trim(),
    normalizePhone(c.phone),
    c.email || null,
    c.company || null,
    c.stage ?? "lead",
  ]);
  return (await getCustomer(q, id))!;
}

export async function upsertCustomerByPhone(q: Queryable, phone: string, name: string | undefined): Promise<Customer> {
  const found = await customerByPhone(q, phone);
  if (found) return found;
  return createCustomer(q, { name: name?.trim() || "Pelanggan baru", phone });
}

export async function updateCustomer(
  q: Queryable,
  id: string,
  c: { name: string; phone: string; email: string | null; company: string | null; stage: Stage },
): Promise<Customer | undefined> {
  await q.query("update customers set name=$2, phone=$3, email=$4, company=$5, stage=$6 where id=$1", [
    id,
    c.name.trim(),
    normalizePhone(c.phone),
    c.email || null,
    c.company || null,
    c.stage,
  ]);
  return getCustomer(q, id);
}

export async function setStage(q: Queryable, id: string, stage: Stage) {
  await q.query("update customers set stage = $2 where id = $1", [id, stage]);
}

export async function touchCustomerInbound(q: Queryable, id: string) {
  await q.query("update customers set last_inbound_at = now() where id = $1", [id]);
}

export async function addNote(q: Queryable, customerId: string, byLabel: string, text: string) {
  await q.query("insert into customer_notes (customer_id, by_label, text) values ($1,$2,$3)", [customerId, byLabel, text]);
}

export async function listNotes(q: Queryable, customerId: string, limit = 50): Promise<Note[]> {
  const rows = await q.query<Note>(
    "select id, customer_id, by_label, text, created_at from customer_notes where customer_id = $1 order by id desc limit $2",
    [customerId, limit],
  );
  return rows.reverse();
}

// ---------- Percakapan WhatsApp ----------

export async function conversation(q: Queryable, customerId: string): Promise<Conversation> {
  await q.query("insert into conversations (customer_id) values ($1) on conflict do nothing", [customerId]);
  return (await q.query<Conversation>("select customer_id, mode, analyzed_until, updated_at from conversations where customer_id = $1", [customerId]))[0]!;
}

export async function setMode(q: Queryable, customerId: string, mode: "ai" | "human") {
  await q.query(
    `insert into conversations (customer_id, mode) values ($1, $2)
     on conflict (customer_id) do update set mode = excluded.mode, updated_at = now()`,
    [customerId, mode],
  );
}

export async function setAnalyzedUntil(q: Queryable, customerId: string, at: Date) {
  await q.query("update conversations set analyzed_until = $2 where customer_id = $1", [customerId, at]);
}

export async function addMessage(
  q: Queryable,
  m: { customerId: string; sender: Message["sender"]; text: string; staffId?: string | null; waId?: string | null },
): Promise<Message> {
  const [row] = await q.query<Message>(
    `insert into messages (customer_id, sender, staff_id, text, wa_id) values ($1,$2,$3,$4,$5)
     returning id, customer_id, sender, staff_id, text, wa_id, created_at`,
    [m.customerId, m.sender, m.staffId ?? null, m.text, m.waId ?? null],
  );
  await q.query(
    `insert into conversations (customer_id) values ($1)
     on conflict (customer_id) do update set updated_at = now()`,
    [m.customerId],
  );
  return row!;
}

export async function listMessages(q: Queryable, customerId: string, limit = 50, after?: Date | null): Promise<Message[]> {
  const rows = await q.query<Message>(
    `select id, customer_id, sender, staff_id, text, wa_id, created_at from messages
      where customer_id = $1 and ($3::timestamptz is null or created_at > $3)
      order by id desc limit $2`,
    [customerId, limit, after ?? null],
  );
  return rows.reverse();
}

export async function aiRepliesSince(q: Queryable, customerId: string, since: Date): Promise<number> {
  const [r] = await q.query<{ n: number }>(
    "select count(*)::int as n from messages where customer_id = $1 and sender = 'ai' and created_at > $2",
    [customerId, since],
  );
  return r?.n ?? 0;
}

export function listConversations(q: Queryable, mode?: "ai" | "human") {
  return q.query<{
    customerId: string;
    name: string;
    phone: string;
    stage: Stage;
    mode: "ai" | "human";
    updatedAt: Date;
    lastText: string | null;
    lastSender: string | null;
    lastAt: Date | null;
    lastInboundAt: Date | null;
  }>(
    `select v.customer_id, c.name, c.phone, c.stage, v.mode, v.updated_at, c.last_inbound_at,
            m.text as last_text, m.sender as last_sender, m.created_at as last_at
       from conversations v
       join customers c on c.id = v.customer_id
       left join lateral (select text, sender, created_at from messages where customer_id = v.customer_id order by id desc limit 1) m on true
      where $1::text is null or v.mode = $1
      order by coalesce(m.created_at, v.updated_at) desc limit 200`,
    [mode ?? null],
  );
}

/** Percakapan yang punya pesan pelanggan baru sejak terakhir dianalisis. */
export function conversationsToAnalyze(q: Queryable) {
  return q.query<{ customerId: string; analyzedUntil: Date | null }>(
    `select v.customer_id, v.analyzed_until from conversations v
      where exists (select 1 from messages m where m.customer_id = v.customer_id and m.sender = 'customer'
                    and (v.analyzed_until is null or m.created_at > v.analyzed_until))`,
  );
}

// ---------- Tugas tindak lanjut ----------

export async function createTask(q: Queryable, t: { type: Task["type"]; customerId: string | null; note: string; role: Role }): Promise<Task> {
  const id = newId("TSK");
  await q.query("insert into tasks (id, type, customer_id, note, role) values ($1,$2,$3,$4,$5)", [id, t.type, t.customerId, t.note, t.role]);
  return { id, ...t, status: "terbuka", createdAt: new Date() };
}

export function listOpenTasks(q: Queryable): Promise<Task[]> {
  return q.query<Task>(
    `select t.id, t.type, t.customer_id, c.name as customer_name, t.note, t.role, t.status, t.created_at
       from tasks t left join customers c on c.id = t.customer_id
      where t.status = 'terbuka' order by t.created_at desc limit 200`,
  );
}

export async function closeTask(q: Queryable, id: string) {
  await q.query("update tasks set status = 'selesai', closed_at = now() where id = $1", [id]);
}
