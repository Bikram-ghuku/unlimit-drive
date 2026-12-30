import * as THREE from 'three';
import { type RoadKind, ROADS } from '../world/roads';

const names = ['grass', 'forest', 'sand', 'rock', 'snow', 'asphalt', 'plaster', 'rock_n', 'grass_n', 'asphalt_n'] as const;
export type Photos = Record<(typeof names)[number], THREE.Texture>;

const wrap = (t: THREE.Texture, color: boolean) => {
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

export async function loadPhotos(): Promise<Photos> {
  const l = new THREE.TextureLoader().setPath(import.meta.env.BASE_URL + 'tex/');
  const list = await Promise.all(names.map((n) => l.loadAsync(n + '.webp')));
  return Object.fromEntries(names.map((n, i) => [n, wrap(list[i], !n.endsWith('_n'))])) as Photos;
}

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, color = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  return wrap(new THREE.CanvasTexture(c), color);
}

/** Small repeatable random numbers so drawn textures look the same every time. */
export function dice(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) | 0; return (seed >>> 0) / 4294967296; };
}

/** Worn road surface, 24 m long and as wide as the road; or plain asphalt, 10 by 12 m. */
export function roadSurface(photo: THREE.Texture, kind: RoadKind | 'plain') {
  const H = kind === 'plain' ? 1024 : 2048, half = kind === 'plain' ? 5 : ROADS[kind].half, m = 512 / half, X = (off: number) => 512 + off * m;
  return canvasTexture(1024, H, (g) => {
    const R = dice(7), img = photo.image as CanvasImageSource, across = Math.round((half * 2) / 3.33), w = 1024 / across;
    for (let i = 0; i < across; i++) for (let j = 0; j < H / 256; j++) g.drawImage(img, i * w, j * 256, w + 1, 256);
    g.fillStyle = kind === 'track' ? 'rgba(134,108,74,.62)' : kind === 'country' ? 'rgba(72,69,62,.45)' : 'rgba(42,41,40,.5)'; g.fillRect(0, 0, 1024, H);
    if (kind === 'plain') return;
    const band = (off: number, width: number, c: string, a: number) => { // soft stripe along the road
      const x = X(off), r = width * m, q = g.createLinearGradient(x - r, 0, x + r, 0);
      q.addColorStop(0, `rgba(${c},0)`); q.addColorStop(0.5, `rgba(${c},${a})`); q.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = q; g.fillRect(x - r, 0, r * 2, H);
    };
    const speckle = (off: number, spread: number, n: number, c: () => string) => {
      for (let i = 0; i < n; i++) { g.fillStyle = c(); g.fillRect(X(off + (R() + R() - 1) * spread), R() * H, 2 + R() * 4, 2 + R() * 5); }
    };
    const line = (off: number, y: number, h: number, c: string, width = 0.14) => {
      const x = X(off) - (width * m) / 2, wide = width * m;
      g.fillStyle = c; g.fillRect(x, y, wide, h);
      for (let i = 0; i < (wide * h) / 34; i++) { g.fillStyle = `rgba(62,62,65,${0.25 + R() * 0.5})`; g.fillRect(x + R() * wide, y + R() * h, 1 + R() * 3, 1 + R() * 4.5); }
    };
    const WHITE = '#c0bfb8', YELLOW = '#c2993c', RUBBER = '18,18,20';
    const lanes = kind === 'highway' ? [-6.3, -2.7, 2.7, 6.3] : kind === 'main' ? [-2.4, 2.4] : [0];
    if (kind === 'track') {
      for (const o of [-0.95, 0.95]) band(o, 0.75, '74,56,36', 0.6);
      speckle(0, 0.5, 2600, () => `rgba(${70 + R() * 40},${84 + R() * 40},${40 + R() * 20},.75)`); // grass down the middle
      speckle(0, half, 2600, () => `rgba(${120 + R() * 70},${104 + R() * 60},${80 + R() * 50},.6)`);
    } else for (const l of lanes) for (const o of [-0.82, 0.82]) band(l + o, 0.6, RUBBER, kind === 'country' ? 0.28 : 0.4);
    if (kind === 'country') for (let i = 0; i < 7; i++) { // years of small repairs
      const y = R() * (H - 260), x = X((R() * 2 - 1) * 2.4);
      const l = 40 + R() * 16; g.fillStyle = `rgba(${l},${l},${l + 1},.22)`; g.beginPath(); g.roundRect(x, y, 90 + R() * 210, 70 + R() * 190, 18); g.fill();
    }
    if (kind !== 'track') {
      g.lineCap = 'round';
      for (let i = 0; i < (kind === 'country' ? 16 : 7); i++) { // cracks
        let x = 60 + R() * 900, y = 60 + R() * 1500;
        g.lineWidth = 0.8 + R(); g.strokeStyle = 'rgba(18,18,20,.4)'; g.beginPath(); g.moveTo(x, y);
        for (let k = 0; k < 18; k++) { x += (R() - 0.5) * 26; y += R() * 20; g.lineTo(x, y); }
        g.stroke();
      }
    }
    if (kind === 'main') { line(-4.56, 0, H, WHITE); line(4.56, 0, H, WHITE); line(0, 0, 420, YELLOW); line(0, 1024, 420, YELLOW); }
    if (kind === 'highway') {
      for (const o of [-8.25, 8.25]) line(o, 0, H, WHITE, 0.18);
      for (const o of [-4.5, 4.5]) for (const y of [0, 1024]) line(o, y, 300, WHITE, 0.16);
      for (const o of [-0.55, 0.55]) line(o, 0, H, YELLOW, 0.18);
    }
    const crumble = kind === 'country' ? 70 : 26; // broken edges
    for (const right of [false, true]) for (let i = 0; i < (kind === 'country' ? 2600 : 1000); i++) {
      g.fillStyle = `rgba(${96 + R() * 40},${88 + R() * 34},${70 + R() * 26},.6)`; const s = R() ** 3 * crumble;
      g.fillRect(right ? 1021 - s : s, R() * H, 2 + R() * 4, 2 + R() * 4);
    }
  });
}

/** One clump of grass blades with a see-through background. */
export const grassTuft = () => canvasTexture(256, 128, (g) => {
  const R = dice(3);
  for (let i = 0; i < 90; i++) {
    const x = 10 + R() * 236, h = 40 + R() * 84 * (1 - Math.abs(x - 128) / 190), lean = (R() - 0.5) * 46, w = 1.6 + R() * 2.2;
    const q = g.createLinearGradient(0, 128, 0, 128 - h), l = 0.75 + R() * 0.45, dry = R() < 0.22 ? 34 : 0;
    q.addColorStop(0, `rgb(${58 * l},${66 * l},${30 * l})`); q.addColorStop(1, `rgb(${(122 + dry) * l},${(136 + dry * 0.4) * l},${66 * l})`);
    g.fillStyle = q; g.beginPath(); g.moveTo(x - w, 128); g.quadraticCurveTo(x - w * 0.5 + lean * 0.3, 128 - h * 0.6, x + lean, 128 - h);
    g.quadraticCurveTo(x + w * 0.9 + lean * 0.3, 128 - h * 0.6, x + w, 128); g.fill();
  }
});

/** A spray of broad leaves. */
export const leafSpray = () => canvasTexture(256, 256, (g) => {
  const R = dice(11);
  g.strokeStyle = '#4a3b2b'; g.lineWidth = 3;
  for (let i = 0; i < 7; i++) { const a = R() * 6.28; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + Math.cos(a) * 96, 128 + Math.sin(a) * 96); g.stroke(); }
  for (let i = 0; i < 300; i++) {
    const a = R() * 6.28, r = Math.sqrt(R()) * 112, l = 0.55 + 0.6 * (i / 300) * (0.7 + R() * 0.5);
    g.save(); g.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); g.rotate(R() * 6.28);
    g.fillStyle = `rgb(${132 * l},${150 * l},${86 * l})`; g.beginPath(); g.ellipse(0, 0, 5 + R() * 5, 3 + R() * 2.4, 0, 0, 6.28); g.fill();
    g.strokeStyle = `rgba(210,220,160,${0.18 * l})`; g.lineWidth = 0.8; g.beginPath(); g.moveTo(-6, 0); g.lineTo(6, 0); g.stroke(); g.restore();
  }
});

/** A conifer branch: a stem with sprays of needles, tip at the bottom. */
export const needleBranch = () => canvasTexture(256, 256, (g) => {
  const R = dice(5);
  for (let layer = 0; layer < 2; layer++) for (let b = 0; b < 17; b++) {
    const t = b / 17, y = 4 + t * 214, side = b % 2 ? 1 : -1, reach = (1 - Math.abs(t - 0.35) * 0.75) * 112, x1 = 128 + side * reach, y1 = y + 34 + R() * 14;
    g.strokeStyle = '#4d3d2c'; g.lineWidth = 2; g.beginPath(); g.moveTo(128, y); g.lineTo(x1, y1); g.stroke();
    for (let i = 0; i < 90; i++) {
      const u = R(), px = 128 + (x1 - 128) * u, py = y + (y1 - y) * u, a = side * (0.2 + R() * 1.5) + (R() < 0.5 ? 0 : side * 1.3), n = 9 + R() * 11, l = 0.5 + R() * 0.6;
      g.strokeStyle = `rgb(${104 * l},${134 * l},${96 * l})`; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.sin(a) * n, py + Math.cos(a) * n); g.stroke();
    }
  }
  g.strokeStyle = '#4d3d2c'; g.lineWidth = 4; g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 236); g.stroke();
});

export const roofTiles = () => canvasTexture(512, 512, (g) => {
  const R = dice(9);
  g.fillStyle = '#3a2822'; g.fillRect(0, 0, 512, 512);
  for (let r = 0; r < 12; r++) for (let c = -1; c < 13; c++) {
    const l = 0.72 + R() * 0.45, x = c * 42.7 + (r % 2) * 21, y = r * 42.7, q = g.createLinearGradient(0, y, 0, y + 42);
    q.addColorStop(0, `rgb(${96 * l},${62 * l},${50 * l})`); q.addColorStop(1, `rgb(${158 * l},${104 * l},${82 * l})`);
    g.fillStyle = q; g.beginPath(); g.roundRect(x + 1, y - 8, 40, 48, [0, 0, 9, 9]); g.fill();
  }
});

/** Rippled water, as a normal map. */
export function rippleNormals() {
  const n = 256, h = new Float32Array(n * n), R = dice(21);
  for (let w = 0; w < 46; w++) {
    const kx = Math.round((R() - 0.5) * 26), ky = Math.round((R() - 0.5) * 26), p = R() * 6.28, a = 1 / (1 + Math.hypot(kx, ky) * 0.5);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] += Math.sin(((kx * x + ky * y) / n) * 6.2832 + p) * a;
  }
  return canvasTexture(n, n, (g) => {
    const d = g.createImageData(n, n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x + n - 1) % n)], dy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x], l = Math.hypot(dx, dy, 1);
      d.data.set([128 - (dx / l) * 127, 128 + (dy / l) * 127, 128 + (1 / l) * 127, 255], (y * n + x) * 4);
    }
    g.putImageData(d, 0, 0);
  }, false);
}

/** One storey and one bay of a campus building, 3.2 by 3.4 m: plaster, a sun shade and a window. With `lit`, only the window, for night. */
export const facade = (lit: boolean) => canvasTexture(256, 256, (g) => {
  const R = dice(23);
  g.fillStyle = lit ? '#000' : '#fff'; g.fillRect(0, 0, 256, 256);
  if (!lit) {
    for (let i = 0; i < 900; i++) { const l = 190 + R() * 60; g.fillStyle = `rgba(${l},${l},${l - 6},.25)`; g.fillRect(R() * 256, R() * 256, 3 + R() * 16, 2 + R() * 8); }
    for (let i = 0; i < 9; i++) { g.fillStyle = 'rgba(90,84,74,.10)'; g.fillRect(R() * 256, 16, 2 + R() * 7, 60 + R() * 170); } // monsoon streaks
    g.fillStyle = '#c9c4b8'; g.fillRect(0, 0, 256, 15); // floor slab
    g.fillStyle = '#d8d4ca'; g.fillRect(52, 52, 152, 13); g.fillStyle = 'rgba(30,28,26,.35)'; g.fillRect(54, 65, 148, 9);
    g.fillStyle = '#5d6163'; g.fillRect(62, 70, 132, 112); g.fillStyle = '#cfcabd'; g.fillRect(56, 182, 144, 8);
  }
  for (const x of [68, 111, 154]) {
    const q = g.createLinearGradient(0, 76, 0, 176);
    if (lit) { q.addColorStop(0, '#ffca7a'); q.addColorStop(1, '#8a5a24'); } else { q.addColorStop(0, '#20282d'); q.addColorStop(1, '#4b5960'); }
    g.fillStyle = q; g.fillRect(x, 76, 35, 100);
  }
});
