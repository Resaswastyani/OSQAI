import type { EmailService } from "./channels/email.ts";
import type { SttProvider } from "./channels/stt.ts";
import type { WhatsAppClient } from "./channels/whatsapp.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db/db.ts";
import type { LlmClient } from "./llm/types.ts";

export interface Logger {
  info(...a: unknown[]): void;
  warn(...a: unknown[]): void;
  error(...a: unknown[]): void;
}

/** Semua layanan yang dibutuhkan agen dan alat. Dioper sebagai satu objek supaya mudah diganti saat tes. */
export interface Deps {
  config: Config;
  db: Db;
  llm: LlmClient;
  wa: WhatsAppClient;
  email: EmailService;
  stt: SttProvider;
  log: Logger;
  now: () => number;
  /** Menjalankan pekerjaan setelah respons terkirim (di Vercel memakai waitUntil). */
  background?: (p: Promise<unknown>) => void;
}

export const consoleLogger: Logger = {
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), "WARN", ...a),
  error: (...a) => console.error(new Date().toISOString(), "ERROR", ...a),
};
