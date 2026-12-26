// Penampilan karakter: ditentukan dari kuncinya, jadi orang yang sama selalu terlihat sama.
import type { Role } from "../../../shared/access.ts";
import { SHIRT } from "./layout.ts";
import type { HairStyle, Look } from "./three/person.ts";

const SKIN = ["#F1CBA5", "#E2AE86", "#C68C60", "#A26E48", "#8A5A3C"];
const HAIR = ["#1E1A17", "#2C221B", "#3A2A1F", "#151313", "#4A3426"];
const HIJAB = ["#2F3E5C", "#7A3E4D", "#3F5E4A", "#8A7350", "#5A4A6E", "#B9A88E"];
const PANTS = ["#2B2B31", "#3A3F4B", "#4A4237", "#2F3540", "#5B5346"];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function lookFor(key: string, role: Role, ai: boolean): Look {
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
