// Mesin tampilan kantor 3D: renderer, kamera, cahaya, efek, pemilihan orang.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { toWorld, type Pos } from "../layout.ts";
import { buildOffice, type OfficeHandles } from "./build.ts";
import { Person, type Look } from "./person.ts";
import { glowTexture } from "./textures.ts";

export type LightMode = "day" | "dusk" | "night";
export type FxKind = "wa" | "printer" | "queen" | "owner";
export interface ScreenPoint {
  x: number;
  y: number;
  on: boolean;
  depth: number;
}

const BOUNDS = { x: 16.2, z: 9.2, h: 2.9 };

interface Signal {
  sprite: THREE.Sprite;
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

export class OfficeEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.3, 300);
  readonly controls: OrbitControls;
  readonly people = new Map<string, Person>();

  paused = false;
  onFrame?: (dt: number, now: number) => void;
  onAfterRender?: () => void;
  onPick?: (key: string) => void;

  private office: OfficeHandles;
  private hemi = new THREE.HemisphereLight("#ffffff", "#bfb6a8", 1);
  private sun = new THREE.DirectionalLight("#fff6ea", 2.5);
  private fx: Record<FxKind, number> = { wa: 0, printer: 0, queen: 0, owner: 0 };
  private fxAmt: Record<FxKind, number> = { wa: 0, printer: 0, queen: 0, owner: 0 };
  private signals: Signal[] = [];
  private glow = glowTexture();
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
  private small: boolean;

  constructor(private host: HTMLElement) {
    this.small = Math.min(window.innerWidth, window.innerHeight) < 700;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    const r = this.renderer;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.small ? 1.5 : 1.75));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.setClearColor(0x000000, 0);
    r.domElement.className = "office-canvas";
    host.appendChild(r.domElement);

    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.scene.add(this.hemi);
    this.sun.castShadow = true;
    const sz = this.small ? 1024 : 2048;
    this.sun.shadow.mapSize.set(sz, sz);
    const c = this.sun.shadow.camera;
    c.left = -19;
    c.right = 19;
    c.top = 13;
    c.bottom = -13;
    c.near = 1;
    c.far = 90;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);

    this.office = buildOffice(this.scene);
    this.mergeStatic();

    this.controls = new OrbitControls(this.camera, r.domElement);
    const ct = this.controls;
    ct.enableDamping = true;
    ct.dampingFactor = 0.08;
    ct.minDistance = 3.5;
    ct.maxDistance = 90;
    ct.minPolarAngle = 0.12;
    ct.maxPolarAngle = 1.3;
    ct.screenSpacePanning = false;
    ct.zoomSpeed = 0.9;
    ct.rotateSpeed = 0.6;
    ct.addEventListener("start", () => {
      this.userMoved = true;
      if (this.tween && !this.tween.follow) this.tween = null;
      if (this.tween?.follow) this.tween = null;
    });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.goHome(false);
    this.setLight("day");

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

  focus(key: string) {
    const p = this.people.get(key);
    if (!p) return;
    for (const q of this.people.values()) q.setSelected(q === p);
    this.focusKey = key;
    const target = p.root.position.clone().setY(0.95);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    // jangan terlalu datar atau terlalu tegak lurus
    const polar = Math.acos(THREE.MathUtils.clamp(dir.y, -1, 1));
    const azim = Math.atan2(dir.x, dir.z);
    const pol = THREE.MathUtils.clamp(polar, 0.6, 1.05);
    dir.set(Math.sin(pol) * Math.sin(azim), Math.cos(pol), Math.sin(pol) * Math.cos(azim));
    this.startTween(target.clone().addScaledVector(dir, 6.2), target, 1.1, true);
  }

  get focused() {
    return this.focusKey;
  }

  private startTween(pos: THREE.Vector3, target: THREE.Vector3, dur: number, follow: boolean) {
    this.tween = { fromPos: this.camera.position.clone(), toPos: pos, fromTarget: this.controls.target.clone(), toTarget: target, t: 0, dur, follow };
  }

  // ---------- cahaya ----------

  setLight(mode: LightMode) {
    const r = this.renderer;
    if (mode === "day") {
      this.hemi.color.set("#ffffff");
      this.hemi.groundColor.set("#bdb4a6");
      this.hemi.intensity = 1.15;
      this.sun.color.set("#fff4e6");
      this.sun.intensity = 2.6;
      this.sun.position.set(-11, 24, 14);
      this.scene.environmentIntensity = 0.55;
      r.toneMappingExposure = 1.0;
    } else if (mode === "dusk") {
      this.hemi.color.set("#ffe1c2");
      this.hemi.groundColor.set("#8c7e6e");
      this.hemi.intensity = 0.85;
      this.sun.color.set("#ffbe80");
      this.sun.intensity = 2.0;
      this.sun.position.set(-24, 11, 9);
      this.scene.environmentIntensity = 0.42;
      r.toneMappingExposure = 1.0;
    } else {
      // malam: lampu plafon kantor (cahaya hangat dari atas)
      this.hemi.color.set("#ffe8c8");
      this.hemi.groundColor.set("#4a4038");
      this.hemi.intensity = 0.75;
      this.sun.color.set("#ffe2b8");
      this.sun.intensity = 1.5;
      this.sun.position.set(-3, 30, 5);
      this.scene.environmentIntensity = 0.32;
      r.toneMappingExposure = 1.05;
    }
    this.office.setSky(mode);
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
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: "#ffd98a", blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    sprite.scale.setScalar(0.75);
    sprite.position.copy(pts[0]!);
    this.scene.add(sprite);
    this.signals.push({ sprite, pts, lens, total, d: 0 });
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
      let d = Math.min(s.d, s.total);
      let k = 0;
      while (k < s.lens.length - 1 && d > s.lens[k]!) {
        d -= s.lens[k]!;
        k++;
      }
      const a = s.pts[k]!;
      const b = s.pts[k + 1]!;
      s.sprite.position.lerpVectors(a, b, s.lens[k]! ? Math.min(1, d / s.lens[k]!) : 1);
      s.sprite.scale.setScalar(0.65 + 0.12 * Math.sin(t * 12));
      if (s.d > s.total + 0.4) {
        this.scene.remove(s.sprite);
        s.sprite.material.dispose();
        this.signals.splice(i, 1);
      }
    }
  }

  // ---------- putaran ----------

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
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
      const e = tw.t < 0.5 ? 4 * tw.t ** 3 : 1 - (-2 * tw.t + 2) ** 3 / 2;
      if (tw.follow && this.focusKey) {
        const p = this.people.get(this.focusKey);
        if (p) {
          const delta = this.tmp.copy(p.root.position).setY(0.95).sub(tw.toTarget);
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
        const want = this.tmp.copy(p.root.position).setY(0.95);
        const k = 1 - Math.exp(-dt * 5);
        const dx = (want.x - ct.target.x) * k;
        const dy = (want.y - ct.target.y) * k;
        const dz = (want.z - ct.target.z) * k;
        ct.target.x += dx;
        ct.target.y += dy;
        ct.target.z += dz;
        this.camera.position.x += dx;
        this.camera.position.y += dy;
        this.camera.position.z += dz;
      }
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

    this.renderer.render(this.scene, this.camera);
    this.onAfterRender?.();
  };

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.userMoved && !this.focusKey && !this.tween) this.goHome(false);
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
    if (moved > 6) return;
    const key = this.pickAt(e);
    if (key) this.onPick?.(key);
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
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
    this.scene.environment?.dispose();
    this.renderer.dispose();
    el.remove();
  }
}
