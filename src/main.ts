import { serve } from "@hono/node-server";
import { startScheduler } from "./analysis/jobs.ts";
import { createApp } from "./app.ts";
import { createDeps } from "./bootstrap.ts";
import { loadConfig, modelOrder } from "./config.ts";
import { consoleLogger as log } from "./deps.ts";

const config = loadConfig();
const deps = await createDeps(config, log);

serve({ fetch: createApp(deps, { webDist: "./web/dist" }).fetch, port: config.PORT }, (info) => {
  log.info(`QDAI jalan di http://localhost:${info.port}  |  database: ${deps.db.kind}  |  model utama: ${modelOrder(config)[0] ?? "belum ada"}`);
});

if (config.JOBS_ENABLED) {
  const jobs = startScheduler(deps);
  log.info(`Jadwal otomatis aktif: ${jobs.map((j) => j.name).join(", ")} (${config.TIMEZONE})`);
}

const shutdown = async () => {
  await deps.db.close().catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
