import { createHmac, timingSafeEqual } from "node:crypto";
import type { Logger } from "../deps.ts";

// WhatsApp Business Cloud API (resmi dari Meta). Jangan pakai library WhatsApp Web tidak resmi
// untuk pelanggan: nomor bisa diblokir dan melanggar ketentuan WhatsApp.

export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Pesan teks bebas hanya boleh dikirim dalam 24 jam sejak pesan terakhir dari orang itu.
 * Di luar jendela itu wajib memakai template yang sudah disetujui Meta.
 */
export function withinServiceWindow(lastInboundAt: number | undefined, now: number): boolean {
  return lastInboundAt !== undefined && now - lastInboundAt < SERVICE_WINDOW_MS;
}

/** Cek header X-Hub-Signature-256: HMAC-SHA256 dari body mentah dengan App Secret. */
export function verifyWaSignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", appSecret).update(rawBody).digest("hex"));
  const got = Buffer.from(header.slice("sha256=".length));
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export interface IncomingWa {
  waId: string;
  from: string;
  name?: string;
  timestamp: number;
  type: string;
  text?: string;
  audioId?: string;
}

/** Ambil pesan masuk dari payload webhook. Status terkirim/dibaca diabaikan. */
export function parseWaWebhook(body: any): IncomingWa[] {
  const out: IncomingWa[] = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const v = change?.value;
      if (!Array.isArray(v?.messages)) continue;
      const names = new Map<string, string>();
      for (const c of v.contacts ?? []) if (c?.wa_id) names.set(c.wa_id, c.profile?.name);
      for (const m of v.messages) {
        if (!m?.id || !m?.from) continue;
        out.push({
          waId: m.id,
          from: String(m.from),
          name: names.get(m.from),
          timestamp: Number(m.timestamp) * 1000 || Date.now(),
          type: String(m.type),
          text:
            m.text?.body ??
            m.button?.text ??
            m.interactive?.button_reply?.title ??
            m.interactive?.list_reply?.title,
          audioId: m.audio?.id,
        });
      }
    }
  }
  return out;
}

export interface WaConfig {
  phoneNumberId: string;
  accessToken: string;
  graphVersion: string;
  templateLang: string;
}

export interface WaSent {
  to: string;
  kind: "text" | "template";
  body: string;
}

export class WhatsAppClient {
  /** Mode dev (token kosong): pesan tidak dikirim, hanya dicatat di sini dan di log. */
  readonly devOutbox: WaSent[] = [];
  readonly #c: WaConfig;
  readonly #log: Logger;
  readonly #fetch: typeof fetch;

  constructor(c: WaConfig, log: Logger, fetchImpl?: typeof fetch) {
    this.#c = c;
    this.#log = log;
    this.#fetch = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  get live(): boolean {
    return Boolean(this.#c.accessToken && this.#c.phoneNumberId);
  }

  async sendText(to: string, body: string): Promise<void> {
    // Batas WhatsApp 4096 karakter per pesan; pecah kalau lebih.
    for (let i = 0; i < body.length; i += 4000) {
      await this.#send(to, { type: "text", text: { body: body.slice(i, i + 4000), preview_url: false } }, {
        to,
        kind: "text",
        body: body.slice(i, i + 4000),
      });
    }
  }

  /** Template dengan variabel teks di body. Variabel tidak boleh berisi baris baru. */
  async sendTemplate(to: string, name: string, params: string[]): Promise<void> {
    const clean = params.map((p) => p.replace(/\s*\n+\s*/g, " · ").replace(/ {4,}/g, " ").slice(0, 1000));
    await this.#send(
      to,
      {
        type: "template",
        template: {
          name,
          language: { code: this.#c.templateLang },
          components: clean.length ? [{ type: "body", parameters: clean.map((text) => ({ type: "text", text })) }] : [],
        },
      },
      { to, kind: "template", body: `[${name}] ${clean.join(" | ")}` },
    );
  }

  async markRead(waId: string): Promise<void> {
    if (!this.live) return;
    await this.#post({ messaging_product: "whatsapp", status: "read", message_id: waId }).catch((e) =>
      this.#log.warn("markRead gagal", e),
    );
  }

  /** Unduh voice note / media dari WhatsApp (untuk diteruskan ke speech-to-text). */
  async downloadMedia(mediaId: string): Promise<{ data: Buffer; mimeType: string }> {
    const doFetch = this.#fetch;
    const auth = { Authorization: `Bearer ${this.#c.accessToken}` };
    const metaRes = await doFetch(`https://graph.facebook.com/${this.#c.graphVersion}/${mediaId}`, { headers: auth });
    if (!metaRes.ok) throw new Error(`Gagal ambil info media: HTTP ${metaRes.status}`);
    const meta = (await metaRes.json()) as { url: string; mime_type: string };
    // Token hanya boleh dikirim ke server Meta.
    const host = new URL(meta.url).hostname;
    if (!/(^|\.)(fbsbx\.com|facebook\.com|whatsapp\.net)$/.test(host)) throw new Error(`Host media tidak dikenal: ${host}`);
    const fileRes = await doFetch(meta.url, { headers: auth });
    if (!fileRes.ok) throw new Error(`Gagal unduh media: HTTP ${fileRes.status}`);
    return { data: Buffer.from(await fileRes.arrayBuffer()), mimeType: meta.mime_type };
  }

  async #send(to: string, payload: Record<string, unknown>, record: WaSent): Promise<void> {
    if (!this.live) {
      this.devOutbox.push(record);
      this.#log.info(`[WA dev] ke ${to}: ${record.body}`);
      return;
    }
    await this.#post({ messaging_product: "whatsapp", recipient_type: "individual", to, ...payload });
  }

  async #post(body: unknown): Promise<void> {
    const doFetch = this.#fetch;
    const res = await doFetch(`https://graph.facebook.com/${this.#c.graphVersion}/${this.#c.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.#c.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`WhatsApp API error ${res.status}: ${await res.text()}`);
  }
}
