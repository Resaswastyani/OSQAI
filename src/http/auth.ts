import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { canRead, canWrite, type Module } from "../../shared/access.ts";
import { ApprovalError } from "../core/approvals.ts";
import { verifySecret } from "../core/secrets.ts";
import type { Deps } from "../deps.ts";
import { addAudit } from "../data/system.ts";
import type { User } from "../data/types.ts";
import * as users from "../data/users.ts";

export type AppEnv = { Variables: { user: User } };

const COOKIE = "qdai_session";
const PASSWORD = z.string().min(8, "Password minimal 8 karakter").max(200);

export function requireAccess(user: User, m: Module, write = false) {
  if (!(write ? canWrite(user.role, m) : canRead(user.role, m))) throw new ApprovalError("Peran Anda tidak punya akses ke fitur ini", 403);
}

/** Batas percobaan login per email: 8 kali per 15 menit. */
const attempts = new Map<string, { n: number; since: number }>();
function tooMany(key: string, now: number): boolean {
  const a = attempts.get(key);
  if (!a || now - a.since > 15 * 60_000) return false;
  return a.n >= 8;
}
function fail(key: string, now: number) {
  const a = attempts.get(key);
  if (!a || now - a.since > 15 * 60_000) attempts.set(key, { n: 1, since: now });
  else a.n += 1;
}

function startSession(c: Context, deps: Deps, token: string, expiresAt: Date) {
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: deps.config.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

/**
 * Semua permintaan yang mengubah data wajib membawa header X-Requested-With: qdai.
 * Browser tidak bisa mengirim header ini dari situs lain tanpa izin CORS, jadi ini menahan CSRF.
 */
export const csrfGuard: MiddlewareHandler = async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("x-requested-with") !== "qdai") {
    return c.json({ error: "Header X-Requested-With tidak ada" }, 403);
  }
  await next();
};

export function sessionMiddleware(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, COOKIE);
    const user = token ? await users.userBySession(deps.db, token) : undefined;
    if (!user) return c.json({ error: "Silakan masuk dulu" }, 401);
    c.set("user", user);
    await next();
  };
}

/** Rute tanpa login: cek setup awal, buat akun owner pertama, masuk, keluar. */
export function authRoutes(deps: Deps) {
  const r = new Hono();

  r.get("/setup", async (c) => c.json({ needsSetup: (await users.countUsers(deps.db)) === 0, company: deps.config.COMPANY_NAME }));

  // Hanya bisa dipakai sekali: saat belum ada pengguna sama sekali.
  r.post("/setup", async (c) => {
    const body = z
      .object({ name: z.string().min(2), email: z.email(), password: PASSWORD, phone: z.string().optional() })
      .parse(await c.req.json());
    const user = await deps.db.tx(async (q) => {
      await q.query("lock table users in exclusive mode");
      if ((await users.countUsers(q)) > 0) throw new ApprovalError("Setup sudah pernah dilakukan", 403);
      return users.createUser(q, { ...body, role: "owner", phone: body.phone || null });
    });
    const s = await users.createSession(deps.db, user.id);
    startSession(c, deps, s.token, s.expiresAt);
    await addAudit(deps.db, { actor: `staf:${user.id}`, actorRole: "owner", action: "setup_awal", decision: "selesai" });
    return c.json(user);
  });

  r.post("/auth/login", async (c) => {
    const { email, password } = z.object({ email: z.string().min(3), password: z.string().min(1) }).parse(await c.req.json());
    const key = email.toLowerCase();
    const now = deps.now();
    if (tooMany(key, now)) return c.json({ error: "Terlalu banyak percobaan. Coba lagi 15 menit lagi." }, 429);
    const row = await users.authRow(deps.db, email);
    if (!row || !row.active || !verifySecret(password, row.passwordHash)) {
      fail(key, now);
      return c.json({ error: "Email atau password salah" }, 401);
    }
    attempts.delete(key);
    const s = await users.createSession(deps.db, row.id);
    startSession(c, deps, s.token, s.expiresAt);
    const { passwordHash: _h, ...user } = row;
    return c.json(user);
  });

  r.post("/auth/logout", async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await users.deleteSession(deps.db, token);
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  return r;
}

export { PASSWORD };
