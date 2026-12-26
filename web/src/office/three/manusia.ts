// Badan manusia berpakaian kantor: satu kulit utuh di atas rangka tulang, dengan gerak jalan dari data langkah manusia
// dan tangan yang benar-benar menuju benda yang dipegang. Bahan: MakeHuman (CC0), dirakit di aset/badan.
import * as THREE from "three";
import dataUrl from "../aset/badan/tubuh.bin?url";
import manifest from "../aset/badan/tubuh.json";

export type Atasan = "jas" | "kemeja" | "blus";
export interface Baju {
  atasan: Atasan;
  /** warna jas, kemeja, atau blus */
  warna: string;
  celana: string;
  /** kosong = tanpa dasi */
  dasi: "merah" | "biru" | null;
}
export type Barang = "doc" | "coffee" | "box" | null;

interface Bagian {
  n: number;
  uv: number;
  idx: number;
  t: number;
  p: number;
  nr: number;
  b: number;
  w: number;
}
interface Badan {
  /** letak titik nol kepala (three/head.ts) */
  kepala: number[];
  sendi: number[][];
  putar: number[][];
  bagian: Record<string, Bagian>;
}
const DATA = manifest as unknown as { k: number; tulang: string[]; induk: number[]; badan: Record<"pria" | "wanita", Badan> };
const IMAGES = import.meta.glob<string>("../aset/badan/*.jpg", { eager: true, query: "?url", import: "default" });

/** Tinggi asli model dikecilkan ke tinggi rata-rata orang Indonesia (sekitar 1,73 m dan 1,62 m). */
export const SKALA = 0.93;

let bin: Promise<ArrayBuffer> | undefined;
const textures = new Map<string, THREE.Texture>();
const dimuat: Promise<void>[] = [];
function texture(name: string, color = true) {
  let t = textures.get(name);
  if (!t) {
    const url = IMAGES[`../aset/badan/${name}.jpg`]!;
    let beres = () => {};
    dimuat.push(new Promise<void>((r) => (beres = r)));
    // gagal pun dianggap selesai: warna dasar bahan tetap tampil
    t = new THREE.TextureLoader().load(url, beres, undefined, beres);
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    textures.set(name, t);
  }
  return t;
}
/** kulit hitam di kiri, logam gesper di kanan */
let beltTex: THREE.DataTexture | undefined;
function belt() {
  if (!beltTex) {
    beltTex = new THREE.DataTexture(new Uint8Array([28, 24, 23, 255, 176, 172, 164, 255]), 2, 1);
    beltTex.colorSpace = THREE.SRGBColorSpace;
    beltTex.needsUpdate = true;
  }
  return beltTex;
}
const geos = new Map<string, THREE.BufferGeometry>();
function geometry(buf: ArrayBuffer, sex: "pria" | "wanita", name: string) {
  const key = `${sex}/${name}`;
  let g = geos.get(key);
  if (!g) {
    const p = DATA.badan[sex].bagian[name]!;
    g = new THREE.BufferGeometry();
    const src = new Int16Array(buf, p.p, p.n * 3);
    const pos = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) pos[i] = (src[i]! / 32767) * DATA.k + (i % 3 === 1 ? 1 : 0);
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(buf, p.nr, p.n * 3), 3, true));
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(buf, p.uv, p.n * 2), 2));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint8Array(buf, p.b, p.n * 4), 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(new Uint8Array(buf, p.w, p.n * 4), 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, p.idx, p.t), 1));
    geos.set(key, g);
  }
  return g;
}
function tint(want: string, avg: string) {
  const w = new THREE.Color(want);
  const a = new THREE.Color(avg);
  return new THREE.Color(w.r / a.r, w.g / a.g, w.b / a.b);
}

// ---------- langkah manusia: sudut sendi (derajat) sepanjang satu siklus, mulai saat tumit menyentuh lantai ----------
type Kurva = [number, number][];
const PINGGUL: Kurva = [[0, 27], [0.1, 24], [0.2, 15], [0.3, 5], [0.4, -4], [0.5, -10], [0.56, -8], [0.65, 6], [0.75, 21], [0.85, 29], [0.93, 29]];
const LUTUT: Kurva = [[0, 6], [0.07, 14], [0.14, 18], [0.25, 13], [0.36, 7], [0.44, 8], [0.52, 18], [0.6, 40], [0.7, 60], [0.76, 58], [0.85, 32], [0.93, 7]];
const TELAPAK: Kurva = [[0, 1], [0.06, -6], [0.12, -2], [0.25, 5], [0.4, 10], [0.48, 6], [0.56, -10], [0.62, -17], [0.7, -7], [0.8, 0], [0.92, 2]];
function sample(c: Kurva, p: number) {
  p -= Math.floor(p);
  let i = c.length - 1;
  while (i > 0 && c[i]![0] > p) i--;
  const at = (k: number): [number, number] => {
    const n = c.length;
    const w = Math.floor(k / n);
    const q = c[k - w * n]!;
    return [q[0] + w, q[1]];
  };
  const [a, b, d, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  const t = (p - b[0]) / (d[0] - b[0]);
  const m1 = ((d[1] - a[1]) / (d[0] - a[0])) * (d[0] - b[0]);
  const m2 = ((e[1] - b[1]) / (e[0] - b[0])) * (d[0] - b[0]);
  const t2 = t * t;
  const t3 = t2 * t;
  return ((2 * t3 - 3 * t2 + 1) * b[1] + (t3 - 2 * t2 + t) * m1 + (3 * t2 - 2 * t3) * d[1] + (t3 - t2) * m2) * (Math.PI / 180);
}

/** Batas badan di semua pose, supaya orang di luar layar tidak ikut digambar. */
const BATAS = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0.1), 1.3);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (t: number) => t * t * (3 - 2 * t);
/** Getaran halus tanpa pola yang terlihat berulang, -1..1. */
const noise = (t: number, s: number) => 0.5 * Math.sin(t + s * 7.1) + 0.3 * Math.sin(t * 1.73 + s * 3.3) + 0.2 * Math.sin(t * 2.91 + s * 1.7);
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const rx = (a: number) => new THREE.Quaternion().setFromAxisAngle(X, a);
const ry = (a: number) => new THREE.Quaternion().setFromAxisAngle(Y, a);
const eul = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, "YXZ"));
/** Bingkai tangan: jari ke arah `f`, telapak menghadap `p`. */
function handFrame(f: THREE.Vector3, p: THREE.Vector3) {
  const y = f.clone().normalize().negate();
  const z = p.clone().addScaledVector(y, -p.dot(y)).normalize();
  const x = y.clone().cross(z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/** Tujuan satu tangan dalam ruang badan. */
interface Raih {
  /** pergelangan tangan */
  at: THREE.Vector3;
  jari: THREE.Vector3;
  telapak: THREE.Vector3;
  /** arah siku */
  siku?: THREE.Vector3;
}

export interface Keadaan {
  moving: boolean;
  seated: boolean;
  typing: boolean;
  carry: Barang;
  /** jarak yang ditempuh sejak gambar sebelumnya (meter dunia) */
  jarak: number;
  /** perubahan arah hadap (radian per detik) */
  belok: number;
}

export class Manusia {
  readonly group = new THREE.Group();
  /** titik nol kepala: tempat memasang three/head.ts */
  readonly kepala = new THREE.Group();
  readonly tulang: Record<string, THREE.Object3D> = {};
  readonly pria: boolean;

  private data: Badan;
  private list: THREE.Object3D[] = [];
  private rest: Record<string, THREE.Quaternion> = {};
  private want: Record<string, THREE.Quaternion> = {};
  private handRest: THREE.Quaternion[] = [];
  private len: { l1: number; l2: number; thigh: number; shin: number; ankle: number };
  private phase = Math.random();
  private time = Math.random() * 100;
  private walk = 0;
  private sit = 0;
  private hipY: number;
  private items: Record<Exclude<Barang, null>, THREE.Object3D>;
  private seed = Math.random() * 10;
  /** kegiatan tangan saat duduk atau berdiri, berganti sendiri */
  private act = 0;
  private actUntil = 0;
  private sip = 0;
  private skeleton: THREE.Skeleton;

  constructor(pria: boolean, scale: number) {
    this.pria = pria;
    this.scale = scale;
    const d = (this.data = DATA.badan[pria ? "pria" : "wanita"]);
    const P = d.sendi.map((p) => v(p[0]!, p[1]!, p[2]!));
    const Q = d.putar.map((q) => new THREE.Quaternion(q[0], q[1], q[2], q[3]).normalize());
    DATA.tulang.forEach((name, i) => {
      const b = new THREE.Bone();
      const pi = DATA.induk[i]!;
      if (pi < 0) {
        b.position.copy(P[i]!);
        this.group.add(b);
      } else {
        const inv = Q[pi]!.clone().invert();
        b.position.copy(P[i]!).sub(P[pi]!).applyQuaternion(inv);
        this.list[pi]!.add(b);
        this.rest[name] = inv.multiply(Q[i]!);
      }
      this.list.push(b);
      this.tulang[name] = b;
      this.want[name] = new THREE.Quaternion();
    });
    this.skeleton = new THREE.Skeleton(
      this.list as THREE.Bone[],
      P.map((p, i) => new THREE.Matrix4().compose(p, Q[i]!, v(1, 1, 1)).invert()),
    );
    const at = (n: string) => P[DATA.tulang.indexOf(n)]!;
    this.len = { l1: at("armL").distanceTo(at("foreL")), l2: at("foreL").distanceTo(at("handL")), thigh: at("legL").distanceTo(at("kneeL")), shin: at("kneeL").distanceTo(at("footL")), ankle: at("footL").y };
    for (const s of ["L", "R"]) {
      const qf = Q[DATA.tulang.indexOf(`fore${s}`)]!;
      this.handRest.push(qf.clone().invert().multiply(Q[DATA.tulang.indexOf(`hand${s}`)]!));
      for (const f of ["f1", "f2", "th"]) this.want[f + s]!.copy(this.rest[f + s]!);
    }
    this.hipY = at("hips").y;
    this.kepala.position.set(d.kepala[0]!, d.kepala[1]!, d.kepala[2]!).sub(at("head"));
    this.tulang.head!.add(this.kepala);
    this.items = this.buildItems();
  }
  private scale: number;

  /** Memuat dan memasang pakaian. */
  async pakai(baju: Baju, skin: string) {
    bin ??= fetch(dataUrl).then((r) => {
      if (!r.ok) throw new Error(`Berkas badan gagal dimuat (${r.status})`);
      return r.arrayBuffer();
    });
    const buf = await bin.catch((e) => {
      bin = undefined;
      throw e;
    });
    const sex = this.pria ? "pria" : "wanita";
    const baru: THREE.Object3D[] = [];
    const add = (name: string, mat: THREE.Material) => {
      const m = new THREE.SkinnedMesh(geometry(buf, sex, name), mat);
      // bagian kecil tidak perlu ikut dihitung dalam peta bayangan
      m.castShadow = ["jas", "kemeja", "blus", "celana", "tangan"].includes(name);
      m.receiveShadow = true;
      m.boundingSphere = BATAS.clone();
      m.bind(this.skeleton, new THREE.Matrix4());
      m.visible = false; // tampil bersamaan setelah semua gambar kain siap
      baru.push(m);
      this.group.add(m);
    };
    const kain = (map: string, color: string, normal?: string, rough = 0.86) =>
      new THREE.MeshStandardMaterial({ map: texture(map), color: tint(color, "#C9C9C9"), roughness: rough, normalMap: normal ? texture(normal, false) : null, side: THREE.DoubleSide });
    const kulit = new THREE.MeshStandardMaterial({ map: texture(this.pria ? "tangan_pria" : "tangan_wanita"), color: tint(skin, "#D6AE8E"), roughness: 0.6 });
    if (baju.atasan === "jas") {
      add("jas", kain("jas", baju.warna));
      add("kerah", new THREE.MeshStandardMaterial({ map: texture(`kerah_${baju.dasi ?? "polos"}`), roughness: 0.8, side: THREE.DoubleSide }));
      add("manset", new THREE.MeshStandardMaterial({ color: "#E9E8E5", roughness: 0.85, side: THREE.DoubleSide }));
    } else {
      const men = baju.atasan === "kemeja" && this.pria;
      add(men ? "kemeja" : "blus", men ? kain("kemeja", baju.warna, "kemeja_n") : kain("blus", baju.warna, "blus_n"));
      add("dada", kulit);
      if (men) add("sabuk", new THREE.MeshStandardMaterial({ map: belt(), roughness: 0.42, metalness: 0.15 }));
    }
    add("celana", kain("jas", baju.celana));
    add("sepatu", new THREE.MeshStandardMaterial({ map: texture("sepatu"), color: new THREE.Color(2.2, 2.1, 2.05), roughness: 0.38 }));
    add("tangan", kulit);
    await Promise.all(dimuat);
    for (const m of baru) m.visible = true;
  }

  /** Kain (hijab) yang mengikuti kepala di atas dan dada di bawah. `pos` relatif ke titik nol kepala. */
  kain(geo: THREE.BufferGeometry, mat: THREE.Material, kepalaAt: (x: number, y: number, z: number) => number) {
    const p = geo.getAttribute("position") as THREE.BufferAttribute;
    const n = p.count;
    const si = new Uint8Array(n * 4);
    const sw = new Float32Array(n * 4);
    const head = DATA.tulang.indexOf("head");
    const chest = DATA.tulang.indexOf("chest");
    const o = this.data.kepala;
    for (let i = 0; i < n; i++) {
      const w = kepalaAt(p.getX(i), p.getY(i), p.getZ(i));
      si[i * 4] = head;
      si[i * 4 + 1] = chest;
      sw[i * 4] = w;
      sw[i * 4 + 1] = 1 - w;
      p.setXYZ(i, p.getX(i) + o[0]!, p.getY(i) + o[1]!, p.getZ(i) + o[2]!);
    }
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    const m = new THREE.SkinnedMesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    m.boundingSphere = BATAS.clone();
    m.bind(this.skeleton, new THREE.Matrix4());
    this.group.add(m);
    return m;
  }

  private buildItems() {
    const mat = (c: string, r = 0.7) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
    const put = (g: THREE.Group, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
      const o = new THREE.Mesh(geo, m);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      g.add(o);
      return o;
    };
    const doc = new THREE.Group();
    put(doc, new THREE.BoxGeometry(0.235, 0.32, 0.006), mat(["#2F3E5C", "#6B3A46", "#3F5E4A", "#3A3A40"][Math.floor(Math.random() * 4)]!, 0.55));
    put(doc, new THREE.BoxGeometry(0.21, 0.297, 0.006), mat("#FAFAF7", 0.9), 0, 0, 0.006);
    put(doc, new THREE.BoxGeometry(0.235, 0.32, 0.003), doc.children[0] instanceof THREE.Mesh ? (doc.children[0].material as THREE.Material) : mat("#2F3E5C"), 0, 0, 0.011);
    const cup = new THREE.Group();
    put(cup, new THREE.CylinderGeometry(0.039, 0.03, 0.105, 24), mat("#F7F5F0", 0.55));
    put(cup, new THREE.CylinderGeometry(0.041, 0.041, 0.011, 24), mat("#2A2A2E", 0.45), 0, 0.057, 0);
    put(cup, new THREE.CylinderGeometry(0.0385, 0.0345, 0.045, 24), mat("#A27A2C", 0.85));
    const box = new THREE.Group();
    put(box, new THREE.BoxGeometry(0.4, 0.26, 0.3), mat("#C39A66", 0.88));
    put(box, new THREE.BoxGeometry(0.402, 0.262, 0.055), mat("#D9C9A8", 0.45));
    const items = { doc, coffee: cup, box };
    for (const o of Object.values(items)) {
      o.visible = false;
      this.group.add(o);
    }
    return items;
  }

  /** Memindahkan benda ke induk lain (tangan, dada, atau meja) hanya bila perlu. */
  private hold(o: THREE.Object3D, parent: THREE.Object3D, pos: THREE.Vector3, q: THREE.Quaternion) {
    if (o.parent !== parent) parent.add(o);
    o.position.copy(pos);
    o.quaternion.copy(q);
  }

  update(dt: number, k: Keadaan) {
    const { len, want, tulang } = this;
    this.time += dt;
    const t = this.time;
    const sd = this.seed;
    this.walk += ((k.moving ? 1 : 0) - this.walk) * (1 - Math.exp(-dt * 6));
    this.sit = clamp(this.sit + (k.seated ? dt : -dt) / 0.8);
    const s = ease(this.sit);
    const w = this.walk * (1 - s);
    // satu siklus = dua langkah; panjangnya mengikuti panjang kaki supaya telapak tidak meluncur
    const cycle = (len.thigh + len.shin + len.ankle) * this.scale * 1.42;
    this.phase += k.jarak / cycle;
    const p = this.phase;
    const ph = p * Math.PI * 2;
    const c = Math.cos(ph);
    const sn = Math.sin(ph);
    const m = 1 / this.scale; // meter dunia -> satuan badan

    if (t > this.actUntil) {
      this.act = Math.random();
      this.actUntil = t + 4 + Math.random() * 7;
      if (k.carry === "coffee" && !k.moving && Math.random() < 0.6) this.sip = 1;
    }
    this.sip = Math.max(0, this.sip - dt / 3.2);

    // ----- kaki -----
    const seatHip = 0.565 * m;
    const kneeH = len.shin + len.ankle;
    const sitHip = Math.PI / 2 - Math.asin(clamp((seatHip - kneeH) / len.thigh, -0.3, 0.6));
    const stand = noise(t * 0.32, sd) * (1 - w) * (1 - s); // berat badan berpindah kaki
    const list = 0.05 * sn * w + 0.045 * stand;
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const S = i ? "R" : "L";
      const side = i ? -1 : 1;
      const q = p + i * 0.5;
      const relax = clamp(-stand * side) * 0.16; // kaki yang tidak menumpu sedikit menekuk
      let hip = lerp(0.03 + relax, sample(PINGGUL, q), w);
      let knee = lerp(0.05 + relax * 1.9, sample(LUTUT, q), w);
      let foot = lerp(knee - hip, sample(TELAPAK, q), w);
      const fwd = 0.1 * (i ? 1 : -1) * Math.sign(noise(sd * 9, 1)) + 0.04 * noise(t * 0.2, sd + i);
      hip = lerp(hip, sitHip, s);
      knee = lerp(knee, sitHip + fwd, s);
      foot = lerp(foot, knee - hip, s);
      want[`leg${S}`]!.copy(eul(-hip, side * lerp(0.07, 0.12, s), -list + side * lerp(0.035 * (1 - w), 0.09, s)));
      want[`knee${S}`]!.copy(rx(knee));
      want[`foot${S}`]!.copy(rx(-foot));
      // jari kaki menekuk saat tumit terangkat
      const pitch = -hip + knee - foot;
      want[`toe${S}`]!.copy(rx(-clamp(pitch, 0, 0.5) * 0.8 * w));
      const low = Math.max(len.ankle * Math.cos(pitch) + 0.13 * Math.sin(pitch), len.ankle * Math.cos(pitch) - 0.05 * Math.sin(pitch));
      drop = Math.max(drop, len.thigh * Math.cos(hip) + len.shin * Math.cos(knee - hip) + low);
    }
    this.hipY += (lerp(drop, seatHip, s) - this.hipY) * (1 - Math.exp(-dt * 24));
    const getUp = Math.sin(Math.PI * this.sit); // condong ke depan saat duduk dan berdiri
    const hips = tulang.hips!;
    hips.position.set(0.018 * sn * w + 0.022 * stand, this.hipY, 0);
    this.group.position.z = -0.06 * s;

    // ----- badan: pinggul dan bahu berputar berlawanan -----
    const breath = Math.sin(t * 1.55);
    const lean = s * (k.typing ? 0.1 + 0.04 * noise(t * 0.25, sd) : 0.02 + 0.05 * noise(t * 0.2, sd));
    want.hips!.copy(eul(0.03 * w + s * -0.04 + getUp * 0.3, -0.09 * c * w + 0.05 * stand, list - 0.05 * clamp(k.belok, -3, 3) * w * 0.4));
    want.spine!.copy(eul(0.02 + lean + getUp * 0.18, 0.11 * c * w - 0.03 * stand, -list * 0.7));
    want.chest!.copy(eul(0.02 + lean * 0.7 + 0.008 * breath, 0.08 * c * w + 0.04 * noise(t * 0.27, sd + 3) * (1 - w), -list * 0.45));
    // kepala tetap menghadap ke depan, sesekali menoleh
    const look = k.moving ? 0.1 * noise(t * 0.5, sd + 5) : (k.typing ? 0.16 : 0.42) * noise(t * 0.36, sd + 5);
    const nod = k.seated && k.typing ? 0.1 + 0.1 * Math.max(0, noise(t * 0.4, sd + 8)) : 0.05 * noise(t * 0.45, sd + 8);
    const sipAmt = Math.sin(Math.PI * clamp(this.sip * 1.25 - 0.12)) ** 0.7 || 0;
    want.neck!.copy(eul(-0.02 - lean * 0.8 + nod * 0.4 - 0.12 * sipAmt, look * 0.4 - 0.05 * c * w, 0.04 * noise(t * 0.3, sd + 6)));
    want.head!.copy(eul(-lean * 0.7 + nod * 0.6 - getUp * 0.3 - 0.1 * sipAmt, look * 0.6 - 0.05 * c * w, 0.03 * noise(t * 0.33, sd + 7)));

    // ----- benda yang dipegang -----
    const carry = k.carry;
    const onDesk = s > 0.5 && carry === "doc"; // duduk: berkas diletakkan di meja, bukan menempel di dada
    const cupDesk = s > 0.5 && carry === "coffee" && k.typing;
    for (const [n, o] of Object.entries(this.items)) o.visible = carry === n;
    const chestY = tulang.hips!.position.y + (this.data.sendi[2]![1]! - this.data.sendi[0]![1]!);
    const front = this.pria ? 0.165 : 0.15;
    const reach: (Raih | null)[] = [null, null];
    const grip = [0.22, 0.22];
    const deskY = 0.775 * m;
    const deskZ = (z: number) => (z + 0.06) * m;

    if (s > 0.35 && carry !== "box") {
      if (k.typing) {
        const typing = noise(t * 0.5, sd + 2) > -0.35;
        const mouse = this.act > 0.68;
        for (let i = 0; i < 2; i++) {
          const side = i ? -1 : 1;
          const rate = 9 + i * 1.7;
          const tap = typing && !(mouse && i) ? Math.max(0, Math.sin(t * rate + i)) * Math.max(0, Math.sin(t * 2.3 + i * 2)) : 0;
          const drift = 0.018 * noise(t * 2.2, sd + i);
          const x = mouse && i ? -0.32 + 0.02 * noise(t * 1.3, sd) : side * 0.1 + drift;
          reach[i] = { at: v(x * m, deskY + 0.042 + 0.006 * tap, deskZ(0.36)), jari: v(-side * 0.18, -0.16, 1), telapak: v(-side * 0.12, -1, -0.1) };
          grip[i] = mouse && i ? 0.3 : 0.42 + 0.22 * tap;
        }
        if (onDesk && this.act < 0.45) {
          reach[0] = { at: v(0.27 * m, deskY + 0.035, deskZ(0.33)), jari: v(0.05, -0.1, 1), telapak: v(-0.1, -1, 0) };
          grip[0] = 0.15;
        }
      } else {
        for (let i = 0; i < 2; i++) {
          const side = i ? -1 : 1;
          reach[i] = { at: v(side * 0.13 * m, deskY + 0.05, deskZ(0.27)), jari: v(-side * 0.75, -0.05, 0.7), telapak: v(-side * 0.25, -1, -0.1) };
          grip[i] = 0.35;
        }
        // berbicara sambil menggerakkan tangan
        if (this.act > 0.55 && carry !== "coffee") {
          const i = this.act > 0.8 ? 0 : 1;
          const side = i ? -1 : 1;
          reach[i] = { at: v(side * (0.2 + 0.03 * noise(t * 2.1, sd)), chestY + 0.02 + 0.05 * noise(t * 2.6, sd + 1), 0.3), jari: v(-side * 0.25, 0.35, 1), telapak: v(-side * 0.8, 0.5, -0.1) };
        }
      }
    } else if (s < 0.35 && !carry && w < 0.3 && this.act > 0.62) {
      // berdiri santai dengan tangan bertaut di depan
      reach[0] = { at: v(0.085, chestY - 0.17, front + 0.05), jari: v(-1, -0.45, 0.1), telapak: v(-0.1, 0.1, -1) };
      reach[1] = { at: v(-0.075, chestY - 0.165, front + 0.075), jari: v(1, -0.5, 0.05), telapak: v(0.1, 0.1, -1) };
      grip[0] = grip[1] = 0.45;
    }
    if (carry === "doc" && !onDesk) {
      // map didekap lengan kiri di depan badan
      reach[0] = { at: v(0.115, chestY - 0.02, front + 0.05), jari: v(-1, 0.1, 0.12), telapak: v(0.05, 0.1, -1), siku: v(0.8, -1, -0.5) };
      grip[0] = 0.16;
      this.hold(this.items.doc, tulang.chest!, v(0.045, 0.02, front + 0.008), eul(-0.1, 0.06, 0.1));
    } else if (carry === "doc") this.hold(this.items.doc, this.group, v(0.3 * m, deskY + 0.006, deskZ(0.5)), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, -0.12)));
    if (carry === "coffee" && !cupDesk) {
      const up = sipAmt;
      const mouth = this.data.kepala[1]! - this.data.sendi[0]![1]! + tulang.hips!.position.y - 0.085;
      const base = v(-0.185, chestY - 0.03, 0.24);
      const drink = v(-0.085, mouth - 0.035, 0.18);
      reach[1] = { at: base.lerp(drink, up), jari: v(lerp(0.3, 0.85, up), 0.02, lerp(1, 0.55, up)), telapak: v(1, 0, lerp(-0.3, -0.9, up)), siku: v(-0.7, -1, -0.3) };
      grip[1] = 0.78;
      this.hold(this.items.coffee, tulang.handR!, v(0, -0.088, 0.05), new THREE.Quaternion().setFromUnitVectors(Y, v(-1, 0, 0)));
    } else if (carry === "coffee") this.hold(this.items.coffee, this.group, v(0.36 * m, deskY + 0.052, deskZ(0.42)), new THREE.Quaternion());
    if (carry === "box") {
      const y = chestY - 0.07;
      this.hold(this.items.box, tulang.chest!, v(0, y - chestY, front + 0.17), eul(-0.08, 0, 0));
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1;
        reach[i] = { at: v(side * 0.222, y - 0.075, front + 0.09), jari: v(-side * 0.1, 0.05, 1), telapak: v(-side, 0.25, 0), siku: v(side * 0.6, -1, -0.6) };
        grip[i] = 0.12;
      }
    }

    // ----- bahu dan lengan -----
    // badan digerakkan dulu, karena arah lengan dihitung dari letak bahu yang sebenarnya
    const gait = 1 - Math.exp(-dt * lerp(9, 28, w));
    const soft = 1 - Math.exp(-dt * 9);
    for (const n of ["hips", "spine", "chest", "neck", "head"]) tulang[n]!.quaternion.slerp(want[n]!, lerp(soft, gait, w));
    for (const S of ["L", "R"]) for (const n of ["leg", "knee", "foot", "toe"]) tulang[n + S]!.quaternion.slerp(want[n + S]!, s > 0 && s < 1 ? 1 - Math.exp(-dt * 16) : gait);
    for (let i = 0; i < 2; i++) {
      const S = i ? "R" : "L";
      const side = i ? -1 : 1;
      const clav = tulang[`clav${S}`]!;
      const swing = -Math.cos(ph - 0.25 + i * Math.PI); // lengan kiri maju bersama kaki kanan
      clav.quaternion.slerp(eul(0, side * -0.05 * swing * w, side * (0.012 * breath * (1 - w) - 0.13)), soft);
      const r = reach[i];
      const qa = new THREE.Quaternion();
      const qf = new THREE.Quaternion();
      const qh = new THREE.Quaternion();
      if (r) this.solve(i, clav, r, qa, qf, qh);
      else {
        const amp = carry ? 0.17 : 0.29;
        const flex = lerp(0.03 + 0.03 * noise(t * 0.5, sd + i), 0.03 + amp * swing, w);
        const elbow = lerp(0.2 + 0.05 * noise(t * 0.4, sd + 4 + i), 0.3 + 0.2 * -Math.cos(ph - 0.7 + i * Math.PI), w);
        qa.copy(eul(-flex, side * -0.12, side * (0.19 + 0.015 * noise(t * 0.4, sd + i))));
        qf.copy(rx(-elbow));
        qh.copy(handFrame(v(0, -1, 0.1 + 0.1 * -Math.cos(ph - 1.1 + i * Math.PI) * w), v(-side, 0, -0.35)));
      }
      // putaran telapak dibagi ke lengan bawah supaya pergelangan tidak terpuntir
      const dev = qh.clone().multiply(this.handRest[i]!.clone().invert());
      const tw = 2 * Math.atan2(dev.y, dev.w);
      const half = Math.atan2(Math.sin(tw), Math.cos(tw)) * 0.5;
      const rate = r ? 1 - Math.exp(-dt * 11) : lerp(soft, 1 - Math.exp(-dt * 16), w);
      tulang[`arm${S}`]!.quaternion.slerp(qa, rate);
      tulang[`fore${S}`]!.quaternion.slerp(qf, rate);
      tulang[`twist${S}`]!.quaternion.slerp(ry(half), rate);
      tulang[`hand${S}`]!.quaternion.slerp(ry(-half).multiply(qh), rate);
      const g = grip[i]!;
      tulang[`f1${S}`]!.quaternion.slerp(this.rest[`f1${S}`]!.clone().multiply(rx(-g * 1.1)), rate);
      tulang[`f2${S}`]!.quaternion.slerp(this.rest[`f2${S}`]!.clone().multiply(rx(-g * 1.35)), rate);
      tulang[`th${S}`]!.quaternion.slerp(this.rest[`th${S}`]!.clone().multiply(rx(-g * 0.5)), rate);
    }
  }

  /** Lengan dua ruas menuju titik tujuan: siku jatuh ke bawah dan agak ke luar. */
  private solve(i: number, clav: THREE.Object3D, r: Raih, qa: THREE.Quaternion, qf: THREE.Quaternion, qh: THREE.Quaternion) {
    const { l1, l2 } = this.len;
    const side = i ? -1 : 1;
    const mat = new THREE.Matrix4();
    for (let o: THREE.Object3D | null = clav; o && o !== this.group; o = o.parent) {
      o.updateMatrix();
      mat.premultiply(o.matrix);
    }
    const inv = mat.clone().invert();
    const shoulder = this.tulang[`arm${i ? "R" : "L"}`]!.position;
    const to = r.at.clone().applyMatrix4(inv).sub(shoulder);
    const d = Math.min(to.length(), (l1 + l2) * 0.985);
    to.normalize();
    const pole = (r.siku ?? v(side * 0.45, -1, -0.45)).clone().transformDirection(inv);
    pole.addScaledVector(to, -pole.dot(to)).normalize();
    const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
    const u = to.clone().multiplyScalar(cosA).addScaledVector(pole, Math.sqrt(1 - cosA * cosA));
    const f = to.clone().multiplyScalar(d).addScaledVector(u, -l1).normalize();
    const y = u.clone().negate();
    const z = f.clone().addScaledVector(u, -f.dot(u)).normalize();
    const x = y.clone().cross(z);
    qa.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    qf.setFromAxisAngle(X, -Math.acos(clamp(u.dot(f), -1, 1)));
    const h = handFrame(r.jari.clone().transformDirection(inv), r.telapak.clone().transformDirection(inv));
    qh.copy(qa.clone().multiply(qf).invert().multiply(h));
  }
}
