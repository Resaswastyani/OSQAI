// Tekstur prosedural (digambar di canvas), jadi tidak ada file gambar pihak ketiga.
import * as THREE from "three";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, g: c.getContext("2d")! };
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function tex(c: HTMLCanvasElement, repeat?: [number, number], color = true) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

/** Papan kayu ek: tiap papan 20 cm x 1,2 m. Satu tekstur = 1,2 m x 1,2 m. */
export function woodTexture(repeat: [number, number]) {
  const { c, g } = canvas(512, 512);
  const r = rng(7);
  const rows = 6;
  const ph = 512 / rows;
  for (let i = 0; i < rows; i++) {
    const off = (i % 2) * 256 + r() * 60;
    for (let k = -1; k < 2; k++) {
      const x0 = off + k * 512 * 0.5;
      const l = 0.62 + r() * 0.12;
      g.fillStyle = `hsl(${30 + r() * 6}, ${32 + r() * 10}%, ${l * 100}%)`;
      g.fillRect(x0, i * ph, 256, ph);
      g.globalAlpha = 0.12;
      for (let s = 0; s < 14; s++) {
        g.strokeStyle = r() > 0.5 ? "#6b4a2c" : "#f3e2c6";
        g.lineWidth = 0.6 + r();
        g.beginPath();
        const yy = i * ph + r() * ph;
        g.moveTo(x0, yy);
        g.bezierCurveTo(x0 + 80, yy + (r() - 0.5) * 6, x0 + 170, yy + (r() - 0.5) * 6, x0 + 256, yy);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = "rgba(60,40,24,.35)";
      g.fillRect(x0, i * ph, 1.5, ph);
    }
    g.fillStyle = "rgba(60,40,24,.4)";
    g.fillRect(0, i * ph, 512, 1.5);
  }
  return tex(c, repeat);
}

/** Karpet ubin 50 x 50 cm. Satu tekstur = 1 m. */
export function carpetTexture(base: string, repeat: [number, number], seed = 3) {
  const { c, g } = canvas(256, 256);
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  const img = g.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 18;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  // ubin dipasang bersilang arah serat
  for (let ty = 0; ty < 2; ty++)
    for (let tx = 0; tx < 2; tx++) {
      g.globalAlpha = 0.06;
      g.strokeStyle = "#000";
      for (let k = 0; k < 128; k += 4) {
        g.beginPath();
        if ((tx + ty) % 2) {
          g.moveTo(tx * 128 + k, ty * 128);
          g.lineTo(tx * 128 + k, ty * 128 + 128);
        } else {
          g.moveTo(tx * 128, ty * 128 + k);
          g.lineTo(tx * 128 + 128, ty * 128 + k);
        }
        g.stroke();
      }
      g.globalAlpha = 1;
    }
  g.strokeStyle = "rgba(0,0,0,.08)";
  g.strokeRect(0.5, 0.5, 127, 127);
  g.strokeRect(128.5, 128.5, 127, 127);
  return tex(c, repeat);
}

/** Beton halus dipoles. Satu tekstur = 4 m. */
export function concreteTexture(base: string, repeat: [number, number], seed = 11) {
  const { c, g } = canvas(512, 512);
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 260; i++) {
    const x = r() * 512;
    const y = r() * 512;
    const rad = 10 + r() * 60;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    const d = r() > 0.5 ? "0,0,0" : "255,255,255";
    grd.addColorStop(0, `rgba(${d},${0.025 + r() * 0.03})`);
    grd.addColorStop(1, `rgba(${d},0)`);
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  g.strokeStyle = "rgba(0,0,0,.08)";
  g.lineWidth = 1;
  g.strokeRect(0.5, 0.5, 511, 511);
  return tex(c, repeat);
}

/** Ubin keramik 60 x 60 cm. Satu tekstur = 1,2 m. */
export function tileTexture(repeat: [number, number]) {
  const { c, g } = canvas(256, 256);
  const r = rng(5);
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 2; x++) {
      const l = 90 + r() * 3;
      g.fillStyle = `hsl(40, 12%, ${l}%)`;
      g.fillRect(x * 128, y * 128, 128, 128);
    }
  g.strokeStyle = "rgba(120,110,95,.35)";
  g.lineWidth = 2;
  for (let k = 0; k <= 256; k += 128) {
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k, 256);
    g.moveTo(0, k);
    g.lineTo(256, k);
    g.stroke();
  }
  return tex(c, repeat);
}

export type ScreenKind = "dashboard" | "sheet" | "chat" | "table" | "chart" | "slide" | "code";

/** Isi layar monitor: antarmuka kerja generik. */
export function screenTexture(kind: ScreenKind, seed = 1) {
  const W = 512;
  const H = 300;
  const { c, g } = canvas(W, H);
  const r = rng(seed * 97 + kind.length);
  const dark = kind === "code";
  g.fillStyle = dark ? "#16181d" : "#f7f8fa";
  g.fillRect(0, 0, W, H);
  // bilah atas
  g.fillStyle = dark ? "#23262d" : "#ffffff";
  g.fillRect(0, 0, W, 26);
  g.fillStyle = dark ? "#3a3f4a" : "#e6e8ec";
  g.fillRect(0, 26, W, 1);
  g.fillStyle = "#c9a24d";
  g.fillRect(12, 9, 9, 9);
  g.fillStyle = dark ? "#5a6070" : "#c4c8cf";
  g.fillRect(28, 11, 70, 5);

  const bar = (x: number, y: number, w: number, h: number, col: string) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  };

  if (kind === "dashboard" || kind === "chart") {
    bar(0, 27, 70, H, "#eef0f3");
    for (let i = 0; i < 6; i++) bar(12, 44 + i * 22, 44, 6, i === 1 ? "#c9a24d" : "#c9cdd4");
    for (let i = 0; i < 3; i++) {
      bar(86 + i * 140, 40, 128, 56, "#ffffff");
      bar(96 + i * 140, 52, 50, 6, "#aab0b9");
      bar(96 + i * 140, 68, 80 + r() * 30, 14, "#2b2d33");
    }
    bar(86, 108, 408, 178, "#ffffff");
    const n = 14;
    for (let i = 0; i < n; i++) {
      const h = 30 + r() * 110;
      bar(102 + i * 27, 270 - h, 14, h, "#a27a2c");
    }
    g.strokeStyle = "#e3e5e9";
    for (let k = 0; k < 4; k++) {
      g.beginPath();
      g.moveTo(98, 140 + k * 40);
      g.lineTo(484, 140 + k * 40);
      g.stroke();
    }
  } else if (kind === "sheet" || kind === "table") {
    const cols = kind === "sheet" ? 7 : 5;
    const cw = (W - 24) / cols;
    bar(12, 36, W - 24, 18, kind === "sheet" ? "#2e7d5b" : "#2b2d33");
    for (let row = 0; row < 12; row++) {
      if (row % 2) bar(12, 56 + row * 19, W - 24, 19, "#eef1f4");
      for (let col = 0; col < cols; col++) bar(18 + col * cw, 62 + row * 19, cw * (0.35 + r() * 0.45), 6, col === 0 ? "#5b6270" : "#9aa1ad");
    }
    g.strokeStyle = "#dfe2e7";
    for (let col = 1; col < cols; col++) {
      g.beginPath();
      g.moveTo(12 + col * cw, 56);
      g.lineTo(12 + col * cw, 284);
      g.stroke();
    }
  } else if (kind === "chat") {
    bar(0, 27, 150, H, "#ffffff");
    for (let i = 0; i < 7; i++) {
      g.fillStyle = "#d7dbe1";
      g.beginPath();
      g.arc(22, 50 + i * 34, 10, 0, Math.PI * 2);
      g.fill();
      bar(40, 44 + i * 34, 70 + r() * 30, 6, "#5b6270");
      bar(40, 55 + i * 34, 50 + r() * 40, 5, "#b6bcc5");
    }
    bar(150, 27, 1, H, "#e3e5e9");
    let y = 44;
    for (let i = 0; i < 6; i++) {
      const me = i % 2 === 1;
      const w = 90 + r() * 140;
      g.fillStyle = me ? "#d9f2e4" : "#ffffff";
      const x = me ? W - 16 - w : 166;
      g.fillRect(x, y, w, 30);
      bar(x + 10, y + 10, w * 0.7, 5, "#7b8390");
      y += 40;
    }
  } else if (kind === "slide") {
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, W, H);
    bar(36, 36, 220, 18, "#18181b");
    bar(36, 64, 150, 8, "#a27a2c");
    for (let i = 0; i < 4; i++) bar(36, 104 + i * 26, 160 + r() * 40, 8, "#9aa1ad");
    for (let i = 0; i < 6; i++) {
      const h = 40 + r() * 130;
      bar(300 + i * 30, 250 - h, 18, h, i === 5 ? "#a27a2c" : "#c8ccd3");
    }
  } else {
    for (let i = 0; i < 14; i++) {
      const indent = (i % 4) * 16;
      bar(16 + indent, 40 + i * 17, 40 + r() * 60, 6, ["#c792ea", "#82aaff", "#c3e88d", "#f78c6c"][i % 4]!);
      bar(70 + indent + r() * 60, 40 + i * 17, 60 + r() * 120, 6, "#8b93a3");
    }
  }
  return tex(c);
}

/** Layar besar chat pelanggan di ruang sales. */
export function chatWallTexture() {
  const W = 640;
  const H = 380;
  const { c, g } = canvas(W, H);
  const r = rng(42);
  g.fillStyle = "#f4f6f5";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#1f7a52";
  g.fillRect(0, 0, W, 48);
  g.fillStyle = "#ffffff";
  g.font = "600 20px 'Plus Jakarta Sans Variable', system-ui, sans-serif";
  g.fillText("Chat Pelanggan", 20, 31);
  g.font = "500 14px 'Plus Jakarta Sans Variable', system-ui, sans-serif";
  g.fillText("Queen AI aktif", W - 130, 30);
  for (let i = 0; i < 6; i++) {
    const y = 64 + i * 52;
    g.fillStyle = i === 0 ? "#e7f4ec" : "#ffffff";
    g.fillRect(12, y, W - 24, 44);
    g.fillStyle = ["#c9a24d", "#7aa6c9", "#b9767a", "#6e9e7a", "#8a7aa8", "#c98f62"][i]!;
    g.beginPath();
    g.arc(38, y + 22, 14, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#2b2d33";
    g.fillRect(64, y + 12, 120 + r() * 80, 8);
    g.fillStyle = "#9aa1ad";
    g.fillRect(64, y + 26, 200 + r() * 200, 6);
    if (i < 2) {
      g.fillStyle = "#1f7a52";
      g.beginPath();
      g.arc(W - 36, y + 22, 9, 0, Math.PI * 2);
      g.fill();
    }
  }
  return tex(c);
}

/** Langit di balik jendela. */
export function skyTexture(mode: "day" | "dusk" | "night") {
  const { c, g } = canvas(8, 128);
  const grd = g.createLinearGradient(0, 0, 0, 128);
  if (mode === "day") {
    grd.addColorStop(0, "#9cc4e8");
    grd.addColorStop(1, "#e8f1f8");
  } else if (mode === "dusk") {
    grd.addColorStop(0, "#5d6fa3");
    grd.addColorStop(0.6, "#e9a77a");
    grd.addColorStop(1, "#f6d2a2");
  } else {
    grd.addColorStop(0, "#0b1226");
    grd.addColorStop(1, "#1d2a4a");
  }
  g.fillStyle = grd;
  g.fillRect(0, 0, 8, 128);
  return tex(c);
}

/** Tulisan nama ruangan di lantai. */
export function labelTexture(text: string, color: string) {
  const { c, g } = canvas(1024, 128);
  const t = text.toUpperCase().split("").join(String.fromCharCode(8202));
  let size = 64;
  g.font = `700 ${size}px 'Plus Jakarta Sans Variable', system-ui, sans-serif`;
  const natural = g.measureText(t).width;
  if (natural > 1000) {
    size = Math.floor((size * 1000) / natural);
    g.font = `700 ${size}px 'Plus Jakarta Sans Variable', system-ui, sans-serif`;
  }
  g.fillStyle = color;
  g.textBaseline = "middle";
  g.fillText(t, 8, 66);
  const w = Math.min(1024, g.measureText(t).width + 16);
  const t2 = tex(c);
  return { texture: t2, aspect: w / 128, used: w / 1024 };
}

/** Cahaya bulat lembut untuk sinyal Queen AI. */
export function glowTexture(color = "201,162,77") {
  const { c, g } = canvas(64, 64);
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, `rgba(${color},1)`);
  grd.addColorStop(0.25, `rgba(${color},.7)`);
  grd.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return tex(c);
}
