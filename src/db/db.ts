import pg from "pg";

export type Row = Record<string, any>;

export interface Queryable {
  /** Parameter pakai $1, $2, ... Nama kolom snake_case otomatis jadi camelCase. */
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Beberapa perintah SQL sekaligus, tanpa parameter (untuk migrasi). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  readonly kind: "pg" | "pglite";
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const toCamel = (s: string) => s.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

function camelRows<T>(rows: Row[]): T[] {
  return rows.map((r) => {
    const o: Row = {};
    for (const k of Object.keys(r)) o[toCamel(k)] = r[k];
    return o as T;
  });
}

// int8 / numeric -> number (rupiah muat di Number), date -> "YYYY-MM-DD"
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v);

/** sslmode=require saat ini diperlakukan pg sebagai verify-full; tulis eksplisit supaya tetap ketat di versi berikutnya. */
function normalizeUrl(url: string): string {
  return url.replace(/sslmode=require/, "sslmode=verify-full");
}

/**
 * DATABASE_URL:
 * - postgresql://...       -> PostgreSQL sungguhan (Neon, Supabase, server sendiri)
 * - pglite:./.data/demo    -> PostgreSQL di dalam proses, disimpan di folder (untuk demo lokal)
 * - pglite:memory          -> PostgreSQL di memori (untuk tes)
 */
export async function createDb(url: string): Promise<Db> {
  if (url.startsWith("pglite:")) {
    const { PGlite } = await import("@electric-sql/pglite");
    const dir = url.slice("pglite:".length);
    if (dir && dir !== "memory") (await import("node:fs")).mkdirSync(dir, { recursive: true });
    const lite = new PGlite({
      dataDir: dir && dir !== "memory" ? dir : undefined,
      parsers: { 20: (v: string) => Number(v), 1700: (v: string) => Number(v), 1082: (v: string) => v },
    });
    const wrap = (x: { query: typeof lite.query; exec: typeof lite.exec }): Queryable => ({
      async query<T>(sql: string, params: unknown[] = []) {
        return camelRows<T>((await x.query<Row>(sql, params)).rows);
      },
      async exec(sql: string) {
        await x.exec(sql);
      },
    });
    return {
      kind: "pglite",
      ...wrap(lite),
      tx: (fn) => lite.transaction((t) => fn(wrap(t as any))),
      close: () => lite.close(),
    };
  }

  const pool = new pg.Pool({ connectionString: normalizeUrl(url), max: 5, idleTimeoutMillis: 30_000 });
  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    async query<T>(sql: string, params: unknown[] = []) {
      return camelRows<T>((await c.query(sql, params)).rows);
    },
    async exec(sql: string) {
      await c.query(sql);
    },
  });
  return {
    kind: "pg",
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const out = await fn(wrap(client));
        await client.query("commit");
        return out;
      } catch (e) {
        await client.query("rollback").catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** ID singkat yang mudah dibaca: PO-2612-K7Q3 (awalan-tahunbulan-acak). */
export function newId(prefix: string, now = new Date()): string {
  const yymm = `${String(now.getUTCFullYear()).slice(2)}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"[b % 32]).join("");
  return `${prefix}-${yymm}-${rand}`;
}
