// Denah kantor. Satuan denah: 50 = 1 meter (lebar 32 m x 18 m).
// Koridor membentang di tengah; ruangan di sisi utara (atas) dan selatan (bawah).
import type { Role } from "../../../shared/access.ts";

export const W = 1600;
export const H = 900;
export const CORR_TOP = 420;
export const CORR_BOTTOM = 500;
export const CORR_Y = 460;
/** meter per satuan denah */
export const S = 0.02;

export type RoomId = "owner" | "rapat" | "finance" | "pantry" | "surat" | "ops" | "queen" | "sales" | "gudang" | "koridor";
export type Face = "n" | "s" | "e" | "w";
export type FloorKind = "wood" | "carpet" | "carpetCool" | "tile" | "vinyl" | "epoxy" | "concrete";

export interface Pos {
  x: number;
  y: number;
}

export interface Room {
  id: Exclude<RoomId, "koridor">;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  side: "top" | "bottom";
  /** x tengah pintu ke koridor */
  door: number;
  /** jalur jalan vertikal di dalam ruangan yang bebas perabot */
  lane: number;
  floor: FloorKind;
  /** dinding ke koridor berupa kaca */
  glass?: boolean;
}

export const ROOMS: Room[] = [
  { id: "owner", name: "Ruang Owner", x: 20, y: 20, w: 360, h: 400, side: "top", door: 300, lane: 300, floor: "wood", glass: true },
  { id: "rapat", name: "Ruang Rapat", x: 380, y: 20, w: 380, h: 400, side: "top", door: 570, lane: 700, floor: "carpetCool", glass: true },
  { id: "finance", name: "Manajemen, Finance & HR", x: 760, y: 20, w: 320, h: 400, side: "top", door: 920, lane: 920, floor: "carpet", glass: true },
  { id: "pantry", name: "Pantry", x: 1080, y: 20, w: 260, h: 400, side: "top", door: 1230, lane: 1230, floor: "tile" },
  { id: "surat", name: "Printer & Surat", x: 1340, y: 20, w: 240, h: 400, side: "top", door: 1440, lane: 1440, floor: "vinyl" },
  { id: "ops", name: "Purchasing & PPIC", x: 20, y: 500, w: 400, h: 380, side: "bottom", door: 220, lane: 220, floor: "carpet", glass: true },
  { id: "queen", name: "Queen AI & IT", x: 420, y: 500, w: 400, h: 380, side: "bottom", door: 620, lane: 620, floor: "epoxy" },
  { id: "sales", name: "Sales & Marketing", x: 820, y: 500, w: 380, h: 380, side: "bottom", door: 1010, lane: 1010, floor: "carpet", glass: true },
  { id: "gudang", name: "Gudang", x: 1200, y: 500, w: 380, h: 380, side: "bottom", door: 1300, lane: 1300, floor: "concrete" },
];

export const roomById = (id: RoomId) => ROOMS.find((r) => r.id === id);

export interface Seat {
  id: string;
  room: Exclude<RoomId, "koridor">;
  role: Role | null; // null = meja cadangan
  /** posisi kursi */
  x: number;
  y: number;
  /** arah wajah saat duduk (meja ada di depannya) */
  face: Face;
  big?: boolean;
  /** titik antara dari jalur ruangan (menghindari benda di tengah ruangan) */
  via?: Pos[];
}

export const SEATS: Seat[] = [
  { id: "s-owner", room: "owner", role: "owner", x: 170, y: 150, face: "s", big: true },
  { id: "s-manager", room: "finance", role: "manager", x: 850, y: 150, face: "n" },
  { id: "s-finance", room: "finance", role: "finance", x: 1000, y: 150, face: "n" },
  { id: "s-hr", room: "finance", role: "hr", x: 850, y: 300, face: "n" },
  { id: "s-fin2", room: "finance", role: null, x: 1000, y: 300, face: "n" },
  { id: "s-purchasing", room: "ops", role: "purchasing", x: 110, y: 640, face: "n" },
  { id: "s-ppic", room: "ops", role: "ppic", x: 320, y: 640, face: "n" },
  { id: "s-ops2", room: "ops", role: null, x: 110, y: 790, face: "n" },
  { id: "s-ops3", room: "ops", role: null, x: 320, y: 790, face: "n" },
  { id: "s-sales", room: "sales", role: "sales", x: 900, y: 640, face: "n" },
  { id: "s-marketing", room: "sales", role: "marketing", x: 1080, y: 640, face: "n" },
  { id: "s-digital", room: "sales", role: "digital_marketing", x: 900, y: 790, face: "n" },
  { id: "s-sales2", room: "sales", role: null, x: 1080, y: 790, face: "n" },
  { id: "s-it", room: "queen", role: "it", x: 492, y: 822, face: "n", via: [{ x: 546, y: 572 }, { x: 546, y: 822 }] },
  { id: "s-inventory", room: "gudang", role: "inventory", x: 1250, y: 800, face: "n" },
];

export interface Spot extends Pos {
  room: RoomId;
  /** arah wajah setelah sampai */
  face?: Face;
  /** atau menghadap titik ini */
  faceTo?: Pos;
  /** duduk di kursi pada titik ini */
  sit?: boolean;
  /** keterangan status saat menuju ke sini */
  label: string;
  /** titik antara (dari jalur ruangan ke titik berdiri) supaya tidak menembus kursi lain */
  via?: Pos[];
  /** titik berdiri di samping kursi sebelum duduk */
  approach?: Pos;
}

const spot = (x: number, y: number, room: RoomId, label: string, face?: Face, sit?: boolean, extra: Partial<Spot> = {}): Spot => ({ x, y, room, label, face, sit, ...extra });

// Kursi rapat: masuk lewat belakang deretan kursi, lalu menyamping ke kursi.
const meetingChair = (x: number, y: number, face: Face) => {
  const behind = face === "s" ? y - 36 : y + 36;
  return spot(x, y, "rapat", "Rapat", face, true, { via: [{ x: 700, y: behind }, { x: x + 34, y: behind }], approach: { x: x + 34, y } });
};

export const MEETING: Spot[] = [
  meetingChair(470, 163, "s"),
  meetingChair(540, 163, "s"),
  meetingChair(610, 163, "s"),
  meetingChair(470, 287, "n"),
  meetingChair(540, 287, "n"),
  meetingChair(610, 287, "n"),
];

/** Tempat berdiri di ruang rapat kalau kursi sudah penuh. */
export const MEETING_STAND: Spot[] = [
  spot(470, 95, "rapat", "Rapat", "s"),
  spot(540, 95, "rapat", "Rapat", "s"),
  spot(610, 95, "rapat", "Rapat", "s"),
  spot(470, 355, "rapat", "Rapat", "n"),
  spot(540, 355, "rapat", "Rapat", "n"),
  spot(610, 355, "rapat", "Rapat", "n"),
  spot(505, 62, "rapat", "Rapat", "s"),
  spot(575, 62, "rapat", "Rapat", "s"),
];

export const PANTRY_TABLE = { x: 1150, y: 290 };
export const PANTRY_SEATS: Spot[] = [
  spot(1200, 290, "pantry", "Istirahat di pantry", "w", true, { approach: { x: 1200, y: 324 } }),
  spot(1150, 340, "pantry", "Istirahat di pantry", "n", true, { approach: { x: 1184, y: 340 } }),
  spot(1100, 290, "pantry", "Istirahat di pantry", "e", true, { via: [{ x: 1230, y: 378 }, { x: 1100, y: 378 }], approach: { x: 1100, y: 324 } }),
];

export const SPOTS = {
  ownerFront: spot(170, 255, "owner", "Menghadap owner", "n"),
  coffee: spot(1150, 82, "pantry", "Membuat kopi", "n"),
  printer: spot(1380, 96, "surat", "Mengambil cetakan", "n"),
  mailbox: spot(1515, 210, "surat", "Mengirim surat", "e"),
  shelfA: spot(1410, 630, "gudang", "Mengecek rak gudang", "n"),
  shelfB: spot(1490, 730, "gudang", "Mengecek rak gudang", "n"),
  loading: spot(1450, 828, "gudang", "Menerima barang", "e"),
  waScreen: spot(1150, 720, "sales", "Memantau chat pelanggan", "e"),
  console: spot(620, 628, "queen", "Sinkron dengan Queen AI", "s"),
};

/** sudut hadap (rotasi sumbu Y di dunia 3D; 0 = menghadap selatan/+z) */
export function faceAngle(f: Face): number {
  return f === "s" ? 0 : f === "n" ? Math.PI : f === "e" ? Math.PI / 2 : -Math.PI / 2;
}

/** Titik berdiri sebelum duduk: di samping kursi (sisi jalur ruangan). Untuk tempat berdiri, titiknya sendiri. */
export function approachOf(s: Spot): Pos {
  if (s.approach) return s.approach;
  if (!s.sit || !s.face) return { x: s.x, y: s.y };
  if (s.face === "n" || s.face === "s") {
    const lane = s.room === "koridor" ? s.x : (roomById(s.room)?.lane ?? s.x);
    return { x: s.x + (lane < s.x ? -32 : 32), y: s.y };
  }
  return { x: s.x, y: s.y + 32 };
}

/** Titik keluar dari kursi: kebalikan jalur masuk. */
export function exitOf(s: Spot | null): Pos[] {
  if (!s) return [];
  if (!s.sit) return (s.via ?? []).slice().reverse();
  return [approachOf(s), ...(s.via ?? []).slice().reverse()];
}

export function seatSpot(seat: Seat): Spot {
  return { x: seat.x, y: seat.y, room: seat.room, face: seat.face, sit: true, label: "Bekerja di meja", via: seat.via };
}

/** Berdiri di samping kursi rekan, menghadap ke arahnya. */
export function visitSpot(seat: Seat, label: string): Spot {
  const dy = seat.face === "n" ? 30 : -30;
  return { x: seat.x + 34, y: seat.y + dy, room: seat.room, faceTo: { x: seat.x, y: seat.y }, label, via: seat.via };
}

export function roomAt(x: number, y: number): RoomId {
  if (y > CORR_TOP - 2 && y < CORR_BOTTOM + 2) return "koridor";
  return ROOMS.find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)?.id ?? "koridor";
}

function doorInside(r: Room): Pos {
  return { x: r.door, y: r.side === "top" ? r.y + r.h - 36 : r.y + 36 };
}

/**
 * Jalur berjalan: keluar dari kursi, ikut jalur bebas di ruangan, lewat pintu dan koridor,
 * lalu masuk ke titik tujuan. Semua segmen lurus dan tidak menembus perabot.
 */
export function planPath(from: Pos, exit: Pos[], to: Spot): Pos[] {
  const pts: Pos[] = [...exit];
  const cur = exit.length ? exit[exit.length - 1]! : from;
  const here = roomAt(cur.x, cur.y);
  const tA = approachOf(to);
  const R = here === "koridor" ? undefined : roomById(here);
  const T = to.room === "koridor" ? undefined : roomById(to.room);
  const enter = (lane: number) => {
    if (to.via?.length) pts.push({ x: lane, y: to.via[0]!.y }, ...to.via);
    else pts.push({ x: lane, y: tA.y });
  };

  if (R && T && R.id === T.id) {
    const direct = !to.via?.length && Math.abs(cur.y - tA.y) <= 2;
    if (!direct) {
      pts.push({ x: R.lane, y: cur.y });
      enter(R.lane);
    }
  } else {
    if (R) {
      const d = doorInside(R);
      pts.push({ x: R.lane, y: cur.y }, { x: R.lane, y: d.y }, d, { x: R.door, y: CORR_Y });
    } else pts.push({ x: cur.x, y: CORR_Y });
    if (T) {
      const d = doorInside(T);
      pts.push({ x: T.door, y: CORR_Y }, d, { x: T.lane, y: d.y });
      enter(T.lane);
    } else pts.push({ x: to.x, y: CORR_Y });
  }
  pts.push(tA);
  if (to.sit) pts.push({ x: to.x, y: to.y });

  // buang titik ganda
  const out: Pos[] = [];
  let last = cur;
  for (const p of pts) {
    if (Math.hypot(p.x - last.x, p.y - last.y) < 0.5) continue;
    out.push(p);
    last = p;
  }
  return out;
}

export function toWorld(x: number, y: number) {
  return { x: (x - W / 2) * S, z: (y - H / 2) * S };
}

/** Warna kemeja per peran: netral dan kalem, seperti pakaian kantor sungguhan. */
export const SHIRT: Record<Role, string> = {
  owner: "#2B2D33",
  manager: "#E9EEF3",
  purchasing: "#9FB8CF",
  ppic: "#D9CDB8",
  inventory: "#4E5D48",
  sales: "#F4F2EE",
  marketing: "#B9767A",
  digital_marketing: "#2F4A6B",
  finance: "#DDE7E4",
  hr: "#8A7AA8",
  it: "#3E6B66",
};
