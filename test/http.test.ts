import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyReport } from "../src/analysis/reports.ts";
import { createApp } from "../src/app.ts";
import { latestReport } from "../src/data/system.ts";
import { failingLlm, makeDeps, TEST_DEMO_PASSWORD } from "./helpers.ts";

const J = { "content-type": "application/json", "x-requested-with": "qdai" };

function cookieOf(res: Response): string {
  const raw = res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0]!;
}

test("setup owner pertama, login, dan batas akses per peran", async () => {
  const { deps, close } = await makeDeps(failingLlm, { seed: false });
  const app = createApp(deps);
  const call = (path: string, init: RequestInit = {}) => app.request(`/api${path}`, init);
  try {
    assert.deepEqual(((await (await call("/setup")).json()) as any).needsSetup, true);
    assert.equal((await call("/me")).status, 401);

    const body = JSON.stringify({ name: "Ibu Owner", email: "owner@usaha.id", password: "rahasia-sekali" });
    assert.equal((await call("/setup", { method: "POST", headers: { "content-type": "application/json" }, body })).status, 403, "tanpa header CSRF ditolak");
    const setup = await call("/setup", { method: "POST", headers: J, body });
    assert.equal(setup.status, 200);
    const owner = cookieOf(setup);
    assert.equal(((await (await call("/me", { headers: { cookie: owner } })).json()) as any).role, "owner");
    assert.equal((await call("/setup", { method: "POST", headers: J, body })).status, 403, "setup hanya sekali");

    const bad = await call("/auth/login", { method: "POST", headers: J, body: JSON.stringify({ email: "owner@usaha.id", password: "salah" }) });
    assert.equal(bad.status, 401);

    const created = await call("/users", {
      method: "POST",
      headers: { ...J, cookie: owner },
      body: JSON.stringify({ name: "Dewi Sales", email: "dewi@usaha.id", role: "sales", phone: "0812-0000-1111", password: "password-dewi" }),
    });
    assert.equal(created.status, 200);
    assert.equal(((await created.json()) as any).phone, "6281200001111");

    const login = await call("/auth/login", { method: "POST", headers: J, body: JSON.stringify({ email: "DEWI@usaha.id", password: "password-dewi" }) });
    assert.equal(login.status, 200);
    const dewi = cookieOf(login);
    assert.equal((await call("/users", { headers: { cookie: dewi } })).status, 403);
    assert.equal((await call("/invoices", { headers: { cookie: dewi } })).status, 403);
    assert.equal((await call("/customers", { headers: { cookie: dewi } })).status, 200);

    await call("/auth/logout", { method: "POST", headers: { ...J, cookie: dewi } });
    assert.equal((await call("/me", { headers: { cookie: dewi } })).status, 401);
  } finally {
    await close();
  }
});

test("dashboard dan kantor bisa dibuka; pesanan baru membuat invoice", async () => {
  const { deps, close } = await makeDeps(failingLlm);
  const app = createApp(deps);
  try {
    const login = await app.request("/api/auth/login", {
      method: "POST",
      headers: J,
      body: JSON.stringify({ email: "sales@demo.qdai", password: TEST_DEMO_PASSWORD }),
    });
    const cookie = cookieOf(login);
    const order = await app.request("/api/orders", {
      method: "POST",
      headers: { ...J, cookie },
      body: JSON.stringify({ customerId: "CUS-DEMO-03", items: [{ sku: "POLO-NVY-L", qty: 20 }], dueDays: 7 }),
    });
    assert.equal(order.status, 200);
    const out = (await order.json()) as any;
    assert.equal(out.order.total, 1_900_000);
    assert.match(out.invoiceId, /^INV-/);

    const dash = (await (await app.request("/api/dashboard", { headers: { cookie } })).json()) as any;
    assert.ok(dash.sales7.omzet >= 1_900_000);
    assert.equal(dash.receivables, null, "sales tidak melihat tagihan");
    const office = (await (await app.request("/api/office", { headers: { cookie } })).json()) as any;
    assert.equal(office.staff.length, 11);
    assert.ok(office.events.some((e: { action: string }) => e.action === "buat_pesanan"));
  } finally {
    await close();
  }
});

test("laporan pagi tetap jadi walau semua model AI gagal", async () => {
  const { deps, close } = await makeDeps(failingLlm);
  try {
    const r = await dailyReport(deps);
    assert.equal(r.usedAi, false);
    assert.match(r.text, /Stok di bawah minimum: .*Kain katun putih/);
    assert.match(r.text, /lewat jatuh tempo: 1 invoice/);
    assert.equal((await latestReport(deps.db, "laporan_pagi"))?.content, r.text);
  } finally {
    await close();
  }
});
