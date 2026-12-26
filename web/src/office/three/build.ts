// Bangunan dan perabot kantor 3D. Satuan meter; denah dari layout.ts (50 satuan = 1 m).
import * as THREE from "three";
import { CORR_BOTTOM, CORR_TOP, MEETING, PANTRY_SEATS, PANTRY_TABLE, ROOMS, S, SEATS, SPOTS, toWorld, type Face, type FloorKind, type Seat } from "../layout.ts";
import { carpetTexture, chatWallTexture, concreteTexture, labelTexture, screenTexture, tileTexture, woodTexture, type ScreenKind } from "./textures.ts";

export const WALL_H = 1.1;
const NORTH_H = 2.9;

/** Waktu angin, dipakai bersama oleh semua daun. */
export const WIND = { value: 0 };

/** Derau halus yang bisa diulang; dibaca dari tekstur supaya ringan di GPU laptop. */
function noiseTexture() {
  const N = 256;
  const out = new Uint8Array(N * N * 4);
  let s = 9;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 4294967296);
  const layer = (cells: number) => {
    const g = Float32Array.from({ length: cells * cells }, rnd);
    return (x: number, y: number) => {
      const fx = (x / N) * cells;
      const fy = (y / N) * cells;
      const a = Math.floor(fx);
      const c = Math.floor(fy);
      const u = (fx - a) ** 2 * (3 - 2 * (fx - a));
      const v = (fy - c) ** 2 * (3 - 2 * (fy - c));
      const at = (p: number, q: number) => g[(q % cells) * cells + (p % cells)]!;
      return (at(a, c) * (1 - u) + at(a + 1, c) * u) * (1 - v) + (at(a, c + 1) * (1 - u) + at(a + 1, c + 1) * u) * v;
    };
  };
  const [l1, l2, l3] = [layer(8), layer(32), layer(128)];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) out.set([255 * (l1!(x, y) * 0.6 + l2!(x, y) * 0.4), 255 * l3!(x, y), 0, 255], (y * N + x) * 4);
  const t = new THREE.DataTexture(out, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
const HAND = { value: noiseTexture() };

function handmadeCompile(s: THREE.WebGLProgramParametersWithUniforms) {
  s.uniforms.uHand = HAND;
  s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vHand;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvHand = position;");
  s.fragmentShader = s.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vHand; uniform sampler2D uHand;")
    .replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      vec2 hUv = vHand.xz * 0.27 + vHand.y * vec2(0.23, 0.31);
      float hA = texture2D(uHand, hUv).r;
      float hB = texture2D(uHand, hUv * 1.7).g;
      diffuseColor.rgb *= 0.88 + 0.22 * hA + (hB - 0.5) * 0.18;`,
    )
    .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + (hA - 0.5) * 0.3, 0.05, 1.0);");
}

/** Permukaan seperti buatan tangan: belang halus, butiran, dan kilap yang tidak rata. */
export function handmade<T extends THREE.MeshStandardMaterial>(m: T): T {
  m.onBeforeCompile = handmadeCompile;
  return m;
}

/** Bilah daun melengkung. bend: seberapa jauh merunduk. */
export function leafGeometry(len: number, width: number, bend: number) {
  const g = new THREE.PlaneGeometry(1, 1, 4, 8);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5;
    const x = p.getX(i) * 2;
    const w = width * Math.sin(Math.PI * Math.min(1, t * 0.93 + 0.07)) ** 0.75;
    const a = t * bend + 0.12;
    p.setXYZ(i, (x * w) / 2, len * t * Math.cos(a * 0.85) + Math.abs(x) * w * 0.18, len * t * Math.sin(a));
  }
  g.computeVertexNormals();
  return g;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
export function std(color: string, roughness = 0.7, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) {
  const key = `${color}|${roughness}|${metalness}|${JSON.stringify(extra)}`;
  let m = matCache.get(key);
  if (!m) {
    m = handmade(new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));
    matCache.set(key, m);
  }
  return m;
}

const M = {
  wall: () => std("#F0E3C8", 0.92),
  cap: () => std("#6B3F28", 0.8),
  white: () => std("#F5E9D2", 0.55),
  oak: () => std("#C99556", 0.5),
  walnut: () => std("#6A4022", 0.42),
  charcoal: () => std("#3A2E27", 0.65),
  black: () => std("#17181B", 0.4),
  alu: () => std("#B9BDC2", 0.32, 0.75),
  steel: () => std("#D4D6D9", 0.28, 0.8),
  mesh: () => std("#3D3A38", 0.9),
  leather: () => std("#3B2A20", 0.45),
  fabric: () => std("#6E7C7D", 0.95),
  fabricWarm: () => std("#C8763F", 0.95),
  stone: () => std("#E4E1DA", 0.35),
  pot: () => std("#B9653D", 0.8),
  potDark: () => std("#8A4A2E", 0.8),
  soil: () => std("#3B2E22", 1),
  paper: () => std("#FAFAF7", 0.9),
  glass: () => std("#D6E7EE", 0.05, 0, { transparent: true, opacity: 0.22, depthWrite: false }),
};

const LEAVES = ["#5C8C2E", "#74A336", "#4A7A2C", "#8DB43E"];
const BOXES = ["#C39A66", "#B78D5C", "#D0A874", "#BE9561"];

export interface OfficeHandles {
  screens: THREE.MeshBasicMaterial[];
  waScreen: THREE.MeshBasicMaterial;
  paper: THREE.Mesh;
  printerLed: THREE.MeshStandardMaterial;
  core: THREE.Group;
  rings: THREE.Mesh[];
  coreLight: THREE.PointLight;
  coreMat: THREE.MeshStandardMaterial;
  leds: THREE.MeshStandardMaterial[];
  ownerRing: THREE.Mesh;
  waRing: THREE.Mesh;
  lampShade: THREE.MeshStandardMaterial;
}

// ---------- helper ----------

const W = (x: number, y: number) => toWorld(x, y);
const m = (px: number) => px * S;

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], cast = true, receive = true) {
  const o = new THREE.Mesh(geo, mat);
  o.castShadow = cast;
  o.receiveShadow = receive;
  return o;
}

function box(parent: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material | THREE.Material[], x: number, y: number, z: number, cast = true) {
  const o = mesh(new THREE.BoxGeometry(w, h, d), mat, cast);
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

function cyl(parent: THREE.Object3D, rt: number, rb: number, h: number, mat: THREE.Material, x: number, y: number, z: number, seg = 20, cast = true) {
  const o = mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, cast);
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

const faceRot = (f: Face) => (f === "n" ? 0 : f === "s" ? Math.PI : f === "e" ? -Math.PI / 2 : Math.PI / 2);

/** Grup di titik denah, diputar supaya "depan" lokal (-z) mengarah ke `face`. */
function placed(parent: THREE.Object3D, x: number, y: number, face: Face = "n") {
  const g = new THREE.Group();
  const p = W(x, y);
  g.position.set(p.x, 0, p.z);
  g.rotation.y = faceRot(face);
  parent.add(g);
  return g;
}

// ---------- perabot ----------

function officeChair(parent: THREE.Object3D, exec = false) {
  const g = new THREE.Group();
  const frame = M.black();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = box(g, 0.05, 0.03, 0.3, frame, Math.sin(a) * 0.15, 0.07, Math.cos(a) * 0.15, false);
    leg.rotation.y = a;
    const wheel = mesh(new THREE.SphereGeometry(0.028, 10, 8), frame, false);
    wheel.position.set(Math.sin(a) * 0.29, 0.03, Math.cos(a) * 0.29);
    g.add(wheel);
  }
  cyl(g, 0.022, 0.03, 0.32, M.alu(), 0, 0.24, 0, 12, false);
  const seatMat = exec ? M.leather() : M.mesh();
  const seat = box(g, 0.5, 0.075, 0.48, seatMat, 0, 0.44, 0);
  seat.geometry = new THREE.BoxGeometry(0.5, 0.075, 0.48, 1, 1, 1);
  box(g, 0.05, 0.32, 0.03, frame, 0, 0.6, 0.24, false);
  const back = box(g, 0.46, exec ? 0.78 : 0.56, 0.06, seatMat, 0, exec ? 0.98 : 0.86, 0.27);
  back.rotation.x = 0.1;
  for (const sx of [-1, 1]) {
    box(g, 0.04, 0.2, 0.04, frame, sx * 0.27, 0.56, 0.02, false);
    box(g, 0.06, 0.03, 0.26, frame, sx * 0.27, 0.66, 0.02, false);
  }
  parent.add(g);
  return g;
}

function cafeChair(parent: THREE.Object3D) {
  const g = new THREE.Group();
  const wood = M.oak();
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const)
    cyl(g, 0.016, 0.014, 0.45, M.black(), sx * 0.18, 0.225, sz * 0.18, 8, false);
  box(g, 0.44, 0.04, 0.42, wood, 0, 0.46, 0);
  const back = box(g, 0.42, 0.32, 0.03, wood, 0, 0.66, 0.2);
  back.rotation.x = 0.08;
  parent.add(g);
  return g;
}

function plant(parent: THREE.Object3D, x: number, y: number, s = 1, dark = false) {
  const g = placed(parent, x, y);
  cyl(g, 0.2 * s, 0.15 * s, 0.38 * s, dark ? M.potDark() : M.pot(), 0, 0.19 * s, 0, 18);
  cyl(g, 0.185 * s, 0.185 * s, 0.01, M.soil(), 0, 0.375 * s, 0, 16, false);
  const n = 11 + Math.round(s * 4);
  for (let i = 0; i < n; i++) {
    const a = i * 2.4;
    const leaf = mesh(leafGeometry((0.72 + (i % 4) * 0.13) * s, 0.2 * s, 0.35 + ((i * 7) % 5) * 0.2), std(LEAVES[i % LEAVES.length]!, 0.5, 0, { side: THREE.DoubleSide }), true, true);
    leaf.position.set(Math.sin(a) * 0.06 * s, 0.36 * s, Math.cos(a) * 0.06 * s);
    leaf.rotation.y = a;
    g.add(leaf);
  }
  return g;
}

function desk(parent: THREE.Object3D, seat: Seat, screen: ScreenKind, screens: THREE.MeshBasicMaterial[], idx: number) {
  const g = placed(parent, seat.x, seat.y, seat.face);
  const big = Boolean(seat.big);
  const w = big ? 2.2 : 1.4;
  const d = big ? 0.9 : 0.7;
  const zc = -(0.3 + d / 2);
  const top = big ? M.walnut() : M.white();
  box(g, w, 0.035, d, top, 0, 0.74, zc);
  const legMat = big ? M.black() : M.charcoal();
  for (const sx of [-1, 1]) box(g, 0.04, 0.72, d - 0.08, legMat, sx * (w / 2 - 0.05), 0.36, zc);
  box(g, w - 0.12, 0.34, 0.02, legMat, 0, 0.5, -(0.3 + d - 0.06), false);

  // monitor menghadap orang yang duduk
  const mw = big ? 0.78 : 0.6;
  const mh = big ? 0.44 : 0.36;
  const mz = -(0.3 + d - 0.2);
  box(g, 0.24, 0.012, 0.17, M.black(), 0, 0.763, mz, false);
  box(g, 0.035, 0.3, 0.025, M.black(), 0, 0.9, mz - 0.04, false);
  const frame = box(g, mw, mh, 0.03, M.black(), 0, 1.06 + mh / 2 - 0.15, mz);
  const scrMat = new THREE.MeshBasicMaterial({ map: screenTexture(screen, idx + 1), toneMapped: false });
  screens.push(scrMat);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(mw - 0.025, mh - 0.025), scrMat);
  scr.position.set(0, frame.position.y, mz + 0.016);
  g.add(scr);

  box(g, 0.44, 0.018, 0.14, M.charcoal(), 0, 0.766, -0.48, false);
  const mouse = mesh(new THREE.SphereGeometry(0.03, 12, 8), M.charcoal(), false);
  mouse.scale.set(1, 0.45, 1.5);
  mouse.position.set(0.32, 0.765, -0.48);
  g.add(mouse);

  // PC di bawah meja, lampu depan menyala
  if (!big) {
    box(g, 0.2, 0.44, 0.42, M.black(), w / 2 - 0.22, 0.22, zc);
    const led = box(g, 0.004, 0.2, 0.01, std("#9CC3FF", 0.5, 0, { emissive: "#7FAEFF", emissiveIntensity: 1.2 }), w / 2 - 0.22 - 0.06, 0.3, zc + 0.212, false);
    led.rotation.y = Math.PI / 2;
  } else {
    // laptop di samping monitor
    box(g, 0.34, 0.012, 0.24, M.alu(), -0.62, 0.763, -0.6, false);
    const lid = box(g, 0.34, 0.23, 0.01, M.alu(), -0.62, 0.88, -0.72, false);
    lid.rotation.x = -0.25;
  }

  // barang kecil yang membuat meja terasa dipakai
  if (idx % 3 !== 1) {
    cyl(g, 0.04, 0.035, 0.095, std(idx % 2 ? "#FFFFFF" : "#C9A24D", 0.5), -w / 2 + 0.22, 0.805, -0.48, 14, false);
  }
  if (idx % 2 === 0) box(g, 0.21, 0.025, 0.29, M.paper(), -w / 2 + 0.3, 0.77, -(0.3 + d - 0.22), false).rotation.y = 0.2;
  if (idx % 4 === 3) {
    const p = plant(g, 0, 0, 0.32);
    p.position.set(w / 2 - 0.15, 0.757, -(0.3 + d - 0.15));
  }

  const chair = officeChair(placed(parent, seat.x, seat.y, seat.face), big);
  void chair;
  return g;
}

const floorFor = (kind: FloorKind, wM: number, hM: number) => handmade(floorBase(kind, wM, hM));

function floorBase(kind: FloorKind, wM: number, hM: number): THREE.MeshStandardMaterial {
  switch (kind) {
    case "wood":
      return new THREE.MeshStandardMaterial({ map: woodTexture([wM / 1.2, hM / 1.2]), roughness: 0.55 });
    case "carpet":
      return new THREE.MeshStandardMaterial({ map: carpetTexture("#A68A63", [wM, hM]), roughness: 1 });
    case "carpetCool":
      return new THREE.MeshStandardMaterial({ map: carpetTexture("#6F8078", [wM, hM], 9), roughness: 1 });
    case "tile":
      return new THREE.MeshStandardMaterial({ map: tileTexture([wM / 1.2, hM / 1.2]), roughness: 0.3 });
    case "vinyl":
      return new THREE.MeshStandardMaterial({ map: concreteTexture("#D3BE98", [wM / 4, hM / 4], 21), roughness: 0.6 });
    case "epoxy":
      return new THREE.MeshStandardMaterial({ color: "#2C2C33", roughness: 0.22, metalness: 0.3 });
    case "concrete":
      return new THREE.MeshStandardMaterial({ map: concreteTexture("#B8A587", [wM / 4, hM / 4], 5), roughness: 0.75 });
  }
}

/** Dinding terpotong (gaya maket): sisi atas berwarna gelap. */
function wall(
  parent: THREE.Object3D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  t: number,
  h: number,
  /** [sisi negatif (barat/utara), sisi positif (timur/selatan)] */
  sides: [THREE.Material, THREE.Material] = [M.wall(), M.wall()],
) {
  const a = W(x1, y1);
  const b = W(x2, y2);
  const horiz = Math.abs(y1 - y2) < 0.01;
  const len = (horiz ? Math.abs(b.x - a.x) : Math.abs(b.z - a.z)) + t;
  if (len < t + 0.01) return;
  const [neg, pos] = sides;
  const end = M.wall();
  const mats = horiz ? [end, end, M.cap(), end, pos, neg] : [pos, neg, M.cap(), end, end, end];
  const o = mesh(new THREE.BoxGeometry(horiz ? len : t, h, horiz ? t : len), mats);
  o.position.set((a.x + b.x) / 2, h / 2, (a.z + b.z) / 2);
  parent.add(o);
}

function glassWall(parent: THREE.Object3D, x1: number, x2: number, y: number) {
  const a = W(x1, y);
  const b = W(x2, y);
  const len = b.x - a.x;
  if (len < 0.05) return;
  const cx = (a.x + b.x) / 2;
  box(parent, len, WALL_H - 0.08, 0.02, M.glass(), cx, (WALL_H - 0.08) / 2 + 0.04, a.z, false);
  box(parent, len, 0.04, 0.06, M.alu(), cx, WALL_H - 0.02, a.z, false);
  box(parent, len, 0.05, 0.06, M.alu(), cx, 0.025, a.z, false);
  const n = Math.max(1, Math.round(len / 1.2));
  for (let i = 0; i <= n; i++) box(parent, 0.035, WALL_H, 0.05, M.alu(), a.x + (len * i) / n, WALL_H / 2, a.z, false);
}

function floorLabel(parent: THREE.Object3D, text: string, x: number, z: number, color: string, h = 0.3) {
  const { texture, aspect, used } = labelTexture(text, color);
  texture.repeat.set(used, 1);
  const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
  const p = new THREE.Mesh(new THREE.PlaneGeometry(h * aspect, h), mat);
  p.rotation.x = -Math.PI / 2;
  p.position.set(x + (h * aspect) / 2, 0.012, z);
  parent.add(p);
}

// ---------- kantor ----------

export function buildOffice(scene: THREE.Scene): OfficeHandles {
  const root = new THREE.Group();
  scene.add(root);
  const screens: THREE.MeshBasicMaterial[] = [];
  const lampShade = std("#EFE7D8", 0.9, 0, { emissive: "#FFC980", emissiveIntensity: 0.25 });

  // dasar bangunan dan bayangan di "meja maket"
  const base = W(10, 10);
  const baseEnd = W(1590, 890);
  box(root, baseEnd.x - base.x, 0.3, baseEnd.z - base.z, std("#6B4A33", 0.85), 0, -0.15, 0, false).receiveShadow = true;

  // lantai
  for (const r of ROOMS) {
    const wM = m(r.w);
    const hM = m(r.h);
    const f = mesh(new THREE.PlaneGeometry(wM, hM), floorFor(r.floor, wM, hM), false, true);
    f.rotation.x = -Math.PI / 2;
    const c = W(r.x + r.w / 2, r.y + r.h / 2);
    f.position.set(c.x, 0.004, c.z);
    root.add(f);
  }
  const corr = mesh(
    new THREE.PlaneGeometry(m(1560), m(CORR_BOTTOM - CORR_TOP)),
    new THREE.MeshStandardMaterial({ map: concreteTexture("#DCC7A0", [m(1560) / 4, 0.4], 2), roughness: 0.38, metalness: 0.05 }),
    false,
    true,
  );
  corr.rotation.x = -Math.PI / 2;
  corr.position.set(W(800, 0).x, 0.004, W(0, (CORR_TOP + CORR_BOTTOM) / 2).z);
  root.add(corr);

  // ---------- dinding ----------
  // luar: utara tinggi berjendela, sisi lain terpotong
  wall(root, 20, 880, 1580, 880, 0.22, WALL_H);
  wall(root, 20, 20, 20, 880, 0.22, WALL_H);
  wall(root, 1580, 20, 1580, 880, 0.22, WALL_H);

  const nz = W(0, 20).z;
  const wallMat = M.wall();
  const north = new THREE.Group();
  root.add(north);
  const x0 = W(20, 0).x - 0.11;
  const x1 = W(1580, 0).x + 0.11;
  box(north, x1 - x0, 0.85, 0.22, wallMat, (x0 + x1) / 2, 0.425, nz);
  box(north, x1 - x0, NORTH_H - 2.45, 0.22, [wallMat, wallMat, M.cap(), wallMat, wallMat, wallMat], (x0 + x1) / 2, (2.45 + NORTH_H) / 2, nz);
  // jendela per ruangan atas
  let cursor = x0;
  const windows: [number, number][] = [];
  for (const r of ROOMS.filter((q) => q.side === "top")) {
    const a = W(r.x, 0).x;
    const b = W(r.x + r.w, 0).x;
    const n = Math.max(1, Math.floor((b - a - 0.8) / 2.1));
    const ww = 1.5;
    const gap = (b - a - n * ww) / (n + 1);
    for (let i = 0; i < n; i++) {
      const wa = a + gap + i * (ww + gap);
      windows.push([wa, wa + ww]);
    }
  }
  for (const [wa, wb] of windows) {
    if (wa > cursor) box(north, wa - cursor, 1.6, 0.22, wallMat, (cursor + wa) / 2, 1.65, nz);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(wb - wa, 1.6), M.glass());
    glass.position.set((wa + wb) / 2, 1.65, nz);
    north.add(glass);
    box(north, wb - wa + 0.06, 0.04, 0.3, M.stone(), (wa + wb) / 2, 0.87, nz + 0.04, false);
    box(north, 0.03, 1.6, 0.06, M.charcoal(), (wa + wb) / 2, 1.65, nz + 0.02, false);
    for (const yy of [0.87, 2.43]) box(north, wb - wa, 0.03, 0.06, M.charcoal(), (wa + wb) / 2, yy, nz + 0.02, false);
    cursor = wb;
  }
  if (x1 > cursor) box(north, x1 - cursor, 1.6, 0.22, wallMat, (cursor + x1) / 2, 1.65, nz);

  // sekat antar ruangan
  const queenWall = std("#34353C", 0.75);
  for (const r of ROOMS) {
    if (r.x <= 20) continue;
    const sides: [THREE.Material, THREE.Material] =
      r.id === "queen" ? [M.wall(), queenWall] : r.side === "bottom" && r.x === 820 ? [queenWall, M.wall()] : [M.wall(), M.wall()];
    wall(root, r.x, r.y, r.x, r.y + r.h, 0.12, WALL_H, sides);
  }
  // dinding koridor dengan pintu
  for (const r of ROOMS) {
    const y = r.side === "top" ? CORR_TOP : CORR_BOTTOM;
    const segs: [number, number][] = [
      [r.x, r.door - 36],
      [r.door + 36, r.x + r.w],
    ];
    for (const [a, b] of segs) {
      if (r.glass) glassWall(root, a, b, y);
      else wall(root, a, y, b, y, 0.12, WALL_H, r.id === "queen" ? [queenWall, queenWall] : [M.wall(), M.wall()]);
    }
    // kusen pintu
    for (const dx of [-36, 36]) {
      const p = W(r.door + dx, y);
      box(root, 0.06, WALL_H + 0.04, 0.14, M.charcoal(), p.x, (WALL_H + 0.04) / 2, p.z, false);
    }
  }

  // nama ruangan di lantai, dekat pintu
  for (const r of ROOMS) {
    const zEdge = r.side === "top" ? W(0, r.y + r.h).z - 0.42 : W(0, r.y).z + 0.42;
    floorLabel(root, r.name, W(r.x + 14, 0).x, zEdge, r.id === "queen" ? "rgba(214,178,96,.95)" : "rgba(38,38,44,.5)", 0.26);
  }
  floorLabel(root, "QDAI", W(735, 0).x, W(0, CORR_Y_LABEL).z, "rgba(162,122,44,.55)", 0.42);

  // ---------- meja kerja ----------
  const SCREEN_BY_ROLE: Record<string, ScreenKind> = {
    owner: "dashboard",
    manager: "chart",
    finance: "sheet",
    hr: "table",
    purchasing: "table",
    ppic: "chart",
    sales: "chat",
    marketing: "chart",
    digital_marketing: "chart",
    it: "code",
    inventory: "sheet",
  };
  SEATS.forEach((s, i) => desk(root, s, s.role ? SCREEN_BY_ROLE[s.role]! : (["dashboard", "sheet", "chat"] as ScreenKind[])[i % 3]!, screens, i));

  // ---------- Ruang owner ----------
  {
    const cred = placed(root, 170, 34, "s");
    box(cred, 1.9, 0.55, 0.45, M.walnut(), 0, 0.3, 0);
    box(cred, 1.9, 0.04, 0.47, M.black(), 0, 0.03, 0, false);
    box(cred, 0.36, 0.26, 0.22, std("#C9A24D", 0.35, 0.6), -0.55, 0.71, 0, false);
    for (let i = 0; i < 5; i++) box(cred, 0.04, 0.24, 0.17, std(["#7A3E4D", "#2F3E5C", "#C9B79C", "#3F5E4A", "#1E1E22"][i]!, 0.8), 0.2 + i * 0.06, 0.7, 0, false);
    // lampu lantai di sudut sofa
    const lp = W(40, 238);
    cyl(root, 0.14, 0.16, 0.02, M.black(), lp.x, 0.01, lp.z, 20, false);
    cyl(root, 0.012, 0.012, 1.5, M.black(), lp.x, 0.76, lp.z, 8);
    cyl(root, 0.17, 0.21, 0.28, lampShade, lp.x, 1.55, lp.z, 24);
    // sofa dan meja tamu
    const sofa = placed(root, 52, 310, "e");
    box(sofa, 1.9, 0.42, 0.85, M.fabricWarm(), 0, 0.21, 0);
    box(sofa, 1.9, 0.45, 0.2, M.fabricWarm(), 0, 0.6, 0.33);
    for (const sx of [-1, 1]) box(sofa, 0.18, 0.62, 0.85, M.fabricWarm(), sx * 0.86, 0.31, 0);
    for (const sx of [-0.45, 0.45]) box(sofa, 0.82, 0.12, 0.62, std("#D98A4C", 0.95), sx, 0.47, -0.05);
    const rug = mesh(new THREE.PlaneGeometry(2.6, 1.9), std("#A94F35", 1), false, true);
    rug.rotation.x = -Math.PI / 2;
    const rp = W(105, 310);
    rug.position.set(rp.x, 0.008, rp.z);
    root.add(rug);
    const ct = W(118, 310);
    cyl(root, 0.38, 0.38, 0.03, M.oak(), ct.x, 0.42, ct.z, 28);
    cyl(root, 0.05, 0.05, 0.4, M.black(), ct.x, 0.2, ct.z, 10);
    cyl(root, 0.2, 0.2, 0.02, M.black(), ct.x, 0.01, ct.z, 16, false);
    plant(root, 356, 396, 1.4);
    plant(root, 350, 48, 1.1, true);
    // lingkar emas saat ada yang menunggu persetujuan
  }
  const ownerRing = new THREE.Mesh(
    new THREE.RingGeometry(1.45, 1.55, 64),
    new THREE.MeshBasicMaterial({ color: "#C9A24D", transparent: true, opacity: 0, toneMapped: false, depthWrite: false }),
  );
  ownerRing.rotation.x = -Math.PI / 2;
  const op = W(170, 190);
  ownerRing.position.set(op.x, 0.014, op.z);
  root.add(ownerRing);

  // ---------- Ruang rapat ----------
  {
    const t = W(540, 225);
    box(root, 4.0, 0.045, 1.6, M.oak(), t.x, 0.74, t.z);
    for (const dx of [-1.2, 1.2]) {
      box(root, 0.5, 0.7, 0.12, M.charcoal(), t.x + dx, 0.36, t.z);
      box(root, 0.7, 0.03, 0.5, M.charcoal(), t.x + dx, 0.015, t.z, false);
    }
    box(root, 0.3, 0.02, 0.12, M.black(), t.x, 0.77, t.z, false);
    for (const s of MEETING) officeChair(placed(root, s.x, s.y, s.face));
    // layar presentasi di troli, di ujung meja
    const tv = placed(root, 404, 225, "e");
    box(tv, 0.9, 0.04, 0.55, M.black(), 0, 0.06, 0, false);
    for (const sx of [-0.32, 0.32]) {
      box(tv, 0.06, 1.25, 0.06, M.alu(), sx, 0.68, 0.05, false);
      for (const sz of [-0.22, 0.22]) {
        const w = mesh(new THREE.SphereGeometry(0.035, 10, 8), M.black(), false);
        w.position.set(sx, 0.035, sz);
        tv.add(w);
      }
    }
    box(tv, 1.75, 1.0, 0.06, M.black(), 0, 1.35, 0.03);
    const slide = new THREE.MeshBasicMaterial({ map: screenTexture("slide", 4), toneMapped: false });
    screens.push(slide);
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(1.68, 0.93), slide);
    sp.position.set(0, 1.35, -0.002);
    sp.rotation.y = Math.PI;
    tv.add(sp);
    plant(root, 742, 395, 1.2);
    plant(root, 402, 395, 0.9, true);
  }

  // ---------- Finance & HR ----------
  for (const y of [205, 245]) {
    const c = placed(root, 1058, y, "w");
    box(c, 0.75, 1.05, 0.44, std("#CBC7BE", 0.5, 0.2), 0, 0.525, 0);
    for (let k = 0; k < 3; k++) box(c, 0.6, 0.012, 0.01, M.charcoal(), 0, 0.3 + k * 0.32, -0.225, false);
  }
  plant(root, 786, 395, 1.2);

  // ---------- Pantry ----------
  {
    const cz = W(0, 20).z + 0.11 + 0.31;
    const a = W(1092, 0).x;
    const b = W(1284, 0).x;
    box(root, b - a, 0.86, 0.6, M.white(), (a + b) / 2, 0.43, cz);
    box(root, b - a + 0.02, 0.04, 0.63, M.stone(), (a + b) / 2, 0.88, cz);
    for (let i = 1; i < 5; i++) box(root, 0.01, 0.6, 0.012, std("#D6D3CC", 0.6), a + ((b - a) * i) / 5, 0.43, cz + 0.301, false);
    const cm = W(1150, 0);
    box(root, 0.32, 0.4, 0.38, M.black(), cm.x, 1.1, cz - 0.05);
    box(root, 0.2, 0.06, 0.06, M.alu(), cm.x, 1.02, cz + 0.16, false);
    cyl(root, 0.035, 0.03, 0.08, M.white(), cm.x, 0.94, cz + 0.17, 12, false);
    const kp = W(1196, 0);
    cyl(root, 0.08, 0.09, 0.22, M.steel(), kp.x, 1.01, cz, 18);
    const sk = W(1238, 0);
    box(root, 0.5, 0.012, 0.36, M.steel(), sk.x, 0.905, cz, false);
    const fr = W(1319, 0);
    box(root, 0.7, 1.86, 0.66, M.steel(), fr.x, 0.93, cz + 0.03);
    box(root, 0.02, 0.5, 0.03, M.charcoal(), fr.x - 0.28, 1.1, cz + 0.37, false);
    const tp = W(PANTRY_TABLE.x, PANTRY_TABLE.y);
    cyl(root, 0.55, 0.55, 0.035, M.white(), tp.x, 0.74, tp.z, 36);
    cyl(root, 0.045, 0.045, 0.72, M.black(), tp.x, 0.37, tp.z, 12);
    cyl(root, 0.26, 0.26, 0.02, M.black(), tp.x, 0.01, tp.z, 24, false);
    for (const s of PANTRY_SEATS) cafeChair(placed(root, s.x, s.y, s.face));
    plant(root, 1318, 395, 1.1);
  }

  // ---------- Printer & surat ----------
  const printerLed = std("#7A7F86", 0.5, 0, { emissive: "#000000" });
  let paper: THREE.Mesh;
  {
    const pr = placed(root, SPOTS.printer.x, 46, "s");
    box(pr, 0.68, 0.95, 0.6, std("#E7E6E2", 0.55), 0, 0.475, 0);
    box(pr, 0.66, 0.1, 0.58, std("#CFCDC7", 0.5), 0, 1.0, 0);
    box(pr, 0.22, 0.02, 0.12, M.black(), 0.18, 1.06, -0.18, false).rotation.x = 0.4;
    box(pr, 0.01, 0.012, 0.012, printerLed, 0.32, 1.06, -0.24, false);
    box(pr, 0.4, 0.02, 0.3, std("#D5D3CD", 0.5), 0, 0.83, -0.36, false);
    paper = box(pr, 0.21, 0.004, 0.29, M.paper(), 0, 0.85, -0.3, false);
    for (let i = 0; i < 3; i++) box(pr, 0.6, 0.008, 0.012, std("#BDBAB2", 0.6), 0, 0.25 + i * 0.18, -0.302, false);
    const boxes = W(1532, 48);
    box(root, 0.42, 0.3, 0.3, std(BOXES[0]!, 0.85), boxes.x, 0.15, boxes.z);
    box(root, 0.42, 0.3, 0.3, std(BOXES[2]!, 0.85), boxes.x, 0.45, boxes.z);

    const mb = placed(root, 1558, 210, "w");
    box(mb, 1.6, 1.05, 0.42, M.oak(), 0, 0.525, 0);
    for (let i = 1; i < 4; i++) box(mb, 0.015, 1.0, 0.02, std("#8E7457", 0.6), -0.8 + i * 0.4, 0.525, -0.21, false);
    for (let k = 1; k < 3; k++) box(mb, 1.58, 0.015, 0.02, std("#8E7457", 0.6), 0, k * 0.35, -0.21, false);
    for (let i = 0; i < 6; i++) box(mb, 0.24, 0.02, 0.3, M.paper(), -0.6 + (i % 4) * 0.4, 0.38 + Math.floor(i / 4) * 0.35, -0.02, false);
    const cab = placed(root, 1362, 335, "e");
    box(cab, 1.7, 0.95, 0.42, std("#CBC7BE", 0.5, 0.2), 0, 0.475, 0);
    plant(root, 1556, 395, 1.1);
  }

  // ---------- Purchasing & PPIC ----------
  {
    const c = placed(root, 402, 605, "w");
    box(c, 1.8, 1.05, 0.4, std("#CBC7BE", 0.5, 0.2), 0, 0.525, 0);
    for (let k = 0; k < 3; k++) box(c, 1.6, 0.012, 0.01, M.charcoal(), 0, 0.3 + k * 0.32, -0.205, false);
    plant(root, 400, 858, 1.2);
    plant(root, 40, 520, 0.9, true);
    const wb = placed(root, 22, 700, "e");
    box(wb, 2.0, 0.9, 0.03, M.white(), 0, 0.6, -0.12, false);
    box(wb, 2.04, 0.94, 0.02, M.alu(), 0, 0.6, -0.13, false);
  }

  // ---------- Queen AI ----------
  const core = new THREE.Group();
  const rings: THREE.Mesh[] = [];
  const leds: THREE.MeshStandardMaterial[] = [
    std("#2E8F5E", 0.5, 0, { emissive: "#38C27E", emissiveIntensity: 1.4 }),
    std("#8C6A24", 0.5, 0, { emissive: "#E0B357", emissiveIntensity: 1.4 }),
    std("#2F5D8A", 0.5, 0, { emissive: "#6FA8FF", emissiveIntensity: 1.4 }),
  ];
  const coreMat = std("#C9A24D", 0.28, 0.85, { emissive: "#8A6A22", emissiveIntensity: 0.6 });
  const coreLight = new THREE.PointLight("#E8C27A", 6, 14, 1.4);
  {
    const c = W(620, 742);
    const inlay = new THREE.Mesh(
      new THREE.RingGeometry(1.25, 1.31, 72),
      new THREE.MeshBasicMaterial({ color: "#C9A24D", toneMapped: false }),
    );
    inlay.rotation.x = -Math.PI / 2;
    inlay.position.set(c.x, 0.01, c.z);
    root.add(inlay);
    cyl(root, 0.5, 0.56, 0.72, std("#121215", 0.25, 0.3), c.x, 0.36, c.z, 40);
    const rim = mesh(new THREE.TorusGeometry(0.5, 0.015, 8, 48), coreMat, false, false);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(c.x, 0.72, c.z);
    root.add(rim);

    core.position.set(c.x, 1.45, c.z);
    root.add(core);
    const shape = new THREE.Shape();
    shape.moveTo(-0.3, 0);
    shape.lineTo(0.3, 0);
    shape.lineTo(0.34, 0.32);
    shape.lineTo(0.16, 0.15);
    shape.lineTo(0, 0.38);
    shape.lineTo(-0.16, 0.15);
    shape.lineTo(-0.34, 0.32);
    shape.closePath();
    const crownGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 2 });
    crownGeo.center();
    const crown = mesh(crownGeo, coreMat, true, false);
    core.add(crown);
    const band = mesh(new THREE.BoxGeometry(0.62, 0.05, 0.09), coreMat, false, false);
    band.position.y = -0.21;
    core.add(band);
    for (const [r, rx, rz] of [
      [0.62, 1.2, 0.2],
      [0.78, 0.4, 1.0],
    ] as const) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(r, 0.008, 8, 96),
        new THREE.MeshBasicMaterial({ color: "#E3C178", transparent: true, opacity: 0.7, toneMapped: false }),
      );
      ring.rotation.set(rx, 0, rz);
      core.add(ring);
      rings.push(ring);
    }
    coreLight.position.set(c.x, 1.7, c.z);
    root.add(coreLight);

    // rak server di sisi barat dan timur
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const x = side < 0 ? 452 : 788;
        const y = 610 + i * 30;
        const rack = placed(root, x, y, side < 0 ? "e" : "w");
        box(rack, 0.58, 2.0, 0.95, std("#141417", 0.45, 0.3), 0, 1.0, 0);
        box(rack, 0.56, 1.9, 0.01, std("#1E1F24", 0.3, 0.5), 0, 1.0, -0.476, false);
        for (let k = 0; k < 9; k++) {
          const led = box(rack, 0.32 - (k % 3) * 0.06, 0.012, 0.012, leds[(k + i) % 3]!, -0.05, 0.3 + k * 0.17, -0.485, false);
          led.castShadow = false;
        }
      }
    }
    // konsol berdiri
    const con = placed(root, 620, 656, "n");
    box(con, 0.32, 1.0, 0.22, std("#17181B", 0.35, 0.3), 0, 0.5, 0);
    const top = box(con, 0.62, 0.03, 0.42, M.black(), 0, 1.06, 0.02, false);
    top.rotation.x = -0.45;
    const cMat = new THREE.MeshBasicMaterial({ map: screenTexture("dashboard", 9), toneMapped: false });
    screens.push(cMat);
    const cs = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.38), cMat);
    // menghadap ke atas dan ke arah orang yang berdiri di depannya (utara)
    cs.rotation.set(-(Math.PI / 2 + 0.45), 0, Math.PI);
    cs.position.set(0, 1.076, 0.013);
    con.add(cs);
  }

  // ---------- Sales & marketing ----------
  const waMat = new THREE.MeshBasicMaterial({ map: chatWallTexture(), toneMapped: false });
  const waRing = new THREE.Mesh(
    new THREE.RingGeometry(0.75, 0.82, 48),
    new THREE.MeshBasicMaterial({ color: "#3FB37F", transparent: true, opacity: 0, toneMapped: false, depthWrite: false }),
  );
  {
    const st = placed(root, 1186, 720, "w");
    box(st, 0.9, 0.04, 0.5, M.black(), 0, 0.02, 0, false);
    for (const sx of [-0.3, 0.3]) box(st, 0.05, 1.0, 0.05, M.alu(), sx, 0.52, 0, false);
    box(st, 1.62, 0.95, 0.06, M.black(), 0, 1.45, 0);
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 0.88), waMat);
    sp.position.set(0, 1.45, -0.031);
    sp.rotation.y = Math.PI;
    st.add(sp);
    const rp = W(SPOTS.waScreen.x, SPOTS.waScreen.y);
    waRing.rotation.x = -Math.PI / 2;
    waRing.position.set(rp.x, 0.014, rp.z);
    root.add(waRing);
    plant(root, 842, 526, 1.1);
    plant(root, 1176, 858, 1.2, true);
  }

  // ---------- Gudang ----------
  {
    const rackColor = std("#2F5D8A", 0.5, 0.3);
    const beam = std("#E07B25", 0.5, 0.2);
    const deck = std("#8C9096", 0.6, 0.5);
    let seed = 3;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    for (const yc of [580, 680]) {
      const a = W(1330, yc);
      const len = m(230);
      const depth = 0.6;
      const cx = a.x + len / 2;
      for (let i = 0; i <= 4; i++) {
        const x = a.x + (len * i) / 4;
        for (const dz of [-depth / 2, depth / 2]) box(root, 0.07, 2.3, 0.07, rackColor, x, 1.15, a.z + dz);
      }
      for (const h of [0.12, 0.85, 1.6, 2.25]) {
        for (const dz of [-depth / 2, depth / 2]) box(root, len, 0.09, 0.05, beam, cx, h, a.z + dz, false);
        box(root, len, 0.02, depth, deck, cx, h + 0.05, a.z, false);
        if (h > 2) continue;
        for (let bay = 0; bay < 4; bay++) {
          let x = a.x + (len * bay) / 4 + 0.08;
          const end = a.x + (len * (bay + 1)) / 4 - 0.08;
          while (x < end - 0.3) {
            const bw = 0.3 + rnd() * 0.25;
            const bh = 0.25 + rnd() * 0.35;
            if (x + bw > end) break;
            box(root, bw, bh, 0.45, std(BOXES[Math.floor(rnd() * BOXES.length)]!, 0.85), x + bw / 2, h + 0.06 + bh / 2, a.z);
            x += bw + 0.04;
          }
        }
      }
    }
    // jalur kuning keselamatan
    const yellow = new THREE.MeshBasicMaterial({ color: "#D9A520", toneMapped: false });
    for (const y of [607, 653, 707, 753]) {
      const a = W(1320, y);
      const l = mesh(new THREE.PlaneGeometry(m(250), 0.06), yellow, false, false);
      l.rotation.x = -Math.PI / 2;
      l.position.set(a.x + m(125), 0.011, a.z);
      root.add(l);
    }
    // palet barang masuk
    const pl = W(1525, 826);
    box(root, 1.2, 0.14, 1.0, std("#B08A5A", 0.85), pl.x, 0.07, pl.z);
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 2; j++)
        for (let k = 0; k < 2; k++) box(root, 0.52, 0.42, 0.44, std(BOXES[(i + j + k) % BOXES.length]!, 0.85), pl.x - 0.27 + i * 0.54, 0.35 + k * 0.43, pl.z - 0.23 + j * 0.46);
    const tape = std("#D9C9A8", 0.6);
    box(root, 1.08, 0.01, 0.06, tape, pl.x, 1.0, pl.z - 0.23, false);
    box(root, 1.08, 0.01, 0.06, tape, pl.x, 1.0, pl.z + 0.23, false);
  }

  // ---------- koridor ----------
  plant(root, 40, 460, 1.0, true);
  plant(root, 1560, 460, 1.0, true);

  return {
    screens,
    waScreen: waMat,
    paper: paper!,
    printerLed,
    core,
    rings,
    coreLight,
    coreMat,
    leds,
    ownerRing,
    waRing,
    lampShade,
  };
}

const CORR_Y_LABEL = (CORR_TOP + CORR_BOTTOM) / 2 + 2;
