/** Deterministic hash of integers to [0, 1). */
export function rand(seed: number, a: number, b: number, c = 0): number {
  let h = seed | 0;
  h = Math.imul(h ^ a, 0x9e3779b1); h ^= h >>> 15;
  h = Math.imul(h ^ b, 0x85ebca77); h ^= h >>> 13;
  h = Math.imul(h ^ c, 0xc2b2ae3d); h ^= h >>> 16;
  h = Math.imul(h, 0x27d4eb2f); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const GX = new Float64Array(64), GZ = new Float64Array(64);
for (let i = 0; i < 64; i++) {
  GX[i] = Math.cos((i / 64) * Math.PI * 2);
  GZ[i] = Math.sin((i / 64) * Math.PI * 2);
}

function grad(seed: number, ix: number, iz: number, dx: number, dz: number) {
  let h = Math.imul(ix ^ seed, 0x9e3779b1); h ^= h >>> 15;
  h = Math.imul(h ^ iz, 0x85ebca77); h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae3d);
  const g = h >>> 26;
  return GX[g] * dx + GZ[g] * dz;
}

/** 2D gradient noise, roughly [-1, 1]. */
export function noise(seed: number, x: number, z: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = grad(seed, ix, iz, fx, fz), b = grad(seed, ix + 1, iz, fx - 1, fz);
  const c = grad(seed, ix, iz + 1, fx, fz - 1), d = grad(seed, ix + 1, iz + 1, fx - 1, fz - 1);
  return (a + (b - a) * u + (c + (d - c) * u - a - (b - a) * u) * v) * 1.5;
}

export function fbm(seed: number, x: number, z: number, octaves: number): number {
  let sum = 0, amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    sum += noise(seed + o * 1013, x, z) * amp;
    x *= 2.03; z *= 2.03; amp *= 0.5;
  }
  return sum;
}

/** Turns any seed text into a 32-bit integer. */
export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h | 0;
}
