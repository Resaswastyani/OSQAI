// Kepala manusia realistis: bentuk anatomi, foto kulit, mata, alis, dan helai rambut.
// Bahan dari MakeHuman (CC0, makehumancommunity.org), dirakit jadi satu berkas ringkas: aset/wajah/kepala.bin
import * as THREE from "three";
import dataUrl from "../aset/wajah/kepala.bin?url";
import manifest from "../aset/wajah/kepala.json";

interface Part {
  n: number;
  uv: number;
  idx: number;
  t: number;
}
type Gaya = "sampir" | "panjang" | "rapi";
interface Face {
  id: string;
  pria: boolean;
  /** foto kulit yang dipakai */
  kulit: string;
  /** warna kulit akhir */
  rona: string;
  rambut: string;
  warna: string;
  /** gaya hijab */
  gaya?: Gaya;
  alis: string;
  kacamata: boolean;
  /** pusat mata kiri (meter, relatif ke sendi kepala) */
  mata: number[];
  /** bagian -> [posisi, normal] di kepala.bin */
  p: Record<string, number[]>;
}

const DATA = manifest as unknown as { k: number; bagian: Record<string, Part>; wajah: Face[] };
const IMAGES = import.meta.glob<string>("../aset/wajah/*.{jpg,png}", { eager: true, query: "?url", import: "default" });

let bin: Promise<ArrayBuffer> | undefined;
const textures = new Map<string, THREE.Texture>();

function texture(name: string) {
  let t = textures.get(name);
  if (!t) {
    t = new THREE.TextureLoader().load(IMAGES[`../aset/wajah/${name}`]!);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    textures.set(name, t);
  }
  return t;
}

/** Warna pengali supaya hasil akhirnya mendekati `want` di atas gambar dengan warna rata-rata `avg`. */
function tint(want: string, avg: string) {
  const w = new THREE.Color(want);
  const a = new THREE.Color(avg);
  return new THREE.Color(Math.min(3, w.r / a.r), Math.min(3, w.g / a.g), Math.min(3, w.b / a.b));
}

function geometry(buf: ArrayBuffer, name: string, face: Face) {
  const part = DATA.bagian[name]!;
  const [pos, nor] = face.p[name]!;
  const g = new THREE.BufferGeometry();
  const src = new Int16Array(buf, pos!, part.n * 3);
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = (src[i]! / 32767) * DATA.k;
  g.setAttribute("position", new THREE.BufferAttribute(out, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(buf, nor!, part.n * 3), 3, true));
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(buf, part.uv, part.n * 2), 2));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, part.idx, part.t), 1));
  return g;
}

function glasses(eye: number[]) {
  const g = new THREE.Group();
  const frame = new THREE.MeshStandardMaterial({ color: "#1B1A1C", roughness: 0.35, metalness: 0.3 });
  const [ex, ey, ez] = eye as [number, number, number];
  const z = ez + 0.027;
  const add = (geo: THREE.BufferGeometry, x: number, y: number, zz: number) => {
    const m = new THREE.Mesh(geo, frame);
    m.position.set(x, y, zz);
    g.add(m);
    return m;
  };
  // bingkai persegi membulat
  const pts = Array.from({ length: 40 }, (_, i) => {
    const t = (i / 40) * Math.PI * 2;
    const pow = (v: number) => Math.sign(v) * Math.abs(v) ** 0.55;
    return new THREE.Vector3(pow(Math.cos(t)) * 0.0245, pow(Math.sin(t)) * 0.0175, 0);
  });
  const rimGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 72, 0.0014, 6, true);
  for (const s of [-1, 1]) {
    const rim = add(rimGeo, s * ex, ey - 0.003, z);
    rim.rotation.y = s * 0.12;
    const arm = add(new THREE.BoxGeometry(0.002, 0.004, 0.105), s * (ex + 0.033), ey + 0.004, z - 0.055);
    arm.rotation.y = -s * 0.1;
  }
  add(new THREE.BoxGeometry(0.017, 0.0022, 0.0022), 0, ey + 0.004, z + 0.002);
  return g;
}

/** Rakit kepala lengkap. Titik nol = sendi kepala (sedikit di bawah garis mata, di tengah tengkorak). */
export async function buildHead(id: string): Promise<THREE.Group> {
  bin ??= fetch(dataUrl).then((r) => {
    if (!r.ok) throw new Error(`Berkas wajah gagal dimuat (${r.status})`);
    return r.arrayBuffer();
  });
  const buf = await bin.catch((e) => {
    bin = undefined; // coba lagi saat dibutuhkan berikutnya
    throw e;
  });
  const face = DATA.wajah.find((f) => f.id === id) ?? DATA.wajah[0]!;
  const g = new THREE.Group();
  const add = (name: string, mat: THREE.Material, shadow = true) => {
    const m = new THREE.Mesh(geometry(buf, name, face), mat);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    g.add(m);
    return m;
  };
  add("kulit", new THREE.MeshStandardMaterial({ map: texture(`kulit_${face.kulit}.jpg`), color: tint(face.rona, "#D6AE8E"), roughness: 0.56 }));
  add("mata", new THREE.MeshStandardMaterial({ map: texture("mata.jpg"), roughness: 0.12 }), false);
  const brow = face.rambut === "hijab" ? "#1E1917" : face.warna;
  add(`alis${face.alis}`, new THREE.MeshStandardMaterial({ map: texture(`alis_${face.alis}.png`), color: brow, roughness: 0.9, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), false);
  if (face.p.bulu) add("bulu", new THREE.MeshStandardMaterial({ map: texture("bulu.png"), color: "#0E0C0C", roughness: 0.9, transparent: true, depthWrite: false, side: THREE.DoubleSide }), false);
  if (face.rambut === "hijab") {
    // kerudungnya sendiri dipasang di badan (three/kain.ts), karena jatuh sampai ke bahu
    add("ciput", new THREE.MeshStandardMaterial({ color: face.gaya === "rapi" ? "#17130F" : new THREE.Color(face.warna).multiplyScalar(0.55), roughness: 0.95 }), false);
  } else {
    add(face.rambut, new THREE.MeshStandardMaterial({ map: texture(`rambut_${face.rambut}.png`), color: tint(face.warna, "#787878"), roughness: 0.5, alphaTest: 0.45, side: THREE.DoubleSide }));
  }
  if (face.kacamata) g.add(glasses(face.mata));
  return g;
}
