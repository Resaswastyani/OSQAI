import { z } from "zod";

const DEFAULT_CHAIN = "anthropic/claude-opus-5.5,openai/gpt-6.2-sol,google/gemini-4-hydrogen";

/** "a,b,c" -> ["a","b","c"]; kosong -> nilai bawaan. */
const csv = (fallback: string) =>
  z
    .string()
    .optional()
    .transform((s) => (s?.trim() ? s : fallback).split(",").map((x) => x.trim()).filter(Boolean));

/** Buang spasi dan tanda kutip pembungkus yang sering ikut tertempel di dashboard hosting. */
const unquote = (v?: string) => (v ?? "").trim().replace(/^(['"])(.*)\1$/, "$2").trim();

const Env = z.object({
  PORT: z.coerce.number().int().default(3000),
  NODE_ENV: z.string().default("development"),
  TIMEZONE: z.string().default("Asia/Jakarta"),
  DATABASE_URL: z
    .string()
    .optional()
    // Ambil alamat postgresql://... walau tertempel bersama perintah, misalnya psql 'postgresql://...' dari Neon.
    .transform((v) => unquote(v).match(/postgres(?:ql)?:\/\/[^\s'"]+/)?.[0] ?? (unquote(v) || "pglite:./.data/qdai")),

  COMPANY_NAME: z.string().default("Perusahaan Anda"),
  COMPANY_INFO: z.string().default(""),
  COMPANY_EMAIL_DOMAIN: z.string().default(""),

  OPENROUTER_API_KEY: z.string().default(""),
  OPENROUTER_BASE_URL: z.string().default("https://openrouter.ai/api/v1"),
  APP_URL: z.string().default(""),
  /** Rahasia untuk Vercel Cron (header Authorization: Bearer ...). */
  CRON_SECRET: z.string().default(""),
  APP_NAME: z.string().default("QDAI"),
  MODELS_INTERNAL: csv(DEFAULT_CHAIN),
  MODELS_CUSTOMER: csv(DEFAULT_CHAIN),
  MODELS_ANALYSIS: csv(DEFAULT_CHAIN),
  OPENROUTER_DATA_COLLECTION: z.enum(["allow", "deny"]).default("deny"),
  LLM_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),
  LLM_TIMEOUT_MS: z.coerce.number().int().default(90_000),

  WA_PHONE_NUMBER_ID: z.string().default(""),
  WA_ACCESS_TOKEN: z.string().default(""),
  WA_APP_SECRET: z.string().default(""),
  WA_VERIFY_TOKEN: z.string().default(""),
  WA_GRAPH_VERSION: z.string().default("v23.0"),
  WA_TEMPLATE_NOTIF: z.string().default("notifikasi_umum"),
  WA_TEMPLATE_LANG: z.string().default("id"),
  CUSTOMER_AI_MAX_REPLIES_PER_HOUR: z.coerce.number().int().default(20),

  SMTP_HOST: z.string().default(""),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().default(""),
  SMTP_PASS: z.string().default(""),
  EMAIL_FROM: z.string().default("QDAI <noreply@example.com>"),
  AUTO_EMAIL_TEMPLATES: csv("pengingat_tagihan,laporan_harian,konfirmasi_pesanan"),

  JOBS_ENABLED: z
    .string()
    .default("true")
    .transform((s) => s.toLowerCase() === "true"),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Konfigurasi .env tidak valid:\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === "production") {
    // Di Vercel, VERCEL_ENV = production / preview: membantu melihat env diisi untuk lingkungan yang mana.
    const where = env.VERCEL_ENV ? ` (Vercel, lingkungan ${env.VERCEL_ENV})` : "";
    if (!/^postgres(ql)?:\/\//.test(c.DATABASE_URL)) {
      throw new Error(
        unquote(env.DATABASE_URL)
          ? `DATABASE_URL terbaca${where}, tapi isinya bukan alamat postgresql://...`
          : `DATABASE_URL belum terbaca oleh server${where}. Isi di Environment Variables untuk lingkungan ini, lalu Redeploy.`,
      );
    }
    if (!c.OPENROUTER_API_KEY) throw new Error(`OPENROUTER_API_KEY belum terbaca oleh server${where}. Isi lalu Redeploy.`);
    if (c.WA_ACCESS_TOKEN && !c.WA_APP_SECRET) throw new Error("WA_APP_SECRET wajib diisi kalau WhatsApp aktif");
  }
  return c;
}
