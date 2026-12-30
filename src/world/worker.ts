import { makeTerrain, type Terrain } from './terrain';
import type { Job } from './jobs';

let terrain: Terrain | null = null;
self.onmessage = async (e: MessageEvent<{ seed: number } & Job>) => {
  const j = e.data;
  if (terrain?.seed !== j.seed) terrain = await makeTerrain(j.seed);
  const out = j.kind === 'collider' ? terrain.collider(j.cx, j.cz) : terrain.mesh(j.cx, j.cz, j.lod, j.scenery);
  const buffers: ArrayBuffer[] = [], collect = (o: object) => {
    for (const v of Object.values(o)) if (ArrayBuffer.isView(v)) buffers.push(v.buffer as ArrayBuffer); else if (v) collect(v);
  };
  collect(out);
  self.postMessage(out, { transfer: buffers });
};
