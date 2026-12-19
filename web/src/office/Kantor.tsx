import { Maximize2, Minimize2, Pause, Play } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ROLE_LABEL, type Role } from "../../../shared/access.ts";
import { api } from "../lib/api.ts";
import { hourWib, time } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import { H, ROOMS, route, SEATS, seatApproach, SHIRT, SPOTS, W, CORR_BOTTOM, CORR_TOP, type Seat, type Spot } from "./layout.ts";
import "./office.css";

// ---------- Data dari server ----------

interface OfficeEvent {
  id: number;
  at: string;
  role: Role | null;
  actor: string;
  action: string;
  label: string;
  decision: string;
}
interface OfficeData {
  staff: { id: string; name: string; role: Role }[];
  events: OfficeEvent[];
  messages: { id: number; sender: "customer" | "ai" | "staff"; name: string; createdAt: string }[];
  stats: { pending: number; waiting: number; low: number; chats: number };
  ai: boolean;
}

// ---------- Model karakter ----------

type Carry = "doc" | "coffee" | "box" | null;
type Tone = "plain" | "ai" | "red";
interface Step {
  to?: Spot;
  wait?: number;
  bubble?: string;
  tone?: Tone;
  carry?: Carry;
  fx?: () => void;
}

interface Agent {
  key: string;
  name: string;
  role: Role;
  ai: boolean;
  seat: Seat;
  x: number;
  y: number;
  path: { x: number; y: number }[];
  queue: Step[];
  pendingWait: number;
  waitUntil: number;
  nextIdle: number;
  busy: boolean;
  walking: boolean;
  look: { skin: string; hair: string; hijab: string | null };
}

const SKIN = ["#F2CDA8", "#E3B088", "#C98F62", "#A9714A"];
const HAIR = ["#1E1A17", "#2C221B", "#3A2A1F", "#151313"];
const HIJAB = ["#2F3E5C", "#7A3E4D", "#3F5E4A", "#8A7350", "#5A4A6E"];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function lookFor(key: string) {
  const h = hash(key);
  return { skin: SKIN[h % SKIN.length]!, hair: HAIR[(h >> 3) % HAIR.length]!, hijab: (h >> 6) % 10 < 3 ? HIJAB[(h >> 9) % HIJAB.length]! : null };
}

const seatSpot = (s: Seat): Spot => ({ x: s.x, y: s.y, room: s.room });
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;

function buildAgents(staff: OfficeData["staff"]): Agent[] {
  const free = [...SEATS];
  const agents: Agent[] = [];
  const take = (role: Role) => {
    let i = free.findIndex((s) => s.role === role);
    if (i < 0) i = free.findIndex((s) => s.role === null);
    return i < 0 ? undefined : free.splice(i, 1)[0];
  };
  const make = (key: string, name: string, role: Role, ai: boolean, seat: Seat): Agent => ({
    key,
    name,
    role,
    ai,
    seat,
    x: seat.x,
    y: seat.y,
    path: [],
    queue: [],
    pendingWait: 0,
    waitUntil: 0,
    nextIdle: performance.now() + rand(4_000, 30_000),
    busy: false,
    walking: false,
    look: lookFor(key),
  });
  for (const u of staff) {
    const seat = take(u.role);
    if (seat) agents.push(make(u.id, u.name.split(" ")[0]!, u.role, false, seat));
  }
  // Divisi tanpa karyawan manusia dikerjakan agen Queen AI.
  for (const s of [...free]) {
    if (!s.role) continue;
    free.splice(free.indexOf(s), 1);
    agents.push(make(`ai-${s.role}`, `Queen · ${ROLE_LABEL[s.role].split(" ")[0]}`, s.role, true, s));
  }
  return agents;
}

// ---------- Komponen utama ----------

type Bubble = { text: string; tone: Tone; until: number };
type FloatBubble = Bubble & { id: number; x: number; y: number };
type Signal = { id: number; d: string; dur: number };

export function KantorPage() {
  const wrap = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<OfficeData>();
  const [error, setError] = useState<string>();
  const [full, setFull] = useState(false);
  const [paused, setPaused] = useState(false);
  const [feed, setFeed] = useState<{ id: string; at: string; text: string; tone: Tone }[]>([]);
  const now = useNow(15_000);
  const hour = hourWib();
  const light = hour >= 6 && hour < 17 ? "day" : hour >= 17 && hour < 19 ? "dusk" : "night";

  const agentsRef = useRef<Agent[]>([]);
  const nodes = useRef(new Map<string, SVGGElement>());
  const [agentKeys, setAgentKeys] = useState<string[]>([]);
  const [bubbles, setBubbles] = useState<Record<string, Bubble>>({});
  const [carry, setCarry] = useState<Record<string, Carry>>({});
  const [floats, setFloats] = useState<FloatBubble[]>([]);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [fx, setFx] = useState<{ wa: number; printer: number; queen: number; owner: number }>({ wa: 0, printer: 0, queen: 0, owner: 0 });
  const cursor = useRef({ after: 0, afterMsg: 0, first: true });
  const refCbs = useRef(new Map<string, (el: SVGGElement | null) => void>());
  const refFor = (k: string) => {
    let cb = refCbs.current.get(k);
    if (!cb) {
      cb = (el) => {
        if (el) {
          nodes.current.set(k, el);
          const a = agentsRef.current.find((x) => x.key === k);
          if (a) el.setAttribute("transform", `translate(${a.x},${a.y})`);
        } else nodes.current.delete(k);
      };
      refCbs.current.set(k, cb);
    }
    return cb;
  };
  const [, setClock] = useState(0);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  // ----- efek visual -----
  const say = useCallback((a: Agent, text: string, tone: Tone = "plain", ms = 4_500) => {
    setBubbles((b) => ({ ...b, [a.key]: { text: text.length > 38 ? `${text.slice(0, 36)}…` : text, tone, until: Date.now() + ms } }));
  }, []);
  const floatAt = useCallback((x: number, y: number, text: string, tone: Tone = "ai", ms = 4_000) => {
    const id = Math.random();
    setFloats((f) => [...f.slice(-6), { id, x, y, text: text.length > 40 ? `${text.slice(0, 38)}…` : text, tone, until: Date.now() + ms }]);
  }, []);
  const pulse = useCallback((k: "wa" | "printer" | "queen" | "owner", ms = 3_000) => setFx((f) => ({ ...f, [k]: Date.now() + ms })), []);
  const signal = useCallback((to: { x: number; y: number; room: Spot["room"] }) => {
    const pts = [{ x: SPOTS.console.x, y: SPOTS.console.y - 40 }, ...route({ x: SPOTS.console.x, y: SPOTS.console.y - 40 }, to)];
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
    const id = Math.random();
    const d = `M${pts.map((p) => `${p.x - 0},${p.y - 30}`).join(" L")}`;
    setSignals((s) => [...s.slice(-8), { id, d, dur: Math.max(0.6, len / 650) }]);
    setTimeout(() => setSignals((s) => s.filter((x) => x.id !== id)), Math.max(600, (len / 650) * 1000) + 400);
    pulse("queen", 2_000);
  }, [pulse]);

  const plan = useCallback(
    (a: Agent, steps: Step[], urgent = false) => {
      if (urgent) {
        a.queue = [];
        a.path = [];
        a.waitUntil = 0;
      }
      a.busy = true;
      a.queue.push(...steps, { to: seatSpotWithApproach(a) });
    },
    [],
  );

  // ----- mulai: ambil data -----
  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const c = cursor.current;
        const d = await api<OfficeData>(`/office?after=${c.after}&afterMsg=${c.afterMsg}`);
        if (!alive) return;
        setError(undefined);
        if (c.first) {
          agentsRef.current = buildAgents(d.staff);
          setAgentKeys(agentsRef.current.map((a) => a.key));
          setData(d);
          setFeed(d.events.slice(-8).reverse().map(toFeed));
          // putar ulang 3 kejadian terakhir supaya kantor langsung terlihat bekerja
          d.events.slice(-3).forEach((e, i) => setTimeout(() => react(e), 1_200 + i * 2_500));
          c.first = false;
        } else {
          setData((prev) => (prev ? { ...prev, stats: d.stats, ai: d.ai } : d));
          for (const e of d.events) react(e);
          for (const m of d.messages) reactMsg(m);
          if (d.events.length) setFeed((f) => [...d.events.slice().reverse().map(toFeed), ...f].slice(0, 12));
          if (d.messages.length)
            setFeed((f) =>
              [
                ...d.messages
                  .slice()
                  .reverse()
                  .map((m) => ({ id: `m${m.id}`, at: m.createdAt, text: m.sender === "customer" ? `Pesan WhatsApp dari ${m.name}` : m.sender === "ai" ? `Queen AI membalas ${m.name}` : `Admin membalas ${m.name}`, tone: (m.sender === "ai" ? "ai" : "plain") as Tone })),
                ...f,
              ].slice(0, 12),
            );
        }
        if (d.events.length) c.after = Math.max(c.after, ...d.events.map((e) => e.id));
        if (d.messages.length) c.afterMsg = Math.max(c.afterMsg, ...d.messages.map((m) => m.id));
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    }
    poll();
    const id = setInterval(() => document.visibilityState === "visible" && poll(), 4_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ----- reaksi terhadap kejadian nyata -----
  function agentFor(role: Role | null): Agent | undefined {
    const xs = agentsRef.current;
    return (role && xs.find((a) => a.role === role && !a.ai)) ?? (role && xs.find((a) => a.role === role)) ?? undefined;
  }

  function react(e: OfficeEvent) {
    const fromCustomer = e.actor.startsWith("pelanggan");
    const fromSystem = e.actor.startsWith("sistem");
    const rejected = e.decision === "ditolak" || e.decision === "gagal" || e.decision.startsWith("tolak");
    const tone: Tone = rejected ? "red" : "ai";
    const owner = agentFor("owner");

    if (fromSystem) {
      const job = e.actor.split(":")[1];
      pulse("queen", 3_000);
      if (job === "laporan_pagi") {
        pulse("printer", 3_500);
        const m = agentFor("manager") ?? agentFor("finance");
        floatAt(SPOTS.console.x, SPOTS.console.y - 80, "Menyusun laporan pagi");
        if (m) plan(m, [{ to: SPOTS.printer, wait: 2_000, bubble: "Ambil laporan pagi" }, { carry: "doc", to: SPOTS.ownerFront, wait: 3_000, bubble: "Laporan pagi, Bu/Pak" }, { carry: null }]);
        if (owner) setTimeout(() => say(owner, "Terima kasih, saya baca", "plain"), 9_000);
      } else if (job === "cek_stok") {
        const inv = agentFor("inventory");
        if (inv) plan(inv, [{ to: SPOTS.shelfA, wait: 2_500, bubble: "Cek stok minimum" }, { to: SPOTS.shelfB, wait: 2_000 }]);
      } else if (job === "pengingat_tagihan") {
        const f = agentFor("finance");
        pulse("printer", 3_000);
        if (f) plan(f, [{ to: SPOTS.mailbox, wait: 2_500, bubble: "Kirim pengingat tagihan", carry: "doc" }, { carry: null }]);
      } else if (job === "analisis_chat") {
        const s = agentFor("sales");
        floatAt(SPOTS.waScreen.x, SPOTS.waScreen.y - 70, "Analisis chat harian");
        if (s) plan(s, [{ to: SPOTS.waScreen, wait: 3_000, bubble: "Baca analisis chat" }]);
      }
      return;
    }

    if (fromCustomer) {
      pulse("wa", 3_500);
      signal(SPOTS.waScreen);
      floatAt(SPOTS.waScreen.x, SPOTS.waScreen.y - 70, e.label);
      if (e.action === "hubungkan_ke_admin" || e.action === "minta_penawaran") {
        const s = agentFor("sales");
        if (s) plan(s, [{ to: SPOTS.waScreen, wait: 3_500, bubble: e.action === "hubungkan_ke_admin" ? "Saya ambil alih chat ini" : "Siapkan penawaran" }], true);
      }
      return;
    }

    const a = agentFor(e.role) ?? agentsRef.current.find((x) => x.key === e.actor.replace(/^staf:/, ""));
    if (!a) return;
    const label = e.label;
    if (e.decision !== "dijalankan" && e.decision !== "selesai" && !rejected) signal(seatSpot(a.seat));

    if (e.decision.startsWith("menunggu persetujuan") || e.action === "ajukan_pembayaran_supplier") {
      plan(a, [{ to: SPOTS.ownerFront, carry: "doc", bubble: "Mohon persetujuan, Bu/Pak", wait: 3_500, fx: () => pulse("owner", 4_000) }, { carry: null }], true);
      if (owner && owner !== a) setTimeout(() => say(owner, "Saya cek, nanti pakai PIN", "plain"), 5_000);
      return;
    }
    if (rejected) {
      say(a, `${label}: ${e.decision}`, "red");
      return;
    }
    if (/kirim_po|kirim_email|pengingat|kirim_email_draft/.test(e.action) && (e.decision === "dijalankan" || e.decision === "selesai")) {
      pulse("printer", 3_000);
      plan(a, [{ bubble: label, tone: "ai", to: SPOTS.mailbox, carry: "doc", wait: 2_200 }, { carry: null, bubble: "Terkirim", wait: 800 }], true);
      return;
    }
    if (/terima_barang|penyesuaian_stok|cek_stok|stok_menipis|draft_po/.test(e.action)) {
      plan(a, [{ bubble: label, tone, to: pick([SPOTS.shelfA, SPOTS.shelfB, SPOTS.loading]), wait: 3_000, carry: e.action === "terima_barang_po" ? "box" : null }, { carry: null }], true);
      return;
    }
    if (/produksi|perintah_kerja|jadwal_produksi/.test(e.action)) {
      plan(a, [{ bubble: label, tone, to: SPOTS.shelfB, wait: 2_500 }], true);
      return;
    }
    if (/whatsapp|mode_percakapan/.test(e.action)) {
      pulse("wa", 3_000);
      plan(a, [{ bubble: label, tone, to: SPOTS.waScreen, wait: 3_000 }], true);
      return;
    }
    if (/tagihan_lunas|po_dibayar/.test(e.action)) {
      say(a, label, "ai");
      return;
    }
    say(a, label, a.ai ? "ai" : tone);
  }

  function reactMsg(m: OfficeData["messages"][number]) {
    if (m.sender === "customer") {
      pulse("wa", 3_000);
      floatAt(SPOTS.waScreen.x, SPOTS.waScreen.y - 70, `Pesan baru dari ${m.name}`, "plain");
      const s = agentFor("sales");
      if (s && Math.random() < 0.35) say(s, `Ada chat dari ${m.name}`);
    } else if (m.sender === "ai") {
      signal(SPOTS.waScreen);
      setTimeout(() => floatAt(SPOTS.waScreen.x, SPOTS.waScreen.y - 70, `Queen AI membalas ${m.name}`), 900);
    }
  }

  // ----- kegiatan santai: kopi, printer, diskusi, rapat -----
  function idle(a: Agent) {
    const others = agentsRef.current.filter((x) => x !== a);
    const roll = Math.random();
    const steps: Step[] = [];
    if (a.ai) {
      if (roll < 0.55) {
        say(a, pick(AI_LINES[a.role] ?? ["Memantau data"]), "ai", 3_500);
        return;
      }
      steps.push({ to: SPOTS.console, wait: 2_500, bubble: "Sinkron dengan Queen AI", tone: "ai" });
    } else if (roll < 0.3) {
      steps.push({ to: SPOTS.coffee, wait: 3_200, bubble: pick(["Isi kopi dulu", "Teh manis satu", "Ambil air"]) }, { carry: "coffee" });
    } else if (roll < 0.5) {
      steps.push({ to: SPOTS.printer, wait: 2_200, bubble: "Ambil cetakan" }, { carry: "doc" });
    } else if (roll < 0.75 && others.length) {
      const o = pick(others);
      steps.push({ to: { x: o.seat.x + 30, y: o.seat.y + 46, room: o.seat.room }, wait: 4_000, bubble: pick(["Diskusi sebentar", "Minta tanda tangan", "Cek datanya ya", "Sudah dikirim?"]) });
      setTimeout(() => say(o, pick(["Boleh", "Sebentar ya", "Siap", "Saya cek dulu"])), 5_500);
    } else if (roll < 0.9) {
      steps.push({ to: pick(SPOTS.meeting), wait: 7_000, bubble: "Rapat singkat" });
    } else if (["inventory", "purchasing", "ppic"].includes(a.role)) {
      steps.push({ to: pick([SPOTS.shelfA, SPOTS.shelfB]), wait: 3_000, bubble: "Cek rak" });
    } else {
      steps.push({ to: SPOTS.pantryTable, wait: 5_000, bubble: "Istirahat sebentar" });
    }
    plan(a, steps);
    a.busy = false;
    // bawaan dilepas beberapa detik setelah kembali duduk
    a.queue.push({ wait: 6_000 }, { carry: null });
  }

  // ----- putaran animasi -----
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      if (!pausedRef.current) {
        const walkingIdle = agentsRef.current.filter((a) => a.walking && !a.busy).length;
        for (const a of agentsRef.current) tick(a, t, dt, walkingIdle);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function tick(a: Agent, t: number, dt: number, walkingIdle: number) {
    const el = nodes.current.get(a.key);
    if (a.path.length) {
      const p = a.path[0]!;
      const dx = p.x - a.x;
      const dy = p.y - a.y;
      const dist = Math.hypot(dx, dy);
      const step = (a.ai ? 120 : 92) * dt;
      if (dist <= step) {
        a.x = p.x;
        a.y = p.y;
        a.path.shift();
        if (!a.path.length) a.waitUntil = t + a.pendingWait;
      } else {
        a.x += (dx / dist) * step;
        a.y += (dy / dist) * step;
      }
      setWalk(el, a, true);
    } else if (t >= a.waitUntil) {
      const next = a.queue.shift();
      if (next) {
        if (next.bubble) say(a, next.bubble, next.tone ?? (a.ai ? "ai" : "plain"));
        if (next.carry !== undefined) setCarry((c) => ({ ...c, [a.key]: next.carry ?? null }));
        next.fx?.();
        a.pendingWait = next.wait ?? 0;
        if (next.to) {
          a.path = next.to.room === a.seat.room && next.to.x === a.seat.x && next.to.y === a.seat.y ? [...routeToSeat(a)] : route(a, next.to);
        } else a.waitUntil = t + a.pendingWait;
      } else {
        const atSeat = Math.abs(a.x - a.seat.x) < 1 && Math.abs(a.y - a.seat.y) < 1;
        if (!atSeat) a.path = routeToSeat(a);
        else {
          a.busy = false;
          if (t > a.nextIdle && walkingIdle < 3) {
            a.nextIdle = t + rand(a.ai ? 9_000 : 16_000, a.ai ? 22_000 : 42_000);
            idle(a);
          }
        }
      }
      setWalk(el, a, a.path.length > 0);
    }
    if (el) el.setAttribute("transform", `translate(${a.x.toFixed(1)},${a.y.toFixed(1)})`);
  }

  function setWalk(el: SVGGElement | undefined, a: Agent, walking: boolean) {
    const seated = !walking && Math.abs(a.x - a.seat.x) < 1 && Math.abs(a.y - a.seat.y) < 1;
    if (a.walking !== walking || el?.dataset.seated !== String(seated)) {
      a.walking = walking;
      if (el) {
        el.classList.toggle("walk", walking);
        el.classList.toggle("sit", seated);
        el.dataset.seated = String(seated);
      }
    }
  }

  // bersihkan gelembung yang sudah lewat waktunya
  useEffect(() => {
    const id = setInterval(() => {
      const n = Date.now();
      setBubbles((b) => {
        const keys = Object.keys(b).filter((k) => b[k]!.until < n);
        if (!keys.length) return b;
        const c = { ...b };
        for (const k of keys) delete c[k];
        return c;
      });
      setFloats((f) => (f.some((x) => x.until < n) ? f.filter((x) => x.until >= n) : f));
      setClock((c) => c + 1);
    }, 1_000);
    return () => clearInterval(id);
  }, []);

  // layar penuh
  useEffect(() => {
    const on = () => setFull(Boolean(wrap.current) && document.fullscreenElement === wrap.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (wrap.current?.requestFullscreen) wrap.current.requestFullscreen().catch(() => setFull((f) => !f));
    else setFull((f) => !f);
  };

  const agents = agentsRef.current;
  const nowMs = Date.now();
  void refCbs;
  const humans = agents.filter((a) => !a.ai).length;

  return (
    <div className={`office-wrap ${full ? "is-full" : ""}`} ref={wrap}>
      <div className="office-bar">
        <div className="office-title">
          <b>Kantor</b>
          <span>
            {humans} karyawan · {agents.length - humans} agen Queen AI · {time(now)} WIB
          </span>
        </div>
        <div className="office-stats">
          <Stat label="Persetujuan" value={data?.stats.pending} warn={Boolean(data?.stats.pending)} />
          <Stat label="Chat menunggu admin" value={data?.stats.waiting} warn={Boolean(data?.stats.waiting)} />
          <Stat label="Stok menipis" value={data?.stats.low} warn={Boolean(data?.stats.low)} />
          <Stat label="Pelanggan chat 1 jam" value={data?.stats.chats} />
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="office-btn" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Lanjutkan animasi" : "Jeda animasi"} title={paused ? "Lanjutkan" : "Jeda"}>
            {paused ? <Play /> : <Pause />}
          </button>
          <button className="office-btn" onClick={toggleFull} aria-label={full ? "Keluar layar penuh" : "Layar penuh"} title={full ? "Keluar layar penuh" : "Layar penuh"}>
            {full ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      </div>

      <div className="office-stage">
        <div className="office-scroll">
          <svg className={`office ${light} ${paused ? "paused" : ""}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Animasi kantor: karyawan dan agen Queen AI bekerja sesuai aktivitas sistem">
            <Scene light={light} fx={fx} nowMs={nowMs} />
            <Desks />
            <g id="walkers">
              {agentKeys.map((k) => {
                const a = agents.find((x) => x.key === k)!;
                return (
                  <Person
                    key={k}
                    a={a}
                    bubble={bubbles[k]}
                    carry={carry[k] ?? null}
                    nodeRef={refFor(k)}
                  />
                );
              })}
            </g>
            {signals.map((s) => (
              <SignalDot key={s.id} d={s.d} dur={s.dur} />
            ))}
            {floats.map((f) => (
              <g key={f.id} transform={`translate(${f.x},${f.y})`} className="float-bubble">
                <BubbleShape text={f.text} tone={f.tone} />
              </g>
            ))}
            {light === "night" && <rect width={W} height={H} fill="#0B1022" opacity="0.32" pointerEvents="none" />}
            {light === "dusk" && <rect width={W} height={H} fill="#3B2A1A" opacity="0.1" pointerEvents="none" />}
          </svg>
        </div>

        <aside className="office-feed" aria-live="polite">
          <div className="feed-head">Aktivitas langsung</div>
          {error && <div className="feed-item red">{error}</div>}
          {!feed.length && !error && <div className="feed-empty">Belum ada aktivitas. Coba beri perintah ke Queen AI atau jalankan simulasi WhatsApp.</div>}
          {feed.map((f) => (
            <div key={f.id} className={`feed-item ${f.tone}`}>
              <time className="num">{time(f.at)}</time>
              <span>{f.text}</span>
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}

function toFeed(e: OfficeEvent) {
  const who = e.actor.startsWith("sistem") ? "Jadwal" : e.actor.startsWith("pelanggan") ? "Pelanggan WA" : e.role ? ROLE_LABEL[e.role] : "Staf";
  const tone: Tone = e.decision === "ditolak" || e.decision === "gagal" ? "red" : e.actor.startsWith("staf") ? "plain" : "ai";
  return { id: `e${e.id}`, at: e.at, text: `${who}: ${e.label}${e.decision.startsWith("menunggu") ? " (menunggu)" : ""}`, tone };
}

function seatSpotWithApproach(a: Agent): Spot {
  return seatSpot(a.seat);
}

function routeToSeat(a: Agent) {
  const appr = seatApproach(a.seat);
  const pts = route(a, appr);
  pts.push({ x: a.seat.x, y: a.seat.y });
  return pts;
}

const AI_LINES: Partial<Record<Role, string[]>> = {
  owner: ["Merangkum kinerja hari ini"],
  manager: ["Menyusun ringkasan divisi", "Memantau target mingguan"],
  purchasing: ["Membandingkan harga supplier", "Memantau stok minimum"],
  ppic: ["Menyusun jadwal produksi", "Menghitung kebutuhan bahan"],
  inventory: ["Mencocokkan stok gudang", "Memantau barang masuk"],
  sales: ["Membalas chat pelanggan", "Menindaklanjuti lead"],
  marketing: ["Menganalisis minat pelanggan", "Menyiapkan materi promo"],
  digital_marketing: ["Membaca tren chat", "Menyiapkan konten"],
  finance: ["Memeriksa piutang", "Mencocokkan pembayaran"],
  hr: ["Merapikan data karyawan", "Menyiapkan jadwal shift"],
};

function Stat({ label, value, warn }: { label: string; value?: number; warn?: boolean }) {
  return (
    <div className={`office-stat ${warn ? "warn" : ""}`}>
      <b className="num">{value ?? "-"}</b>
      <span>{label}</span>
    </div>
  );
}

// ---------- Gambar: orang ----------

const Person = memo(function Person({ a, bubble, carry, nodeRef }: { a: Agent; bubble?: Bubble; carry: Carry; nodeRef: (el: SVGGElement | null) => void }) {
  const shirt = a.ai ? "#C9A24D" : SHIRT[a.role];
  return (
    <g ref={nodeRef} className={`agent ${a.ai ? "ai" : ""}`}>
      <ellipse className="shadow" cx="0" cy="1" rx="12" ry="4" />
      <g className="legs">
        <rect className="leg-l" x="-6" y="-13" width="5" height="13" rx="2.4" fill={a.ai ? "#8C6F2E" : "#2B2B31"} />
        <rect className="leg-r" x="1" y="-13" width="5" height="13" rx="2.4" fill={a.ai ? "#8C6F2E" : "#2B2B31"} />
      </g>
      <g className="upper">
        <rect className="arm arm-l" x="-13" y="-29" width="5" height="14" rx="2.5" fill={shirt} />
        <rect className="arm arm-r" x="8" y="-29" width="5" height="14" rx="2.5" fill={shirt} />
        <rect x="-9" y="-31" width="18" height="20" rx="7" fill={shirt} />
        {a.role === "owner" && !a.ai && <path d="M0 -30 l2 5 -2 7 -2 -7z" fill="#C9A24D" />}
        {a.ai ? (
          <>
            <circle cx="0" cy="-39" r="8.5" fill="#F4F1EA" />
            <rect x="-6.5" y="-42" width="13" height="5" rx="2.5" fill="#18181B" />
            <circle className="visor" cx="-2.5" cy="-39.5" r="1.1" fill="#C9A24D" />
            <circle className="visor" cx="2.5" cy="-39.5" r="1.1" fill="#C9A24D" />
            <circle className="hair-back" cx="0" cy="-39" r="8.6" fill="#E9E4D8" />
            <path d="M-5.5 -47.5 -4.5 -52 -1.8 -49.4 0 -53 1.8 -49.4 4.5 -52 5.5 -47.5Z" fill="#C9A24D" />
          </>
        ) : a.look.hijab ? (
          <>
            <path d="M-10.5 -39 A10.5 10.5 0 0 1 10.5 -39 L10 -27 Q0 -23 -10 -27Z" fill={a.look.hijab} />
            <circle cx="0" cy="-38.5" r="6.8" fill={a.look.skin} />
            <circle className="hair-back" cx="0" cy="-39" r="10.5" fill={a.look.hijab} />
          </>
        ) : (
          <>
            <circle cx="0" cy="-39" r="8.2" fill={a.look.skin} />
            <path d="M-8.6 -39.5 A8.6 8.6 0 0 1 8.6 -39.5 C6 -43 -4 -44 -8.6 -39.5Z" fill={a.look.hair} />
            <circle className="hair-back" cx="0" cy="-39.5" r="8.8" fill={a.look.hair} />
          </>
        )}
        {carry === "doc" && (
          <g transform="translate(11,-20)">
            <rect x="-1" y="-6" width="10" height="13" rx="1.5" fill="#fff" stroke="#BDB8AE" />
            <path d="M1.5 -2.5h5M1.5 0.5h5M1.5 3.5h3" stroke="#BDB8AE" strokeWidth="1" />
          </g>
        )}
        {carry === "coffee" && (
          <g transform="translate(12,-18)">
            <rect x="-3" y="-5" width="7" height="8" rx="1.5" fill="#F4F1EA" stroke="#9A8F80" />
            <rect x="-3" y="-5" width="7" height="2.4" fill="#6B4A32" />
          </g>
        )}
        {carry === "box" && <rect x="-11" y="-27" width="22" height="15" rx="2" fill="#C8A273" stroke="#9C7C52" />}
      </g>
      <text className="name" y="16" textAnchor="middle">
        {a.name}
      </text>
      {bubble && (
        <g transform="translate(0,-58)" className="bubble-in">
          <BubbleShape text={bubble.text} tone={bubble.tone} />
        </g>
      )}
    </g>
  );
});

function BubbleShape({ text, tone }: { text: string; tone: Tone }) {
  const w = Math.min(280, text.length * 6.3 + 22);
  const fill = tone === "ai" ? "#18181B" : tone === "red" ? "#FDEEEC" : "#FFFFFF";
  const stroke = tone === "ai" ? "#C9A24D" : tone === "red" ? "#F0B8B0" : "#D9D5CC";
  const color = tone === "ai" ? "#F4F1EA" : tone === "red" ? "#B42318" : "#18181B";
  return (
    <g>
      <rect x={-w / 2} y={-24} width={w} height={24} rx={9} fill={fill} stroke={stroke} />
      <path d="M-5 -0.5 0 6 5 -0.5Z" fill={fill} stroke={stroke} />
      <rect x={-6} y={-2} width={12} height={2.5} fill={fill} />
      <text x={0} y={-8} textAnchor="middle" className="bubble-text" fill={color}>
        {text}
      </text>
    </g>
  );
}

function SignalDot({ d, dur }: { d: string; dur: number }) {
  const ref = useRef<SVGAnimateMotionElement>(null);
  useEffect(() => {
    ref.current?.beginElement();
  }, []);
  return (
    <g className="signal">
      <circle r="11" fill="#C9A24D" opacity="0.25" />
      <circle r="5" fill="#C9A24D" />
      <animateMotion ref={ref} dur={`${dur}s`} path={d} begin="indefinite" fill="freeze" />
    </g>
  );
}

// ---------- Gambar: ruangan & perabot ----------

const Desks = memo(function Desks() {
  return (
    <g className="desks">
      {SEATS.map((s) => {
        const w = s.big ? 130 : 86;
        return (
          <g key={s.id}>
            <circle cx={s.x} cy={s.y - 6} r={12} fill="#3A3A40" />
            <rect x={s.x - w / 2} y={s.y - 48} width={w} height={28} rx={4} fill="#FFFFFF" stroke="#D3CEC4" />
            <rect x={s.x - w / 2} y={s.y - 20} width={w} height={6} rx={2} fill="#DEDAD0" />
            {/* layar menghadap orang yang duduk */}
            <rect x={s.x - 2} y={s.y - 66} width={32} height={21} rx={2.5} fill="#2C2C32" />
            <rect className="screen" x={s.x} y={s.y - 64} width={28} height={16} rx={1.5} fill="#DCE7F7" />
            <path className="screen-lines" d={`M${s.x + 4} ${s.y - 60}h16M${s.x + 4} ${s.y - 56}h20M${s.x + 4} ${s.y - 52}h12`} stroke="#8FA9CF" strokeWidth="1.4" />
            <rect x={s.x + 11} y={s.y - 45} width={6} height={4} fill="#3A3A40" />
            <rect x={s.x - 22} y={s.y - 38} width={20} height={6} rx={1.5} fill="#E8E5DE" stroke="#CFCAC0" />
            {s.big && (
              <>
                <rect x={s.x - 58} y={s.y - 42} width={16} height={11} rx={1.5} fill="#F4F1EA" stroke="#CFCAC0" />
                <circle cx={s.x + 50} cy={s.y - 34} r={5} fill="#C9A24D" opacity="0.8" />
              </>
            )}
          </g>
        );
      })}
    </g>
  );
});

function Plant({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x},${y}) scale(${s})`}>
      <ellipse cx="0" cy="12" rx="14" ry="4" fill="rgba(0,0,0,.12)" />
      <rect x="-10" y="-2" width="20" height="14" rx="3" fill="#B9A58A" />
      <circle cx="-7" cy="-8" r="9" fill="#5E7B4F" />
      <circle cx="7" cy="-10" r="9" fill="#6E8E5C" />
      <circle cx="0" cy="-18" r="9" fill="#58744A" />
    </g>
  );
}

function Scene({ light, fx, nowMs }: { light: string; fx: { wa: number; printer: number; queen: number; owner: number }; nowMs: number }) {
  const sky = light === "day" ? "#BFD7EA" : light === "dusk" ? "#E7B98A" : "#1C2440";
  return (
    <g>
      {/* lantai & koridor */}
      <rect x="0" y="0" width={W} height={H} fill="#C9C4BA" />
      <rect x="20" y={CORR_TOP} width={W - 40} height={CORR_BOTTOM - CORR_TOP} fill="#F2EFE8" />
      <path d={`M40 ${(CORR_TOP + CORR_BOTTOM) / 2} H${W - 40}`} stroke="#E4DFD5" strokeWidth="2" strokeDasharray="14 18" />
      {ROOMS.map((r) => (
        <g key={r.id}>
          <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={r.floor} />
          {r.id === "owner" && <FloorBoards r={r} />}
          {r.id === "rapat" && <rect x={r.x + 8} y={r.y + 8} width={r.w - 16} height={r.h - 16} fill="none" stroke="#BFD0D8" strokeWidth="3" strokeDasharray="2 0" opacity="0.7" />}
        </g>
      ))}

      {/* jendela di dinding luar atas */}
      {Array.from({ length: 14 }, (_, i) => (
        <rect key={i} x={50 + i * 110} y={14} width={70} height={12} rx={2} fill={sky} stroke="#2B2B30" strokeWidth="2" />
      ))}

      {/* dinding */}
      <g stroke="#2B2B30" strokeWidth="8" strokeLinecap="square" fill="none">
        <rect x="20" y="20" width={W - 40} height={H - 40} />
        {ROOMS.filter((r) => r.side === "top" && r.x > 20).map((r) => (
          <path key={r.id} d={`M${r.x} 20 V${CORR_TOP}`} stroke={r.id === "finance" ? "#8FB3C4" : undefined} strokeWidth={r.id === "finance" ? 5 : 8} />
        ))}
        {ROOMS.filter((r) => r.side === "bottom" && r.x > 20).map((r) => (
          <path key={r.id} d={`M${r.x} ${CORR_BOTTOM} V${H - 20}`} />
        ))}
        {/* dinding koridor dengan bukaan pintu */}
        {ROOMS.map((r) => {
          const y = r.side === "top" ? CORR_TOP : CORR_BOTTOM;
          const glass = r.id === "rapat";
          return (
            <g key={r.id} stroke={glass ? "#8FB3C4" : undefined} strokeWidth={glass ? 5 : 8}>
              <path d={`M${r.x} ${y} H${r.door - 36}`} />
              <path d={`M${r.door + 36} ${y} H${r.x + r.w}`} />
            </g>
          );
        })}
      </g>
      {/* daun pintu */}
      {ROOMS.map((r) => {
        const y = r.side === "top" ? CORR_TOP : CORR_BOTTOM;
        const dir = r.side === "top" ? -1 : 1;
        return <path key={r.id} d={`M${r.door - 36} ${y} A72 72 0 0 ${r.side === "top" ? 1 : 0} ${r.door + 36} ${y + dir * 0.01}`} fill="none" stroke="#B5AFA4" strokeWidth="1.5" strokeDasharray="3 4" />;
      })}

      {/* papan nama ruangan */}
      {ROOMS.map((r) => (
        <g key={r.id} transform={`translate(${r.x + 18},${r.side === "top" ? r.y + 22 : r.y + r.h - 30})`}>
          <rect x="0" y="0" width={r.name.length * 7.1 + 18} height="22" rx="6" fill={r.id === "queen" ? "#2A2A2F" : "rgba(255,255,255,.82)"} stroke={r.id === "queen" ? "#C9A24D" : "#D9D5CC"} />
          <text x="9" y="15" className="room-label" fill={r.id === "queen" ? "#E8D3A0" : "#3A3A40"}>
            {r.name}
          </text>
        </g>
      ))}

      {/* Ruang owner */}
      <g>
        <rect x="40" y="300" width="110" height="70" rx="14" fill="#5B4636" />
        <rect x="48" y="306" width="94" height="40" rx="10" fill="#6E5644" />
        <rect x="210" y="330" width="60" height="34" rx="6" fill="#F4F1EA" stroke="#D3CEC4" />
        <rect x="290" y="60" width="70" height="26" rx="3" fill="#D9CDB8" stroke="#BFB29B" />
        <Plant x={350} y={380} s={1.1} />
        <Plant x={355} y={130} />
        {fx.owner > nowMs && <circle cx="170" cy="150" r="70" fill="#C9A24D" opacity="0.12" className="pulse-soft" />}
      </g>

      {/* Ruang rapat */}
      <g>
        <rect x="440" y="180" width="200" height="90" rx="45" fill="#FFFFFF" stroke="#CFD8DC" strokeWidth="2" />
        {[470, 540, 610].map((x) => (
          <g key={x}>
            <circle cx={x} cy="160" r="11" fill="#47474F" />
            <circle cx={x} cy="292" r="11" fill="#47474F" />
          </g>
        ))}
        <rect x="690" y="80" width="10" height="160" rx="3" fill="#2B2B30" />
        <rect x="693" y="84" width="4" height="152" fill="#4D6E8F" opacity="0.7" />
        <Plant x={720} y={380} />
      </g>

      {/* Finance & HR: lemari arsip */}
      <g>
        <rect x="1030" y="200" width="36" height="60" rx="3" fill="#BDB6A8" />
        <path d="M1034 218h28M1034 238h28" stroke="#9E978A" />
        <Plant x={790} y={380} />
      </g>

      {/* Pantry */}
      <g>
        <rect x="1100" y="40" width="220" height="44" rx="4" fill="#FFFFFF" stroke="#D3CEC4" />
        <rect x="1130" y="46" width="34" height="30" rx="4" fill="#2C2C32" />
        <circle cx="1147" cy="60" r="5" fill="#C9A24D" />
        <rect x="1290" y="36" width="34" height="56" rx="5" fill="#E9E6E0" stroke="#C9C4BA" />
        <rect x="1190" y="54" width="40" height="16" rx="3" fill="#C8D9E0" />
        <circle cx="1250" cy="290" r="34" fill="#FFFFFF" stroke="#D3CEC4" />
        {[0, 1, 2].map((i) => (
          <circle key={i} cx={1250 + Math.cos(i * 2.1 + 0.5) * 50} cy={290 + Math.sin(i * 2.1 + 0.5) * 50} r="10" fill="#8A7350" />
        ))}
        <Plant x={1110} y={380} />
      </g>

      {/* Printer & surat */}
      <g>
        <g className={fx.printer > nowMs ? "printing" : ""}>
          <rect x="1385" y="66" width="72" height="44" rx="6" fill="#E9E6E0" stroke="#BDB6A8" />
          <rect x="1395" y="76" width="52" height="8" rx="2" fill="#2C2C32" />
          <rect className="paper" x="1402" y="96" width="38" height="26" rx="1.5" fill="#FFFFFF" stroke="#CFCAC0" />
          <circle cx="1448" cy="72" r="2.5" fill={fx.printer > nowMs ? "#3FB37F" : "#9E978A"} />
        </g>
        <rect x="1500" y="190" width="56" height="44" rx="4" fill="#B4532A" />
        <rect x="1508" y="200" width="40" height="6" rx="3" fill="#2B2B30" />
        <text x="1528" y="226" textAnchor="middle" className="tiny-label" fill="#fff">
          SURAT
        </text>
        <rect x="1360" y="300" width="40" height="80" rx="3" fill="#BDB6A8" />
        <Plant x={1550} y={385} />
      </g>

      {/* Ruang Queen AI */}
      <g className={`queen-room ${fx.queen > nowMs ? "busy" : ""}`}>
        <defs>
          <radialGradient id="qglow">
            <stop offset="0%" stopColor="#C9A24D" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#C9A24D" stopOpacity="0" />
          </radialGradient>
        </defs>
        {Array.from({ length: 6 }, (_, i) => (
          <path key={i} d={`M440 ${560 + i * 50} H800`} stroke="#25252B" strokeWidth="1" />
        ))}
        <circle cx="620" cy="730" r="120" fill="url(#qglow)" className="qhalo" />
        <circle cx="620" cy="730" r="62" fill="#111113" stroke="#C9A24D" strokeWidth="3" />
        <circle cx="620" cy="730" r="78" fill="none" stroke="#C9A24D" strokeOpacity="0.35" strokeWidth="1.5" strokeDasharray="6 10" className="qring" />
        <path d="M596 742 593 712l13 11 14-20 14 20 13-11-3 30Z" fill="none" stroke="#C9A24D" strokeWidth="3.4" strokeLinejoin="round" />
        <path d="M597 752h46" stroke="#C9A24D" strokeWidth="3.4" strokeLinecap="round" />
        {[470, 770].map((x) => (
          <g key={x}>
            <rect x={x - 26} y="620" width="52" height="100" rx="5" fill="#222228" stroke="#3A3A40" />
            {[0, 1, 2, 3, 4].map((j) => (
              <rect key={j} className="server-led" x={x - 16} y={634 + j * 17} width="32" height="4" rx="2" fill={j % 2 ? "#C9A24D" : "#5BC08A"} opacity="0.7" style={{ animationDelay: `${(j * 0.37 + (x > 600 ? 0.2 : 0)).toFixed(2)}s` }} />
            ))}
          </g>
        ))}
        <text x="620" y="836" textAnchor="middle" className="room-sub">
          Menjalankan perintah, chat WhatsApp, email, dan laporan
        </text>
      </g>

      {/* Sales: layar WhatsApp */}
      <g className={fx.wa > nowMs ? "wa-ring" : ""}>
        <rect x="1168" y="640" width="22" height="150" rx="4" fill="#2C2C32" />
        <rect className="wa-screen" x="1171" y="646" width="16" height="138" rx="2" fill="#2E7D5B" />
        <circle cx="1179" cy="664" r="4.5" fill="#fff" />
        <Plant x={850} y={540} s={0.9} />
      </g>

      {/* Gudang */}
      <g>
        {[580, 670, 760].map((y) => (
          <g key={y}>
            <rect x="1240" y={y - 26} width="300" height="22" rx="3" fill="#8E8778" />
            {Array.from({ length: 9 }, (_, i) => (
              <rect key={i} x={1246 + i * 33} y={y - 40} width="26" height="20" rx="2" fill={i % 3 === 0 ? "#C8A273" : i % 3 === 1 ? "#B99366" : "#D4B285"} stroke="#9C7C52" strokeWidth="1" />
            ))}
          </g>
        ))}
        <rect x="1490" y="800" width="70" height="56" rx="4" fill="#B08A5A" opacity="0.6" />
        <path d="M1490 828h70M1525 800v56" stroke="#8C6B40" />
      </g>

      {/* Purchasing & PPIC */}
      <g>
        <rect x="380" y="560" width="26" height="90" rx="3" fill="#BDB6A8" />
        <Plant x={395} y={850} />
        <rect x="200" y="700" width="60" height="24" rx="4" fill="#E6E1D6" stroke="#CFCAC0" />
      </g>

      {/* lampu meja malam hari */}
      {light !== "day" &&
        SEATS.map((s) => <circle key={s.id} cx={s.x + 10} cy={s.y - 50} r="62" fill="#FFD9A0" opacity={light === "night" ? 0.16 : 0.08} />)}
    </g>
  );
}

function FloorBoards({ r }: { r: { x: number; y: number; w: number; h: number } }) {
  return (
    <g stroke="#DCD0BC" strokeWidth="1">
      {Array.from({ length: Math.floor(r.h / 26) }, (_, i) => (
        <path key={i} d={`M${r.x} ${r.y + i * 26} H${r.x + r.w}`} />
      ))}
    </g>
  );
}

export default KantorPage;
