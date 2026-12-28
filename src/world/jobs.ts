import type { ColliderData, MeshData } from './terrain';

export type Job =
  | { kind: 'collider'; cx: number; cz: number }
  | { kind: 'mesh'; cx: number; cz: number; lod: number; scenery: boolean };
interface Queued { job: Job; priority: () => number; done: (r: any) => void }

/** Shares world-building work between background threads, most urgent first. */
export class Jobs {
  private idle: Worker[] = [];
  private queue: Queued[] = [];
  constructor(private seed: number) {
    const n = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
    for (let i = 0; i < n; i++) this.idle.push(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
  }
  collider(cx: number, cz: number, done: (d: ColliderData) => void) {
    this.add({ job: { kind: 'collider', cx, cz }, priority: () => -1, done });
  }
  /** A priority of Infinity at dispatch time cancels the job; `done` then receives null. */
  mesh(cx: number, cz: number, lod: number, scenery: boolean, priority: () => number, done: (d: MeshData | null) => void) {
    this.add({ job: { kind: 'mesh', cx, cz, lod, scenery }, priority, done });
  }
  get pending() { return this.queue.length; }
  private add(q: Queued) { this.queue.push(q); this.pump(); }
  private pump() {
    while (this.idle.length && this.queue.length) {
      let best = 0, bp = Infinity;
      this.queue.forEach((q, i) => { const p = q.priority(); if (p < bp) { bp = p; best = i; } });
      const [q] = this.queue.splice(best, 1);
      if (q.priority() === Infinity) { q.done(null); continue; }
      const w = this.idle.pop()!;
      w.onmessage = (e) => { this.idle.push(w); q.done(e.data); this.pump(); };
      w.postMessage({ seed: this.seed, ...q.job });
    }
  }
}
