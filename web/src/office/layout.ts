// Denah kantor (koordinat SVG 1600 x 900). Koridor horizontal di tengah, ruangan di atas dan bawah.
import type { Role } from "../../../shared/access.ts";

export const W = 1600;
export const H = 900;
export const CORR_TOP = 420;
export const CORR_BOTTOM = 500;
export const CORR_Y = 460;

export type RoomId = "owner" | "rapat" | "finance" | "pantry" | "surat" | "ops" | "queen" | "sales" | "gudang" | "koridor";

export interface Room {
  id: RoomId;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  side: "top" | "bottom";
  floor: string;
  door: number; // x pusat pintu
}

export const ROOMS: Room[] = [
  { id: "owner", name: "Ruang Owner", x: 20, y: 20, w: 360, h: 400, side: "top", floor: "#E7DECF", door: 300 },
  { id: "rapat", name: "Ruang Rapat", x: 380, y: 20, w: 380, h: 400, side: "top", floor: "#E8EBEC", door: 570 },
  { id: "finance", name: "Manajemen, Finance & HR", x: 760, y: 20, w: 320, h: 400, side: "top", floor: "#ECE8E0", door: 920 },
  { id: "pantry", name: "Pantry", x: 1080, y: 20, w: 260, h: 400, side: "top", floor: "#EEE6D6", door: 1210 },
  { id: "surat", name: "Printer & Surat", x: 1340, y: 20, w: 240, h: 400, side: "top", floor: "#EAE7E1", door: 1400 },
  { id: "ops", name: "Purchasing & PPIC", x: 20, y: 500, w: 400, h: 380, side: "bottom", floor: "#ECE8E0", door: 220 },
  { id: "queen", name: "Queen AI", x: 420, y: 500, w: 400, h: 380, side: "bottom", floor: "#1A1A1E", door: 620 },
  { id: "sales", name: "Sales & Marketing", x: 820, y: 500, w: 380, h: 380, side: "bottom", floor: "#ECE8E0", door: 1010 },
  { id: "gudang", name: "Gudang", x: 1200, y: 500, w: 380, h: 380, side: "bottom", floor: "#DEDAD2", door: 1300 },
];

export const roomById = (id: RoomId) => ROOMS.find((r) => r.id === id);

export interface Seat {
  id: string;
  room: RoomId;
  role: Role | null; // null = meja cadangan
  x: number; // posisi kaki saat duduk
  y: number;
  big?: boolean;
}

export const SEATS: Seat[] = [
  { id: "s-owner", room: "owner", role: "owner", x: 170, y: 150, big: true },
  { id: "s-manager", room: "finance", role: "manager", x: 850, y: 150 },
  { id: "s-finance", room: "finance", role: "finance", x: 1000, y: 150 },
  { id: "s-hr", room: "finance", role: "hr", x: 850, y: 300 },
  { id: "s-fin2", room: "finance", role: null, x: 1000, y: 300 },
  { id: "s-purchasing", room: "ops", role: "purchasing", x: 110, y: 640 },
  { id: "s-ppic", room: "ops", role: "ppic", x: 320, y: 640 },
  { id: "s-ops2", room: "ops", role: null, x: 110, y: 790 },
  { id: "s-ops3", room: "ops", role: null, x: 320, y: 790 },
  { id: "s-sales", room: "sales", role: "sales", x: 900, y: 640 },
  { id: "s-marketing", room: "sales", role: "marketing", x: 1080, y: 640 },
  { id: "s-digital", room: "sales", role: "digital_marketing", x: 900, y: 790 },
  { id: "s-sales2", room: "sales", role: null, x: 1080, y: 790 },
  { id: "s-inventory", room: "gudang", role: "inventory", x: 1400, y: 852 },
];

export type Spot = { x: number; y: number; room: RoomId };

export const SPOTS = {
  ownerFront: { x: 180, y: 270, room: "owner" },
  sofa: { x: 90, y: 345, room: "owner" },
  coffee: { x: 1150, y: 125, room: "pantry" },
  pantryTable: { x: 1250, y: 250, room: "pantry" },
  printer: { x: 1420, y: 150, room: "surat" },
  mailbox: { x: 1520, y: 250, room: "surat" },
  shelfA: { x: 1320, y: 625, room: "gudang" },
  shelfB: { x: 1470, y: 715, room: "gudang" },
  loading: { x: 1520, y: 830, room: "gudang" },
  waScreen: { x: 1140, y: 720, room: "sales" },
  console: { x: 620, y: 640, room: "queen" },
  meeting: [
    { x: 470, y: 150, room: "rapat" },
    { x: 540, y: 150, room: "rapat" },
    { x: 610, y: 150, room: "rapat" },
    { x: 470, y: 300, room: "rapat" },
    { x: 540, y: 300, room: "rapat" },
    { x: 610, y: 300, room: "rapat" },
  ],
} satisfies Record<string, Spot | Spot[]>;

/** Titik di dalam ruangan dekat pintu, dan titik di koridor depan pintu. */
function doorInside(r: Room) {
  return { x: r.door, y: r.side === "top" ? r.y + r.h - 36 : r.y + 36 };
}
function doorCorr(r: Room) {
  return { x: r.door, y: CORR_Y };
}

export function roomAt(x: number, y: number): RoomId {
  if (y > CORR_TOP - 2 && y < CORR_BOTTOM + 2) return "koridor";
  return ROOMS.find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)?.id ?? "koridor";
}

/** Jalur lewat pintu dan koridor, bukan menembus dinding. */
export function route(from: { x: number; y: number }, to: Spot): { x: number; y: number }[] {
  const here = roomAt(from.x, from.y);
  const target = roomById(to.room);
  const pts: { x: number; y: number }[] = [];
  if (here !== to.room) {
    const cur = here === "koridor" ? undefined : roomById(here);
    if (cur) pts.push(doorInside(cur), doorCorr(cur));
    if (target) pts.push(doorCorr(target), doorInside(target));
  }
  pts.push({ x: to.x, y: to.y });
  return pts;
}

/** Sisi meja tempat orang masuk ke kursinya (supaya tidak menembus meja). */
export function seatApproach(s: Seat): Spot {
  return { x: s.x - (s.big ? 82 : 60), y: s.y + 4, room: s.room };
}

export const SHIRT: Record<Role, string> = {
  owner: "#1C1C20",
  manager: "#4B5563",
  purchasing: "#2F6F8F",
  ppic: "#8A6440",
  inventory: "#5B6B3A",
  sales: "#B4532A",
  marketing: "#8E3B5E",
  digital_marketing: "#3B5998",
  finance: "#2E7D5B",
  hr: "#6B4E9B",
};
