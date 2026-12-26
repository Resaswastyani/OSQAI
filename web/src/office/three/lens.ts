// Lensa kantor: kedalaman bidang ala foto makro, pendar, berkas cahaya, kabut hangat,
// kurva warna film, butir film, dan transisi iris. Semua dari satu gambar HDR.
import * as THREE from "three";

const VERT = /* glsl */ `varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const COMMON = /* glsl */ `
varying vec2 v;
uniform float uNear, uFar, uFocus, uAperture, uSafe;
float viewZ(float d){ return uNear * uFar / (uFar - d * (uFar - uNear)); }
// lingkar kabur bertanda: positif di belakang fokus, negatif di depannya
float blurOf(float z){
  float c = 1.0 - uFocus / z;
  float a = max(abs(c) - uSafe, 0.0) / (1.0 - uSafe);
  return clamp(sign(c) * a * uAperture, -1.0, 1.0);
}
float dither(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

const PREFILTER = /* glsl */ `
uniform sampler2D tA, tDepth; uniform vec2 px;
void main(){
  vec3 sum = vec3(0.0); float w = 0.0; float near = 0.0; float far = 1.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = v + (vec2(float(i & 1), float(i >> 1)) - 0.5) * px;
    vec3 c = min(texture2D(tA, o).rgb, vec3(30.0));
    float k = 1.0 / (1.0 + 0.3 * max(c.r, max(c.g, c.b)));
    float b = blurOf(viewZ(texture2D(tDepth, o).r));
    near = min(near, b); far = min(far, abs(b));
    sum += c * k; w += k;
  }
  gl_FragColor = vec4(sum / w, near < 0.0 ? near : far);
}`;

const BOKEH = /* glsl */ `
uniform sampler2D tA; uniform vec2 px; uniform float uRadius;
void main(){
  vec4 c = texture2D(tA, v); float own = abs(c.a) * uRadius;
  vec3 sum = c.rgb; float n = 1.0; float front = 0.0;
  float ang = dither(gl_FragCoord.xy) * 6.2831853;
  for (int i = 1; i <= TAPS; i++) {
    float r = sqrt(float(i) / float(TAPS)) * uRadius; ang += 2.3999632;
    vec4 s = texture2D(tA, v + vec2(cos(ang), sin(ang)) * r * px);
    float size = abs(s.a) * uRadius;
    if (s.a > c.a) size = min(size, own * 1.5); // latar tidak merembes ke benda tajam di depannya
    float m = smoothstep(r - 1.0, r + 1.0, size + 0.4);
    sum += mix(sum / n, s.rgb, m); n += 1.0;
    front += m * step(s.a, -0.05);
  }
  gl_FragColor = vec4(sum / n, clamp(front / float(TAPS) * 2.5, 0.0, 1.0));
}`;

const DOWN = /* glsl */ `
uniform sampler2D tA; uniform vec2 px;
vec3 tap(vec2 o){
  vec3 c = min(texture2D(tA, v + o * px).rgb, vec3(24.0));
  #ifdef BRIGHT
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(0.85, 1.7, l);
  #endif
  return c;
}
void main(){
  vec3 c = tap(vec2(0.0)) * 0.25;
  c += (tap(vec2(1.0, 1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, -1.0))) * 0.125;
  c += (tap(vec2(2.0, 0.0)) + tap(vec2(-2.0, 0.0)) + tap(vec2(0.0, 2.0)) + tap(vec2(0.0, -2.0))) * 0.0625;
  gl_FragColor = vec4(c, 1.0);
}`;

const UP = /* glsl */ `
uniform sampler2D tA, tB; uniform vec2 px;
void main(){
  vec3 c = texture2D(tB, v).rgb * 4.0;
  c += (texture2D(tB, v + px * vec2(1.0, 0.0)).rgb + texture2D(tB, v - px * vec2(1.0, 0.0)).rgb + texture2D(tB, v + px * vec2(0.0, 1.0)).rgb + texture2D(tB, v - px * vec2(0.0, 1.0)).rgb) * 2.0;
  c += texture2D(tB, v + px).rgb + texture2D(tB, v - px).rgb + texture2D(tB, v + px * vec2(1.0, -1.0)).rgb + texture2D(tB, v + px * vec2(-1.0, 1.0)).rgb;
  gl_FragColor = vec4(texture2D(tA, v).rgb + c / 16.0, 1.0);
}`;

const RAYS = /* glsl */ `
uniform sampler2D tDepth; uniform vec2 uSunPos; uniform vec3 uSunCol; uniform float uAspect;
void main(){
  vec2 stepv = (uSunPos - v) / 24.0; vec2 p = v + stepv * dither(gl_FragCoord.xy); float s = 0.0, w = 1.0;
  for (int i = 0; i < 24; i++) {
    vec2 e = (p - uSunPos) * vec2(uAspect, 1.0);
    s += step(0.9999, texture2D(tDepth, p).r) * w * exp(-dot(e, e) * 8.0); w *= 0.955; p += stepv;
  }
  vec2 e = (v - uSunPos) * vec2(uAspect, 1.0);
  gl_FragColor = vec4(uSunCol * s / 24.0 * exp(-dot(e, e) * 0.8), 1.0);
}`;

const FINAL = /* glsl */ `
uniform sampler2D tA, tB, tC, tD, tDepth;
uniform vec2 px;
uniform float uRadius, uTime, uExposure, uAspect, uClose, uCool, uBloom, uFog, uGrain; uniform vec3 uFogCol; uniform vec2 uCenter;
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// kurva film: kaki lembut, tengah lurus, bahu melandai
vec3 film(vec3 x){
  const float a = 1.05, m = 0.21, l = 0.38, c = 1.25;
  const float l0 = (1.0 - m) * l / a, s1 = m + a * l0;
  vec3 toe = m * pow(max(x, 0.0) / m, vec3(c));
  vec3 mid = m + a * (x - m);
  vec3 sh = 1.0 - (1.0 - s1) * exp(-(a / (1.0 - s1)) * (x - (m + l0)));
  vec3 w0 = 1.0 - smoothstep(vec3(0.0), vec3(m), x), w2 = step(m + l0, x);
  return toe * w0 + mid * (1.0 - w0 - w2) + sh * w2;
}
void main(){
  vec2 cc = v - 0.5, r = cc * vec2(uAspect, 1.0); float q = dot(r, r);
  vec2 ca = cc * q * 0.0028;
  vec3 col = vec3(texture2D(tA, v - ca).r, texture2D(tA, v).g, texture2D(tA, v + ca).b);
  float z = viewZ(texture2D(tDepth, v).r);
  vec4 soft = (texture2D(tB, v + px * vec2(1.6, 0.7)) + texture2D(tB, v + px * vec2(-0.7, 1.6)) + texture2D(tB, v + px * vec2(-1.6, -0.7)) + texture2D(tB, v + px * vec2(0.7, -1.6))) * 0.25;
  col = mix(min(col, vec3(50.0)), soft.rgb, max(smoothstep(0.5, 2.4, abs(blurOf(z)) * uRadius * 2.0), soft.a));
  col = mix(col, uFogCol, (1.0 - exp(-max(z - uFocus * 0.9, 0.0) * uFog)) * 0.75);
  col += texture2D(tC, v).rgb * uBloom + texture2D(tD, v).rgb;
  col *= uExposure * (1.0 - 0.40 * smoothstep(0.14, 1.0, q));
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(L), col, 1.12), 0.0);
  // bayangan agak dingin, cahaya hangat
  col *= mix(mix(vec3(0.94, 1.0, 1.06), vec3(1.04, 1.0, 0.94), smoothstep(0.02, 0.55, L)), vec3(0.95, 0.99, 1.09), uCool * 0.6);
  float pk = max(col.r, max(col.g, col.b));
  vec3 t = mix(film(col), film(vec3(pk)) * col / max(pk, 1e-4), 0.35);
  t = mix(t, vec3(1.0), smoothstep(2.4, 9.0, pk) * 0.5);
  t = mix(1.055 * pow(max(t, 0.0), vec3(1.0 / 2.4)) - 0.055, t * 12.92, step(t, vec3(0.0031308)));
  t += (hash(gl_FragCoord.xy + floor(uTime * 24.0) * 37.0) - 0.5) * mix(0.028, 0.011, clamp(L, 0.0, 1.0)) * uGrain;
  // iris: lingkaran cahaya menutup ke titik tujuan lalu membuka lagi
  float open = 1.0;
  if (uClose > 0.0) {
    float R = 1.3 * max(1.0, uAspect) * pow(1.0 - uClose, 1.7);
    open = 1.0 - smoothstep(R * 0.8 - 0.02, R, length((v - uCenter) * vec2(uAspect, 1.0)));
  }
  gl_FragColor = vec4(mix(vec3(0.075, 0.045, 0.024), t, open), 1.0);
}`;

export class Lens {
  /** 0 = terbuka, 1 = tertutup penuh */
  close = 0;
  readonly center = new THREE.Vector2(0.5, 0.5);
  focus = 40;
  aperture = 0.6;
  safe = 0.25;
  exposure = 1;
  cool = 0;
  bloom = 0.2;
  fog = 0.002;
  readonly fogColor = new THREE.Color();
  readonly sunColor = new THREE.Color();
  readonly sunDir = new THREE.Vector3(0, 1, 0);

  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private quad: THREE.Mesh;
  private main: THREE.WebGLRenderTarget;
  private half: THREE.WebGLRenderTarget;
  private bokeh: THREE.WebGLRenderTarget;
  private rays: THREE.WebGLRenderTarget;
  private down: THREE.WebGLRenderTarget[];
  private up: THREE.WebGLRenderTarget[];
  private u: Record<string, THREE.IUniform>;
  private m: Record<"pre" | "bokeh" | "bright" | "down" | "up" | "rays" | "final", THREE.ShaderMaterial>;
  private tmp = new THREE.Vector3();

  constructor(
    private r: THREE.WebGLRenderer,
  ) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(g);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);

    const opt = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false } as const;
    const rt = () => new THREE.WebGLRenderTarget(4, 4, opt);
    this.main = new THREE.WebGLRenderTarget(4, 4, { ...opt, depthBuffer: true, samples: 2, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    this.half = rt();
    this.bokeh = rt();
    this.rays = rt();
    this.down = Array.from({ length: 5 }, rt);
    this.up = Array.from({ length: 4 }, rt);

    const u = (this.u = {
      tA: { value: null },
      tB: { value: null },
      tC: { value: null },
      tD: { value: null },
      tDepth: { value: null },
      px: { value: new THREE.Vector2() },
      uNear: { value: 0.3 },
      uFar: { value: 300 },
      uFocus: { value: 40 },
      uAperture: { value: 0.6 },
      uSafe: { value: 0.25 },
      uRadius: { value: 10 },
      uSunPos: { value: new THREE.Vector2() },
      uSunCol: { value: new THREE.Color() },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uExposure: { value: 1 },
      uClose: { value: 0 },
      uCenter: { value: this.center },
      uCool: { value: 0 },
      uBloom: { value: 0.2 },
      uFog: { value: 0 },
      uFogCol: { value: this.fogColor },
      uGrain: { value: 1 },
    });
    const mk = (fs: string, defines: Record<string, number> = {}) =>
      new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader: COMMON + fs, defines, depthTest: false, depthWrite: false, toneMapped: false });
    this.m = {
      pre: mk(PREFILTER),
      bokeh: mk(BOKEH, { TAPS: 20 }),
      bright: mk(DOWN, { BRIGHT: 1 }),
      down: mk(DOWN),
      up: mk(UP),
      rays: mk(RAYS),
      final: mk(FINAL),
    };
  }

  setSize(w: number, h: number) {
    const half = (n: number, k: number) => Math.max(2, n >> k);
    this.main.setSize(w, h);
    this.half.setSize(half(w, 1), half(h, 1));
    this.bokeh.setSize(half(w, 1), half(h, 1));
    this.rays.setSize(half(w, 2), half(h, 2));
    this.down.forEach((t, i) => t.setSize(half(w, i + 2), half(h, i + 2)));
    this.up.forEach((t, i) => t.setSize(half(w, i + 2), half(h, i + 2)));
    this.u.uRadius!.value = Math.max(4, h * 0.0125);
    this.u.uAspect!.value = w / h;
  }

  private pass(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null, a: THREE.WebGLRenderTarget | null, b: THREE.WebGLRenderTarget | null = null, px = b ?? a) {
    const u = this.u;
    // gambar yang sedang ditulis tidak boleh sekaligus terpasang sebagai masukan
    u.tA!.value = a?.texture ?? null;
    u.tB!.value = b?.texture ?? null;
    if (px) u.px!.value.set(1 / px.width, 1 / px.height);
    this.quad.material = mat;
    this.r.setRenderTarget(to);
    this.r.render(this.scene, this.cam);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, time: number) {
    const { u, r, m } = this;
    u.tC!.value = u.tD!.value = u.tDepth!.value = null;
    r.setRenderTarget(this.main);
    r.render(scene, camera);

    const auto = r.autoClear;
    r.autoClear = false;
    u.tDepth!.value = this.main.depthTexture;
    u.uNear!.value = camera.near;
    u.uFar!.value = camera.far;
    u.uFocus!.value = this.focus;
    u.uAperture!.value = this.aperture;
    u.uSafe!.value = this.safe;
    u.uTime!.value = time;
    u.uExposure!.value = this.exposure;
    u.uClose!.value = this.close;
    u.uCool!.value = this.cool;
    u.uBloom!.value = this.bloom;
    u.uFog!.value = this.fog;

    this.pass(m.pre, this.half, this.main);
    this.pass(m.bokeh, this.bokeh, this.half);
    let s = this.bokeh;
    this.down.forEach((t, i) => {
      this.pass(i ? m.down : m.bright, t, s);
      s = t;
    });
    for (let i = 3; i >= 0; i--) {
      this.pass(m.up, this.up[i]!, this.down[i]!, s);
      s = this.up[i]!;
    }

    const facing = camera.getWorldDirection(this.tmp).dot(this.sunDir);
    const p = this.tmp.copy(this.sunDir).multiplyScalar(100).add(camera.position).project(camera);
    u.uSunPos!.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
    u.uSunCol!.value.copy(this.sunColor).multiplyScalar(Math.max(0, facing));
    if (facing > 0.05) this.pass(m.rays, this.rays, null);

    u.tC!.value = this.up[0]!.texture;
    u.tD!.value = facing > 0.05 ? this.rays.texture : null;
    this.pass(m.final, null, this.main, this.bokeh);
    r.autoClear = auto;
  }

  dispose() {
    this.main.depthTexture?.dispose();
    for (const t of [this.main, this.half, this.bokeh, this.rays, ...this.down, ...this.up]) t.dispose();
    for (const x of Object.values(this.m)) x.dispose();
    this.quad.geometry.dispose();
  }
}
