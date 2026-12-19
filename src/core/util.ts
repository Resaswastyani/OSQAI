export const DAY_MS = 86_400_000;

/** Tanggal YYYY-MM-DD menurut zona waktu bisnis (mis. Asia/Jakarta). */
export function dateInTz(t: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const queues = new Map<string, Promise<unknown>>();

/**
 * Jalankan fn satu per satu untuk key yang sama (mis. nomor WhatsApp yang sama),
 * supaya dua pesan beruntun dari satu orang tidak diproses bersamaan.
 */
export function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  queues.set(key, next);
  next
    .finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    })
    .catch(() => undefined);
  return next;
}
