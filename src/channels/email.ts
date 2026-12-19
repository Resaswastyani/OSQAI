import nodemailer from "nodemailer";
import type { Db } from "../db/db.ts";
import type { Logger } from "../deps.ts";
import { getEmail, insertEmail, setEmailStatus } from "../data/system.ts";
import type { OutboxEmail } from "../data/types.ts";

export interface EmailTransport {
  readonly live: boolean;
  send(m: { from: string; to: string; subject: string; text: string }): Promise<void>;
}

export function smtpTransport(c: { host: string; port: number; user: string; pass: string }): EmailTransport {
  const t = nodemailer.createTransport({
    host: c.host,
    port: c.port,
    secure: c.port === 465,
    auth: c.user ? { user: c.user, pass: c.pass } : undefined,
  });
  return {
    live: true,
    async send(m) {
      await t.sendMail(m);
    },
  };
}

/** Mode dev: email tidak dikirim, hanya ditulis ke log. */
export function logTransport(log: Logger): EmailTransport {
  return {
    live: false,
    async send(m) {
      log.info(`[Email dev] ke ${m.to} | ${m.subject}`);
    },
  };
}

export interface EmailDraft {
  to: string;
  subject: string;
  text: string;
  template?: string;
}

/**
 * Aturan email otomatis:
 * - Email dari template yang ada di AUTO_EMAIL_TEMPLATES langsung terkirim (isi dan angkanya dari database).
 * - Email lain dari jadwal otomatis disimpan sebagai draft dan baru terkirim setelah disetujui manusia.
 * - Email yang ditulis Queen AI lewat perintah staf selalu lewat konfirmasi (alat tingkat 2).
 */
export class EmailService {
  readonly #db: Db;
  readonly #from: string;
  readonly #auto: Set<string>;
  readonly #transport: EmailTransport;
  readonly #log: Logger;

  constructor(o: { db: Db; from: string; autoTemplates: string[]; transport: EmailTransport; log: Logger }) {
    this.#db = o.db;
    this.#from = o.from;
    this.#auto = new Set(o.autoTemplates);
    this.#transport = o.transport;
    this.#log = o.log;
  }

  get live(): boolean {
    return this.#transport.live;
  }

  isAuto(template: string | undefined): boolean {
    return Boolean(template && this.#auto.has(template));
  }

  /** Untuk jadwal otomatis: kirim kalau template diizinkan, selain itu jadi draft. */
  async submit(d: EmailDraft, origin: string): Promise<OutboxEmail> {
    const item = await insertEmail(this.#db, { to: d.to, subject: d.subject, body: d.text, template: d.template, origin });
    return this.isAuto(d.template) ? this.deliver(item.id) : item;
  }

  /** Kirim sekarang. Dipanggil setelah manusia mengonfirmasi. */
  async sendNow(d: EmailDraft, origin: string): Promise<OutboxEmail> {
    const item = await insertEmail(this.#db, { to: d.to, subject: d.subject, body: d.text, template: d.template, origin });
    return this.deliver(item.id);
  }

  async deliver(id: string): Promise<OutboxEmail> {
    const item = await getEmail(this.#db, id);
    if (!item) throw new Error(`Email ${id} tidak ditemukan`);
    if (item.status === "terkirim") return item;
    try {
      await this.#transport.send({ from: this.#from, to: item.toAddr, subject: item.subject, text: item.body });
      await setEmailStatus(this.#db, id, "terkirim");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await setEmailStatus(this.#db, id, "gagal", msg);
      this.#log.error(`Email ${id} gagal: ${msg}`);
    }
    return (await getEmail(this.#db, id))!;
  }
}
