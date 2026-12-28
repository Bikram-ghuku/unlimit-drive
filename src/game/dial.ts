import { clamp } from '../world/noise';
import { LIMIT, REDLINE } from '../sim/gearbox';

const FROM = Math.PI * 0.78, SWEEP = Math.PI * 1.44, MAX = 8000;
let shown = 0, drawn = '';

/** Rev counter: printed face, red zone and a needle with a little weight to it. */
export function drawDial(cv: HTMLCanvasElement, rpm: number, clutch: number | null, fuel: number) {
  const dpr = Math.min(devicePixelRatio, 2), S = cv.clientWidth;
  if (!S) return;
  if (cv.width !== Math.round(S * dpr)) cv.width = cv.height = Math.round(S * dpr);
  const g = cv.getContext('2d')!, c = S / 2, R = c - 4, at = (v: number) => FROM + clamp(v / MAX, 0, 1) * SWEEP;
  shown += (rpm - shown) * 0.35;
  const key = `${Math.round(shown / 12)} ${clutch?.toFixed(2)} ${cv.width} ${Math.ceil(fuel * 100)}`;
  if (key === drawn) return;
  drawn = key;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, S, S); g.translate(c, c);
  const face = g.createRadialGradient(0, -R * 0.3, R * 0.1, 0, 0, R);
  face.addColorStop(0, 'rgba(32,32,34,.94)'); face.addColorStop(1, 'rgba(15,15,16,.94)');
  g.fillStyle = face; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
  g.strokeStyle = 'rgba(237,237,237,.14)'; g.lineWidth = 1; g.stroke();
  g.strokeStyle = '#b5301f'; g.lineWidth = 4; g.beginPath(); g.arc(0, 0, R - 8, at(REDLINE), at(MAX)); g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `500 ${S * 0.07}px "Overpass Variable", sans-serif`;
  for (let v = 0; v <= MAX; v += 250) {
    const a = at(v), big = v % 1000 === 0, half = v % 500 === 0, l = big ? 13 : half ? 8 : 5;
    g.strokeStyle = v >= REDLINE ? '#d9553f' : big ? '#ededed' : '#85858b'; g.lineWidth = big ? 2 : 1;
    g.beginPath(); g.moveTo(Math.cos(a) * (R - 6), Math.sin(a) * (R - 6)); g.lineTo(Math.cos(a) * (R - 6 - l), Math.sin(a) * (R - 6 - l)); g.stroke();
    if (big) { g.fillStyle = v >= REDLINE ? '#d9553f' : '#c9c9cc'; g.fillText(String(v / 1000), Math.cos(a) * (R - 30), Math.sin(a) * (R - 30) + 1); }
  }
  if (clutch !== null) { // clutch travel, along the open bottom of the dial
    g.lineCap = 'round'; g.lineWidth = 3; g.strokeStyle = 'rgba(237,237,237,.16)'; g.beginPath(); g.arc(0, 0, R - 9, Math.PI * 0.66, Math.PI * 0.34, true); g.stroke();
    if (clutch > 0.02) { g.strokeStyle = '#ededed'; g.beginPath(); g.arc(0, 0, R - 9, Math.PI * 0.66, Math.PI * (0.66 - 0.32 * clutch), true); g.stroke(); }
    g.lineCap = 'butt';
  }
  // Fuel, on a short scale under the speed.
  const y = S * 0.255, half = S * 0.13, low = fuel < 0.15;
  g.fillStyle = 'rgba(237,237,237,.16)'; g.fillRect(-half, y, half * 2, 4);
  g.fillStyle = low ? '#f0b429' : '#ededed'; g.fillRect(-half, y, half * 2 * fuel, 4);
  g.font = `500 ${S * 0.058}px "Overpass Variable", sans-serif`; g.fillStyle = low ? '#f0b429' : '#a9a9ae'; g.fillText('E', -half - 10, y + 3); g.fillStyle = '#a9a9ae'; g.fillText('F', half + 10, y + 3);
  g.rotate(at(Math.min(shown, LIMIT + 200)));
  g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 4; g.shadowOffsetY = 2;
  g.fillStyle = '#e2492f'; g.beginPath(); g.moveTo(R * 0.52, -2.4); g.lineTo(R - 10, -0.8); g.lineTo(R - 10, 0.8); g.lineTo(R * 0.52, 2.4); g.fill();
}
