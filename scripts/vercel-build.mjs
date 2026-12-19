// Build untuk Vercel (Build Output API v3):
//   .vercel/output/static              tampilan web (Vite)
//   .vercel/output/functions/api.func  API + webhook WhatsApp + cron, dibundel jadi satu file
//   .vercel/output/config.json         rute dan jadwal Vercel Cron (UTC)
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { build } from "vite";

const OUT = ".vercel/output";
const FUNC = `${OUT}/functions/api.func`;

rmSync(OUT, { recursive: true, force: true });

const skipWeb = process.argv.includes("--skip-web"); // untuk tes bundel server saja
if (!skipWeb) {
  console.log("1/3 Membangun tampilan web");
  await build({ configFile: "vite.config.ts", logLevel: "warn" });
  mkdirSync(`${OUT}/static`, { recursive: true });
  cpSync("web/dist", `${OUT}/static`, { recursive: true });
}

console.log("2/3 Membundel fungsi server");
await build({
  configFile: false,
  logLevel: "warn",
  publicDir: false,
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "src/vercel.ts",
    outDir: FUNC,
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: {
      // PGlite hanya untuk demo lokal; tidak dipakai di Vercel
      external: ["@electric-sql/pglite", "pg-native", ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
      output: { format: "es", entryFileNames: "index.mjs", inlineDynamicImports: true },
    },
  },
});
writeFileSync(`${FUNC}/package.json`, JSON.stringify({ type: "module" }));
writeFileSync(
  `${FUNC}/.vc-config.json`,
  JSON.stringify(
    { runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300 },
    null,
    2,
  ),
);

console.log("3/3 Menulis rute dan jadwal");
// Jadwal dalam UTC (WIB = UTC+7). Paket Hobby hanya boleh sekali sehari per jadwal.
const crons = [
  { path: "/api/cron/laporan_pagi", schedule: "0 0 * * *" }, // 07.00 WIB
  { path: "/api/cron/cek_stok", schedule: "0 1 * * 1-6" }, // 08.00 WIB Senin-Sabtu
  { path: "/api/cron/pengingat_tagihan", schedule: "0 2 * * 1-5" }, // 09.00 WIB Senin-Jumat
  { path: "/api/cron/analisis_chat", schedule: "0 13 * * *" }, // 20.00 WIB
];
writeFileSync(
  `${OUT}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "^/assets/(.*)$", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
        { src: "^/(.*)$", headers: { "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY" }, continue: true },
        { src: "^/(api|webhook|health)(/.*)?$", dest: "/api?__p=/$1$2" },
        { handle: "filesystem" },
        { src: "^/(.*)$", dest: "/index.html" },
      ],
      crons,
    },
    null,
    2,
  ),
);
console.log(`Selesai: ${OUT}`);
