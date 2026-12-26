// Mesin tampilan kantor 3D: renderer, kamera, cahaya, efek, pemilihan orang.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { roomById, toWorld, type Pos, type RoomId } from "../layout.ts";
import { buildOffice, WIND, type OfficeHandles } from "./build.ts";
import { Lens } from "./lens.ts";
import { Person, type Look } from "./person.ts";
import { glowTexture } from "./textures.ts";
import { mixMood, MOODS, sunDirection, World, type LightMode, type Mood } from "./world.ts";

export type { LightMode } from "./world.ts";
export type FxKind = "wa" | "printer" | "queen" | "owner";
export interface ScreenPoint {
  x: number;
  y: number;
  on: boolean;
  depth: number;
}

const BOUNDS = { x: 16.2, z: 9.2, h: 2.9 };

interface Signal {
  sprites: THREE.Sprite[];
  pts: THREE.Vector3[];
  lens: number[];
  total: number;
  d: number;
}

interface Tween {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  t: number;
  dur: number;
  follow: boolean;
}

/** Peralihan iris: menutup ke satu titik, ganti pemandangan, lalu membuka lagi. */
interface Iris {
  t: number;
  done: boolean;
  at: () => THREE.Vector3 | null;
  action: () => void;
}
const IRIS_CLOSE = 0.55;
const IRIS_OPEN = 0.85;

export class OfficeEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.3, 260);
  readonly controls: OrbitControls;
  readonly people = new Map<string, Person>();

  paused = false;
  onFrame?: (dt: number, now: number) => void;
  onAfterRender?: () => void;
  onPick?: (key: string) => void;
  /** true selama iris menutup sampai mulai membuka: label disembunyikan */
  onIris?: (closed: boolean) => void;

  private office: OfficeHandles;
  /** cahaya pengisi lembut dari arah kamera saat mengikuti orang, supaya wajah tidak gelap */
  private fill = new THREE.PointLight("#FFE6CC", 0, 6, 1.4);
  /** arah kamera yang menjaga wajah tetap terlihat */
  private front: { heading: number; azim: number; turning?: boolean; moving?: boolean } | null = null;
  private hemi = new THREE.HemisphereLight("#ffffff", "#bfb6a8", 1);
  private sun = new THREE.DirectionalLight("#fff6ea", 2.5);
  private fx: Record<FxKind, number> = { wa: 0, printer: 0, queen: 0, owner: 0 };
  private fxAmt: Record<FxKind, number> = { wa: 0, printer: 0, queen: 0, owner: 0 };
  private signals: Signal[] = [];
  private glow = glowTexture("255,255,255");
  private focusKey: string | null = null;
  private tween: Tween | null = null;
  private userMoved = false;
  private raf = 0;
  private last = performance.now();
  private clock = 0;
  private ro: ResizeObserver;
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private down: { x: number; y: number } | null = null;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private shake = new THREE.Vector3();
  private small: boolean;
  private lens: Lens;
  private world: World;
  private mood: Mood = MOODS.day;
  private moodFrom: Mood = MOODS.day;
  private moodTo: Mood = MOODS.day;
  private moodT = 1;
  private sunDir = new THREE.Vector3();
  private iris: Iris | null = null;
  private shot: "home" | "intro" | "room" | "person" | "orbit" = "home";
  private drift = false;
  private calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private ratio = 1;
  private slow = 0;
  private frames = 0;

  static async create(host: HTMLElement) {
    return new OfficeEngine(host, await World.load());
  }

  private constructor(
    private host: HTMLElement,
    tex: Awaited<ReturnType<typeof World.load>>,
  ) {
    this.small = Math.min(window.innerWidth, window.innerHeight) < 700;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    const r = this.renderer;
    // GPU bawaan laptop dan ponsel mulai dari resolusi lebih rendah; lensa makro menyamarkannya
    const info = r.getContext().getExtension("WEBGL_debug_renderer_info");
    const gpu = info ? String(r.getContext().getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    const light = this.small || /Intel|Vega \d|Radeon\(TM\) Graphics|Mali|Adreno|SwiftShader|Basic Render/i.test(gpu);
    this.ratio = Math.min(window.devicePixelRatio || 1, light ? 0.8 : 1.5);
    r.setPixelRatio(this.ratio);
    r.toneMapping = THREE.NoToneMapping; // warna akhir diatur lensa
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.setClearColor(0x000000, 1);
    r.domElement.className = "office-canvas";
    host.appendChild(r.domElement);

    this.scene.add(this.hemi);
    this.sun.castShadow = true;
    const sz = this.small ? 1024 : 2048;
    this.sun.shadow.mapSize.set(sz, sz);
    const c = this.sun.shadow.camera;
    c.left = -24;
    c.right = 24;
    c.top = 20;
    c.bottom = -20;
    c.near = 1;
    c.far = 140;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target, this.fill);

    this.office = buildOffice(this.scene);
    this.mergeStatic();
    this.world = new World(r, this.scene, tex, this.small);
    this.lens = new Lens(r);
    this.lens.close = this.calm ? 0 : 1;

    this.controls = new OrbitControls(this.camera, r.domElement);
    const ct = this.controls;
    ct.enableDamping = true;
    ct.dampingFactor = 0.08;
    ct.minDistance = 1.3;
    ct.maxDistance = 90;
    ct.minPolarAngle = 0.12;
    ct.maxPolarAngle = 1.5;
    ct.screenSpacePanning = false;
    ct.zoomSpeed = 0.9;
    ct.rotateSpeed = 0.6;
    ct.addEventListener("start", () => {
      this.userMoved = true;
      this.drift = false;
      this.front = null;
      if (this.tween && !this.tween.follow) this.tween = null;
      if (this.tween?.follow) this.tween = null;
    });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.goHome(false);
    this.setLight("day", false);

    r.domElement.addEventListener("pointerdown", this.onDown);
    r.domElement.addEventListener("pointerup", this.onUp);
    r.domElement.addEventListener("pointermove", this.onMove);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- orang ----------

  addPerson(key: string, look: Look) {
    let p = this.people.get(key);
    if (p) return p;
    p = new Person(key, look);
    this.people.set(key, p);
    this.scene.add(p.root);
    return p;
  }

  // ---------- kamera ----------

  private homeView() {
    const aspect = this.camera.aspect;
    const portrait = aspect < 0.95;
    const target = new THREE.Vector3(0, 0, portrait ? 0 : 0.5);
    const polar = portrait ? 0.62 : 0.82;
    const azim = portrait ? Math.PI / 2 : 0.4;
    const dir = new THREE.Vector3(Math.sin(polar) * Math.sin(azim), Math.cos(polar), Math.sin(polar) * Math.cos(azim));
    const cam = this.camera.clone();
    const corners: THREE.Vector3[] = [];
    // hanya dinding utara yang tinggi; sisi lain setinggi dinding potong
    for (const x of [-BOUNDS.x, BOUNDS.x]) for (const z of [-BOUNDS.z, BOUNDS.z]) corners.push(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, z < 0 ? BOUNDS.h : 1.1, z));
    let lo = 4;
    let hi = 260;
    const v = new THREE.Vector3();
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      cam.position.copy(target).addScaledVector(dir, mid);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      const ok = corners.every((p) => {
        v.copy(p).project(cam);
        return Math.abs(v.x) < 0.985 && Math.abs(v.y) < 0.95 && v.z < 1;
      });
      if (ok) hi = mid;
      else lo = mid;
    }
    return { pos: target.clone().addScaledVector(dir, hi), target, dist: hi };
  }

  goHome(animate = true) {
    this.shot = "home";
    this.drift = false;
    this.controls.enabled = true;
    const h = this.homeView();
    this.controls.maxDistance = h.dist * 1.5;
    this.focusKey = null;
    for (const p of this.people.values()) p.setSelected(false);
    if (!animate) {
      this.camera.position.copy(h.pos);
      this.controls.target.copy(h.target);
      this.camera.lookAt(h.target);
      this.tween = null;
      return;
    }
    this.startTween(h.pos, h.target, 1.1, false);
    this.userMoved = false;
  }

  /** Pasang kamera langsung (dipakai di balik iris). */
  private place(target: THREE.Vector3, polar: number, azim: number, dist: number) {
    this.tween = null;
    this.controls.target.copy(target);
    this.camera.position.set(Math.sin(polar) * Math.sin(azim), Math.cos(polar), Math.sin(polar) * Math.cos(azim)).multiplyScalar(dist).add(target);
    this.camera.lookAt(target);
    this.lens.focus = dist;
    this.drift = !this.calm;
  }

  /** Pemandangan pembuka: rendah di koridor, menghadap matahari. */
  intro() {
    this.shot = "intro";
    this.focusKey = null;
    this.controls.enabled = false;
    const portrait = this.camera.aspect < 0.95;
    this.place(new THREE.Vector3(2.4, 1.5, -0.45), 1.47, 1.5, portrait ? 8.5 : 7);
  }

  /** Kamera berputar pelan mengelilingi kantor (halaman masuk). */
  orbit() {
    this.shot = "orbit";
    this.controls.enabled = false;
    this.place(new THREE.Vector3(-1, 0.4, 0.4), 1.02, 0.55, 21);
    this.drift = false;
  }

  /** Tinggi bidikan kamera: dada ke atas, supaya wajah terlihat. */
  private aimY(p: Person) {
    return p.seated ? 1.14 : 1.4;
  }

  /** Arah kamera dari depan wajah, agak menyamping, dan tidak terhalang layar atau dinding. */
  private faceAzim(p: Person, dist: number) {
    const from = p.root.position.clone().setY(this.aimY(p) + 0.12);
    const statics = this.scene.children.filter((o) => o.visible && !(o instanceof THREE.Sprite) && ![...this.people.values()].some((q) => q.root === o));
    const ray = new THREE.Raycaster();
    ray.camera = this.camera;
    ray.far = dist;
    const sides = p.targetHeading > 0 ? [-1, 1] : [1, -1];
    for (const off of [0.8, 1.05, 0.55, 1.35, 0.3])
      for (const s of sides) {
        const a = p.targetHeading + off * s;
        const dir = new THREE.Vector3(Math.sin(1.42) * Math.sin(a), Math.cos(1.42), Math.sin(1.42) * Math.cos(a));
        // tiga garis pandang (kiri, tengah, kanan wajah) supaya daun tipis pun ketahuan
        const clear = [0, 0.13, -0.13].every((w) => {
          ray.set(new THREE.Vector3(from.x + Math.cos(a) * w, from.y, from.z - Math.sin(a) * w), dir);
          return !ray.intersectObjects(statics, true).some((h) => (h.object as THREE.Mesh).isMesh);
        });
        if (clear) return a;
      }
    return p.targetHeading + 0.8 * sides[0]!;
  }

  focus(key: string) {
    const p = this.people.get(key);
    if (!p) return;
    for (const q of this.people.values()) q.setSelected(q === p);
    this.focusKey = key;
    this.shot = "person";
    this.controls.enabled = true;
    const dist = this.camera.aspect < 0.95 ? 2.7 : 2.05;
    const azim = this.faceAzim(p, dist);
    this.place(p.root.position.clone().setY(this.aimY(p)), 1.42, azim, dist);
    this.front = { heading: p.targetHeading, azim };
  }

  /** Saat orangnya berbalik, kamera memutar pelan supaya wajahnya tetap terlihat (berhenti bila pengguna menggeser kamera). */
  private keepFront(p: Person, dt: number) {
    const f = this.front;
    if (!f || this.calm || this.paused) return;
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const off = this.tmp2.copy(this.camera.position).sub(this.controls.target);
    // dihitung ulang saat berbalik, dan sekali lagi saat berhenti berjalan
    const stopped = f.moving && !p.moving;
    f.moving = p.moving;
    if (stopped || Math.abs(wrap(p.targetHeading - f.heading)) > 0.6) {
      f.heading = p.targetHeading;
      f.azim = this.faceAzim(p, off.length());
      f.turning = true;
    }
    if (!f.turning) return;
    const diff = wrap(f.azim - Math.atan2(off.x, off.z));
    if (Math.abs(diff) < 0.03) f.turning = false;
    off.applyAxisAngle(THREE.Object3D.DEFAULT_UP, diff * (1 - Math.exp(-dt * 1.8)));
    this.camera.position.copy(this.controls.target).add(off);
  }

  focusRoom(id: Exclude<RoomId, "koridor">) {
    const room = roomById(id);
    if (!room) return;
    for (const q of this.people.values()) q.setSelected(false);
    this.focusKey = null;
    this.shot = "room";
    this.controls.enabled = true;
    const c = toWorld(room.x + room.w / 2, room.y + room.h / 2);
    this.place(new THREE.Vector3(c.x, 0.5, c.z), 0.98, 0.42, this.camera.aspect < 0.95 ? 20 : 14);
  }

  /** Iris menutup ke titik tujuan, pemandangan diganti, lalu membuka. */
  cut(action: () => void, at: () => THREE.Vector3 | null = () => null) {
    if (this.calm) return action();
    const cur = this.iris;
    if (cur && !cur.done) {
      cur.action = action; // masih menutup: cukup ganti tujuannya
      return;
    }
    this.iris = { t: IRIS_CLOSE * this.lens.close, done: false, at, action };
    this.onIris?.(true);
  }

  headOf(key: string) {
    const p = this.people.get(key);
    return p ? p.anchor(new THREE.Vector3()).setY(1.2) : null;
  }

  private updateIris(dt: number) {
    const i = this.iris;
    if (!i) {
      if (this.lens.close > 0) this.lens.close = Math.max(0, this.lens.close - dt / IRIS_OPEN);
      return;
    }
    i.t += dt;
    if (!i.done) {
      this.lens.close = Math.min(1, i.t / IRIS_CLOSE);
      const p = i.at();
      if (p) {
        p.project(this.camera);
        this.lens.center.set(THREE.MathUtils.clamp(p.x * 0.5 + 0.5, 0.05, 0.95), THREE.MathUtils.clamp(p.y * 0.5 + 0.5, 0.05, 0.95));
      } else this.lens.center.set(0.5, 0.5);
      if (i.t >= IRIS_CLOSE + 0.12) {
        i.done = true;
        i.action();
        this.lens.center.set(0.5, 0.5);
        this.onIris?.(false);
        this.iris = null;
      }
    }
  }

  get focused() {
    return this.focusKey;
  }

  private startTween(pos: THREE.Vector3, target: THREE.Vector3, dur: number, follow: boolean) {
    this.tween = { fromPos: this.camera.position.clone(), toPos: pos, fromTarget: this.controls.target.clone(), toTarget: target, t: 0, dur, follow };
  }

  // ---------- cahaya ----------

  setLight(mode: LightMode, animate = true) {
    if (this.moodTo === MOODS[mode] && animate) return;
    this.moodFrom = this.mood;
    this.moodTo = MOODS[mode];
    this.moodT = animate && !this.calm ? 0 : 1;
    if (this.moodT === 1) this.applyMood(this.moodTo);
  }

  private applyMood(m: Mood) {
    this.mood = m;
    sunDirection(m.elevation, this.sunDir);
    this.hemi.color.copy(m.hemiSky);
    this.hemi.groundColor.copy(m.hemiGround);
    this.hemi.intensity = m.hemi;
    this.sun.color.copy(m.sun);
    this.sun.intensity = m.sunPower;
    this.sun.position.copy(this.sunDir).multiplyScalar(60);
    this.scene.environmentIntensity = m.env;
    this.world.apply(m, this.sunDir);
    const l = this.lens;
    l.exposure = m.exposure;
    l.cool = m.cool;
    l.fog = m.fogDensity;
    l.fogColor.copy(m.fog);
    l.sunDir.copy(this.sunDir);
    l.sunColor.copy(m.sun).multiplyScalar(m.sky > 1.2 ? 0.05 : 0.9);
    this.office.lampShade.emissiveIntensity = 0.3 + 2.6 * m.lamps;
    for (const s of [...this.office.screens, this.office.waScreen]) s.color.setScalar(m.screens);
  }

  // ---------- efek ----------

  pulse(kind: FxKind, ms = 3000) {
    this.fx[kind] = Math.max(this.fx[kind], performance.now() + ms);
  }

  /** Cahaya emas Queen AI berjalan menyusuri jalur (koordinat denah). */
  signal(path: Pos[]) {
    if (path.length < 2) return;
    const pts = path.map((p) => {
      const w = toWorld(p.x, p.y);
      return new THREE.Vector3(w.x, 1.55, w.z);
    });
    const lens: number[] = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = pts[i]!.distanceTo(pts[i - 1]!);
      lens.push(l);
      total += l;
    }
    // serombongan kunang-kunang yang terbang beriringan
    const sprites = Array.from({ length: 7 }, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
      sprite.material.color.setRGB(2.2, 2.7, 0.6, THREE.LinearSRGBColorSpace);
      sprite.position.copy(pts[0]!);
      this.scene.add(sprite);
      return sprite;
    });
    this.signals.push({ sprites, pts, lens, total, d: 0 });
  }

  private updateFx(dt: number, now: number) {
    const o = this.office;
    const t = this.clock;
    for (const k of Object.keys(this.fx) as FxKind[]) {
      const target = this.fx[k] > now ? 1 : 0;
      this.fxAmt[k] += (target - this.fxAmt[k]) * Math.min(1, dt * 4);
    }
    const q = this.fxAmt.queen;
    o.core.rotation.y += dt * (0.45 + 1.8 * q);
    o.core.position.y = 1.45 + 0.05 * Math.sin(t * 1.3);
    o.rings[0]!.rotation.z += dt * (0.35 + 1.6 * q);
    o.rings[1]!.rotation.x += dt * (0.25 + 1.3 * q);
    o.coreLight.intensity = 6 + 9 * q + 0.5 * Math.sin(t * 2.1);
    o.coreMat.emissiveIntensity = 0.45 + 1.2 * q;
    o.leds.forEach((m, i) => {
      m.emissiveIntensity = 0.5 + 1.1 * (0.5 + 0.5 * Math.sin(t * (2.2 + i * 1.3) + i * 2)) * (Math.sin(t * (7 + i)) > -0.6 ? 1 : 0.2);
    });

    const pr = this.fxAmt.printer;
    o.printerLed.emissive.setRGB(0.15 * pr, 0.85 * pr, 0.4 * pr);
    o.paper.visible = pr > 0.05;
    o.paper.position.z = -0.18 - 0.14 * ((t * 1.1) % 1);

    const wa = this.fxAmt.wa;
    const wm = o.waRing.material as THREE.MeshBasicMaterial;
    wm.opacity = wa * (0.45 + 0.35 * Math.sin(t * 6));
    o.waRing.scale.setScalar(1 + 0.12 * Math.sin(t * 6));

    const ow = this.fxAmt.owner;
    const om = o.ownerRing.material as THREE.MeshBasicMaterial;
    om.opacity = ow * (0.5 + 0.3 * Math.sin(t * 4));

    // sinyal
    for (let i = this.signals.length - 1; i >= 0; i--) {
      const s = this.signals[i]!;
      s.d += dt * 10;
      s.sprites.forEach((sp, n) => {
        let d = THREE.MathUtils.clamp(s.d - n * 0.55, 0, s.total);
        let k = 0;
        while (k < s.lens.length - 1 && d > s.lens[k]!) {
          d -= s.lens[k]!;
          k++;
        }
        sp.position.lerpVectors(s.pts[k]!, s.pts[k + 1]!, s.lens[k]! ? Math.min(1, d / s.lens[k]!) : 1);
        const w = n ? 0.32 : 0.06;
        sp.position.x += Math.sin(t * 5 + n * 2.1) * w;
        sp.position.y += Math.sin(t * 6.3 + n * 1.7) * w;
        sp.position.z += Math.cos(t * 5.6 + n * 2.9) * w;
        sp.scale.setScalar((n ? 0.34 : 0.62) * (1 + 0.2 * Math.sin(t * 12 + n)));
      });
      if (s.d > s.total + 4.2) {
        for (const sp of s.sprites) {
          this.scene.remove(sp);
          sp.material.dispose();
        }
        this.signals.splice(i, 1);
      }
    }
  }

  // ---------- putaran ----------

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    const raw = now - this.last;
    this.last = now;
    this.adapt(raw);
    this.updateIris(Math.min(0.12, raw / 1000)); // iris tetap cepat walau gambar tersendat
    if (this.moodT < 1) {
      this.moodT = Math.min(1, this.moodT + dt / 2.8);
      const e = this.moodT * this.moodT * (3 - 2 * this.moodT);
      this.applyMood(this.moodT === 1 ? this.moodTo : mixMood(this.moodFrom, this.moodTo, e));
    }
    if (!this.paused) {
      this.clock += dt;
      this.onFrame?.(dt, now);
      this.updateFx(dt, now);
    }
    for (const p of this.people.values()) p.update(dt, this.paused);

    // kamera: tween, lalu ikuti orang yang dipilih
    const ct = this.controls;
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const e = 1 - (1 - tw.t) ** 4;
      if (tw.follow && this.focusKey) {
        const p = this.people.get(this.focusKey);
        if (p) {
          const delta = this.tmp.copy(p.root.position).setY(this.aimY(p)).sub(tw.toTarget);
          tw.toTarget.add(delta);
          tw.toPos.add(delta);
        }
      }
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
      ct.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
      if (tw.t >= 1) this.tween = null;
    } else if (this.focusKey) {
      const p = this.people.get(this.focusKey);
      if (p) {
        const want = this.tmp.copy(p.root.position).setY(this.aimY(p));
        const k = 1 - Math.exp(-dt * 9);
        const dx = (want.x - ct.target.x) * k;
        const dy = (want.y - ct.target.y) * k;
        const dz = (want.z - ct.target.z) * k;
        ct.target.x += dx;
        ct.target.y += dy;
        ct.target.z += dz;
        this.camera.position.x += dx;
        this.camera.position.y += dy;
        this.camera.position.z += dz;
        this.keepFront(p, dt);
      }
    }
    const lit = this.shot === "person" ? 1.5 : 0;
    this.fill.intensity += (lit - this.fill.intensity) * (1 - Math.exp(-dt * 6));
    this.fill.position.copy(this.camera.position).setY(this.camera.position.y + 0.35);

    // gerak kamera pelan seperti dipegang tangan
    if (this.drift && !this.paused) {
      const a = 0.012 * Math.cos(this.clock * 0.22) * dt * (this.shot === "intro" ? 1.5 : 3);
      this.camera.position.sub(ct.target).applyAxisAngle(THREE.Object3D.DEFAULT_UP, a).multiplyScalar(1 - 0.004 * dt).add(ct.target);
    }
    if (this.shot === "orbit" && !this.calm) {
      this.camera.position.sub(ct.target).applyAxisAngle(THREE.Object3D.DEFAULT_UP, Math.cos(this.clock * 0.07) * 0.045 * dt).add(ct.target);
    }
    ct.update();
    // batasi geser supaya kantor tidak hilang dari layar
    const tg = ct.target;
    const cx = THREE.MathUtils.clamp(tg.x, -BOUNDS.x, BOUNDS.x) - tg.x;
    const cz = THREE.MathUtils.clamp(tg.z, -BOUNDS.z, BOUNDS.z) - tg.z;
    if (cx || cz) {
      tg.x += cx;
      tg.z += cz;
      this.camera.position.x += cx;
      this.camera.position.z += cz;
    }

    const dist = this.camera.position.distanceTo(ct.target);
    const L = this.lens;
    const far = THREE.MathUtils.clamp((dist - 5) / 30, 0, 1);
    L.focus += (dist - L.focus) * (1 - Math.exp(-dt * 6));
    L.safe = 0.08 + 0.13 * far;
    L.aperture = 1 + 0.6 * far;
    WIND.value = this.clock;
    this.world.update(this.clock, this.renderer.domElement.height, this.camera.fov);

    // guncangan halus kamera; dikembalikan setelah menggambar supaya kontrol tidak ikut bergeser
    const cam = this.camera.position;
    const keep = this.shake.copy(cam);
    if (!this.calm && !this.paused) {
      const h = Math.min(0.02, dist * 0.0012);
      cam.x += Math.sin(this.clock * 1.3) * h;
      cam.y += Math.sin(this.clock * 1.9 + 1) * h;
    }
    this.camera.updateMatrixWorld();
    // bayangan cukup diperbarui setiap dua gambar
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = this.frames % 2 === 0;
    L.render(this.scene, this.camera, this.clock);
    this.onAfterRender?.();
    cam.copy(keep);
  };

  /** Turunkan resolusi kalau perangkat kewalahan, supaya gerakan tetap halus. */
  private adapt(ms: number) {
    if (document.hidden || ms > 400) return;
    this.frames++;
    this.slow += ms;
    if (this.frames < 50) return;
    const avg = this.slow / this.frames;
    this.frames = this.slow = 0;
    if (avg > 30 && this.ratio > 0.65) {
      this.ratio = Math.max(0.65, this.ratio * 0.82);
      this.renderer.setPixelRatio(this.ratio);
      this.resize();
    }
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.lens.setSize(this.renderer.domElement.width, this.renderer.domElement.height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.shot === "home" && !this.userMoved && !this.focusKey && !this.tween) this.goHome(false);
    else this.controls.maxDistance = this.homeView().dist * 1.5;
  }

  /** Proyeksi titik dunia ke piksel di dalam kanvas. */
  pointOnScreen(x: number, y: number, z: number, out: ScreenPoint) {
    return this.toScreen(this.tmp2.set(x, y, z), out);
  }

  personOnScreen(p: Person, out: ScreenPoint) {
    return this.toScreen(p.anchor(this.tmp2), out);
  }

  private toScreen(v: THREE.Vector3, out: ScreenPoint) {
    out.depth = this.camera.position.distanceTo(v);
    const p = this.tmp.copy(v).project(this.camera);
    out.x = (p.x * 0.5 + 0.5) * this.host.clientWidth;
    out.y = (-p.y * 0.5 + 0.5) * this.host.clientHeight;
    out.on = p.z < 1 && Math.abs(p.x) < 1.15 && Math.abs(p.y) < 1.15;
    return out;
  }

  // ---------- klik orang ----------

  private pickAt(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const hits = this.ray.intersectObjects([...this.people.values()].map((p) => p.hit), false);
    return (hits[0]?.object.userData.key as string | undefined) ?? null;
  }

  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY };
  };

  private onUp = (e: PointerEvent) => {
    if (!this.down) return;
    const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y);
    this.down = null;
    if (moved > 6 || !this.controls.enabled) return;
    const key = this.pickAt(e);
    if (key) this.onPick?.(key);
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.buttons || !this.controls.enabled) return;
    this.renderer.domElement.style.cursor = this.pickAt(e) ? "pointer" : "";
  };

  // ---------- optimasi: gabungkan benda diam per material ----------

  private mergeStatic() {
    const groups = new Map<string, { mat: THREE.Material; cast: boolean; geos: THREE.BufferGeometry[] }>();
    const remove: THREE.Mesh[] = [];
    this.scene.updateMatrixWorld(true);
    const dynamic = new Set<THREE.Object3D>([this.office.core, this.office.paper, this.office.ownerRing, this.office.waRing, ...this.office.rings]);
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
      for (let p: THREE.Object3D | null = o; p; p = p.parent) if (dynamic.has(p)) return;
      if (o.material instanceof THREE.ShadowMaterial) return;
      const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
      for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
      const key = `${o.material.uuid}|${o.castShadow}`;
      let grp = groups.get(key);
      if (!grp) groups.set(key, (grp = { mat: o.material, cast: o.castShadow, geos: [] }));
      grp.geos.push(g);
      remove.push(o);
    });
    for (const o of remove) {
      o.removeFromParent();
      o.geometry.dispose();
    }
    for (const grp of groups.values()) {
      const merged = mergeGeometries(grp.geos, false);
      for (const g of grp.geos) g.dispose();
      if (!merged) continue;
      const m = new THREE.Mesh(merged, grp.mat);
      m.castShadow = grp.cast;
      m.receiveShadow = true;
      if ((grp.mat as THREE.Material).transparent) m.renderOrder = 2;
      this.scene.add(m);
    }
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onDown);
    el.removeEventListener("pointerup", this.onUp);
    el.removeEventListener("pointermove", this.onMove);
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) {
        o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
          m.dispose();
        }
      }
    });
    this.world.dispose();
    this.lens.dispose();
    this.renderer.dispose();
    el.remove();
  }
}
