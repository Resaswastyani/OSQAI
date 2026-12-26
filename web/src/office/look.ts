// Penampilan karakter: orang yang sama selalu terlihat sama, dan dua karyawan tidak berwajah sama selama wajah masih cukup.
import type { Role } from "../../../shared/access.ts";
import { SHIRT } from "./layout.ts";
import type { Atasan, Baju } from "./three/manusia.ts";
import type { HairStyle, Look } from "./three/person.ts";

interface FaceInfo {
  id: string;
  male: boolean;
  skin: string;
  /** warna rambut, atau warna kain untuk hijab */
  hair: string;
  style: HairStyle;
}
/** Wajah yang tersedia di aset/wajah/kepala.json. */
const FACES: FaceInfo[] = [
  { id: "adhyaksa", male: true, skin: "#e2c0a2", hair: "#4a4744", style: "short" },
  { id: "jagadhita", male: true, skin: "#cfa27c", hair: "#1b1817", style: "short" },
  { id: "arkana", male: true, skin: "#b5835e", hair: "#141212", style: "short" },
  { id: "raksaka", male: true, skin: "#d6ad8c", hair: "#241c18", style: "short" },
  { id: "tirta", male: true, skin: "#d8b08c", hair: "#2a2523", style: "short" },
  { id: "bayanaka", male: true, skin: "#e3bd9b", hair: "#1a1615", style: "short" },
  { id: "pria7", male: true, skin: "#c49672", hair: "#1c1816", style: "short" },
  { id: "kinanthi", male: false, skin: "#d9b397", hair: "#1f1816", style: "long" },
  { id: "saskia", male: false, skin: "#dcb699", hair: "#a88f7f", style: "hijab" },
  { id: "davina", male: false, skin: "#d0a687", hair: "#2c1e18", style: "long" },
  { id: "nayaka", male: false, skin: "#d3a57f", hair: "#1f1917", style: "bun" },
  { id: "radmila", male: false, skin: "#d9af8b", hair: "#75716a", style: "hijab" },
  { id: "wanita6", male: false, skin: "#b98a66", hair: "#171313", style: "long" },
  { id: "wanita7", male: false, skin: "#d6ae90", hair: "#5f4436", style: "hijab" },
];

const PANTS = ["#2B2B31", "#3A3F4B", "#4A4237", "#2F3540", "#5B5346"];

/** Pakaian kantor per divisi: jas untuk pimpinan dan yang bertemu klien, kemeja atau blus untuk yang lain. */
const BAJU: Record<Role, [pria: Atasan, wanita: Atasan, warna: string, celana: string, dasi: Baju["dasi"]]> = {
  owner: ["jas", "jas", "#23262E", "#23262E", "merah"],
  manager: ["jas", "jas", "#3A4250", "#3A4250", "biru"],
  purchasing: ["kemeja", "blus", "#A9C0D6", "#2E3440", null],
  ppic: ["kemeja", "blus", "#E4DCCB", "#4A4238", null],
  inventory: ["kemeja", "blus", "#5F7356", "#33353A", null],
  sales: ["jas", "jas", "#6E5A4C", "#6E5A4C", "merah"],
  marketing: ["kemeja", "blus", "#C58B8F", "#2F3540", null],
  digital_marketing: ["kemeja", "blus", "#F0ECE4", "#38424F", null],
  finance: ["jas", "jas", "#4B4F57", "#4B4F57", "biru"],
  hr: ["kemeja", "blus", "#9C8FB5", "#34343C", null],
  it: ["kemeja", "blus", "#3F6F78", "#3B3D42", null],
};
function bajuFor(role: Role, male: boolean): Baju {
  const [pria, wanita, warna, celana, dasi] = BAJU[role];
  return { atasan: male ? pria : wanita, warna, celana, dasi: male ? dasi : null };
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * name: karyawan contoh punya wajah sendiri; nama lain mendapat wajah dari kuncinya.
 * used: wajah yang sudah dipakai rekan sekantor.
 */
export function lookFor(key: string, role: Role, ai: boolean, name = "", used = new Set<string>()): Look {
  const h = hash(key);
  const first = name.split(" ")[0]!.toLowerCase();
  const own = FACES.findIndex((f) => f.id === first && !used.has(f.id));
  let i = own >= 0 ? own : h % FACES.length;
  for (let n = 0; n < FACES.length && used.has(FACES[i]!.id); n++) i = (i + 1) % FACES.length;
  const face = FACES[i]!;
  if (!ai) used.add(face.id);
  const slim = !face.male;
  return {
    face: ai ? null : face.id,
    skin: face.skin,
    hair: face.hair,
    style: face.style,
    shirt: SHIRT[role],
    pants: role === "owner" ? "#2B2D33" : PANTS[(h >>> 12) % PANTS.length]!,
    shoes: (h >>> 14) % 3 === 0 ? "#3B2A20" : "#1C1C1F",
    ai,
    blazer: role === "owner",
    baju: ai ? null : bajuFor(role, face.male),
    build: slim ? 0.95 + ((h >>> 10) % 5) * 0.01 : 0.99 + ((h >>> 10) % 5) * 0.012,
    slim,
  };
}
