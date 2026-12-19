const TZ = "Asia/Jakarta";

const idr = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("id-ID");
const compactFmt = new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 });

export const rupiah = (n: number) => idr.format(n).replace(/\u00a0/g, " ");
export const number = (n: number) => num.format(n);
/** Rp 46,1 jt */
export const rupiahShort = (n: number) => `Rp ${compactFmt.format(n)}`;

const d = (v: string | Date) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00+07:00`) : new Date(v));

export const dateLong = (v: string | Date) =>
  d(v).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TZ });

export const dateShort = (v: string | Date) => d(v).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });

export const dayMonth = (v: string | Date) => d(v).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: TZ });

export const time = (v: string | Date) => d(v).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: TZ });

export const dateTime = (v: string | Date) => `${dateShort(v)}, ${time(v)}`;

export function relative(v: string | Date | null | undefined): string {
  if (!v) return "-";
  const diff = Date.now() - d(v).getTime();
  const m = Math.round(diff / 60_000);
  if (m < 1) return "baru saja";
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} jam lalu`;
  const days = Math.round(h / 24);
  if (days < 7) return `${days} hari lalu`;
  return dateShort(v);
}

/** Tanggal hari ini di WIB, format YYYY-MM-DD. */
export function todayWib(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

export function hourWib(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: TZ }).format(new Date()));
}

export function greeting(): string {
  const h = hourWib();
  if (h < 11) return "Selamat pagi";
  if (h < 15) return "Selamat siang";
  if (h < 18) return "Selamat sore";
  return "Selamat malam";
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase();
}

export function phone(p: string | null | undefined): string {
  if (!p) return "-";
  const local = p.startsWith("62") ? `0${p.slice(2)}` : p;
  return local.replace(/(\d{4})(\d{4})(\d+)/, "$1-$2-$3");
}

/** "0 9 * * 1-5" -> "Senin-Jumat 09.00" */
export function cronLabel(cron: string): string {
  const [min, hour, , , dow] = cron.split(" ");
  const days: Record<string, string> = { "*": "Setiap hari", "1-5": "Senin-Jumat", "1-6": "Senin-Sabtu" };
  const hourText = hour?.includes("-") ? `tiap jam ${hour.replace("-", "-")}.00` : `${hour?.padStart(2, "0")}.${min?.padStart(2, "0")}`;
  return `${days[dow ?? "*"] ?? dow} ${hourText}`;
}
