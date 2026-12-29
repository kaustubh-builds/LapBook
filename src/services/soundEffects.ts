import type { FlipDirection } from '../types/notebook';

/**
 * ============================================================================
 * Subtle Synthesized Old-Book Sound Effects (Web Audio API)
 * ============================================================================
 * Zero external `.mp3` or `.wav` files are bundled, keeping app size and RAM
 * footprint tiny. Every sound is synthesized on demand from short noise bursts
 * shaped with analog-feeling bandpass filters and gentle gain envelopes.
 *
 * All playback respects the toolbar mute toggle cleanly.
 * ============================================================================
 */

class SoundEffectsEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private lastScratchAt = 0;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Lazily initializes and resumes the AudioContext after a user gesture. */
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
      void this.ctx.resume().catch(() => {
        // Ignore browser autoplay rejection silently.
      });
    }

    return this.ctx;
  }

  /** Pre-generates a tiny 1-second soft pink-tinted noise buffer once. */
  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }

    const length = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Simple 3-pole pinking filter yields warmer, paper-like friction than raw white noise.
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.14) * 1.15;
    }

    this.noiseBuffer = buffer;
    return buffer;
  }

  /**
   * Realistic gentle paper rustle timed to the 3D CSS page-turn animation.
   * Forward turns sweep slightly upward in tone; backward turns sweep lower.
   */
  playPageFlip(direction: FlipDirection = 'forward'): void {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.1, now);
    const startFreq = direction === 'forward' ? 920 : 1280;
    const peakFreq = direction === 'forward' ? 2150 : 1680;
    const endFreq = direction === 'forward' ? 760 : 620;
    filter.frequency.setValueAtTime(startFreq, now);
    filter.frequency.exponentialRampToValueAtTime(peakFreq, now + 0.11);
    filter.frequency.exponentialRampToValueAtTime(endFreq, now + 0.3);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.035, now + 0.17);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    source.start(now, Math.random() * 0.4, 0.34);
  }

  /**
   * Ultra-quiet nib-on-cotton-paper whisper while typing.
   * Rate-limited so fast bursts sound tactile rather than busy.
   */
  playPenScratch(): void {
    if (this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastScratchAt < 68) return;
    this.lastScratchAt = nowMs;

    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2800 + Math.random() * 900, now);
    filter.Q.setValueAtTime(2.6, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.014, now + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    source.start(now, Math.random() * 0.7, 0.05);
  }

  /** Soft fountain-pen tap played when switching ink swatches. */
  playInkSelect(): void {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.045);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.04, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.06);
  }

  /** Gentle silky swish when dropping or lifting the bookmark ribbon. */
  playRibbonToggle(bookmarked: boolean): void {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.8, now);
    filter.frequency.setValueAtTime(bookmarked ? 1900 : 1100, now);
    filter.frequency.exponentialRampToValueAtTime(bookmarked ? 1050 : 1950, now + 0.16);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.042, now + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    source.start(now, Math.random() * 0.5, 0.2);
  }
}

export const soundEffects = new SoundEffectsEngine();
