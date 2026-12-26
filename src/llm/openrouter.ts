import type { ChatMessage, ChatRequest, ChatResult, LlmClient } from "./types.ts";

/**
 * Klien OpenRouter dengan dua lapis cadangan:
 * 1. Di server OpenRouter: field `models` berisi seluruh urutan model. Kalau model pertama kena
 *    rate limit, down, ditolak moderasi, atau kepanjangan konteks, OpenRouter mencoba model berikutnya.
 * 2. Di kode ini: kalau permintaan tetap gagal dengan error yang bisa dicoba ulang (429, 5xx,
 *    timeout, jaringan putus), urutan model diputar sehingga model berikutnya jadi yang pertama,
 *    lalu dicoba lagi dengan jeda yang makin lama.
 *
 * Yang tidak bisa ditolong dua lapis ini: 401 (API key salah) dan 402 (saldo OpenRouter habis),
 * karena berlaku untuk semua model di akun yang sama. Untuk itu ada FallbackLlm: pindah ke
 * layanan AI lain dengan key sendiri (LLM_FALLBACK_* di .env).
 */

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

export class LlmError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  /** Lama model ini kena limit menurut layanannya (tidak dipotong). */
  readonly limitedMs?: number;

  constructor(message: string, o: { status: number; retryable: boolean; retryAfterMs?: number; limitedMs?: number }) {
    super(message);
    this.name = "LlmError";
    this.status = o.status;
    this.retryable = o.retryable;
    this.retryAfterMs = o.retryAfterMs;
    this.limitedMs = o.limitedMs;
  }
}

export interface FallbackInfo {
  attempt: number;
  error: LlmError;
  nextChain: string[];
}

export interface OpenRouterOptions {
  apiKey: string;
  baseUrl?: string;
  appName?: string;
  appUrl?: string;
  /** "deny" = hanya provider yang tidak menyimpan / melatih data. */
  dataCollection?: "allow" | "deny";
  maxAttempts?: number;
  timeoutMs?: number;
  /** false = layanan lain yang kompatibel dengan OpenAI: field khusus OpenRouter tidak dikirim. */
  openRouter?: boolean;
  /** Nama layanan untuk pesan error (kalau bukan OpenRouter). */
  label?: string;
  /** Batas atas max_tokens untuk layanan ini. */
  maxTokensCap?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onFallback?: (info: FallbackInfo) => void;
}

/** Putar urutan: rotate([a,b,c], 1) -> [b,c,a]. */
export function rotate<T>(list: T[], n: number): T[] {
  if (list.length === 0) return list;
  const k = n % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
}

function parseRetryAfter(v: string | null): number | undefined {
  if (!v) return undefined;
  const secs = Number(v);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

/** "You requested up to 8000 tokens, but can only afford 5333" -> 5333 */
export function affordable(message: string): number | undefined {
  const m = /can only afford (\d+)/i.exec(message);
  return m ? Number(m[1]) : undefined;
}

function explain(status: number, message: string, openRouter: boolean, label: string): string {
  if (!openRouter) return `${label} error ${status}: ${message}`;
  if (status === 401) return `API key OpenRouter salah atau nonaktif (${message})`;
  if (status === 402) return `Saldo kredit OpenRouter habis, semua model ikut berhenti. Isi saldo di openrouter.ai (${message})`;
  if (status === 429) return `Kena batas pemakaian (rate limit): ${message}`;
  if (status === 503) return `Tidak ada provider yang memenuhi syarat routing: ${message}`;
  return `OpenRouter error ${status}: ${message}`;
}

export class OpenRouterClient implements LlmClient {
  readonly #o: Required<Omit<OpenRouterOptions, "onFallback" | "appUrl" | "appName" | "maxTokensCap">> &
    Pick<OpenRouterOptions, "onFallback" | "appUrl" | "appName" | "maxTokensCap">;
  /** Model yang sedang kena limit -> kapan boleh dicoba lagi. Hanya untuk layanan yang limitnya per model. */
  readonly #limited = new Map<string, number>();

  constructor(o: OpenRouterOptions) {
    if (!o.apiKey) throw new Error("OPENROUTER_API_KEY belum diisi");
    this.#o = {
      apiKey: o.apiKey,
      baseUrl: o.baseUrl ?? "https://openrouter.ai/api/v1",
      dataCollection: o.dataCollection ?? "deny",
      maxAttempts: o.maxAttempts ?? 4,
      timeoutMs: o.timeoutMs ?? 90_000,
      openRouter: o.openRouter ?? true,
      label: o.label ?? "Layanan AI cadangan",
      maxTokensCap: o.maxTokensCap,
      fetchImpl: o.fetchImpl ?? ((input, init) => fetch(input, init)),
      sleep: o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      now: o.now ?? Date.now,
      appName: o.appName,
      appUrl: o.appUrl,
      onFallback: o.onFallback,
    };
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (req.chain.length === 0) throw new Error("Daftar model kosong (cek MODELS_* di .env)");
    // Lewati model yang limitnya belum pulih supaya tidak membuang percobaan.
    const models = this.#o.openRouter ? req.chain : req.chain.filter((m) => (this.#limited.get(m) ?? 0) <= this.#o.now());
    if (models.length === 0) throw new LlmError(`${this.#o.label}: semua model sedang kena limit`, { status: 429, retryable: true });
    const attempts = Math.max(1, this.#o.maxAttempts - (req.chain.length - models.length));
    let last: LlmError | undefined;
    let cur = req;
    let shrunk = false;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const chain = rotate(models, attempt);
      try {
        return await this.#once(chain, cur);
      } catch (e) {
        const err =
          e instanceof LlmError
            ? e
            : new LlmError(`Gagal menghubungi ${this.#o.openRouter ? "OpenRouter" : this.#o.label}: ${(e as Error)?.message ?? e}`, { status: 0, retryable: true });
        // Saldo masih ada tapi kurang untuk batas token yang diminta: ulangi sekali dengan batas yang terjangkau.
        const afford = err.status === 402 ? affordable(err.message) : undefined;
        if (afford && !shrunk && afford >= 600 && afford < (cur.maxTokens ?? Infinity)) {
          shrunk = true;
          cur = { ...cur, maxTokens: afford - 100 };
          attempt--;
          continue;
        }
        if (!this.#o.openRouter && err.status === 429 && err.limitedMs) this.#limited.set(chain[0]!, this.#o.now() + err.limitedMs);
        if (!err.retryable) throw err;
        last = err;
        if (attempt + 1 < attempts) {
          this.#o.onFallback?.({ attempt, error: err, nextChain: rotate(models, attempt + 1) });
          await this.#o.sleep(err.retryAfterMs ?? Math.min(500 * 2 ** attempt, 8_000));
        }
      }
    }
    throw last ?? new LlmError("Semua percobaan gagal", { status: 0, retryable: false });
  }

  async #once(chain: string[], req: ChatRequest): Promise<ChatResult> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#o.apiKey}`,
      "Content-Type": "application/json",
    };
    if (this.#o.appUrl) headers["HTTP-Referer"] = this.#o.appUrl;
    if (this.#o.appName) headers["X-OpenRouter-Title"] = this.#o.appName;

    const doFetch = this.#o.fetchImpl;
    const res = await doFetch(`${this.#o.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(this.#o.timeoutMs),
      body: JSON.stringify({
        model: chain[0],
        messages: this.#o.openRouter ? req.messages : req.messages.map(plainMessage),
        tools: req.tools?.length ? req.tools : undefined,
        max_tokens: this.#o.maxTokensCap ? Math.min(req.maxTokens ?? Infinity, this.#o.maxTokensCap) : req.maxTokens,
        ...(this.#o.openRouter && {
          models: chain,
          provider: {
            allow_fallbacks: true,
            // hanya provider yang mendukung semua parameter (termasuk tools)
            require_parameters: true,
            data_collection: this.#o.dataCollection,
          },
        }),
      }),
    });

    const body = (await res.json().catch(() => null)) as any;
    const apiErr = body?.error;
    if (!res.ok || apiErr) {
      // Error saat generasi bisa datang dengan HTTP 200 + objek error di body.
      const status = res.ok ? Number(apiErr?.code) || 502 : res.status;
      const message = String(apiErr?.message ?? `HTTP ${res.status}`);
      const wait = parseRetryAfter(res.headers.get("retry-after"));
      throw new LlmError(explain(status, message, this.#o.openRouter, this.#o.label), {
        status,
        // tool_use_failed: model salah menulis panggilan alat; model lain biasanya berhasil
        retryable: RETRYABLE.has(status) || res.ok || apiErr?.code === "tool_use_failed",
        retryAfterMs: wait === undefined ? undefined : Math.min(wait, 30_000),
        limitedMs: wait,
      });
    }

    const choice = body?.choices?.[0];
    if (!choice?.message) throw new LlmError("Respons tanpa jawaban", { status: 502, retryable: true });
    if (choice.finish_reason === "error") throw new LlmError("Model berhenti karena error", { status: 502, retryable: true });

    return {
      message: { ...choice.message, role: "assistant", content: choice.message.content ?? null },
      model: String(body.model ?? chain[0]),
      finishReason: choice.finish_reason,
      usage: body.usage,
    };
  }
}

/** Buang field penalaran khas OpenRouter yang bisa ditolak layanan lain saat pindah di tengah percakapan. */
function plainMessage(m: ChatMessage): ChatMessage {
  if (m.role !== "assistant") return m;
  const { reasoning: _r, reasoning_details: _d, ...rest } = m;
  return rest as ChatMessage;
}

export interface FallbackLlmOptions {
  primary: LlmClient;
  backup: LlmClient;
  /** Urutan model khusus layanan utama. Kosong = pakai urutan dari permintaan. */
  primaryChain?: string[];
  /** Urutan model khusus layanan cadangan. Kosong = pakai urutan dari permintaan. */
  backupChain?: string[];
  /** Selama ini setelah layanan utama gagal, permintaan langsung ke cadangan. */
  cooldownMs?: number;
  now?: () => number;
  onSwitch?: (error: Error) => void;
}

/**
 * Lapis ketiga: kalau layanan utama tetap gagal (limit, saldo habis, key salah, gangguan),
 * pindah ke layanan AI lain dengan API key sendiri, lalu coba lagi layanan utama setelah jeda.
 */
export class FallbackLlm implements LlmClient {
  readonly #o: FallbackLlmOptions;
  #skipUntil = 0;

  constructor(o: FallbackLlmOptions) {
    this.#o = o;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const now = this.#o.now ?? Date.now;
    let cause: Error | undefined;
    if (now() >= this.#skipUntil) {
      try {
        return await this.#o.primary.chat(this.#o.primaryChain ? { ...req, chain: this.#o.primaryChain } : req);
      } catch (e) {
        // 400 dan sejenisnya = permintaannya yang salah; pindah layanan tidak akan menolong.
        if (!(e instanceof LlmError) || !(e.retryable || [401, 402, 403, 404, 413].includes(e.status))) throw e;
        cause = e;
        // 413 = permintaan ini terlalu besar untuk layanan utama; permintaan lain masih bisa.
        if (e.status !== 413) this.#skipUntil = now() + (this.#o.cooldownMs ?? 60_000);
        this.#o.onSwitch?.(e);
      }
    }
    try {
      return await this.#o.backup.chat(this.#o.backupChain ? { ...req, chain: this.#o.backupChain } : req);
    } catch (e) {
      this.#skipUntil = 0; // cadangan juga gagal: permintaan berikutnya mulai dari layanan utama lagi
      if (!cause) throw e;
      throw new LlmError(`${cause.message} | ${(e as Error).message}`, { status: e instanceof LlmError ? e.status : 0, retryable: false });
    }
  }
}

/** Dipakai saat OPENROUTER_API_KEY belum diisi: server tetap jalan, tapi setiap panggilan AI memberi pesan jelas. */
export const missingKeyLlm: LlmClient = {
  async chat() {
    throw new LlmError("GROQ_API_KEY atau OPENROUTER_API_KEY belum diisi di .env", { status: 401, retryable: false });
  },
};
