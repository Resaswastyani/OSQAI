// Pashmina viscose: bentuknya hasil simulasi kain di atas kepala dan bahu yang memakai jas (aset/hijab),
// jadi lipatan dan jatuhnya mengikuti berat kain, bukan dibentuk dengan rumus.
import * as THREE from "three";
import dataUrl from "../aset/hijab/kain.bin?url";
import manifest from "../aset/hijab/kain.json";

interface Lapis {
  nu: number;
  nv: number;
  /** melingkar penuh (kerudung) atau selembar (ujung kain) */
  tutup: boolean;
  p: number;
}
const DATA = manifest as unknown as { k: number; kain: Record<string, Lapis[]> };
let bin: Promise<ArrayBuffer> | undefined;

/** Kain milik satu wajah, relatif ke titik nol kepala. */
export async function kainHijab(id: string) {
  bin ??= fetch(dataUrl).then((r) => {
    if (!r.ok) throw new Error(`Berkas hijab gagal dimuat (${r.status})`);
    return r.arrayBuffer();
  });
  const buf = await bin.catch((e) => {
    bin = undefined;
    throw e;
  });
  const lapis = DATA.kain[id]!;
  const pos = new Float32Array(lapis.reduce((a, l) => a + l.nu * l.nv * 3, 0));
  const idx: number[] = [];
  let at = 0;
  for (const l of lapis) {
    const src = new Int16Array(buf, l.p, l.nu * l.nv * 3);
    for (let i = 0; i < src.length; i++) pos[at * 3 + i] = (src[i]! / 32767) * DATA.k;
    for (let s = 0; s < l.nv - 1; s++)
      for (let a = 0; a < (l.tutup ? l.nu : l.nu - 1); a++) {
        const b = (a + 1) % l.nu;
        const [p, q, r, t] = [at + a + s * l.nu, at + b + s * l.nu, at + a + (s + 1) * l.nu, at + b + (s + 1) * l.nu];
        idx.push(p, r, q, q, r, t);
      }
    at += l.nu * l.nv;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Viscose: lembut dan jatuh, kilaunya hampir tidak ada. */
export function bahanViscose(warna: string) {
  const lembut = new THREE.Color(warna).lerp(new THREE.Color("#FFFFFF"), 0.25);
  return new THREE.MeshPhysicalMaterial({ color: warna, roughness: 0.92, sheen: 0.35, sheenRoughness: 0.65, sheenColor: lembut, side: THREE.DoubleSide });
}
