// Dunia di sekitar kantor: langit sore sampai magrib, halaman, rumput, batu, kunang-kunang,
// debu cahaya, dan lampu gantung. Kantor terlihat seperti maket kecil di halaman kampung.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import soreUrl from "../aset/latar_sore.jpg";
import senjaUrl from "../aset/latar_senja.jpg";
import magribUrl from "../aset/latar_magrib.jpg";
import tanahUrl from "../aset/tanah_warna.jpg";
import { handmade, leafGeometry, std, WIND } from "./build.ts";

export type LightMode = "day" | "dusk" | "night";

export interface Mood {
  /** campuran panorama: 0 sore, 1 senja, 2 magrib */
  sky: number;
  skyGain: number;
  elevation: number;
  sun: THREE.Color;
  sunPower: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemi: number;
  env: number;
  exposure: number;
  fog: THREE.Color;
  fogDensity: number;
  cool: number;
  lamps: number;
  flies: number;
  motes: number;
  screens: number;
}

const lin = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

export const MOODS: Record<LightMode, Mood> = {
  day: { sky: 0, skyGain: 1.25, elevation: 36, sun: lin(1, 0.8, 0.54), sunPower: 6.4, hemiSky: lin(0.86, 0.9, 1), hemiGround: lin(0.5, 0.38, 0.24), hemi: 0.75, env: 1.1, exposure: 1.05, fog: lin(0.62, 0.5, 0.33), fogDensity: 0.004, cool: 0, lamps: 0.12, flies: 0.12, motes: 1, screens: 1 },
  dusk: { sky: 0.9, skyGain: 1.1, elevation: 17, sun: lin(1, 0.54, 0.25), sunPower: 7.2, hemiSky: lin(0.8, 0.66, 0.72), hemiGround: lin(0.42, 0.25, 0.14), hemi: 0.55, env: 1.0, exposure: 1.15, fog: lin(0.6, 0.33, 0.17), fogDensity: 0.006, cool: 0.1, lamps: 0.65, flies: 0.75, motes: 0.8, screens: 1.15 },
  night: { sky: 2, skyGain: 1.5, elevation: 42, sun: lin(0.42, 0.52, 0.95), sunPower: 1.15, hemiSky: lin(0.36, 0.44, 0.8), hemiGround: lin(0.3, 0.2, 0.12), hemi: 0.5, env: 1.2, exposure: 1.1, fog: lin(0.05, 0.055, 0.12), fogDensity: 0.006, cool: 0.55, lamps: 1, flies: 1, motes: 0.25, screens: 1.25 },
};

export function mixMood(a: Mood, b: Mood, t: number): Mood {
  const out = {} as Record<string, unknown>;
  for (const k of Object.keys(a) as (keyof Mood)[]) {
    const x = a[k];
    const y = b[k];
    out[k] = x instanceof THREE.Color ? x.clone().lerp(y as THREE.Color, t) : x + ((y as number) - x) * t;
  }
  return out as unknown as Mood;
}

/** Matahari di barat, sedikit ke utara: bayangan panjang melintang di lantai kantor. */
const AZ = new THREE.Vector2(-0.95, -0.3).normalize();
export function sunDirection(deg: number, out: THREE.Vector3) {
  const e = THREE.MathUtils.degToRad(deg);
  return out.set(AZ.x * Math.cos(e), Math.sin(e), AZ.y * Math.cos(e));
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 4294967296);
}

// titik matahari pada gambar panorama (u = 0,44), diputar supaya searah cahaya
const PANO_SUN = (0.44 - 0.5) * Math.PI * 2;
const PANO_TURN = Math.atan2(AZ.y, AZ.x) - PANO_SUN;

export class World {
  readonly root = new THREE.Group();
  private skyU = {
    a: { value: null as THREE.Texture | null },
    b: { value: null as THREE.Texture | null },
    t: { value: 0 },
    gain: { value: 1 },
    sun: { value: new THREE.Vector3(0, 1, 0) },
    sunCol: { value: new THREE.Color() },
    disc: { value: 1 },
  };
  private sky: THREE.Mesh;
  private envScene = new THREE.Scene();
  private panos: THREE.Texture[];
  private flyU = { t: { value: 0 }, on: { value: 1 }, scale: { value: 1 } };
  private moteU = { t: { value: 0 }, on: { value: 1 }, scale: { value: 1 } };
  private bulbs = new THREE.MeshBasicMaterial({ color: "#ffd9a0", toneMapped: false });
  private lamps: THREE.PointLight[] = [];
  private pmrem: THREE.PMREMGenerator;
  private env: THREE.WebGLRenderTarget | null = null;
  private envSky = -1;

  static async load() {
    const l = new THREE.TextureLoader();
    const [sore, senja, magrib, tanah] = await Promise.all([soreUrl, senjaUrl, magribUrl, tanahUrl].map((u) => l.loadAsync(u)));
    return { panos: [sore!, senja!, magrib!], tanah: tanah! };
  }

  constructor(
    renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    tex: Awaited<ReturnType<typeof World.load>>,
    small: boolean,
  ) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.panos = tex.panos;
    for (const t of tex.panos) {
      t.wrapS = THREE.RepeatWrapping;
      t.colorSpace = THREE.NoColorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
    }
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
      uniforms: this.skyU,
      vertexShader: /* glsl */ `varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position * 50.0, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `
        varying vec3 d; uniform sampler2D a, b; uniform float t, gain, disc; uniform vec3 sun, sunCol;
        void main(){
          vec3 n = normalize(d);
          vec2 uv = vec2((atan(n.z, n.x) - (${PANO_TURN.toFixed(5)})) / 6.2831853 + 0.5, asin(clamp(n.y, -1.0, 1.0)) / 3.14159265 + 0.5);
          vec3 c = pow(mix(texture2D(a, uv).rgb, texture2D(b, uv).rgb, t), vec3(2.3)) * 8.0 * gain;
          float s = max(dot(n, sun), 0.0);
          c += sunCol * (pow(s, 700.0) * 14.0 + pow(s, 40.0) * 0.7) * disc;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    this.root.add(this.sky);
    const envSky = new THREE.Mesh(this.sky.geometry, skyMat);
    envSky.frustumCulled = false;
    this.envScene.add(envSky);

    this.ground(tex.tanah);
    this.grass(small ? 1500 : 4200);
    this.stones();
    this.pots();
    this.garlands();
    this.root.add(this.particles(small ? 50 : 110, this.flyU, true), this.particles(small ? 70 : 180, this.moteU, false));
    // cahaya hangat di dalam kantor saat gelap
    for (const [x, z] of [[-7, -2], [7, -1]] as const) {
      const l = new THREE.PointLight("#ffb765", 0, 19, 1.3);
      l.position.set(x, 3.2, z);
      this.lamps.push(l);
      this.root.add(l);
    }
    scene.add(this.root);
  }

  private ground(map: THREE.Texture) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(11, 11);
    map.anisotropy = 8;
    const g = new THREE.PlaneGeometry(220, 220, 110, 110);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const out = Math.max(0, Math.max(Math.abs(x) - 18, Math.abs(y) - 11));
      const k = Math.min(1, out / 14);
      p.setZ(i, k * (0.55 * Math.sin(x * 0.21 + 1) * Math.cos(y * 0.17) + 0.35 * Math.sin(x * 0.47 + y * 0.39)));
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, handmade(new THREE.MeshStandardMaterial({ map, roughness: 0.95, color: "#c9b8a2" })));
    m.rotation.x = -Math.PI / 2;
    m.position.y = -0.31;
    m.receiveShadow = true;
    this.root.add(m);
  }

  /** Titik acak di halaman, di luar bangunan. */
  private yard(r: () => number, spread: number): [number, number] {
    for (;;) {
      const x = (r() * 2 - 1) * (17 + spread);
      const z = (r() * 2 - 1) * (10.5 + spread);
      if (Math.abs(x) > 17 || Math.abs(z) > 10.4) return [x, z];
    }
  }

  private grass(n: number) {
    const blade = new THREE.PlaneGeometry(0.1, 1, 1, 4);
    const p = blade.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + 0.5;
      p.setXYZ(i, p.getX(i) * (1 - y * 0.92), y, y * y * 0.35);
    }
    blade.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uWind = WIND;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uWind;").replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec2 gp = instanceMatrix[3].xz;
        transformed.z += position.y * position.y * (0.16 * sin(uWind * 1.5 + gp.x * 0.35 + gp.y * 0.2) + 0.05 * sin(uWind * 4.1 + gp.x * 2.0));`,
      );
      s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(normal + vec3(0.0, 0.6, 0.0));");
    };
    const mesh = new THREE.InstancedMesh(blade, mat, n);
    const r = rng(91);
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < n; i++) {
      if (i % 14 === 0) [cx, cz] = this.yard(r, i % 3 ? 7 : 24);
      let x = cx + (r() - 0.5) * 1.1;
      let z = cz + (r() - 0.5) * 1.1;
      if (Math.abs(x) < 16.4 && Math.abs(z) < 9.4) {
        x = cx;
        z = cz;
      }
      o.position.set(x, -0.36, z);
      o.rotation.set((r() - 0.5) * 0.5, r() * Math.PI * 2, (r() - 0.5) * 0.4);
      o.scale.set(0.8 + r() * 0.8, 0.45 + r() * 1.0, 1);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      mesh.setColorAt(i, c.setHSL(0.2 + r() * 0.08, 0.45 + r() * 0.2, 0.2 + r() * 0.14));
    }
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  private stones() {
    const r = rng(17);
    const geo = new THREE.IcosahedronGeometry(1, 2);
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const k = 1 + 0.12 * Math.sin(p.getX(i) * 4 + 1) * Math.cos(p.getZ(i) * 5) + 0.06 * Math.sin(p.getY(i) * 9);
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
    }
    geo.computeVertexNormals();
    const m = new THREE.InstancedMesh(geo, handmade(new THREE.MeshStandardMaterial({ roughness: 0.85 })), 90);
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < 90; i++) {
      const [x, z] = this.yard(r, 16);
      const s = 0.12 + r() ** 3 * 0.75;
      o.position.set(x, -0.32 + s * 0.25, z);
      o.rotation.set(r() * 3, r() * 6, r() * 3);
      o.scale.set(s * (0.9 + r() * 0.5), s * 0.65, s);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, r() > 0.86 ? c.set("#b4562f") : c.setHSL(0.08, 0.1 + r() * 0.1, 0.35 + r() * 0.25));
    }
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    this.root.add(m);
  }

  /** Pot tanah liat raksasa: penanda skala, membuat kantor terasa mungil. */
  private pots() {
    const clay = std("#b0623c", 0.85);
    const leaf = std("#4d7a35", 0.55, 0, { side: THREE.DoubleSide });
    for (const [x, z, s, n] of [[-14, -18.5, 1.5, 15], [5, -20, 1.05, 12], [23.5, -9, 1.2, 13], [-24.5, 7, 0.95, 11]] as const) {
      const g = new THREE.Group();
      g.position.set(x, -0.35, z);
      g.scale.setScalar(s);
      const body = new THREE.Mesh(
        new THREE.LatheGeometry([[0, 0], [1.55, 0], [1.62, 0.1], [2.15, 2.5], [2.18, 2.6], [2.45, 2.62], [2.5, 2.75], [2.5, 3.2], [2.4, 3.28], [2.2, 3.25], [2.15, 2.95], [0, 2.95]].map(([a, b]) => new THREE.Vector2(a, b)), 48),
        clay,
      );
      const leaves: THREE.BufferGeometry[] = [];
      for (let i = 0; i < n; i++) {
        const l = leafGeometry(3.2 + (i % 4) * 0.7, 0.62, 0.5 + (i % 3) * 0.4);
        l.rotateY(i * 2.4);
        l.translate(Math.sin(i * 2.4) * 0.5, 2.9, Math.cos(i * 2.4) * 0.5);
        leaves.push(l);
      }
      const plant = new THREE.Mesh(mergeGeometries(leaves)!, leaf);
      for (const m of [body, plant]) {
        m.castShadow = m.receiveShadow = true;
        g.add(m);
      }
      this.root.add(g);
    }
  }

  /** Untaian lampu di atas koridor dan dinding utara. */
  private garlands() {
    const wire: THREE.BufferGeometry[] = [];
    const bulbs: THREE.BufferGeometry[] = [];
    const poles: THREE.BufferGeometry[] = [];
    const run = (z: number, y: number, xs: number[], sag: number, pole: boolean) => {
      for (let i = 0; i < xs.length; i++) {
        if (pole) poles.push(new THREE.CylinderGeometry(0.025, 0.035, y, 8).translate(xs[i]!, y / 2, z));
        if (!i) continue;
        const a = xs[i - 1]!;
        const b = xs[i]!;
        const pts = Array.from({ length: 13 }, (_, k) => new THREE.Vector3(a + ((b - a) * k) / 12, y - sag * 4 * (k / 12) * (1 - k / 12), z));
        wire.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.01, 4));
        for (let k = 1; k < 12; k += 2) bulbs.push(new THREE.SphereGeometry(0.055, 10, 8).translate(pts[k]!.x, pts[k]!.y - 0.07, z));
      }
    };
    run(-0.72, 2.6, [-15.4, -7.8, 0, 7.8, 15.4], 0.42, true);
    run(-8.42, 2.82, [-15.4, -9.2, -3, 3.2, 9.4, 15.4], 0.3, false);
    const add = (g: THREE.BufferGeometry[], m: THREE.Material, cast: boolean) => {
      const mesh = new THREE.Mesh(mergeGeometries(g)!, m);
      mesh.castShadow = cast;
      this.root.add(mesh);
    };
    add(wire, std("#2a211b", 0.9), false);
    add(poles, std("#5a4030", 0.8), true);
    add(bulbs, this.bulbs, false);
  }

  private particles(n: number, u: { t: { value: number }; on: { value: number }; scale: { value: number } }, fly: boolean) {
    const r = rng(fly ? 5 : 77);
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const [x, z] = fly && i % 3 ? this.yard(r, 9) : [(r() * 2 - 1) * 17, (r() * 2 - 1) * 10];
      pos.set([x, fly ? 0.3 + r() * 3.2 : 0.4 + r() * 4, z], i * 3);
      seed.set([r(), r(), r(), r()], i * 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("seed", new THREE.BufferAttribute(seed, 4));
    const m = new THREE.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 seed; uniform float t, scale; varying float a;
        void main(){
          vec3 p = position; float s = seed.x * 40.0;
          ${
            fly
              ? "p += vec3(sin(t * (0.3 + seed.y * 0.3) + s) * 1.6, sin(t * 0.7 + s * 1.7) * 0.45, cos(t * (0.26 + seed.z * 0.3) + s * 1.3) * 1.6); a = smoothstep(-0.25, 0.9, sin(t * (0.9 + seed.w) + s)) * (0.5 + seed.y);"
              : "p += vec3(mod(t * 0.1 + seed.x * 6.0, 6.0) - 3.0, sin(t * 0.3 + s) * 0.35, cos(t * 0.2 + s) * 0.5); a = 0.25 + 0.75 * pow(0.5 + 0.5 * sin(t * 0.8 + s), 3.0);"
          }
          vec4 c = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * c;
          gl_PointSize = max(${fly ? "0.62" : "0.075"} * scale / -c.z, ${fly ? "7.0" : "1.5"});
        }`,
      fragmentShader: /* glsl */ `
        uniform float on; varying float a;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; float k = 1.0 - d;
          ${
            fly
              ? "vec3 c = vec3(0.8, 1.0, 0.22) * (exp(-d * d * 70.0) * 5.0 + exp(-d * 7.0) * 0.8 * k) + vec3(1.0, 0.85, 0.3) * exp(-d * 4.0) * 0.18 * k * k;"
              : "vec3 c = vec3(1.0, 0.78, 0.45) * k * 0.55;"
          }
          gl_FragColor = vec4(c * a * on, 1.0);
        }`,
    });
    const o = new THREE.Points(g, m);
    o.frustumCulled = false;
    o.renderOrder = 9;
    return o;
  }

  apply(m: Mood, dir: THREE.Vector3) {
    const i = m.sky >= 1 ? 1 : 0;
    this.skyU.a.value = this.panos[i]!;
    this.skyU.b.value = this.panos[i + 1]!;
    this.skyU.t.value = m.sky - i;
    this.skyU.gain.value = m.skyGain;
    this.skyU.sun.value.copy(dir);
    this.skyU.sunCol.value.copy(m.sun);
    this.skyU.disc.value = m.sky > 1.2 ? 0.02 : 1;
    this.flyU.on.value = m.flies;
    this.moteU.on.value = m.motes;
    this.bulbs.color.setRGB(1, 0.66, 0.3, THREE.LinearSRGBColorSpace).multiplyScalar(0.5 + 4.2 * m.lamps);
    for (const l of this.lamps) l.intensity = 20 * m.lamps * m.lamps;
    // pantulan sekitar cukup diperbarui sesekali selama peralihan
    if (Math.abs(m.sky - this.envSky) > 0.12 || (m.sky !== this.envSky && Number.isInteger(m.sky * 10))) {
      const old = this.env;
      const disc = this.skyU.disc.value;
      this.skyU.disc.value = 0;
      this.env = this.pmrem.fromScene(this.envScene, 0.03);
      this.skyU.disc.value = disc;
      this.scene.environment = this.env.texture;
      old?.dispose();
      this.envSky = m.sky;
    }
  }

  update(t: number, pixelHeight: number, fov: number) {
    this.flyU.t.value = this.moteU.t.value = t;
    this.flyU.scale.value = this.moteU.scale.value = pixelHeight / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
  }

  dispose() {
    this.env?.dispose();
    this.pmrem.dispose();
    for (const t of this.panos) t.dispose();
  }
}
