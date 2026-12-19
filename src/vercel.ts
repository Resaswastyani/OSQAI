// Fungsi Vercel: seluruh API, webhook WhatsApp, dan jadwal (Vercel Cron) lewat satu fungsi Node.
// Dibundel oleh scripts/vercel-build.mjs menjadi .vercel/output/functions/api.func/index.mjs
import type { IncomingMessage, ServerResponse } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { waitUntil } from "@vercel/functions";
import { createApp } from "./app.ts";
import { createDeps } from "./bootstrap.ts";
import { loadConfig } from "./config.ts";
import { consoleLogger as log } from "./deps.ts";

process.env.NODE_ENV ??= "production";

let listener: Promise<ReturnType<typeof getRequestListener>> | undefined;

function init() {
  listener ??= (async () => {
    const deps = await createDeps(loadConfig(), log, { background: (p) => waitUntil(p) });
    return getRequestListener(createApp(deps).fetch);
  })().catch((e) => {
    listener = undefined; // coba lagi di permintaan berikutnya
    throw e;
  });
  return listener;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  // Rute Vercel meneruskan path asli lewat ?__p= supaya Hono melihat /api/..., /webhook/..., /health
  const url = new URL(req.url ?? "/", "http://localhost");
  const original = url.searchParams.get("__p");
  if (original) {
    url.searchParams.delete("__p");
    req.url = original + url.search;
  }
  try {
    await (await init())(req, res);
  } catch (e) {
    log.error(`QDAI gagal start: ${(e as Error).message}`);
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: `Server belum siap: ${(e as Error).message}` }));
  }
}
