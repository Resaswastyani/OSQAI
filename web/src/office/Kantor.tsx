import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/dm-sans";
import { Activity, Boxes, Building2, ChevronLeft, ChevronRight, Coffee, Crown, Factory, Maximize2, MessageCircle, Minimize2, Moon, Pause, Play, Presentation, Printer, ScanEye, Sparkles, Sun, Sunset, Wallet } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { ROLE_LABEL, type Role } from "../../../shared/access.ts";
import { api } from "../lib/api.ts";
import { useMe } from "../lib/auth.tsx";
import { hourWib, time } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import {
  exitOf,
  faceAngle,
  MEETING,
  MEETING_STAND,
  PANTRY_SEATS,
  planPath,
  roomAt,
  SEATS,
  seatSpot,
  SPOTS,
  toWorld,
  visitSpot,
  type Pos,
  type RoomId,
  type Seat,
  type Spot,
} from "./layout.ts";
import type { FxKind, LightMode, OfficeEngine } from "./three/engine.ts";
import { lookFor } from "./look.ts";
import { Perintah, type PerintahHandle } from "./Perintah.tsx";
import type { Carry, Look, Person } from "./three/person.ts";
import { Typewriter } from "./Typewriter.tsx";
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
  /** arahan pimpinan: karakter yang dituju dan tempat tugasnya */
  targets?: string[];
  place?: string;
}
interface OfficeData {
  staff: { id: string; name: string; role: Role }[];
  events: OfficeEvent[];
  meeting: { id: number; participants: string[] } | null;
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
  /** laju saat ini (piksel per detik), naik turun halus */
  speed: number;
  path: Pos[];
  dest: Spot | null;
  at: Spot | null;
  queue: Step[];
  pendingWait: number;
  waitUntil: number;
  holdUntil: number;
  nextIdle: number;
  busy: boolean;
  /** sedang mengerjakan perintah: perintah berikutnya antre, tidak memotong */
  duty: boolean;
  /** tempatnya di ruang rapat selama rapat berlangsung */
  meeting: Spot | null;
  seated: boolean;
  carry: Carry;
  status: string;
  look: Look;
  person?: Person;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;
/** Titik berdiri dengan sedikit geser supaya dua orang tidak menumpuk. */
const near = (s: Spot, dx = 18): Spot => ({ ...s, x: s.x + rand(-dx, dx) });

/** Hentikan kegiatan sekarang. Di koridor bisa langsung berbelok; di dalam ruangan jalurnya diselesaikan supaya tidak menembus perabot. */
function interrupt(a: Agent) {
  a.queue = [];
  a.waitUntil = 0;
  a.pendingWait = 0;
  a.carry = null;
  if (a.path.length && roomAt(a.x, a.y) === "koridor") {
    a.path = [];
    a.dest = null;
    a.at = null;
  }
}

function buildAgents(staff: OfficeData["staff"]): Agent[] {
  const free = [...SEATS];
  const agents: Agent[] = [];
  const faces = new Set<string>();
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
      speed: 0,
      path: [],
      dest: null,
      at: home,
      queue: [],
      pendingWait: 0,
      waitUntil: 0,
      holdUntil: 0,
      nextIdle: performance.now() + rand(2_500, 24_000),
      busy: false,
      duty: false,
      meeting: null,
      seated: true,
      carry: null,
      status: "Bekerja di meja",
      look: lookFor(key, role, ai, fullName, faces),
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

// ---------- Navigasi ruangan dan cahaya ----------

type Place = Exclude<RoomId, "koridor">;
const ROOM_NAV: { id: Place | null; label: string; icon: ComponentType }[] = [
  { id: null, label: "Semua", icon: Building2 },
  { id: "owner", label: "Owner", icon: Crown },
  { id: "rapat", label: "Rapat", icon: Presentation },
  { id: "finance", label: "Finance", icon: Wallet },
  { id: "pantry", label: "Pantry", icon: Coffee },
  { id: "surat", label: "Printer", icon: Printer },
  { id: "ops", label: "PPIC", icon: Factory },
  { id: "queen", label: "Queen AI", icon: Sparkles },
  { id: "sales", label: "Sales", icon: MessageCircle },
  { id: "gudang", label: "Gudang", icon: Boxes },
];

const LIGHTS: { mode: LightMode; label: string; icon: ComponentType }[] = [
  { mode: "day", label: "Sore", icon: Sun },
  { mode: "dusk", label: "Senja", icon: Sunset },
  { mode: "night", label: "Magrib", icon: Moon },
];

const SEEN = "qdai-kantor-pembuka";

// ---------- Komponen utama ----------

type Bubble = { text: string; tone: Tone; until: number };
type FloatBubble = Bubble & { id: number; x: number; y: number };

export function KantorPage() {
  const me = useMe();
  const perintah = useRef<PerintahHandle>(null);
  const pollRef = useRef<() => void>(() => {});
  /** perintah sedang dikerjakan */
  const cepat = useRef(false);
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
  const [picked, setPicked] = useState<LightMode | null>(forced ?? null);
  const light: LightMode = picked ?? (hour >= 6 && hour < 17 ? "day" : hour >= 17 && hour < 19 ? "dusk" : "night");
  const [title, setTitle] = useState(() => sessionStorage.getItem(SEEN) !== "1");
  const [room, setRoom] = useState<Place | null>(null);
  const [iris, setIris] = useState(true);
  const [showFeed, setShowFeed] = useState(false);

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
  const meetingOn = useRef(false);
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
    // Sedang rapat (atau tugasnya sudah menumpuk): jawab saja dari tempat.
    if (a.meeting || a.queue.length > 20) {
      const s = steps.find((x) => x.bubble);
      if (s) say(a, s.bubble!, s.tone ?? (a.ai ? "ai" : "plain"));
      return;
    }
    if (a.duty) {
      if (a.queue.at(-1)?.to === a.home) a.queue.pop();
    } else if (urgent) {
      interrupt(a);
      a.duty = true;
    }
    a.busy = true;
    a.queue.push(...steps, { to: a.home });
  }, [say]);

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
    // huruf dimuat dulu karena nama ruangan digambar ke tekstur lantai
    const fonts = Promise.allSettled([document.fonts.load("700 64px 'Bricolage Grotesque Variable'"), document.fonts.load("600 20px 'DM Sans Variable'")]);
    Promise.all([import("./three/engine.ts"), fonts])
      .then(async ([{ OfficeEngine }]) => {
        if (cancelled) return;
        try {
          eng = await OfficeEngine.create(host);
          if (cancelled) return eng.dispose();
        } catch (e) {
          if (cancelled) return;
          setGlError("Perangkat atau browser ini belum mendukung tampilan 3D (WebGL).");
          console.error(e);
          return;
        }
        engineRef.current = eng;
        if (import.meta.env.DEV) (window as unknown as { kantor: unknown }).kantor = eng;
        eng.onFrame = (dt, t) => {
          const walking = agentsRef.current.filter((a) => a.path.length && !a.busy).length;
          for (const a of agentsRef.current) tick(a, t, dt, walking);
        };
        eng.onAfterRender = placeOverlays;
        eng.onPick = (key) => followRef.current(key);
        eng.onIris = setIris;
        attachPeople();
        eng.setLight(lightRef.current, false);
        if (titleRef.current) eng.intro();
        setIris(false);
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
    let running = false;
    let again = false;
    async function poll() {
      // satu pengambilan pada satu waktu supaya kejadian yang sama tidak diputar dua kali
      if (running) {
        again = true;
        return;
      }
      running = true;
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
          syncMeeting(d.meeting);
          c.first = false;
        } else {
          syncMeeting(d.meeting);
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
      } finally {
        running = false;
        if (again && alive) {
          again = false;
          void poll();
        }
      }
    }
    pollRef.current = () => void poll();
    poll();
    // selama perintah dikerjakan diambil lebih sering, supaya karyawan langsung bergerak
    let n = 0;
    const id = setInterval(() => document.visibilityState === "visible" && (cepat.current || ++n % 4 === 0) && void poll(), 1_000);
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

  /** Titik berdiri di depan meja seseorang. */
  function deskOf(a: Agent, label: string): Spot {
    return a.role === "owner" ? near({ ...SPOTS.ownerFront, label }, 24) : visitSpot(a.seat, label);
  }

  /** Peserta rapat berjalan ke ruang rapat dan tetap di sana sampai rapat selesai. */
  function syncMeeting(m: OfficeData["meeting"]) {
    const keys = new Set(m?.participants);
    const stop = (a: Agent) => {
      interrupt(a);
      a.duty = false;
    };
    meetingOn.current = Boolean(m);
    for (const a of agentsRef.current) {
      if (a.meeting && !keys.has(a.key)) {
        a.meeting = null;
        stop(a);
        a.nextIdle = performance.now() + rand(20_000, 60_000);
        say(a, "Siap, lanjut kerja", a.ai ? "ai" : "plain");
      } else if (m && !keys.has(a.key) && [a.at, a.dest, ...a.queue.map((q) => q.to)].some((s) => s && MEETING.includes(s))) {
        stop(a); // sedang ngobrol santai di ruang rapat: kosongkan kursinya
      }
    }
    const taken = new Set(agentsRef.current.map((a) => a.meeting));
    const seats = [...MEETING, ...MEETING_STAND].filter((s) => !taken.has(s));
    for (const a of agentsRef.current) {
      if (a.meeting || !keys.has(a.key)) continue;
      const seat = seats.shift();
      if (!seat) break;
      stop(a);
      a.meeting = seat;
      a.busy = true;
      a.queue = [{ wait: rand(0, 1_500) }, { bubble: "Siap, ke ruang rapat", wait: 300 }];
    }
  }

  function react(e: OfficeEvent) {
    const fromCustomer = e.actor.startsWith("pelanggan");
    const fromSystem = e.actor.startsWith("sistem");
    // keputusan bisa diikuti keterangan, misalnya "dijalankan (disetujui ...)"
    const rejected = /^(ditolak|gagal|error)/.test(e.decision);
    const done = /^(dijalankan|selesai)/.test(e.decision);
    const waiting = e.decision.startsWith("menunggu");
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

    const boss = agentsRef.current.find((x) => x.key === e.actor.replace(/^staf:/, "")) ?? agentFor(e.role);
    if (!boss) return;
    const label = e.label;
    if (rejected) {
      say(boss, `${label}: ${e.decision.startsWith("ditolak") ? "ditolak" : "gagal"}`, "red");
      return;
    }

    if (e.action === "arahkan_tim") {
      const team = agentsRef.current.filter((x) => x !== boss && e.targets?.includes(x.key));
      say(boss, "Tolong dikerjakan ya");
      for (const x of team) {
        signal(x.home);
        const place = PLACES[e.place ?? ""];
        plan(
          x,
          place
            ? [{ wait: 1_000, bubble: "Siap, saya kerjakan" }, { to: near(place), wait: 4_500 }]
            : [{ to: near(deskOf(boss, "Menerima arahan"), 14), wait: 2_800, bubble: "Siap, saya ke sana" }, { carry: "doc", bubble: "Baik, saya kerjakan", to: x.home, wait: 2_000 }, { carry: null }],
          true,
        );
      }
      return;
    }
    if (e.action === "mulai_rapat" || e.action === "akhiri_rapat") {
      say(boss, e.action === "mulai_rapat" ? "Kita rapat sekarang ya" : "Rapat selesai, terima kasih");
      return; // peserta digerakkan syncMeeting
    }

    // Perintah pimpinan dikerjakan divisi yang berwenang: Queen AI meneruskan, orangnya yang bergerak.
    const lead = boss.role === "owner" || boss.role === "manager";
    const a = (lead && agentFor(DOER.find(([re]) => re.test(e.action))?.[1] ?? null)) || boss;
    const ordered = a !== boss;
    const ack: Step[] = ordered ? [{ wait: 1_000, bubble: `Siap, ${label.charAt(0).toLowerCase()}${label.slice(1)}`, tone }] : [];
    if (ordered || waiting) signal(a.home);

    if (waiting && e.action !== "ajukan_pembayaran_supplier") {
      if (ordered) plan(a, [{ to: deskOf(boss, "Meminta konfirmasi"), carry: "doc", bubble: "Mohon dicek dulu sebelum dikirim", wait: 3_500 }, { carry: null }], true);
      else say(a, `${label}: menunggu konfirmasi`, tone);
      return;
    }
    if (done && e.action === "ajukan_pembayaran_supplier") {
      say(a, "Pembayaran disetujui", "ai");
      return;
    }
    if (waiting) {
      plan(a, [{ to: near(SPOTS.ownerFront, 24), carry: "doc", bubble: "Mohon persetujuan, Bu/Pak", wait: 3_500, fx: () => pulse("owner", 4_000) }, { carry: null }], true);
      if (owner && owner !== a) setTimeout(() => say(owner, "Saya cek, nanti pakai PIN"), 5_000);
      return;
    }
    if (e.action === "buat_draft_po") {
      plan(
        a,
        [
          ...ack,
          { to: SPOTS.shelfA, wait: 2_200, bubble: "Cek kebutuhan barang" },
          { to: near(SPOTS.printer, 14), wait: 2_000, bubble: "Cetak draft PO", fx: () => pulse("printer", 9_000) },
          { to: a.home, carry: "doc", wait: 2_000, bubble: "Draft PO siap", tone: "ai" },
          { carry: null },
        ],
        true,
      );
      return;
    }
    if (/kirim_po|kirim_email|pengingat|kirim_email_draft/.test(e.action)) {
      pulse("printer", 3_000);
      plan(a, [{ bubble: label, tone: "ai", to: SPOTS.mailbox, carry: "doc", wait: 2_200 }, { carry: null, bubble: "Terkirim", wait: 800 }], true);
      return;
    }
    if (/terima_barang|penyesuaian_stok|cek_stok|stok_menipis/.test(e.action)) {
      plan(a, [...ack, { bubble: label, tone, to: pick([SPOTS.shelfA, SPOTS.shelfB, SPOTS.loading]), wait: 3_000, carry: e.action === "terima_barang_po" ? "box" : null }, { carry: null }], true);
      return;
    }
    if (/produksi|perintah_kerja|jadwal_produksi/.test(e.action)) {
      plan(a, [...ack, { bubble: label, tone, to: SPOTS.shelfB, wait: 2_500 }], true);
      return;
    }
    if (/whatsapp|mode_percakapan/.test(e.action)) {
      pulse("wa", 3_000);
      plan(a, [...ack, { bubble: label, tone, to: SPOTS.waScreen, wait: 3_000 }], true);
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
    const others = agentsRef.current.filter((x) => x !== a && !x.meeting);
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
    } else if (roll < 0.8 && !meetingOn.current && freeOf(MEETING).length) {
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

  /** Ada rekan yang berjalan searah tepat di depan? */
  function behind(a: Agent) {
    const hx = Math.sin(a.heading);
    const hy = Math.cos(a.heading);
    return agentsRef.current.some((b) => {
      if (b === a || !b.path.length) return false;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > 44 * 44 || Math.cos(b.heading - a.heading) < 0.3) return false;
      const front = dx * hx + dy * hy;
      return front > 4 || (front > -4 && a.key > b.key); // berdampingan: salah satu mengalah
    });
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
      // langkah terakhir menuju kursi lebih pelan; yang berjalan di belakang orang lain menjaga jarak
      const last = a.path.length === 1 && a.dest?.sit;
      const goal = (a.ai ? 74 : 66) * (last ? 0.6 : 1) * (behind(a) ? 0.3 : 1);
      a.speed += (goal - a.speed) * Math.min(1, dt * 5);
      const st = a.speed * dt;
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
      } else if (a.meeting) {
        if (a.at !== a.meeting) go(a, a.meeting, t);
        else {
          a.waitUntil = t + rand(6_000, 20_000);
          if (Math.random() < 0.5) say(a, pick(["Setuju", "Saya catat", "Dari sisi kami aman", "Nanti saya follow up", "Boleh dijelaskan lagi?"]), a.ai ? "ai" : "plain", 3_000);
        }
      } else if (a.at !== a.home) {
        go(a, a.home, t);
      } else {
        a.busy = false;
        a.duty = false;
        if (t > a.nextIdle && walkingIdle < 4) {
          a.nextIdle = t + rand(a.ai ? 9_000 : 14_000, a.ai ? 22_000 : 38_000);
          idle(a);
        }
      }
    }

    if (!moving) a.speed = 0;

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

  // Layar penuh: kantor langsung mengisi jendela, lalu browser diminta menyembunyikan bilahnya.
  // Browser yang tidak mendukung (iPhone, browser di dalam aplikasi) tetap dapat tampilan sepenuh jendela.
  useEffect(() => {
    const on = () => !document.fullscreenElement && setFull(false);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => {
    if (full) {
      setFull(false);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      return;
    }
    setFull(true);
    wrap.current?.requestFullscreen?.({ navigationUI: "hide" })?.catch(() => {});
  };

  /** Semua perpindahan pemandangan lewat iris, menutup ke orang yang dituju. */
  const follow = (key: string | null) => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.cut(
      () => {
        setFocus(key);
        setRoom(null);
        if (key) eng.focus(key);
        else eng.goHome(false);
      },
      () => (key ? eng.headOf(key) : focus ? eng.headOf(focus) : null),
    );
  };
  const visit = (id: Place | null) => {
    if (!id) return follow(null);
    const eng = engineRef.current;
    eng?.cut(() => {
      setFocus(null);
      setRoom(id);
      eng.focusRoom(id);
    });
  };
  const enter = () => {
    sessionStorage.setItem(SEEN, "1");
    setTitle(false);
    follow(null);
  };
  const step = (d: number) => {
    const xs = agentsRef.current;
    const i = xs.findIndex((a) => a.key === focus);
    if (i >= 0) follow(xs[(i + d + xs.length) % xs.length]!.key);
  };
  const followRef = useRef(follow);
  followRef.current = follow;
  const lightRef = useRef(light);
  lightRef.current = light;
  const titleRef = useRef(title);
  titleRef.current = title;

  // pintasan: F layar penuh, panah ganti orang, Esc kembali
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.("input, textarea, select")) return;
    if (e.key === "f" || e.key === "F") toggleFull();
    else if ((e.key === "v" || e.key === "V") && !e.repeat && (screen === "kantor" || screen === "orang")) perintah.current?.bicara();
    else if (e.key === "Enter" && title && engineReady && !(e.target as HTMLElement).closest?.("button, a")) enter();
    else if (e.key === "ArrowRight" && focus) step(1);
    else if (e.key === "ArrowLeft" && focus) step(-1);
    else if (e.key === "Escape") {
      if (focus || room) follow(null);
      else if (full && !document.fullscreenElement) setFull(false);
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const agents = agentsRef.current;
  const humans = agents.filter((a) => !a.ai).length;
  const focused = focus ? agents.find((a) => a.key === focus) : undefined;
  const stats = data?.stats;
  const badge: Partial<Record<Place, boolean>> = { owner: Boolean(stats?.pending), sales: Boolean(stats?.waiting), gudang: Boolean(stats?.low) };
  const lampu = LIGHTS.find((l) => l.mode === light)!;
  const line = focused ? `${focused.status}${focused.carry ? `, membawa ${focused.carry === "doc" ? "dokumen" : focused.carry === "coffee" ? "minuman" : "kardus barang"}` : ""}.` : "";
  const screen = !engineReady ? "muat" : title ? "judul" : focused ? "orang" : "kantor";

  return (
    <div className={`office-wrap ${full ? "is-full" : ""} ${iris ? "is-iris" : ""} ${showFeed ? "with-feed" : ""}`} data-screen={screen} ref={wrap}>
      <div className="office-3d" ref={stageRef} role="img" aria-label="Kantor 3D: karyawan dan agen Queen AI bekerja sesuai aktivitas sistem">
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
      </div>
      <div className="office-veil" aria-hidden />

      {/* memuat */}
      <div className="layer load" data-on={screen === "muat"}>
        {glError ? (
          <p>{glError}</p>
        ) : (
          <>
            <b>Menyiapkan kantor</b>
            <span className="load-bar" />
          </>
        )}
      </div>

      {/* pembuka */}
      <div className="layer opening" data-on={screen === "judul"} inert={screen !== "judul"}>
        <h1 className="office-logo">
          <span>Kantor</span>
          <b>QDAI</b>
        </h1>
        <button className="play" onClick={enter}>
          <Play aria-hidden /> Masuk kantor
        </button>
        <p>
          {humans} karyawan dan {agents.length - humans} agen Queen AI sedang bekerja
        </p>
      </div>

      {/* tampilan utama */}
      <div className="layer hud" data-on={screen === "kantor"} inert={screen !== "kantor"}>
        <div className="hud-head">
          <b className="num">{time(now)}</b>
          <span>
            {humans} karyawan · {agents.length - humans} agen Queen AI
          </span>
        </div>
        <div className="hud-stats">
          <Stat label="Persetujuan" value={stats?.pending} warn={Boolean(stats?.pending)} />
          <Stat label="Chat menunggu admin" value={stats?.waiting} warn={Boolean(stats?.waiting)} />
          <Stat label="Stok menipis" value={stats?.low} warn={Boolean(stats?.low)} />
          <Stat label="Pelanggan chat 1 jam" value={stats?.chats} />
        </div>
      </div>
      <nav className="layer rooms" data-on={screen === "kantor" || screen === "judul"} inert={screen !== "kantor" && screen !== "judul"} aria-label="Ruangan">
        {ROOM_NAV.map((r) => (
          <button
            key={r.label}
            className={!title && room === r.id ? "active" : ""}
            aria-pressed={!title && room === r.id}
            onClick={() => {
              if (title) {
                sessionStorage.setItem(SEEN, "1");
                setTitle(false);
              }
              visit(r.id);
            }}
          >
            <r.icon />
            {r.label}
            {r.id && badge[r.id] && <i className="dot" aria-label="perlu perhatian" />}
          </button>
        ))}
      </nav>

      {/* mengikuti seseorang: bilah sinema dan dialog */}
      <div className="cinema" data-on={screen === "orang"} inert={screen !== "orang"}>
        <div className="cinema-text">
          {focused && (
            <>
              <b>
                {focused.fullName} <small>{focused.ai ? "Agen Queen AI" : ROLE_LABEL[focused.role]}</small>
              </b>
              <Typewriter text={line} />
            </>
          )}
        </div>
        <div className="cinema-keys">
          <button onClick={() => step(-1)} aria-label="Orang sebelumnya">
            <ChevronLeft />
          </button>
          <button onClick={() => step(1)} aria-label="Orang berikutnya">
            <ChevronRight />
          </button>
          <button onClick={() => follow(null)}>
            <kbd>Esc</kbd> Seluruh kantor
          </button>
        </div>
      </div>

      <Perintah
        ref={perintah}
        aktif={screen === "kantor" || screen === "orang"}
        tujuan={focused && focused.key !== me.id && focused.role !== "owner" ? { nama: focused.ai ? "agen Queen AI" : focused.name, divisi: ROLE_LABEL[focused.role] } : undefined}
        onKirim={(teks) => {
          cepat.current = true;
          pulse("queen", 6_000);
          const a = agentsRef.current.find((x) => x.key === me.id);
          if (a) signal(a.home);
          // yang disuruh langsung menyahut, tidak menunggu jawaban selesai
          const role = TUGAS.find(([re]) => re.test(teks))?.[1];
          const b = focused && focused.key !== me.id ? focused : role && agentFor(role);
          if (b && b !== a) say(b, "Siap, saya kerjakan", b.ai ? "ai" : "plain");
        }}
        onSelesai={() => {
          cepat.current = false;
          pollRef.current();
        }}
      />

      <aside className="office-feed" data-on={showFeed && screen === "kantor"} inert={!showFeed || screen !== "kantor"} aria-live="polite">
        <h2>Aktivitas langsung</h2>
        {error && <div className="feed-item red">{error}</div>}
        {!feed.length && !error && <div className="feed-empty">Belum ada aktivitas. Coba beri perintah ke Queen AI atau jalankan simulasi WhatsApp.</div>}
        {feed.map((f) => (
          <div key={f.id} className={`feed-item ${f.tone}`}>
            <time className="num">{time(f.at)}</time>
            <span>{f.text}</span>
          </div>
        ))}
      </aside>

      <div className="office-tools">
        {screen !== "judul" && screen !== "muat" && (
          <>
            <label className="office-follow" title="Ikuti orang">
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
            <button className={showFeed ? "active" : ""} onClick={() => setShowFeed((v) => !v)} aria-pressed={showFeed} aria-label="Aktivitas langsung" title="Aktivitas langsung">
              <Activity />
            </button>
            <button onClick={() => setPaused((p) => !p)} aria-label={paused ? "Lanjutkan animasi" : "Jeda animasi"} title={paused ? "Lanjutkan" : "Jeda"}>
              {paused ? <Play /> : <Pause />}
            </button>
          </>
        )}
        <button
          onClick={() => setPicked(LIGHTS[(LIGHTS.indexOf(lampu) + 1) % LIGHTS.length]!.mode)}
          aria-label={`Cahaya ${lampu.label}. Ganti suasana`}
          title={`Cahaya: ${lampu.label}`}
        >
          <lampu.icon />
        </button>
        <button onClick={toggleFull} aria-label={full ? "Keluar layar penuh" : "Layar penuh"} title={full ? "Keluar layar penuh (F)" : "Layar penuh (F)"}>
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
    </div>
  );
}

function toFeed(e: OfficeEvent) {
  const who = e.actor.startsWith("sistem") ? "Jadwal" : e.actor.startsWith("pelanggan") ? "Pelanggan WA" : e.role ? ROLE_LABEL[e.role] : "Staf";
  const tone: Tone = e.decision === "ditolak" || e.decision === "gagal" ? "red" : e.actor.startsWith("staf") ? "plain" : "ai";
  return { id: `e${e.id}`, at: e.at, text: `${who}: ${e.label}${e.decision.startsWith("menunggu") ? " (menunggu)" : ""}`, tone };
}

/** Aksi yang disuruh owner / manager -> divisi yang mengerjakannya di layar kantor. */
const DOER: [RegExp, Role][] = [
  [/draft_po|kirim_po/, "purchasing"],
  [/terima_barang|penyesuaian_stok|cek_stok|stok_menipis/, "inventory"],
  [/produksi|perintah_kerja/, "ppic"],
  [/pengingat|ajukan_pembayaran|cek_piutang|tagihan_lunas|po_dibayar/, "finance"],
  [/whatsapp|mode_percakapan|pelanggan|pesanan/, "sales"],
];

/** Kata dalam perintah -> divisi yang menyahut lebih dulu. */
const TUGAS: [RegExp, Role][] = [
  [/\b(po|pembelian|supplier|beli bahan|belikan)\b/i, "purchasing"],
  [/\b(produksi|spk|jadwal produksi|kapasitas)\b/i, "ppic"],
  [/\b(stok|gudang|barang (masuk|keluar|datang))\b/i, "inventory"],
  [/\b(piutang|tagih\w*|invoice|faktur|bayar\w*|pembayaran|keuangan|kas|laba)\b/i, "finance"],
  [/\b(iklan|konten|instagram|tiktok|digital)\b/i, "digital_marketing"],
  [/\b(promo\w*|kampanye|marketing)\b/i, "marketing"],
  [/\b(karyawan|cuti|absen\w*|gaji|shift)\b/i, "hr"],
  [/\b(sistem|website|komputer|program|server|aplikasi)\b/i, "it"],
  [/\b(pelanggan|customer|whatsapp|wa|pesanan|order|penjualan|sales)\b/i, "sales"],
  [/\b(ringkasan|laporan|rekap|target)\b/i, "manager"],
];

/** Tempat tugas dari alat arahkan_tim. "meja" tidak ada di sini: orangnya menghadap pemberi arahan dulu. */
const PLACES: Record<string, Spot> = {
  gudang: SPOTS.shelfB,
  printer: SPOTS.printer,
  layar_whatsapp: SPOTS.waScreen,
  ruang_owner: SPOTS.ownerFront,
};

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
  it: ["Memeriksa log sistem", "Merapikan kode program"],
};

function Stat({ label, value, warn }: { label: string; value?: number; warn?: boolean }) {
  return (
    <div className={`hud-stat ${warn ? "warn" : ""}`}>
      <b className="num">{value ?? "-"}</b>
      <span>{label}</span>
    </div>
  );
}

export default KantorPage;
