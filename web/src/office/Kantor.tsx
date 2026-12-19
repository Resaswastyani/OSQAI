import { Maximize2, Minimize2, Pause, Play, ScanEye } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ROLE_LABEL, type Role } from "../../../shared/access.ts";
import { api } from "../lib/api.ts";
import { hourWib, time } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import {
  exitOf,
  faceAngle,
  MEETING,
  PANTRY_SEATS,
  planPath,
  SEATS,
  seatSpot,
  SHIRT,
  SPOTS,
  toWorld,
  visitSpot,
  type Pos,
  type Seat,
  type Spot,
} from "./layout.ts";
import type { FxKind, LightMode, OfficeEngine } from "./three/engine.ts";
import type { Carry, HairStyle, Look, Person } from "./three/person.ts";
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
  fullName: string;
  role: Role;
  ai: boolean;
  seat: Seat;
  home: Spot;
  x: number;
  y: number;
  heading: number;
  path: Pos[];
  dest: Spot | null;
  at: Spot | null;
  queue: Step[];
  pendingWait: number;
  waitUntil: number;
  holdUntil: number;
  nextIdle: number;
  busy: boolean;
  seated: boolean;
  carry: Carry;
  status: string;
  look: Look;
  person?: Person;
}

const SKIN = ["#F1CBA5", "#E2AE86", "#C68C60", "#A26E48", "#8A5A3C"];
const HAIR = ["#1E1A17", "#2C221B", "#3A2A1F", "#151313", "#4A3426"];
const HIJAB = ["#2F3E5C", "#7A3E4D", "#3F5E4A", "#8A7350", "#5A4A6E", "#B9A88E"];
const PANTS = ["#2B2B31", "#3A3F4B", "#4A4237", "#2F3540", "#5B5346"];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function lookFor(key: string, role: Role, ai: boolean): Look {
  const h = hash(key);
  const slim = (h >>> 4) % 2 === 0;
  const style: HairStyle = slim ? (["hijab", "long", "bun", "hijab", "long"] as const)[(h >>> 6) % 5]! : "short";
  return {
    skin: SKIN[h % SKIN.length]!,
    hair: style === "hijab" ? HIJAB[(h >>> 9) % HIJAB.length]! : HAIR[(h >>> 3) % HAIR.length]!,
    style,
    shirt: SHIRT[role],
    pants: role === "owner" ? "#2B2D33" : PANTS[(h >>> 12) % PANTS.length]!,
    shoes: (h >>> 14) % 3 === 0 ? "#3B2A20" : "#1C1C1F",
    ai,
    blazer: role === "owner",
    build: slim ? 0.95 + ((h >>> 10) % 5) * 0.01 : 0.99 + ((h >>> 10) % 5) * 0.012,
    slim,
  };
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;
/** Titik berdiri dengan sedikit geser supaya dua orang tidak menumpuk. */
const near = (s: Spot, dx = 18): Spot => ({ ...s, x: s.x + rand(-dx, dx) });

function buildAgents(staff: OfficeData["staff"]): Agent[] {
  const free = [...SEATS];
  const agents: Agent[] = [];
  const take = (role: Role) => {
    let i = free.findIndex((s) => s.role === role);
    if (i < 0) i = free.findIndex((s) => s.role === null);
    return i < 0 ? undefined : free.splice(i, 1)[0];
  };
  const make = (key: string, name: string, fullName: string, role: Role, ai: boolean, seat: Seat): Agent => {
    const home = seatSpot(seat);
    return {
      key,
      name,
      fullName,
      role,
      ai,
      seat,
      home,
      x: seat.x,
      y: seat.y,
      heading: faceAngle(seat.face),
      path: [],
      dest: null,
      at: home,
      queue: [],
      pendingWait: 0,
      waitUntil: 0,
      holdUntil: 0,
      nextIdle: performance.now() + rand(2_500, 24_000),
      busy: false,
      seated: true,
      carry: null,
      status: "Bekerja di meja",
      look: lookFor(key, role, ai),
    };
  };
  for (const u of staff) {
    const seat = take(u.role);
    if (seat) agents.push(make(u.id, u.name.split(" ")[0]!, u.name, u.role, false, seat));
  }
  // Divisi tanpa karyawan manusia dikerjakan agen Queen AI.
  for (const s of [...free]) {
    if (!s.role) continue;
    free.splice(free.indexOf(s), 1);
    const label = ROLE_LABEL[s.role];
    agents.push(make(`ai-${s.role}`, `Queen · ${label.split(" ")[0]}`, `Agen Queen AI · ${label}`, s.role, true, s));
  }
  return agents;
}

// ---------- Komponen utama ----------

type Bubble = { text: string; tone: Tone; until: number };
type FloatBubble = Bubble & { id: number; x: number; y: number };

export function KantorPage() {
  const wrap = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<OfficeEngine | null>(null);
  const [engineReady, setEngineReady] = useState(false);
  const [glError, setGlError] = useState<string>();
  const [data, setData] = useState<OfficeData>();
  const [error, setError] = useState<string>();
  const [full, setFull] = useState(false);
  const [paused, setPaused] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [feed, setFeed] = useState<{ id: string; at: string; text: string; tone: Tone }[]>([]);
  const now = useNow(15_000);
  const hour = hourWib();
  // ?cahaya=siang|sore|malam untuk presentasi; bawaan mengikuti jam WIB
  const forced = ({ siang: "day", sore: "dusk", malam: "night" } as const)[new URLSearchParams(location.search).get("cahaya") ?? ""];
  const light: LightMode = forced ?? (hour >= 6 && hour < 17 ? "day" : hour >= 17 && hour < 19 ? "dusk" : "night");

  const agentsRef = useRef<Agent[]>([]);
  const [agentKeys, setAgentKeys] = useState<string[]>([]);
  const [bubbles, setBubbles] = useState<Record<string, Bubble>>({});
  const [floats, setFloats] = useState<FloatBubble[]>([]);
  const tagEls = useRef(new Map<string, HTMLDivElement>());
  const floatEls = useRef(new Map<number, HTMLDivElement>());
  const floatsRef = useRef<FloatBubble[]>([]);
  floatsRef.current = floats;
  const cursor = useRef({ after: 0, afterMsg: 0, first: true });
  const [, setClock] = useState(0);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  // ----- efek visual -----
  const say = useCallback((a: Agent, text: string, tone: Tone = "plain", ms = 4_500) => {
    setBubbles((b) => ({ ...b, [a.key]: { text: text.length > 42 ? `${text.slice(0, 40)}…` : text, tone, until: Date.now() + ms } }));
  }, []);
  const floatAt = useCallback((x: number, y: number, text: string, tone: Tone = "ai", ms = 4_000) => {
    const id = Math.random();
    setFloats((f) => [...f.slice(-5), { id, x, y, text: text.length > 44 ? `${text.slice(0, 42)}…` : text, tone, until: Date.now() + ms }]);
  }, []);
  const pulse = useCallback((k: FxKind, ms = 3_000) => engineRef.current?.pulse(k, ms), []);
  const signal = useCallback(
    (to: Spot) => {
      const from = { x: SPOTS.console.x, y: SPOTS.console.y };
      engineRef.current?.signal([from, ...planPath(from, [], { ...to, sit: false, via: undefined, approach: undefined })]);
      pulse("queen", 2_000);
    },
    [pulse],
  );

  const plan = useCallback((a: Agent, steps: Step[], urgent = false) => {
    if (urgent) {
      a.queue = [];
      a.waitUntil = 0;
    }
    a.busy = true;
    a.queue.push(...steps, { to: a.home });
  }, []);

  // ----- mesin 3D -----
  const attachPeople = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    for (const a of agentsRef.current) {
      if (a.person) continue;
      a.person = eng.addPerson(a.key, a.look);
      const w = toWorld(a.x, a.y);
      a.person.place(w.x, w.z);
      a.person.heading = a.person.targetHeading = a.heading;
      a.person.seated = a.seated;
      a.person.typing = true;
    }
  }, []);

  useEffect(() => {
    const host = stageRef.current;
    if (!host) return;
    let eng: OfficeEngine | null = null;
    let cancelled = false;
    import("./three/engine.ts")
      .then(({ OfficeEngine }) => {
        if (cancelled) return;
        try {
          eng = new OfficeEngine(host);
        } catch (e) {
          setGlError("Perangkat atau browser ini belum mendukung tampilan 3D (WebGL).");
          console.error(e);
          return;
        }
        engineRef.current = eng;
        eng.onFrame = (dt, t) => {
          const walking = agentsRef.current.filter((a) => a.path.length && !a.busy).length;
          for (const a of agentsRef.current) tick(a, t, dt, walking);
        };
        eng.onAfterRender = placeOverlays;
        eng.onPick = (key) => {
          setFocus(key);
          eng?.focus(key);
        };
        attachPeople();
        setEngineReady(true);
      })
      .catch((e) => setGlError(`Tampilan 3D gagal dimuat: ${(e as Error).message}`));
    return () => {
      cancelled = true;
      eng?.dispose();
      engineRef.current = null;
      for (const a of agentsRef.current) a.person = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setLight(light);
  }, [light, engineReady]);
  useEffect(() => {
    if (engineRef.current) engineRef.current.paused = paused;
  }, [paused, engineReady]);

  // ----- ambil data -----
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
          attachPeople();
          setAgentKeys(agentsRef.current.map((a) => a.key));
          setData(d);
          setFeed(d.events.slice(-8).reverse().map(toFeed));
          // putar ulang 3 kejadian terakhir supaya kantor langsung terlihat bekerja
          d.events.slice(-3).forEach((e, i) => setTimeout(() => react(e), 1_500 + i * 2_500));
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
                  .map((m) => ({
                    id: `m${m.id}`,
                    at: m.createdAt,
                    text: m.sender === "customer" ? `Pesan WhatsApp dari ${m.name}` : m.sender === "ai" ? `Queen AI membalas ${m.name}` : `Admin membalas ${m.name}`,
                    tone: (m.sender === "ai" ? "ai" : "plain") as Tone,
                  })),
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
        floatAt(SPOTS.console.x, SPOTS.console.y, "Menyusun laporan pagi");
        if (m) plan(m, [{ to: near(SPOTS.printer), wait: 2_000, bubble: "Ambil laporan pagi" }, { carry: "doc", to: SPOTS.ownerFront, wait: 3_000, bubble: "Laporan pagi, Bu/Pak" }, { carry: null }]);
        if (owner) setTimeout(() => say(owner, "Terima kasih, saya baca"), 9_000);
      } else if (job === "cek_stok") {
        const inv = agentFor("inventory");
        if (inv) plan(inv, [{ to: SPOTS.shelfA, wait: 2_500, bubble: "Cek stok minimum" }, { to: SPOTS.shelfB, wait: 2_000 }]);
      } else if (job === "pengingat_tagihan") {
        const f = agentFor("finance");
        pulse("printer", 3_000);
        if (f) plan(f, [{ to: SPOTS.mailbox, wait: 2_500, bubble: "Kirim pengingat tagihan", carry: "doc" }, { carry: null }]);
      } else if (job === "analisis_chat") {
        const s = agentFor("sales");
        floatAt(SPOTS.waScreen.x, SPOTS.waScreen.y, "Analisis chat harian");
        if (s) plan(s, [{ to: SPOTS.waScreen, wait: 3_000, bubble: "Baca analisis chat" }]);
      }
      return;
    }

    if (fromCustomer) {
      pulse("wa", 3_500);
      signal(SPOTS.waScreen);
      floatAt(SPOTS.waScreen.x + 36, SPOTS.waScreen.y, e.label);
      if (e.action === "hubungkan_ke_admin" || e.action === "minta_penawaran") {
        const s = agentFor("sales");
        if (s) plan(s, [{ to: SPOTS.waScreen, wait: 3_500, bubble: e.action === "hubungkan_ke_admin" ? "Saya ambil alih chat ini" : "Siapkan penawaran" }], true);
      }
      return;
    }

    const a = agentFor(e.role) ?? agentsRef.current.find((x) => x.key === e.actor.replace(/^staf:/, ""));
    if (!a) return;
    const label = e.label;
    if (e.decision !== "dijalankan" && e.decision !== "selesai" && !rejected) signal(a.home);

    if (e.decision.startsWith("menunggu persetujuan") || e.action === "ajukan_pembayaran_supplier") {
      plan(a, [{ to: near(SPOTS.ownerFront, 24), carry: "doc", bubble: "Mohon persetujuan, Bu/Pak", wait: 3_500, fx: () => pulse("owner", 4_000) }, { carry: null }], true);
      if (owner && owner !== a) setTimeout(() => say(owner, "Saya cek, nanti pakai PIN"), 5_000);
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
      floatAt(SPOTS.waScreen.x + 36, SPOTS.waScreen.y, `Pesan baru dari ${m.name}`, "plain");
      const s = agentFor("sales");
      if (s && Math.random() < 0.35) say(s, `Ada chat dari ${m.name}`);
    } else if (m.sender === "ai") {
      signal(SPOTS.waScreen);
      setTimeout(() => floatAt(SPOTS.waScreen.x + 36, SPOTS.waScreen.y, `Queen AI membalas ${m.name}`), 900);
    }
  }

  // ----- kegiatan sehari-hari: kopi, printer, diskusi, rapat, istirahat -----
  function freeOf(spots: Spot[]) {
    const used = new Set<Spot | null>();
    for (const x of agentsRef.current) {
      used.add(x.dest);
      used.add(x.at);
      for (const q of x.queue) if (q.to) used.add(q.to);
    }
    return spots.filter((s) => !used.has(s));
  }

  function idle(a: Agent) {
    const others = agentsRef.current.filter((x) => x !== a);
    const roll = Math.random();
    const steps: Step[] = [];
    if (a.ai) {
      if (roll < 0.55) {
        say(a, pick(AI_LINES[a.role] ?? ["Memantau data"]), "ai", 3_500);
        return;
      }
      steps.push({ to: near(SPOTS.console, 26), wait: 2_500, bubble: "Sinkron dengan Queen AI", tone: "ai" });
    } else if (roll < 0.24) {
      steps.push({ to: near(SPOTS.coffee), wait: 3_200, bubble: pick(["Isi kopi dulu", "Teh manis satu", "Ambil air"]) }, { carry: "coffee" });
    } else if (roll < 0.4) {
      steps.push({ to: near(SPOTS.printer, 14), wait: 2_200, bubble: "Ambil cetakan", fx: () => pulse("printer", 2_500) }, { carry: "doc" });
    } else if (roll < 0.62 && others.length) {
      const o = pick(others);
      steps.push({ to: visitSpot(o.seat, `Diskusi dengan ${o.name}`), wait: 4_000, bubble: pick(["Diskusi sebentar", "Minta tanda tangan", "Cek datanya ya", "Sudah dikirim?"]) });
      setTimeout(() => say(o, pick(["Boleh", "Sebentar ya", "Siap", "Saya cek dulu"])), 6_500);
    } else if (roll < 0.8 && freeOf(MEETING).length) {
      steps.push({ to: pick(freeOf(MEETING)), wait: 8_000, bubble: "Rapat singkat" });
    } else if (["inventory", "purchasing", "ppic"].includes(a.role)) {
      steps.push({ to: pick([SPOTS.shelfA, SPOTS.shelfB]), wait: 3_000, bubble: "Cek rak" });
    } else if (freeOf(PANTRY_SEATS).length) {
      steps.push({ to: near(SPOTS.coffee), wait: 2_500, bubble: "Istirahat sebentar" }, { carry: "coffee" }, { to: pick(freeOf(PANTRY_SEATS)), wait: 7_000 });
    } else {
      steps.push({ to: near(SPOTS.printer, 14), wait: 2_000, bubble: "Ambil cetakan" }, { carry: "doc" });
    }
    plan(a, steps);
    a.busy = false;
    // bawaan disimpan beberapa detik setelah kembali duduk
    a.queue.push({ wait: 6_000 }, { carry: null });
  }

  // ----- simulasi per bingkai -----
  function go(a: Agent, to: Spot, t: number) {
    const exit = exitOf(a.at);
    if (a.seated) {
      a.seated = false;
      a.holdUntil = t + 480;
    }
    a.path = planPath({ x: a.x, y: a.y }, exit, to);
    a.dest = to;
    a.at = null;
    a.status = to === a.home ? "Kembali ke meja" : `Menuju: ${to.label}`;
  }

  function arrive(a: Agent, t: number) {
    const s = a.dest;
    a.dest = null;
    a.at = s;
    if (!s) return;
    if (s.sit) {
      a.seated = true;
      a.holdUntil = t + 480;
      a.heading = faceAngle(s.face ?? "n");
    } else if (s.faceTo) a.heading = Math.atan2(s.faceTo.x - a.x, s.faceTo.y - a.y);
    else if (s.face) a.heading = faceAngle(s.face);
    a.waitUntil = Math.max(t + a.pendingWait, a.holdUntil);
    a.status = s === a.home ? "Bekerja di meja" : s.label;
  }

  function tick(a: Agent, t: number, dt: number, walkingIdle: number) {
    let moving = false;
    if (t < a.holdUntil) {
      // sedang duduk atau berdiri
    } else if (a.path.length) {
      const p = a.path[0]!;
      const dx = p.x - a.x;
      const dy = p.y - a.y;
      const dist = Math.hypot(dx, dy);
      const step = (a.ai ? 74 : 66) * dt;
      // langkah terakhir menuju kursi lebih pelan
      const last = a.path.length === 1 && a.dest?.sit;
      const st = last ? step * 0.6 : step;
      if (dist > 0.01) a.heading = Math.atan2(dx, dy);
      if (dist <= st) {
        a.x = p.x;
        a.y = p.y;
        a.path.shift();
        if (!a.path.length) arrive(a, t);
      } else {
        a.x += (dx / dist) * st;
        a.y += (dy / dist) * st;
      }
      moving = a.path.length > 0 || dist > st;
      if (last && dist <= st) moving = false;
    } else if (t >= a.waitUntil) {
      const next = a.queue.shift();
      if (next) {
        if (next.bubble) say(a, next.bubble, next.tone ?? (a.ai ? "ai" : "plain"));
        if (next.carry !== undefined) a.carry = next.carry ?? null;
        next.fx?.();
        a.pendingWait = next.wait ?? 0;
        if (next.to) go(a, next.to, t);
        else a.waitUntil = t + a.pendingWait;
      } else if (a.at !== a.home) {
        go(a, a.home, t);
      } else {
        a.busy = false;
        if (t > a.nextIdle && walkingIdle < 4) {
          a.nextIdle = t + rand(a.ai ? 9_000 : 14_000, a.ai ? 22_000 : 38_000);
          idle(a);
        }
      }
    }

    const p = a.person;
    if (p) {
      const w = toWorld(a.x, a.y);
      p.place(w.x, w.z);
      p.targetHeading = a.heading;
      p.moving = moving;
      p.seated = a.seated;
      p.typing = a.seated && a.at === a.home;
      p.carry = a.carry;
    }
  }

  // ----- label nama, gelembung, dan teks melayang mengikuti kamera -----
  const scr = useRef({ x: 0, y: 0, on: false, depth: 0 });
  function placeOverlays() {
    const eng = engineRef.current;
    if (!eng) return;
    for (const a of agentsRef.current) {
      const el = tagEls.current.get(a.key);
      if (!el || !a.person) continue;
      const s = eng.personOnScreen(a.person, scr.current);
      if (!s.on) {
        el.style.visibility = "hidden";
        continue;
      }
      el.style.visibility = "";
      el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
      el.style.zIndex = String(1000 - Math.round(s.depth * 10));
      el.classList.toggle("far", s.depth > 34);
    }
    for (const f of floatsRef.current) {
      const el = floatEls.current.get(f.id);
      if (!el) continue;
      const w = toWorld(f.x, f.y);
      const s = eng.pointOnScreen(w.x, 2.5, w.z, scr.current);
      el.style.visibility = s.on ? "" : "hidden";
      el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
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

  const follow = (key: string | null) => {
    setFocus(key);
    if (key) engineRef.current?.focus(key);
    else engineRef.current?.goHome();
  };

  const agents = agentsRef.current;
  const humans = agents.filter((a) => !a.ai).length;
  const focused = focus ? agents.find((a) => a.key === focus) : undefined;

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
        <div className="office-tools">
          <label className="office-follow">
            <span className="sr-only">Ikuti orang</span>
            <ScanEye aria-hidden />
            <select value={focus ?? ""} onChange={(e) => follow(e.target.value || null)} aria-label="Ikuti orang">
              <option value="">Seluruh kantor</option>
              {agents.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.ai ? a.name : `${a.name} · ${ROLE_LABEL[a.role]}`}
                </option>
              ))}
            </select>
          </label>
          <button className="office-btn" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Lanjutkan animasi" : "Jeda animasi"} title={paused ? "Lanjutkan" : "Jeda"}>
            {paused ? <Play /> : <Pause />}
          </button>
          <button className="office-btn" onClick={toggleFull} aria-label={full ? "Keluar layar penuh" : "Layar penuh"} title={full ? "Keluar layar penuh" : "Layar penuh"}>
            {full ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      </div>

      <div className="office-stage">
        <div className={`office-3d ${light}`} ref={stageRef} role="img" aria-label="Kantor 3D: karyawan dan agen Queen AI bekerja sesuai aktivitas sistem">
          {!engineReady && !glError && <div className="office-loading">Menyiapkan kantor…</div>}
          {glError && <div className="office-loading">{glError}</div>}
          <div className="office-overlay" aria-hidden>
            {agentKeys.map((k) => {
              const a = agents.find((x) => x.key === k)!;
              const b = bubbles[k];
              return (
                <div
                  key={k}
                  className={`tag ${a.ai ? "ai" : ""} ${b ? "has-bubble" : ""} ${focus === k ? "is-focus" : ""}`}
                  ref={(el) => {
                    if (el) tagEls.current.set(k, el);
                    else tagEls.current.delete(k);
                  }}
                >
                  {b && <div className={`bubble ${b.tone}`}>{b.text}</div>}
                  <div className="tag-name">{a.name}</div>
                </div>
              );
            })}
            {floats.map((f) => (
              <div
                key={f.id}
                className="tag float"
                ref={(el) => {
                  if (el) floatEls.current.set(f.id, el);
                  else floatEls.current.delete(f.id);
                }}
              >
                <div className={`bubble ${f.tone}`}>{f.text}</div>
              </div>
            ))}
          </div>

          {focused ? (
            <div className="focus-card">
              <div className="focus-head">
                <span className={`focus-dot ${focused.ai ? "ai" : ""}`} />
                <div>
                  <b>{focused.fullName}</b>
                  <span>{focused.ai ? "Agen Queen AI" : ROLE_LABEL[focused.role]}</span>
                </div>
              </div>
              <dl>
                <div>
                  <dt>Sedang</dt>
                  <dd>{focused.status}</dd>
                </div>
                {focused.carry && (
                  <div>
                    <dt>Membawa</dt>
                    <dd>{focused.carry === "doc" ? "Dokumen" : focused.carry === "coffee" ? "Minuman" : "Kardus barang"}</dd>
                  </div>
                )}
              </dl>
              <button className="focus-back" onClick={() => follow(null)}>
                Lihat seluruh kantor
              </button>
            </div>
          ) : (
            engineReady && <div className="office-hint">Klik seseorang untuk mengikutinya. Seret untuk memutar, gulir atau cubit untuk zoom.</div>
          )}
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

export default KantorPage;
