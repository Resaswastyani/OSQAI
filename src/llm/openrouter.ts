import type { ChatRequest, ChatResult, LlmClient } from "./types.ts";

/**
 * Klien OpenRouter dengan dua lapis cadangan:
 * 1. Di server OpenRouter: field `models` berisi seluruh urutan model. Kalau model pertama kena
 *    rate limit, down, ditolak moderasi, atau kepanjangan konteks, OpenRouter mencoba model berikutnya.
 * 2. Di kode ini: kalau permintaan tetap gagal dengan error yang bisa dicoba ulang (429, 5xx,
 *    timeout, jaringan putus), urutan model diputar sehingga model berikutnya jadi yang pertama,
 *    lalu dicoba lagi dengan jeda yang makin lama.
 *
 * Yang tidak bisa ditolong cadangan: 401 (API key salah) dan 402 (saldo OpenRouter habis),
 * karena berlaku untuk semua model di akun yang sama.
 */

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

export class LlmError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(message: string, o: { status: number; retryable: boolean; retryAfterMs?: number }) {
    super(message);
    this.name = "LlmError";
    this.status = o.status;
    this.retryable = o.retryable;
    this.retryAfterMs = o.retryAfterMs;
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
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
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
  if (Number.isFinite(secs)) return Math.min(secs * 1000, 30_000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, Math.min(at - Date.now(), 30_000)) : undefined;
}

/** "You requested up to 8000 tokens, but can only afford 5333" -> 5333 */
export function affordable(message: string): number | undefined {
  const m = /can only afford (\d+)/i.exec(message);
  return m ? Number(m[1]) : undefined;
}

function explain(status: number, message: string): string {
  if (status === 401) return `API key OpenRouter salah atau nonaktif (${message})`;
  if (status === 402) return `Saldo kredit OpenRouter habis, semua model ikut berhenti. Isi saldo di openrouter.ai (${message})`;
  if (status === 429) return `Kena batas pemakaian (rate limit): ${message}`;
  if (status === 503) return `Tidak ada provider yang memenuhi syarat routing: ${message}`;
  return `OpenRouter error ${status}: ${message}`;
}

export class OpenRouterClient implements LlmClient {
  readonly #o: Required<Omit<OpenRouterOptions, "onFallback" | "appUrl" | "appName">> &
    Pick<OpenRouterOptions, "onFallback" | "appUrl" | "appName">;

  constructor(o: OpenRouterOptions) {
    if (!o.apiKey) throw new Error("OPENROUTER_API_KEY belum diisi");
    this.#o = {
      apiKey: o.apiKey,
      baseUrl: o.baseUrl ?? "https://openrouter.ai/api/v1",
      dataCollection: o.dataCollection ?? "deny",
      maxAttempts: o.maxAttempts ?? 4,
      timeoutMs: o.timeoutMs ?? 90_000,
      fetchImpl: o.fetchImpl ?? ((input, init) => fetch(input, init)),
      sleep: o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      appName: o.appName,
      appUrl: o.appUrl,
      onFallback: o.onFallback,
    };
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (req.chain.length === 0) throw new Error("Daftar model kosong (cek MODELS_* di .env)");
    let last: LlmError | undefined;
    let cur = req;
    let shrunk = false;
    for (let attempt = 0; attempt < this.#o.maxAttempts; attempt++) {
      const chain = rotate(req.chain, attempt);
      try {
        return await this.#once(chain, cur);
      } catch (e) {
        const err =
          e instanceof LlmError
            ? e
            : new LlmError(`Gagal menghubungi OpenRouter: ${(e as Error)?.message ?? e}`, { status: 0, retryable: true });
        // Saldo masih ada tapi kurang untuk batas token yang diminta: ulangi sekali dengan batas yang terjangkau.
        const afford = err.status === 402 ? affordable(err.message) : undefined;
        if (afford && !shrunk && afford >= 600 && afford < (cur.maxTokens ?? Infinity)) {
          shrunk = true;
          cur = { ...cur, maxTokens: afford - 100 };
          attempt--;
          continue;
        }
        if (!err.retryable) throw err;
        last = err;
        if (attempt + 1 < this.#o.maxAttempts) {
          this.#o.onFallback?.({ attempt, error: err, nextChain: rotate(req.chain, attempt + 1) });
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
        models: chain,
        messages: req.messages,
        tools: req.tools?.length ? req.tools : undefined,
        max_tokens: req.maxTokens,
        provider: {
          allow_fallbacks: true,
          // hanya provider yang mendukung semua parameter (termasuk tools)
          require_parameters: true,
          data_collection: this.#o.dataCollection,
        },
      }),
    });

    const body = (await res.json().catch(() => null)) as any;
    const apiErr = body?.error;
    if (!res.ok || apiErr) {
      // Error saat generasi bisa datang dengan HTTP 200 + objek error di body.
      const status = res.ok ? Number(apiErr?.code) || 502 : res.status;
      const message = String(apiErr?.message ?? `HTTP ${res.status}`);
      throw new LlmError(explain(status, message), {
        status,
        retryable: RETRYABLE.has(status) || res.ok,
        retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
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

/** Dipakai saat OPENROUTER_API_KEY belum diisi: server tetap jalan, tapi setiap panggilan AI memberi pesan jelas. */
export const missingKeyLlm: LlmClient = {
  async chat() {
    throw new LlmError("OPENROUTER_API_KEY belum diisi di .env", { status: 401, retryable: false });
  },
};
