import assert from "node:assert/strict";
import { test } from "node:test";
import { handleStaffMessage } from "../src/agents/staff.ts";
import { createApp } from "../src/app.ts";
import { activeMeeting } from "../src/data/team.ts";
import { authRow } from "../src/data/users.ts";
import { makeDeps, say, scripted, TEST_DEMO_PASSWORD, toolCall } from "./helpers.ts";

type D = Awaited<ReturnType<typeof makeDeps>>["deps"];
const user = async (deps: D, email: string) => (await authRow(deps.db, email))!;

async function office(deps: D) {
  const app = createApp(deps);
  const J = { "content-type": "application/json", "x-requested-with": "qdai" };
  const login = await app.request("/api/auth/login", { method: "POST", headers: J, body: JSON.stringify({ email: "gudang@demo.qdai", password: TEST_DEMO_PASSWORD }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  return (await (await app.request("/api/office", { headers: { cookie } })).json()) as any;
}

test("rapat: yang dipanggil dikabari dan tampil di Kantor sampai rapat diakhiri", async () => {
  const llm = scripted([
    toolCall("mulai_rapat", { divisi: ["purchasing", "ppic"], topik: "Rahasia harga" }),
    say("Sudah dipanggil."),
    toolCall("akhiri_rapat", {}),
    say("Rapat selesai."),
  ]);
  const { deps, close } = await makeDeps(llm);
  try {
    const owner = await user(deps, "owner@demo.qdai");
    const buyer = await user(deps, "purchasing@demo.qdai");
    const ppic = await user(deps, "ppic@demo.qdai");
    await handleStaffMessage(deps, owner, "panggil purchasing dan ppic meeting");
    const o = await office(deps);
    assert.deepEqual([...o.meeting.participants].sort(), [owner.id, buyer.id, ppic.id].sort());
    assert.doesNotMatch(JSON.stringify(o), /Rahasia harga/, "topik tidak tampil di layar kantor");
    assert.deepEqual(deps.wa.devOutbox.map((m) => m.to).sort(), [buyer.phone, ppic.phone].sort());
    await handleStaffMessage(deps, owner, "rapat selesai");
    assert.equal(await activeMeeting(deps.db), undefined);
    assert.equal((await office(deps)).meeting, null);
  } finally {
    await close();
  }
});

test("arahan: sasaran dikirim ke Kantor, nama salah ditolak, staf biasa tidak punya alatnya", async () => {
  const llm = scripted([
    toolCall("arahkan_tim", { nama: ["Tidak Ada"], tugas: "cek rak" }),
    toolCall("arahkan_tim", { divisi: ["inventory"], tugas: "hitung ulang benang", tempat: "gudang" }),
    say("Sudah diteruskan."),
    say("Bukan wewenang saya."),
  ]);
  const { deps, close } = await makeDeps(llm);
  try {
    await handleStaffMessage(deps, await user(deps, "owner@demo.qdai"), "suruh gudang hitung ulang benang");
    assert.match(JSON.stringify(llm.calls[1]!.messages.at(-1)), /tidak ditemukan/);
    const o = await office(deps);
    const e = o.events.find((x: any) => x.action === "arahkan_tim" && x.decision === "dijalankan");
    assert.deepEqual([e.targets, e.place], [[(await user(deps, "gudang@demo.qdai")).id], "gudang"]);
    assert.doesNotMatch(JSON.stringify(o), /hitung ulang benang/);
    await handleStaffMessage(deps, await user(deps, "sales@demo.qdai"), "panggil semua meeting");
    assert.ok(!llm.calls[3]!.tools!.some((t) => /mulai_rapat|arahkan_tim/.test(t.function.name)));
  } finally {
    await close();
  }
});
