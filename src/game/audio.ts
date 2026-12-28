import { clamp } from '../world/noise';

/** All sound is synthesised: engine, tyres, wind, rain and race beeps. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private osc: OscillatorNode[] = [];
  private engine!: GainNode; private tone!: BiquadFilterNode;
  private tyre!: GainNode; private wind!: GainNode; private rain!: GainNode; private gravel!: GainNode; private breath!: GainNode;
  private vol = 0.6;

  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext());
    this.master = c.createGain(); this.master.gain.value = this.vol; this.master.connect(c.destination);
    this.engine = c.createGain(); this.engine.gain.value = 0;
    this.tone = c.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.Q.value = 2;
    this.tone.connect(this.engine).connect(this.master);
    // One engine cycle as a waveform: four firing pulses, none quite alike, so it has a natural burble.
    const re = new Float32Array(40), im = new Float32Array(40);
    for (let k = 1; k < 40; k++) { const main = k % 4 === 0 ? 1 : k % 2 === 0 ? 0.3 : 0.12; re[k] = (main * Math.cos(k * 1.7)) / k ** 0.75; im[k] = (main * Math.sin(k * 2.3)) / k ** 0.75; }
    const wave = c.createPeriodicWave(re, im), drive = c.createWaveShaper(), curve = new Float32Array(257);
    for (let i = 0; i < 257; i++) curve[i] = Math.tanh((i / 128 - 1) * 2.4);
    drive.curve = curve; drive.connect(this.tone);
    for (const [detune, g] of [[0, 0.5], [9, 0.28]] as const) {
      const o = c.createOscillator(), a = c.createGain();
      o.setPeriodicWave(wave); o.detune.value = detune; a.gain.value = g; o.connect(a).connect(drive); o.start(); this.osc.push(o);
    }
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const hiss = (type: BiquadFilterType, f: number, q: number) => {
      const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
      s.buffer = buf; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0;
      s.connect(b).connect(g).connect(this.master); s.start();
      return g;
    };
    this.tyre = hiss('bandpass', 1150, 5); this.wind = hiss('lowpass', 520, 0.3);
    this.rain = hiss('highpass', 2600, 0.3); this.gravel = hiss('lowpass', 260, 1);
    this.breath = hiss('bandpass', 420, 0.8); // intake and exhaust rush
  }

  set volume(v: number) { this.vol = v; if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }

  update(s: { rpm: number; throttle: number; speed: number; slip: number; wet: number; offroad: boolean }, muted: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.04), on = muted ? 0 : 1;
    const f = s.rpm / 120, v = Math.abs(s.speed);
    for (const o of this.osc) set(o.frequency, f);
    set(this.breath.gain, on * clamp(s.rpm / 7000, 0, 1) * (0.02 + s.throttle * 0.07));
    set(this.tone.frequency, 260 + s.rpm * 0.16 + s.throttle * 900);
    set(this.engine.gain, on * clamp((s.rpm - 150) / 300, 0, 1) * (0.11 + s.throttle * 0.13));
    set(this.tyre.gain, on * (s.offroad ? 0 : clamp(s.slip * 1.2 - 0.25, 0, 0.5) * clamp(v / 8, 0, 1) * (1 - s.wet * 0.6)));
    set(this.gravel.gain, on * (s.offroad ? clamp(v / 25, 0, 1) * 0.6 : 0));
    set(this.wind.gain, on * clamp((v / 65) ** 2, 0, 1) * 0.35);
    set(this.rain.gain, on * s.wet * 0.05);
  }

  /** Gear teeth complaining about a missed clutch. */
  grind() {
    for (let i = 0; i < 5; i++) setTimeout(() => this.beep(95 + (i % 2) * 40, 0.06), i * 45);
  }

  beep(freq: number, length = 0.15) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    o.frequency.value = freq; o.type = 'triangle';
    g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + length);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + length);
  }
}
