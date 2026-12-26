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

/** Permukaan dari fungsi (u, v) -> titik. */
function surface(nu: number, nv: number, f: (u: number, v: number) => [number, number, number], mat: THREE.Material) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pos.push(...f(i / nu, j / nv));
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + nu + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Punggung lipatan kain: bulat di atas, tajam di lembah. */
const ridge = (p: number) => 1 - Math.abs(Math.sin(p));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * Pashmina viscose: lilitan leher yang pas, lalu ujung kain sesuai gaya.
 * sampir = disampirkan melintang dada ke satu bahu; panjang = satu sisi lebar jatuh sampai pinggang; rapi = dimasukkan ke kerah.
 */
function pashmina(mat: THREE.Material, style: Gaya) {
  const g = new THREE.Group();
  const wrap = (r0: number, r1: number, y0: number, drop: number, tilt: number, folds: number) =>
    surface(
      88,
      26,
      (u, v) => {
        const t = u * Math.PI * 2;
        const front = Math.max(0, Math.cos(t - tilt));
        const pleat = ridge(v * Math.PI * folds + 1.1 * Math.sin(t - tilt) + 0.4 * Math.sin(t * 2)) * Math.sin(Math.PI * v) * 0.0055;
        const r = mix(r0, r1, v ** 1.4) + pleat;
        return [Math.sin(t) * r, y0 + 0.03 * Math.abs(Math.sin(t)) * (1 - v) + 0.02 * Math.max(0, -Math.cos(t)) * (1 - v) - drop * v - 0.018 * front * v + 0.01 * Math.sin(t) * v, Math.cos(t) * r * (Math.cos(t) < 0 ? 0.9 - 0.32 * Math.cos(t) * (1 - v * 0.6) : 0.9) + 0.008 + 0.012 * front];
      },
      mat,
    );
  g.add(wrap(0.074, 0.09, -0.088, 0.115, 0.3, 3));
  g.add(wrap(0.079, 0.086, -0.1, 0.062, -0.5, 2));

  if (style === "sampir") {
    // dari satu sisi leher melebar menutup dada dan bahu seberang, tepinya turun miring
    g.add(
      surface(
        72,
        28,
        (u, v) => {
          const t = mix(-1.35, 2.25, u);
          const len = mix(0.035, 0.215, ease(Math.min(1, u * 1.35)));
          const s = v * len;
          const fan = (ridge(v * Math.PI * 2.6 - u * 3.2) - 0.45) * 0.02 * Math.sin(Math.PI * Math.min(1, v * 1.1)) * (0.4 + u * 0.6);
          const out = 1 - Math.exp(-s / 0.085); // keluar dari leher lalu jatuh mengikuti bahu
          const rx = mix(0.082, 0.248, out) + fan;
          const rz = mix(0.082, 0.15, out) + fan;
          const y = -0.128 - 0.1 * out - Math.max(0, s - 0.06) * 0.8 + fan * 0.5;
          return [Math.sin(t) * rx, y, Math.cos(t) * rz + 0.01];
        },
        mat,
      ),
    );
  } else if (style === "panjang") {
    const panel = (dir: number, back: boolean, len: number) =>
      surface(
        44,
        40,
        (u, v) => {
          const w = mix(0.1, 0.2, Math.min(1, v * 1.5));
          const cx = mix(0.025 * dir, 0.085 * dir, v ** 0.7);
          const x = cx + (u - 0.5) * w;
          const soft = (ridge(u * Math.PI * 2.5 + 0.6 - v * 0.8) - 0.4) * mix(0.011, 0.006, v);
          const chest = Math.sqrt(Math.max(0.05, 1 - (x / 0.25) ** 2)) * 0.142;
          const z = mix(0.088, chest, ease(Math.min(1, v * 4))) + soft + 0.01 * v;
          return [x, -0.14 - len * v - 0.05 * (u - 0.5) * dir * v, back ? -z : z];
        },
        mat,
      );
    g.add(panel(1, false, 0.45), panel(-1, true, 0.4));
  }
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
    // viscose: matte dan lembut, kilaunya hampir tidak ada
    const soft = new THREE.Color(face.warna).lerp(new THREE.Color("#FFFFFF"), 0.25);
    const cloth = new THREE.MeshPhysicalMaterial({ color: face.warna, roughness: 0.95, sheen: 0.3, sheenRoughness: 0.7, sheenColor: soft, side: THREE.DoubleSide });
    add("hijab", cloth);
    add("ciput", new THREE.MeshStandardMaterial({ color: face.gaya === "rapi" ? "#17130F" : new THREE.Color(face.warna).multiplyScalar(0.55), roughness: 0.95 }), false);
    g.add(pashmina(cloth, face.gaya ?? "rapi"));
  } else {
    add(face.rambut, new THREE.MeshStandardMaterial({ map: texture(`rambut_${face.rambut}.png`), color: tint(face.warna, "#787878"), roughness: 0.5, alphaTest: 0.45, side: THREE.DoubleSide }));
  }
  if (face.kacamata) g.add(glasses(face.mata));
  return g;
}
