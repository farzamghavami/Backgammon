/**
 * Web Audio API procedural wooden acoustics for Backgammon (Takhteh Nard).
 * Generates natural walnut-wood clicks, dice rattles, hits, and warm victory chords.
 */

class BackgammonSoundEngine {
  private ctx: AudioContext | null = null;
  private muted: boolean = false;

  constructor() {
    try {
      const saved = localStorage.getItem('nard_sound_muted');
      if (saved === 'true') this.muted = true;
    } catch {
      // Ignore storage errors
    }
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    try {
      localStorage.setItem('nard_sound_muted', String(mute));
    } catch {
      // Ignore storage errors
    }
  }

  /** Synthesize a single hollow wooden knock at a given offset time. */
  private woodTap(
    ctx: AudioContext,
    startTime: number,
    freq: number,
    duration: number,
    volume: number
  ) {
    // Filtered noise burst for tactile wood surface contact
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = Math.exp((-i / bufferSize) * 7.5);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freq, startTime);
    filter.Q.setValueAtTime(3.2, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(startTime);

    // Subtle body resonance tone
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 0.48, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.28, startTime + duration * 0.7);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(volume * 0.55, startTime);
    oscGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration * 0.75);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration);
  }

  public playDiceRoll(): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const taps = [
      { t: 0.0, f: 980, v: 0.24 },
      { t: 0.055, f: 1240, v: 0.22 },
      { t: 0.115, f: 860, v: 0.26 },
      { t: 0.185, f: 1120, v: 0.2 },
      { t: 0.26, f: 920, v: 0.16 },
    ];
    for (const tap of taps) {
      this.woodTap(ctx, now + tap.t, tap.f + (Math.random() - 0.5) * 90, 0.045, tap.v);
    }
  }

  public playCheckerMove(): void {
    const ctx = this.getContext();
    if (!ctx) return;
    this.woodTap(ctx, ctx.currentTime, 620, 0.065, 0.34);
  }

  public playCheckerHit(): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.woodTap(ctx, now, 780, 0.06, 0.42);
    this.woodTap(ctx, now + 0.065, 520, 0.085, 0.35);
  }

  public playBearOff(): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.woodTap(ctx, now, 880, 0.055, 0.28);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now + 0.02); // D5
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now + 0.02);
    osc.stop(now + 0.25);
  }

  public playDoubleCube(): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.woodTap(ctx, now, 340, 0.11, 0.45);
  }

  public playWin(): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Warm traditional D-major/Persian resonance arpeggio
    const notes = [293.66, 369.99, 440.0, 587.33];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const t = now + idx * 0.095;
      osc.frequency.setValueAtTime(freq, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  public playChatPop(): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);
  }
}

export const soundEngine = new BackgammonSoundEngine();
