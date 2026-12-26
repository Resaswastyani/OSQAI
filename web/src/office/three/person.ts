// Figur orang proporsional (tinggi sekitar 1,72 m) dengan rangka sendi sederhana:
// pinggul, lutut, pergelangan kaki, bahu, siku, leher. Gaya figur maket arsitektur dengan kepala manusia realistis
// (three/head.ts) yang dipakai saat kamera dekat; dari jauh cukup kepala sederhana.
import * as THREE from "three";
import { std } from "./build.ts";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { buildHead } from "./head.ts";
import { bahanViscose, kainHijab } from "./kain.ts";
import { Manusia, SKALA, type Baju } from "./manusia.ts";
import { glowTexture } from "./textures.ts";

export type Carry = "doc" | "coffee" | "box" | null;
export type HairStyle = "short" | "long" | "bun" | "hijab";

/** Jarak kamera (meter) saat kepala rinci diganti kepala sederhana. */
const FAR_HEAD = 17;

export interface Look {
  /** wajah di aset/wajah (kosong untuk agen AI) */
  face: string | null;
  skin: string;
  hair: string;
  style: HairStyle;
  shirt: string;
  pants: string;
  shoes: string;
  ai: boolean;
  blazer: boolean;
  /** pakaian kantor (kosong untuk agen AI) */
  baju: Baju | null;
  /** skala tinggi badan, sekitar 0,95 - 1,04 */
  build: number;
  /** bahu lebih ramping */
  slim: boolean;
}

const HIP_STAND = 0.9;
const HIP_SIT = 0.53;
const STRIDE = 1.38; // meter per satu siklus langkah (dua langkah)

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

function lathe(points: [number, number][], seg = 22) {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    seg,
  );
}

function part(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function joint(parent: THREE.Object3D, x = 0, y = 0, z = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

/** Telapak, empat jari, dan ibu jari menjadi satu geometri. */
function handGeometry(side: 1 | -1) {
  const bits: THREE.BufferGeometry[] = [];
  const wrist = new THREE.CapsuleGeometry(0.021, 0.03, 4, 10);
  bits.push(wrist);
  const palm = new THREE.SphereGeometry(0.036, 14, 10);
  palm.scale(0.45, 1.05, 0.95);
  palm.translate(0, -0.045, 0);
  bits.push(palm);
  [0.9, 1, 0.95, 0.78].forEach((l, i) => {
    const f = new THREE.CapsuleGeometry(0.0078, 0.05 * l, 3, 8);
    f.rotateZ(side * -0.14);
    f.translate(side * -0.004, -0.092 - 0.012 * l, 0.024 - i * 0.0155);
    bits.push(f);
  });
  const thumb = new THREE.CapsuleGeometry(0.009, 0.036, 3, 8);
  thumb.rotateX(-0.6);
  thumb.translate(side * -0.008, -0.05, 0.038);
  bits.push(thumb);
  return mergeGeometries(bits)!;
}

let contactTex: THREE.Texture | undefined;

export class Person {
  readonly root = new THREE.Group();
  readonly hit: THREE.Mesh;
  readonly ring: THREE.Mesh;

  // keadaan yang diatur simulasi
  moving = false;
  seated = false;
  typing = false;
  carry: Carry = null;
  heading = 0;
  targetHeading = 0;

  private body = new THREE.Group();
  private hips: THREE.Group;
  private spine: THREE.Group;
  private head: THREE.Group;
  private headLod = new THREE.LOD();
  /** badan manusia utuh; agen AI tetap memakai rangka robot di kelas ini */
  private manusia: Manusia | null = null;
  private leg: [THREE.Group, THREE.Group];
  private knee: [THREE.Group, THREE.Group];
  private ankle: [THREE.Group, THREE.Group];
  private arm: [THREE.Group, THREE.Group];
  private elbow: [THREE.Group, THREE.Group];
  private items: Record<Exclude<Carry, null>, THREE.Object3D>;
  private cup: THREE.Object3D;

  private phase = Math.random() * Math.PI * 2;
  private walkAmt = 0;
  private sitAmt = 0;
  private time = Math.random() * 10;
  private lastX = 0;
  private lastZ = 0;

  constructor(
    readonly key: string,
    readonly look: Look,
  ) {
    const skin = std(look.skin, 0.62);
    const ai = look.ai;
    const shell = std("#ECE9E2", 0.3, 0.08);
    const gold = std("#C9A24D", 0.3, 0.75);
    const shirt = ai ? shell : std(look.shirt, 0.82);
    const pants = ai ? std("#DAD6CD", 0.35, 0.08) : std(look.pants, 0.78);
    const shoes = ai ? std("#2A2A2E", 0.35, 0.2) : std(look.shoes, 0.5);
    const hand = ai ? shell : skin;

    this.root.add(this.body);
    this.root.scale.setScalar(look.build);
    if (look.baju) {
      const h = (this.manusia = new Manusia(!look.slim, look.build * SKALA));
      h.group.scale.setScalar(SKALA);
      this.root.add(h.group);
      h.pakai(look.baju, look.skin)
        .then(() => (this.body.visible = false))
        .catch((e) => console.warn("Badan rinci tidak termuat, memakai figur sederhana.", e));
      if (look.style === "hijab" && look.face)
        kainHijab(look.face)
          .then((g) => {
            // mengikuti kepala di atas, mengikuti dada mulai dari pangkal leher
            h.kain(g, bahanViscose(look.hair), (_x, y) => THREE.MathUtils.smoothstep(y, -0.21, -0.09));
            this.headLod.traverse((o) => o.name === "kerudung" && (o.visible = false));
          })
          .catch((e) => console.warn("Hijab rinci tidak termuat, memakai bentuk sederhana.", e));
    }

    // ----- panggul dan kaki -----
    this.hips = joint(this.body, 0, HIP_STAND, 0);
    const pelvis = part(this.hips, lathe([[0.001, -0.08], [0.11, -0.08], [0.15, -0.03], [0.158, 0.05], [0.15, 0.12], [0.001, 0.12]]), pants);
    pelvis.scale.z = 0.66;
    if (ai) {
      const belt = part(this.hips, new THREE.TorusGeometry(0.152, 0.012, 8, 40), gold, 0, 0.1, 0);
      belt.rotation.x = Math.PI / 2;
      belt.scale.y = 0.66;
    } else {
      const belt = part(this.hips, new THREE.TorusGeometry(0.152, 0.01, 6, 36), std("#1E1C1A", 0.5), 0, 0.1, 0);
      belt.rotation.x = Math.PI / 2;
      belt.scale.y = 0.66;
    }

    const mkLeg = (side: 1 | -1) => {
      const hip = joint(this.hips, side * 0.088, 0, 0);
      const thigh = part(hip, new THREE.CapsuleGeometry(0.068, 0.3, 4, 12), pants, 0, -0.215, 0);
      thigh.scale.set(1, 1, 1.05);
      const knee = joint(hip, 0, -0.43, 0);
      part(knee, new THREE.CapsuleGeometry(0.053, 0.32, 4, 12), pants, 0, -0.2, -0.005);
      const ankle = joint(knee, 0, -0.41, 0);
      const shoe = part(ankle, new THREE.CapsuleGeometry(0.046, 0.15, 4, 10), shoes, 0, -0.04, 0.05);
      shoe.rotation.x = Math.PI / 2;
      shoe.scale.set(1.05, 1, 0.78);
      return { hip, knee, ankle };
    };
    const L = mkLeg(1);
    const R = mkLeg(-1);
    this.leg = [L.hip, R.hip];
    this.knee = [L.knee, R.knee];
    this.ankle = [L.ankle, R.ankle];

    // ----- badan -----
    this.spine = joint(this.hips, 0, 0.04, 0);
    const sx = look.slim ? 0.9 : 1;
    const torso = part(
      this.spine,
      lathe([
        [0.001, 0.03],
        [0.148, 0.03],
        [0.146, 0.12],
        [0.14, 0.2],
        [0.15, 0.28],
        [0.166, 0.36],
        [0.176, 0.42],
        [0.184, 0.45],
        [0.178, 0.478],
        [0.142, 0.502],
        [0.092, 0.522],
        [0.055, 0.54],
        [0.001, 0.542],
      ]),
      shirt,
    );
    torso.scale.set(sx, 1, 0.64);

    if (look.blazer && !ai) {
      // kemeja putih dan dasi di balik jas
      const v = part(this.spine, new THREE.PlaneGeometry(0.1, 0.17), std("#F3F1EC", 0.7), 0, 0.42, 0.104);
      v.rotation.x = -0.12;
      const tie = part(this.spine, new THREE.PlaneGeometry(0.032, 0.15), std("#6B5320", 0.5, 0.2), 0, 0.41, 0.107);
      tie.rotation.x = -0.12;
    }
    if (ai) {
      const collar = part(this.spine, new THREE.TorusGeometry(0.066, 0.011, 8, 28), gold, 0, 0.525, 0);
      collar.rotation.x = Math.PI / 2;
      const chest = part(this.spine, new THREE.CircleGeometry(0.03, 20), std("#E8C27A", 0.4, 0, { emissive: "#E0B357", emissiveIntensity: 1.6 }), 0, 0.38, 0.108);
      chest.rotation.x = -0.08;
    }

    // leher dan kepala
    part(this.spine, new THREE.CylinderGeometry(0.047, 0.054, 0.12, 14), ai ? shell : skin, 0, 0.57, 0.005);
    this.head = joint(this.spine, 0, 0.7, 0.012);
    (this.manusia?.kepala ?? this.head).add(this.headLod);
    const plain = new THREE.Group();
    this.headLod.addLevel(plain, 0);
    const skull = part(plain, new THREE.SphereGeometry(0.1, 24, 18), ai ? shell : skin);
    skull.scale.set(0.9, 1.1, 1.0);
    if (!ai) {
      // telinga dan hidung kecil memberi arah wajah
      for (const s of [-1, 1]) {
        const ear = part(plain, new THREE.SphereGeometry(0.022, 10, 8), skin, s * 0.089, -0.005, -0.005);
        ear.scale.set(0.5, 1, 0.8);
      }
      const nose = part(plain, new THREE.SphereGeometry(0.018, 10, 8), skin, 0, -0.012, 0.098);
      nose.scale.set(0.8, 1.2, 1);
    }
    this.buildHair(plain, look, ai, gold);
    if (look.face) {
      // kerah kemeja di pangkal leher
      const collar = part(this.spine, new THREE.CylinderGeometry(0.062, 0.078, 0.05, 28, 1, true, 0.42, Math.PI * 2 - 0.84), std(look.blazer ? "#F3F1EC" : look.shirt, 0.82, 0, { side: THREE.DoubleSide }), 0, 0.535, 0.002);
      collar.scale.z = 0.92;
      collar.rotation.x = 0.12;
      buildHead(look.face)
        .then((h) => {
          this.headLod.levels.length = 0;
          this.headLod.addLevel(h, 0);
          this.headLod.addLevel(plain, FAR_HEAD, 0.05);
        })
        .catch((e) => console.warn("Wajah rinci tidak termuat, memakai kepala sederhana.", e));
    }

    // ----- lengan -----
    const mkArm = (side: 1 | -1) => {
      const shoulder = joint(this.spine, side * 0.182 * sx, 0.452, -0.005);
      // bahu membulat lalu mengecil ke siku dalam satu bentuk, seperti lengan baju sungguhan
      part(shoulder, lathe([[0.001, -0.345], [0.03, -0.335], [0.041, -0.3], [0.045, -0.2], [0.051, -0.09], [0.054, -0.03], [0.05, 0.012], [0.034, 0.038], [0.001, 0.046]]), shirt);
      const elbow = joint(shoulder, 0, -0.3, 0);
      part(elbow, lathe([[0.001, -0.252], [0.031, -0.25], [0.034, -0.2], [0.04, -0.09], [0.042, -0.01], [0.03, 0.032], [0.001, 0.04]]), shirt);
      part(elbow, handGeometry(side), hand, 0, -0.245, 0.002);
      return { shoulder, elbow };
    };
    const AL = mkArm(1);
    const AR = mkArm(-1);
    this.arm = [AL.shoulder, AR.shoulder];
    this.elbow = [AL.elbow, AR.elbow];

    // ----- barang bawaan -----
    const folder = new THREE.Group();
    part(folder, new THREE.BoxGeometry(0.235, 0.31, 0.018), std(["#2F3E5C", "#7A3E4D", "#3F5E4A", "#C9B79C"][Math.floor(Math.random() * 4)]!, 0.7));
    part(folder, new THREE.BoxGeometry(0.21, 0.29, 0.01), std("#FAFAF7", 0.9), 0.012, 0.004, 0.01);
    folder.position.set(-0.06, 0.3, 0.14);
    folder.rotation.set(-0.15, 0.1, 0.12);
    this.spine.add(folder);

    this.cup = new THREE.Group();
    part(this.cup, new THREE.CylinderGeometry(0.04, 0.032, 0.1, 16), std("#FFFFFF", 0.5));
    part(this.cup, new THREE.CylinderGeometry(0.042, 0.042, 0.012, 16), std("#2A2A2E", 0.5), 0, 0.054, 0);
    part(this.cup, new THREE.CylinderGeometry(0.041, 0.037, 0.035, 16), std("#A27A2C", 0.8), 0, 0.0, 0);
    this.cup.position.set(0, -0.31, 0.05);
    this.elbow[1].add(this.cup);

    const box = new THREE.Group();
    part(box, new THREE.BoxGeometry(0.42, 0.3, 0.32), std("#C39A66", 0.85));
    part(box, new THREE.BoxGeometry(0.43, 0.012, 0.06), std("#D9C9A8", 0.6), 0, 0.151, 0);
    box.position.set(0, 0.2, 0.33);
    this.spine.add(box);

    this.items = { doc: folder, coffee: this.cup, box };
    for (const o of Object.values(this.items)) o.visible = false;

    // bayangan kontak di lantai supaya kaki terasa menapak
    contactTex ??= glowTexture("0,0,0");
    const contact = new THREE.Mesh(
      new THREE.PlaneGeometry(0.75, 0.75),
      new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, opacity: 0.32, depthWrite: false }),
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.006;
    contact.renderOrder = 1;
    this.root.add(contact);

    // cincin pilihan (saat diikuti kamera)
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.36, 0.41, 48),
      new THREE.MeshBasicMaterial({ color: ai ? "#C9A24D" : "#FFFFFF", transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.012;
    this.ring.visible = false;
    this.root.add(this.ring);

    // area klik tak terlihat
    this.hit = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 1.1, 2, 8), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    this.hit.position.y = 0.9;
    this.hit.userData.key = key;
    this.root.add(this.hit);
  }

  private buildHair(head: THREE.Group, look: Look, ai: boolean, gold: THREE.Material) {
    if (ai) {
      // visor gelap melingkar dan aksen emas
      const visor = part(head, new THREE.SphereGeometry(0.103, 28, 10, Math.PI / 2 - 1.05, 2.1, 1.25, 0.5), std("#141417", 0.12, 0.4));
      visor.scale.set(0.92, 1.1, 1.02);
      const line = part(head, new THREE.TorusGeometry(0.098, 0.004, 6, 40, 1.6), std("#E8C27A", 0.4, 0, { emissive: "#E0B357", emissiveIntensity: 2 }), 0, 0.0, 0);
      line.rotation.set(Math.PI / 2, 0, Math.PI / 2 - 0.8);
      line.scale.set(0.95, 1.06, 1);
      const crest = part(head, new THREE.TorusGeometry(0.1, 0.007, 6, 40, Math.PI), gold, 0, 0.0, 0);
      crest.rotation.set(0, Math.PI / 2, 0);
      crest.scale.set(1, 1.1, 0.92);
      return;
    }
    const hair = std(look.hair, 0.75);
    if (look.style === "hijab") {
      const scarf = std(look.hair, 0.9);
      const cover = part(head, new THREE.SphereGeometry(0.113, 26, 18, Math.PI / 2 + 0.82, Math.PI * 2 - 1.64, 0, Math.PI * 0.86), scarf, 0, 0.006, -0.004);
      cover.name = "kerudung";
      cover.scale.set(0.93, 1.1, 1.03);
      const drape = part(
        head,
        lathe([
          [0.075, -0.06],
          [0.11, -0.13],
          [0.17, -0.22],
          [0.2, -0.29],
          [0.12, -0.3],
        ]),
        scarf,
      );
      drape.name = "kerudung";
      drape.scale.set(1, 1, 0.72);
      return;
    }
    const cap = part(head, new THREE.SphereGeometry(0.108, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), hair, 0, 0.014, -0.012);
    cap.scale.set(0.95, 1.08, 1.04);
    cap.rotation.x = -0.38;
    if (look.style === "long") {
      const back = part(head, new THREE.CapsuleGeometry(0.085, 0.17, 4, 12), hair, 0, -0.13, -0.055);
      back.scale.set(1.12, 1, 0.5);
    } else if (look.style === "bun") {
      part(head, new THREE.SphereGeometry(0.046, 14, 10), hair, 0, 0.07, -0.1);
    }
  }

  /** Posisi dunia (meter). */
  place(x: number, z: number) {
    this.root.position.set(x, 0, z);
  }

  /** Titik di atas kepala untuk label. */
  anchor(out: THREE.Vector3) {
    const h = lerp(1.98, 1.58, smooth(this.sitAmt)) * this.look.build;
    return out.set(this.root.position.x, h, this.root.position.z);
  }

  setSelected(on: boolean) {
    this.ring.visible = on;
  }

  update(dt: number, paused: boolean) {
    const before = this.heading;
    const p = this.root.position;
    const moved = Math.hypot(p.x - this.lastX, p.z - this.lastZ);
    this.lastX = p.x;
    this.lastZ = p.z;
    if (paused) return;
    this.time += dt;

    // arah hadap
    let diff = this.targetHeading - this.heading;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    this.heading += diff * Math.min(1, dt * 9);
    this.root.rotation.y = this.heading;

    if (this.manusia) {
      const turn = Math.atan2(Math.sin(this.heading - before), Math.cos(this.heading - before));
      this.manusia.update(dt, { moving: this.moving, seated: this.seated, typing: this.typing, carry: this.carry, jarak: moved, belok: dt > 0 ? turn / dt : 0 });
      this.sitAmt = this.seated ? Math.min(1, this.sitAmt + dt / 0.8) : Math.max(0, this.sitAmt - dt / 0.8);
      if (!this.body.visible) return;
    }

    this.phase += (moved / (STRIDE * this.look.build)) * Math.PI * 2;
    this.walkAmt += ((this.moving ? 1 : 0) - this.walkAmt) * Math.min(1, dt * 7);
    const sitTarget = this.seated ? 1 : 0;
    const rate = dt / 0.45;
    this.sitAmt = this.sitAmt < sitTarget ? Math.min(sitTarget, this.sitAmt + rate) : Math.max(sitTarget, this.sitAmt - rate);
    const s = smooth(this.sitAmt);
    const w = this.walkAmt * (1 - s);
    const sw = Math.sin(this.phase);
    const cw = Math.cos(this.phase);

    // ----- kaki -----
    const hipStand = [-0.42 * sw * w, 0.42 * sw * w];
    const kneeStand = [(0.05 + 0.72 * Math.max(0, cw)) * w, (0.05 + 0.72 * Math.max(0, -cw)) * w];
    for (let i = 0; i < 2; i++) {
      const hip = lerp(hipStand[i]!, -1.5, s);
      const knee = lerp(kneeStand[i]!, 1.46, s);
      this.leg[i]!.rotation.x = hip;
      this.leg[i]!.rotation.z = (i === 0 ? 1 : -1) * 0.05 * s;
      this.knee[i]!.rotation.x = knee;
      this.ankle[i]!.rotation.x = -(hip + knee) * 0.85;
    }

    // ----- badan -----
    const bob = -0.026 * ((1 - Math.cos(2 * this.phase)) / 2) * w;
    const breath = 0.004 * Math.sin(this.time * 1.6);
    this.hips.position.y = lerp(HIP_STAND + bob, HIP_SIT, s);
    this.body.position.z = -0.13 * s;
    this.hips.rotation.y = -0.06 * sw * w;
    this.spine.rotation.y = 0.11 * sw * w;
    this.spine.rotation.x = 0.05 * w + (this.typing ? 0.13 : 0.03) * s + breath;
    this.head.rotation.x = (this.typing ? -0.05 : 0) * s + 0.02 * Math.sin(this.time * 0.7);
    this.head.rotation.y = s > 0.9 && !this.typing ? 0.25 * Math.sin(this.time * 0.35) : 0;

    // ----- lengan -----
    const swing = 0.36 * sw * w;
    let sh = [swing, -swing];
    let el = [-0.2 - 0.12 * w, -0.2 - 0.12 * w];
    if (s > 0) {
      const t = this.time * 13;
      const sitSh = this.typing ? [-0.58 + 0.035 * Math.sin(t), -0.58 + 0.035 * Math.sin(t + 1.9)] : [-0.32, -0.32];
      const sitEl = this.typing ? [-1.12, -1.12] : [-1.25, -1.25];
      sh = [lerp(sh[0]!, sitSh[0]!, s), lerp(sh[1]!, sitSh[1]!, s)];
      el = [lerp(el[0]!, sitEl[0]!, s), lerp(el[1]!, sitEl[1]!, s)];
    }
    if (this.carry === "box") {
      sh = [-0.78, -0.78];
      el = [-0.8, -0.8];
    } else if (this.carry === "doc") {
      sh[1] = -0.3;
      el[1] = -1.65;
    } else if (this.carry === "coffee") {
      sh[1] = -0.14 - 0.25 * s;
      el[1] = -1.35;
    }
    for (let i = 0; i < 2; i++) {
      this.arm[i]!.rotation.x = sh[i]!;
      this.arm[i]!.rotation.z = (i === 0 ? 1 : -1) * (0.06 + 0.04 * s);
      this.elbow[i]!.rotation.x = el[i]!;
    }

    for (const [k, o] of Object.entries(this.items)) o.visible = this.carry === k;
    // gelas tetap tegak
    this.cup.rotation.x = -(sh[1]! + el[1]! + this.spine.rotation.x);
  }
}
