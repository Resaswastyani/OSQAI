import type { Role } from "../../shared/access.ts";
import { hashSecret, randomToken, sha256 } from "../core/secrets.ts";
import { newId, type Queryable } from "../db/db.ts";
import { normalizePhone, type User } from "./types.ts";

const cols = (p = "") =>
  `${p}id, ${p}name, ${p}email, ${p}role, ${p}phone, ${p}active, (${p}pin_hash is not null) as pin_set, ${p}last_inbound_at, ${p}created_at`;
const COLS = cols();
const SESSION_DAYS = 30;

export async function countUsers(q: Queryable): Promise<number> {
  const [r] = await q.query<{ n: number }>("select count(*)::int as n from users");
  return r?.n ?? 0;
}

export function listUsers(q: Queryable): Promise<User[]> {
  return q.query<User>(`select ${COLS} from users order by active desc, role, name`);
}

export async function getUser(q: Queryable, id: string): Promise<User | undefined> {
  return (await q.query<User>(`select ${COLS} from users where id = $1`, [id]))[0];
}

export async function userByPhone(q: Queryable, phone: string): Promise<User | undefined> {
  return (await q.query<User>(`select ${COLS} from users where phone = $1 and active`, [normalizePhone(phone)]))[0];
}

export function usersByRole(q: Queryable, role: Role): Promise<User[]> {
  return q.query<User>(`select ${COLS} from users where role = $1 and active`, [role]);
}

export async function authRow(q: Queryable, email: string) {
  return (
    await q.query<User & { passwordHash: string }>(`select ${COLS}, password_hash from users where lower(email) = lower($1)`, [email])
  )[0];
}

export async function secretsOf(q: Queryable, id: string) {
  return (await q.query<{ passwordHash: string; pinHash: string | null }>("select password_hash, pin_hash from users where id = $1", [id]))[0];
}

export async function createUser(
  q: Queryable,
  u: { name: string; email: string; role: Role; phone?: string | null; password: string },
): Promise<User> {
  const id = newId("USR");
  await q.query(
    "insert into users (id, name, email, role, phone, password_hash) values ($1, $2, lower($3), $4, $5, $6)",
    [id, u.name.trim(), u.email.trim(), u.role, u.phone ? normalizePhone(u.phone) : null, hashSecret(u.password)],
  );
  return (await getUser(q, id))!;
}

export async function updateUser(
  q: Queryable,
  id: string,
  p: { name?: string; role?: Role; phone?: string | null; active?: boolean },
): Promise<User | undefined> {
  await q.query(
    `update users set
       name = coalesce($2, name),
       role = coalesce($3, role),
       phone = case when $4::boolean then $5 else phone end,
       active = coalesce($6, active)
     where id = $1`,
    [id, p.name?.trim() ?? null, p.role ?? null, p.phone !== undefined, p.phone ? normalizePhone(p.phone) : null, p.active ?? null],
  );
  if (p.active === false) await q.query("delete from sessions where user_id = $1", [id]);
  return getUser(q, id);
}

export async function setPassword(q: Queryable, id: string, password: string) {
  await q.query("update users set password_hash = $2 where id = $1", [id, hashSecret(password)]);
  await q.query("delete from sessions where user_id = $1", [id]);
}

export async function setPin(q: Queryable, id: string, pin: string) {
  await q.query("update users set pin_hash = $2 where id = $1", [id, hashSecret(pin)]);
}

export async function touchUserInbound(q: Queryable, id: string) {
  await q.query("update users set last_inbound_at = now() where id = $1", [id]);
}

// ---------- Sesi login ----------

export async function createSession(q: Queryable, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await q.query("insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)", [sha256(token), userId, expiresAt]);
  await q.query("delete from sessions where expires_at < now()");
  return { token, expiresAt };
}

export async function userBySession(q: Queryable, token: string): Promise<User | undefined> {
  const rows = await q.query<User>(
    `select ${cols("u.")}
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now() and u.active`,
    [sha256(token)],
  );
  return rows[0];
}

export async function deleteSession(q: Queryable, token: string) {
  await q.query("delete from sessions where token_hash = $1", [sha256(token)]);
}
