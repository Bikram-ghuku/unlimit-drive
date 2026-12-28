import type { Transmission } from '../sim/gearbox';

/** Small typed wrapper over localStorage. Storage can be blocked or full; the game still runs. */
export const store = {
  get<T>(key: string, fallback: T): T {
    try { const v = localStorage.getItem('drive:' + key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
  },
  set(key: string, value: unknown): boolean {
    try { localStorage.setItem('drive:' + key, JSON.stringify(value)); return true; } catch { return false; }
  },
};

export interface Settings {
  quality: 'low' | 'medium' | 'high'; volume: number; weather: 'changing' | 'clear' | 'rain';
  clock: 'moving' | 'morning' | 'noon' | 'sunset' | 'night'; units: 'km/h' | 'mph'; color: string; gearbox: Transmission;
}
export const DEFAULTS: Settings = { quality: 'medium', volume: 0.6, weather: 'changing', clock: 'moving', units: 'km/h', color: '#d8432e', gearbox: 'automatic' };

/** `count` pose samples at 10 per second, 7 numbers each. */
export interface Ghost { time: number; data: number[] }
export const GHOST_RATE = 10;
