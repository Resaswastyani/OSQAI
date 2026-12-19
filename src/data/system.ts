import type { Role } from "../../shared/access.ts";
import { newId, type Queryable } from "../db/db.ts";
import type { Approval, AuditEntry, ChatTurn, OutboxEmail, StaffActor } from "./types.ts";

// ---------- Persetujuan ----------

const A_COLS = `id, kind, tool_name, args, summary, actor, requested_by, approver_roles, status, result, decided_by, created_at, decided_at`;

export async function insertApproval(
  q: Queryable,
  a: { kind: Approval["kind"]; toolName: string; args: unknown; summary: string; actor: StaffActor; approverRoles: Role[] },
): Promise<Approval> {
  const id = newId("APV");
  const [row] = await q.query<Approval>(
    `insert into approvals (id, kind, tool_name, args, summary, actor, requested_by, approver_roles)
     values ($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7,$8::text[]) returning ${A_COLS}`,
    [id, a.kind, a.toolName, JSON.stringify(a.args ?? {}), a.summary, JSON.stringify(a.actor), a.actor.staffId, a.approverRoles],
  );
  return row!;
}

export async function getApproval(q: Queryable, id: string): Promise<Approval | undefined> {
  return (await q.query<Approval>(`select ${A_COLS} from approvals where id = $1`, [id]))[0];
}

/** Konfirmasi tingkat 2 kedaluwarsa setelah 30 menit. */
export async function expireApprovals(q: Queryable) {
  await q.query("update approvals set status = 'kedaluwarsa' where status = 'menunggu' and kind = 'confirm' and created_at < now() - interval '30 minutes'");
}

export function pendingConfirmations(q: Queryable, userId: string): Promise<Approval[]> {
  return q.query<Approval>(
    `select ${A_COLS} from approvals where status = 'menunggu' and kind = 'confirm' and requested_by = $1 order by created_at`,
    [userId],
  );
}

/** Yang menunggu tindakan pengguna ini: konfirmasinya sendiri + persetujuan untuk perannya. */
export function pendingForUser(q: Queryable, userId: string, role: Role): Promise<Approval[]> {
  return q.query<Approval>(
    `select ${A_COLS} from approvals
      where status = 'menunggu'
        and ((kind = 'confirm' and requested_by = $1) or (kind = 'approve' and $2 = any(approver_roles)))
      order by created_at desc`,
    [userId, role],
  );
}

export function approvalHistory(q: Queryable, userId: string, role: Role, all: boolean): Promise<Approval[]> {
  return q.query<Approval>(
    `select ${A_COLS} from approvals
      where status <> 'menunggu' and ($3::boolean or requested_by = $1 or $2 = any(approver_roles))
      order by coalesce(decided_at, created_at) desc limit 100`,
    [userId, role, all],
  );
}

export async function finishApproval(q: Queryable, id: string, status: Approval["status"], decidedBy: string, result?: unknown) {
  await q.query("update approvals set status = $2, decided_by = $3, result = $4::jsonb, decided_at = now() where id = $1", [
    id,
    status,
    decidedBy,
    result === undefined ? null : JSON.stringify(result),
  ]);
}

// ---------- Log audit ----------

export async function addAudit(
  q: Queryable,
  e: { actor: string; actorRole?: Role | null; action: string; level?: number | null; decision: string; detail?: unknown },
) {
  await q.query("insert into audit_log (actor, actor_role, action, level, decision, detail) values ($1,$2,$3,$4,$5,$6::jsonb)", [
    e.actor,
    e.actorRole ?? null,
    e.action,
    e.level ?? null,
    e.decision,
    e.detail === undefined ? null : JSON.stringify(e.detail),
  ]);
}

export function listAudit(q: Queryable, limit = 200, afterId = 0): Promise<AuditEntry[]> {
  return q.query<AuditEntry>(
    "select id, at, actor, actor_role, action, level, decision, detail from audit_log where id > $2 order by id desc limit $1",
    [limit, afterId],
  );
}

export async function lastJobRuns(q: Queryable): Promise<Record<string, { at: Date; result: unknown }>> {
  const rows = await q.query<{ actor: string; at: Date; detail: unknown }>(
    `select distinct on (actor) actor, at, detail from audit_log where action = 'jadwal' order by actor, at desc`,
  );
  return Object.fromEntries(rows.map((r) => [r.actor.replace(/^sistem:/, ""), { at: r.at, result: r.detail }]));
}

// ---------- Email keluar ----------

const E_COLS = "id, to_addr, subject, body, template, origin, status, error, created_at, sent_at";

export async function insertEmail(
  q: Queryable,
  e: { to: string; subject: string; body: string; template?: string | null; origin: string },
): Promise<OutboxEmail> {
  const [row] = await q.query<OutboxEmail>(
    `insert into email_outbox (id, to_addr, subject, body, template, origin) values ($1,$2,$3,$4,$5,$6) returning ${E_COLS}`,
    [newId("EM"), e.to, e.subject, e.body, e.template ?? null, e.origin],
  );
  return row!;
}

export async function getEmail(q: Queryable, id: string): Promise<OutboxEmail | undefined> {
  return (await q.query<OutboxEmail>(`select ${E_COLS} from email_outbox where id = $1`, [id]))[0];
}

export async function setEmailStatus(q: Queryable, id: string, status: OutboxEmail["status"], error?: string) {
  await q.query(
    "update email_outbox set status = $2, error = $3, sent_at = case when $2 = 'terkirim' then now() else sent_at end where id = $1",
    [id, status, error ?? null],
  );
}

export function listEmails(q: Queryable, status?: string): Promise<OutboxEmail[]> {
  return q.query<OutboxEmail>(`select ${E_COLS} from email_outbox where $1::text is null or status = $1 order by created_at desc limit 200`, [
    status ?? null,
  ]);
}

// ---------- Riwayat chat Queen AI ----------

export async function chatHistory(q: Queryable, userId: string, limit = 24): Promise<(ChatTurn & { id: number; model: string | null; createdAt: Date })[]> {
  const rows = await q.query<ChatTurn & { id: number; model: string | null; createdAt: Date }>(
    "select id, role, content, model, created_at from assistant_messages where user_id = $1 order by id desc limit $2",
    [userId, limit],
  );
  return rows.reverse();
}

export async function addChat(q: Queryable, userId: string, role: ChatTurn["role"], content: string, model?: string | null) {
  await q.query("insert into assistant_messages (user_id, role, content, model) values ($1,$2,$3,$4)", [userId, role, content, model ?? null]);
}

export async function clearChat(q: Queryable, userId: string) {
  await q.query("delete from assistant_messages where user_id = $1", [userId]);
}

// ---------- Laporan, peringatan, dedup webhook ----------

export async function saveReport(q: Queryable, kind: string, content: string, data: unknown, model?: string | null) {
  await q.query("insert into reports (kind, content, data, model) values ($1,$2,$3::jsonb,$4)", [kind, content, JSON.stringify(data), model ?? null]);
}

export async function latestReport(q: Queryable, kind: string) {
  return (
    await q.query<{ id: number; content: string; model: string | null; createdAt: Date }>(
      "select id, content, model, created_at from reports where kind = $1 order by id desc limit 1",
      [kind],
    )
  )[0];
}

/** true kalau key belum pernah dicatat (peringatan belum dikirim). */
export async function claimAlert(q: Queryable, key: string): Promise<boolean> {
  const rows = await q.query("insert into alerts_sent (key) values ($1) on conflict do nothing returning key", [key]);
  return rows.length > 0;
}

/** true kalau id pesan WhatsApp ini baru pertama kali datang (webhook bisa terkirim dobel). */
export async function claimWaMessage(q: Queryable, waId: string): Promise<boolean> {
  const rows = await q.query("insert into wa_seen (wa_id) values ($1) on conflict do nothing returning wa_id", [waId]);
  return rows.length > 0;
}
