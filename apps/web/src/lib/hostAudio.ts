/**
 * Procedural Web Audio API synthesizer exclusively for the Host TV (/host/[code]).
 * Zero external MP3/WAV assets. Mobile controllers (/play/[code]) MUST NEVER import this.
 */

import type { PlayerRole, RoundOutcome, WinnerFaction } from "@blackbox/shared";

type AudioContextConstructor = typeof AudioContext;

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: AudioContextConstructor;
}

interface ReactorHumNodes {
  oscSaw: OscillatorNode;
  oscTri: OscillatorNode;
  oscSub: OscillatorNode;
  subGain: GainNode;
  filter: BiquadFilterNode;
  lfoOsc: OscillatorNode;
  lfoDepth: GainNode;
  pulseGain: GainNode;
  masterGain: GainNode;
}

interface SuspenseRiserNodes {
  oscSaw: OscillatorNode;
  oscSub: OscillatorNode;
  filter: BiquadFilterNode;
  lfoOsc: OscillatorNode;
  lfoDepth: GainNode;
  riserGain: GainNode;
}

export interface HostAudioStateSnapshot {
  isUnlocked: boolean;
  isMuted: boolean;
}

type StateListener = (state: HostAudioStateSnapshot) => void;

const MASTER_VOLUME = 0.65;
const RAMP_TIME_CONSTANT_SEC = 0.04;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as WindowWithWebkitAudio;
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

export class HostAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private humNodes: ReactorHumNodes | null = null;
  private suspenseNodes: SuspenseRiserNodes | null = null;

  private _isUnlocked = false;
  private _isMuted = false;
  private listeners = new Set<StateListener>();
  private stateChangeHandler: (() => void) | null = null;

  public get isUnlocked(): boolean {
    return this._isUnlocked;
  }

  public get isMuted(): boolean {
    return this._isMuted;
  }

  public getSnapshot(): HostAudioStateSnapshot {
    return {
      isUnlocked: this._isUnlocked,
      isMuted: this._isMuted,
    };
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitState(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  /**
   * Lazy-create and resume the AudioContext on a Host user gesture
   * ("Create Room", "Start Game", or top-bar Audio button).
   */
  public async unlock(): Promise<boolean> {
    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      return false;
    }

    try {
      if (!this.ctx || this.ctx.state === "closed") {
        const ctx = new Ctor();
        const masterGain = ctx.createGain();
        const compressor = ctx.createDynamicsCompressor();

        compressor.threshold.value = -10;
        compressor.knee.value = 18;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.12;

        masterGain.gain.setValueAtTime(
          this._isMuted ? 0 : MASTER_VOLUME,
          ctx.currentTime
        );
        masterGain.connect(compressor);
        compressor.connect(ctx.destination);

        this.ctx = ctx;
        this.masterGain = masterGain;
        this.compressor = compressor;
        this.noiseBuffer = this.createNoiseBuffer(ctx, 1.0);

        const handleStateChange = () => {
          const running = this.ctx?.state === "running";
          if (this._isUnlocked !== running) {
            this._isUnlocked = running;
            this.emitState();
          }
        };
        this.stateChangeHandler = handleStateChange;
        ctx.addEventListener("statechange", handleStateChange);
      }

      if (this.ctx.state === "suspended") {
        await this.ctx.resume();
      }

      const unlocked = this.ctx.state === "running";
      if (this._isUnlocked !== unlocked) {
        this._isUnlocked = unlocked;
        this.emitState();
      }
      return unlocked;
    } catch {
      return false;
    }
  }

  public setMuted(muted: boolean): void {
    if (this._isMuted === muted) {
      return;
    }
    this._isMuted = muted;

    if (this.ctx && this.masterGain && this.ctx.state !== "closed") {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(
        this._isMuted ? 0 : MASTER_VOLUME,
        now,
        RAMP_TIME_CONSTANT_SEC
      );
    }

    this.emitState();
  }

  public toggleMute(): boolean {
    this.setMuted(!this._isMuted);
    return this._isMuted;
  }

  private getReadyAudio(): { ctx: AudioContext; out: GainNode } | null {
    if (
      !this._isUnlocked ||
      !this.ctx ||
      !this.masterGain ||
      this.ctx.state !== "running"
    ) {
      return null;
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      channel[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  // ==========================================================================
  // 1. CONTINUOUS REACTOR HUM (CRISIS_ACTIVE ONLY)
  // ==========================================================================

  public startReactorHum(initialStability: number): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }

    if (this.humNodes) {
      this.updateReactorHum(initialStability);
      return;
    }

    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const oscSaw = ctx.createOscillator();
    oscSaw.type = "sawtooth";

    const oscTri = ctx.createOscillator();
    oscTri.type = "triangle";

    const oscSub = ctx.createOscillator();
    oscSub.type = "sine";

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.18, now);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";

    const pulseGain = ctx.createGain();
    pulseGain.gain.setValueAtTime(0.85, now);

    const lfoOsc = ctx.createOscillator();
    lfoOsc.type = "sine";

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(0.05, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);

    // Signal graph: (oscSaw + oscTri + oscSub*subGain) -> filter -> pulseGain -> masterGain -> out
    oscSaw.connect(filter);
    oscTri.connect(filter);
    oscSub.connect(subGain);
    subGain.connect(filter);

    lfoOsc.connect(lfoDepth);
    lfoDepth.connect(pulseGain.gain);

    filter.connect(pulseGain);
    pulseGain.connect(masterGain);
    masterGain.connect(out);

    this.humNodes = {
      oscSaw,
      oscTri,
      oscSub,
      subGain,
      filter,
      lfoOsc,
      lfoDepth,
      pulseGain,
      masterGain,
    };

    this.applyReactorParams(this.humNodes, initialStability, now, true);

    oscSaw.start(now);
    oscTri.start(now);
    oscSub.start(now);
    lfoOsc.start(now);
  }

  public updateReactorHum(stability: number): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    if (!this.humNodes) {
      this.startReactorHum(stability);
      return;
    }
    this.applyReactorParams(this.humNodes, stability, ready.ctx.currentTime, false);
  }

  private applyReactorParams(
    nodes: ReactorHumNodes,
    rawStability: number,
    now: number,
    immediatePitch: boolean
  ): void {
    const s = clamp(rawStability, 0, 100);
    let baseFreq: number;
    let cutoffHz: number;
    let resonanceQ: number;
    let lfoHz: number;
    let lfoAmp: number;
    let subLevel: number;
    let targetGain: number;

    if (s > 65) {
      // Calm low drone (~65 Hz, warm filter)
      const t = (100 - s) / 35; // 0..1
      baseFreq = 62 + t * 6; // 62..68 Hz
      cutoffHz = 185 + t * 55; // 185..240 Hz
      resonanceQ = 1.2 + t * 0.6;
      lfoHz = 0.45 + t * 0.25;
      lfoAmp = 0.04;
      subLevel = 0.2;
      targetGain = 0.21;
    } else if (s >= 30) {
      // Rising pitch (~85 Hz) and faster pulse tension
      const t = (65 - s) / 35; // 0..1
      baseFreq = 68 + t * 24; // 68..92 Hz
      cutoffHz = 240 + t * 260; // 240..500 Hz
      resonanceQ = 1.8 + t * 3.0;
      lfoHz = 0.7 + t * 1.45; // 0.7..2.15 Hz
      lfoAmp = 0.05 + t * 0.1;
      subLevel = 0.28 + t * 0.18;
      targetGain = 0.23 + t * 0.05;
    } else {
      // Urgent low heartbeat thump + sharper filter resonance
      const u = (30 - s) / 30; // 0..1
      baseFreq = 92 + u * 22; // 92..114 Hz
      cutoffHz = 500 + u * 360; // 500..860 Hz
      resonanceQ = 4.8 + u * 3.4; // 4.8..8.2
      lfoHz = 2.15 + u * 1.45; // 2.15..3.6 Hz urgent heartbeat
      lfoAmp = 0.18 + u * 0.14;
      subLevel = 0.48 + u * 0.22;
      targetGain = 0.29 + u * 0.04;
    }

    const tc = immediatePitch ? 0.01 : 0.08;
    nodes.oscSaw.frequency.setTargetAtTime(baseFreq, now, tc);
    nodes.oscTri.frequency.setTargetAtTime(baseFreq * 1.006, now, tc); // Slight detune warmth
    nodes.oscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, tc);
    nodes.subGain.gain.setTargetAtTime(subLevel, now, 0.08);
    nodes.filter.frequency.setTargetAtTime(cutoffHz, now, 0.08);
    nodes.filter.Q.setTargetAtTime(resonanceQ, now, 0.08);
    nodes.lfoOsc.frequency.setTargetAtTime(lfoHz, now, 0.08);
    nodes.lfoDepth.gain.setTargetAtTime(lfoAmp, now, 0.08);
    nodes.masterGain.gain.setTargetAtTime(targetGain, now, immediatePitch ? 0.08 : 0.06);
  }

  public stopReactorHum(immediate = false): void {
    const nodes = this.humNodes;
    if (!nodes) {
      return;
    }
    this.humNodes = null;

    const cleanup = () => {
      try {
        nodes.oscSaw.stop();
      } catch {
        // Already stopped
      }
      try {
        nodes.oscTri.stop();
      } catch {
        // Already stopped
      }
      try {
        nodes.oscSub.stop();
      } catch {
        // Already stopped
      }
      try {
        nodes.lfoOsc.stop();
      } catch {
        // Already stopped
      }
      nodes.oscSaw.disconnect();
      nodes.oscTri.disconnect();
      nodes.oscSub.disconnect();
      nodes.subGain.disconnect();
      nodes.filter.disconnect();
      nodes.lfoOsc.disconnect();
      nodes.lfoDepth.disconnect();
      nodes.pulseGain.disconnect();
      nodes.masterGain.disconnect();
    };

    if (immediate || !this.ctx || this.ctx.state !== "running") {
      cleanup();
      return;
    }

    const now = this.ctx.currentTime;
    nodes.masterGain.gain.cancelScheduledValues(now);
    nodes.masterGain.gain.setTargetAtTime(0, now, RAMP_TIME_CONSTANT_SEC);

    const stopAt = now + 0.18;
    try {
      nodes.oscSaw.stop(stopAt);
      nodes.oscTri.stop(stopAt);
      nodes.oscSub.stop(stopAt);
      nodes.lfoOsc.stop(stopAt);
    } catch {
      // Ignore if already stopped
    }
    nodes.oscSaw.onended = () => {
      nodes.oscSaw.disconnect();
      nodes.oscTri.disconnect();
      nodes.oscSub.disconnect();
      nodes.subGain.disconnect();
      nodes.filter.disconnect();
      nodes.lfoOsc.disconnect();
      nodes.lfoDepth.disconnect();
      nodes.pulseGain.disconnect();
      nodes.masterGain.disconnect();
    };
  }

  // ==========================================================================
  // 2. COUNTDOWN BEEPS (CRISIS_COUNTDOWN -> CRISIS_ACTIVE)
  // ==========================================================================

  public playCountdownBeep(count: number): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const freq =
      count >= 3 ? 523.25 : count === 2 ? 587.33 : 659.25;

    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now);

    const harmonic = ctx.createOscillator();
    harmonic.type = "sine";
    harmonic.frequency.setValueAtTime(freq * 2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.08, now);

    osc.connect(gain);
    harmonic.connect(harmGain);
    harmGain.connect(gain);
    gain.connect(out);

    osc.start(now);
    harmonic.start(now);
    osc.stop(now + 0.25);
    harmonic.stop(now + 0.25);
    osc.onended = () => {
      osc.disconnect();
      harmonic.disconnect();
      harmGain.disconnect();
      gain.disconnect();
    };
  }

  public playCrisisStartChord(): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(160, now);
    filter.frequency.exponentialRampToValueAtTime(1500, now + 0.14);
    filter.frequency.exponentialRampToValueAtTime(340, now + 0.72);
    filter.Q.value = 2.5;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.32, now + 0.025);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);

    filter.connect(env);
    env.connect(out);

    const freqs = [110, 164.81, 220, 329.63];
    const oscs = freqs.map((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(f, now);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + 0.8);
      return osc;
    });

    const firstOsc = oscs[0];
    if (firstOsc) {
      firstOsc.onended = () => {
        for (const osc of oscs) {
          osc.disconnect();
        }
        filter.disconnect();
        env.disconnect();
      };
    }
  }

  // ==========================================================================
  // 3. GLITCH SURGE ALERT
  // ==========================================================================

  public playGlitchSurgeAlert(): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Layer A: Filtered white-noise static burst
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = "bandpass";
      noiseFilter.frequency.setValueAtTime(1800, now);
      noiseFilter.frequency.exponentialRampToValueAtTime(3600, now + 0.22);
      noiseFilter.frequency.exponentialRampToValueAtTime(1400, now + 0.42);
      noiseFilter.Q.value = 3.2;

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.0001, now);
      noiseGain.gain.linearRampToValueAtTime(0.24, now + 0.015);
      noiseGain.gain.exponentialRampToValueAtTime(0.04, now + 0.16);
      noiseGain.gain.linearRampToValueAtTime(0.18, now + 0.2);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);

      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(out);

      noise.start(now);
      noise.stop(now + 0.46);
      noise.onended = () => {
        noise.disconnect();
        noiseFilter.disconnect();
        noiseGain.disconnect();
      };
    }

    // Layer B: Alternating square/saw dual-tone urgency pulse
    const oscSquare = ctx.createOscillator();
    oscSquare.type = "square";
    const oscSaw = ctx.createOscillator();
    oscSaw.type = "sawtooth";

    const tones = [880, 1244.5, 880, 1244.5];
    const stepSec = 0.095;
    tones.forEach((hz, i) => {
      const t = now + i * stepSec;
      oscSquare.frequency.setValueAtTime(hz, t);
      oscSaw.frequency.setValueAtTime(hz * 0.502, t);
    });

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = "lowpass";
    toneFilter.frequency.setValueAtTime(2800, now);

    const toneGain = ctx.createGain();
    toneGain.gain.setValueAtTime(0.0001, now);
    toneGain.gain.linearRampToValueAtTime(0.22, now + 0.012);
    toneGain.gain.setValueAtTime(0.22, now + tones.length * stepSec - 0.05);
    toneGain.gain.exponentialRampToValueAtTime(0.0001, now + tones.length * stepSec + 0.08);

    oscSquare.connect(toneFilter);
    oscSaw.connect(toneFilter);
    toneFilter.connect(toneGain);
    toneGain.connect(out);

    const endAt = now + tones.length * stepSec + 0.1;
    oscSquare.start(now);
    oscSaw.start(now);
    oscSquare.stop(endAt);
    oscSaw.stop(endAt);
    oscSquare.onended = () => {
      oscSquare.disconnect();
      oscSaw.disconnect();
      toneFilter.disconnect();
      toneGain.disconnect();
    };
  }

  // ==========================================================================
  // 4. ROUND END STINGERS (BLACKBOX_REPORT ENTRY)
  // ==========================================================================

  public playRoundEndStinger(outcome: RoundOutcome): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    if (outcome === "STABILIZED") {
      // Triumphant harmonic synth resolve (Cmaj9 spread)
      const notes = [261.63, 329.63, 392.0, 493.88, 587.33];
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(800, now);
      filter.frequency.exponentialRampToValueAtTime(3200, now + 0.25);
      filter.frequency.exponentialRampToValueAtTime(1200, now + 1.25);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.28, now + 0.04);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);

      filter.connect(env);
      env.connect(out);

      const oscs = notes.map((hz, i) => {
        const osc = ctx.createOscillator();
        osc.type = i % 2 === 0 ? "triangle" : "sine";
        const startAt = now + i * 0.045;
        osc.frequency.setValueAtTime(hz, startAt);
        osc.connect(filter);
        osc.start(startAt);
        osc.stop(now + 1.4);
        return osc;
      });

      const lastOsc = oscs[oscs.length - 1];
      if (lastOsc) {
        lastOsc.onended = () => {
          for (const osc of oscs) {
            osc.disconnect();
          }
          filter.disconnect();
          env.disconnect();
        };
      }
      return;
    }

    // MELTDOWN: descending power-down sweep + sub-bass boom
    const sweepOsc = ctx.createOscillator();
    sweepOsc.type = "sawtooth";
    sweepOsc.frequency.setValueAtTime(240, now);
    sweepOsc.frequency.exponentialRampToValueAtTime(38, now + 1.15);

    const sweepFilter = ctx.createBiquadFilter();
    sweepFilter.type = "lowpass";
    sweepFilter.frequency.setValueAtTime(1600, now);
    sweepFilter.frequency.exponentialRampToValueAtTime(110, now + 1.15);
    sweepFilter.Q.value = 3.0;

    const sweepGain = ctx.createGain();
    sweepGain.gain.setValueAtTime(0.0001, now);
    sweepGain.gain.linearRampToValueAtTime(0.28, now + 0.02);
    sweepGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);

    sweepOsc.connect(sweepFilter);
    sweepFilter.connect(sweepGain);
    sweepGain.connect(out);

    const subBoom = ctx.createOscillator();
    subBoom.type = "sine";
    subBoom.frequency.setValueAtTime(95, now);
    subBoom.frequency.exponentialRampToValueAtTime(28, now + 0.85);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.45, now + 0.015);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);

    subBoom.connect(subGain);
    subGain.connect(out);

    sweepOsc.start(now);
    subBoom.start(now);
    sweepOsc.stop(now + 1.3);
    subBoom.stop(now + 1.0);

    sweepOsc.onended = () => {
      sweepOsc.disconnect();
      sweepFilter.disconnect();
      sweepGain.disconnect();
      subBoom.disconnect();
      subGain.disconnect();
    };
  }

  // ==========================================================================
  // 5. TELEMETRY PRINT BLIP (BLACKBOX_REPORT 800ms CLUES)
  // ==========================================================================

  public playTelemetryBlip(): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = "square";
    osc.frequency.setValueAtTime(1240, now);
    osc.frequency.setValueAtTime(1680, now + 0.028);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(3800, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    osc.start(now);
    osc.stop(now + 0.09);
    osc.onended = () => {
      osc.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  // ==========================================================================
  // 6. SPOTLIGHT TICK & VOTE LOCK (LOCKOUT_VOTE)
  // ==========================================================================

  public playSpotlightTick(): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1520, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.032);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(gain);
    gain.connect(out);

    osc.start(now);
    osc.stop(now + 0.065);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  public playVoteLockClick(): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.setValueAtTime(960, now + 0.025);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(gain);
    gain.connect(out);

    osc.start(now);
    osc.stop(now + 0.095);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  // ==========================================================================
  // 7. EJECTION SUSPENSE RISER & REVEAL THUD (EJECTION_RESULT)
  // ==========================================================================

  public startEjectionSuspense(durationSec = 3.0): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }

    this.stopEjectionSuspense(true);

    const { ctx, out } = ready;
    const now = ctx.currentTime;
    const safeDuration = clamp(durationSec, 0.4, 5.0);

    const oscSaw = ctx.createOscillator();
    oscSaw.type = "sawtooth";
    oscSaw.frequency.setValueAtTime(55, now);
    oscSaw.frequency.exponentialRampToValueAtTime(145, now + safeDuration);

    const oscSub = ctx.createOscillator();
    oscSub.type = "sine";
    oscSub.frequency.setValueAtTime(42, now);
    oscSub.frequency.exponentialRampToValueAtTime(78, now + safeDuration);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(140, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + safeDuration);
    filter.Q.value = 3.5;

    const riserGain = ctx.createGain();
    riserGain.gain.setValueAtTime(0.0001, now);
    riserGain.gain.linearRampToValueAtTime(0.24, now + safeDuration * 0.92);

    const lfoOsc = ctx.createOscillator();
    lfoOsc.type = "sine";
    lfoOsc.frequency.setValueAtTime(2.5, now);
    lfoOsc.frequency.linearRampToValueAtTime(9.0, now + safeDuration);

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(0.04, now);

    oscSaw.connect(filter);
    oscSub.connect(filter);
    lfoOsc.connect(lfoDepth);
    lfoDepth.connect(riserGain.gain);
    filter.connect(riserGain);
    riserGain.connect(out);

    this.suspenseNodes = {
      oscSaw,
      oscSub,
      filter,
      lfoOsc,
      lfoDepth,
      riserGain,
    };

    oscSaw.start(now);
    oscSub.start(now);
    lfoOsc.start(now);
  }

  public stopEjectionSuspense(immediate = false): void {
    const nodes = this.suspenseNodes;
    if (!nodes) {
      return;
    }
    this.suspenseNodes = null;

    const cleanup = () => {
      try {
        nodes.oscSaw.stop();
      } catch {
        // Ignore
      }
      try {
        nodes.oscSub.stop();
      } catch {
        // Ignore
      }
      try {
        nodes.lfoOsc.stop();
      } catch {
        // Ignore
      }
      nodes.oscSaw.disconnect();
      nodes.oscSub.disconnect();
      nodes.filter.disconnect();
      nodes.lfoOsc.disconnect();
      nodes.lfoDepth.disconnect();
      nodes.riserGain.disconnect();
    };

    if (immediate || !this.ctx || this.ctx.state !== "running") {
      cleanup();
      return;
    }

    const now = this.ctx.currentTime;
    nodes.riserGain.gain.cancelScheduledValues(now);
    nodes.riserGain.gain.setTargetAtTime(0, now, RAMP_TIME_CONSTANT_SEC);
    const stopAt = now + 0.16;
    try {
      nodes.oscSaw.stop(stopAt);
      nodes.oscSub.stop(stopAt);
      nodes.lfoOsc.stop(stopAt);
    } catch {
      // Ignore
    }
    nodes.oscSaw.onended = () => {
      nodes.oscSaw.disconnect();
      nodes.oscSub.disconnect();
      nodes.filter.disconnect();
      nodes.lfoOsc.disconnect();
      nodes.lfoDepth.disconnect();
      nodes.riserGain.disconnect();
    };
  }

  public playEjectionReveal(ejectedRole: PlayerRole | null): void {
    this.stopEjectionSuspense(true);

    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Stark lock-bolt thud (shared physical impact)
    const thudOsc = ctx.createOscillator();
    thudOsc.type = "sine";
    thudOsc.frequency.setValueAtTime(128, now);
    thudOsc.frequency.exponentialRampToValueAtTime(32, now + 0.24);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.linearRampToValueAtTime(0.45, now + 0.008);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    thudOsc.connect(thudGain);
    thudGain.connect(out);
    thudOsc.start(now);
    thudOsc.stop(now + 0.34);
    thudOsc.onended = () => {
      thudOsc.disconnect();
      thudGain.disconnect();
    };

    // Distinct role reveal tonal signature
    const toneStart = now + 0.08;
    const freqs =
      ejectedRole === "SABOTEUR"
        ? [440, 659.25, 880] // Sharp triumphant catch chime
        : ejectedRole === "OPERATOR"
          ? [311.13, 293.66, 220] // Somber dissonant warning descent
          : [392, 392]; // Neutral flat release (NO CONSENSUS)

    freqs.forEach((hz, idx) => {
      const osc = ctx.createOscillator();
      osc.type = ejectedRole === "OPERATOR" ? "sawtooth" : "triangle";

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(
        ejectedRole === "SABOTEUR" ? 3200 : 1200,
        toneStart
      );

      const gain = ctx.createGain();
      const start = toneStart + idx * (ejectedRole === null ? 0.14 : 0.09);
      const dur = ejectedRole === null ? 0.14 : 0.42;

      osc.frequency.setValueAtTime(hz, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.2, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);

      osc.start(start);
      osc.stop(start + dur + 0.03);
      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
    });
  }

  // ==========================================================================
  // 8. MATCH END (GAME_OVER)
  // ==========================================================================

  public playMatchEnd(winner: WinnerFaction): void {
    const ready = this.getReadyAudio();
    if (!ready) {
      return;
    }
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    if (winner === "OPERATORS") {
      // Clean soaring victory synth chord (C major 9th)
      const chord = [130.81, 196.0, 261.63, 329.63, 392.0, 493.88];
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(600, now);
      filter.frequency.exponentialRampToValueAtTime(3400, now + 0.5);
      filter.frequency.exponentialRampToValueAtTime(1500, now + 2.2);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.3, now + 0.08);
      env.gain.setValueAtTime(0.28, now + 0.9);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 2.35);

      filter.connect(env);
      env.connect(out);

      const oscs = chord.map((hz, i) => {
        const osc = ctx.createOscillator();
        osc.type = i < 2 ? "sawtooth" : "triangle";
        const t = now + i * 0.055;
        osc.frequency.setValueAtTime(hz, t);
        osc.connect(filter);
        osc.start(t);
        osc.stop(now + 2.4);
        return osc;
      });

      const lastOsc = oscs[oscs.length - 1];
      if (lastOsc) {
        lastOsc.onended = () => {
          for (const osc of oscs) {
            osc.disconnect();
          }
          filter.disconnect();
          env.disconnect();
        };
      }
      return;
    }

    // SABOTEURS: Dark ominous bass tritone/minor chord
    const darkChord = [65.41, 92.5, 130.81, 155.56];
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(950, now);
    filter.frequency.exponentialRampToValueAtTime(190, now + 2.3);
    filter.Q.value = 4.2;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.34, now + 0.07);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 2.45);

    filter.connect(env);
    env.connect(out);

    const oscs = darkChord.map((hz, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? "sine" : "sawtooth";
      osc.frequency.setValueAtTime(hz, now);
      osc.detune.setValueAtTime(i % 2 === 0 ? -6 : 6, now);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + 2.5);
      return osc;
    });

    const firstOsc = oscs[0];
    if (firstOsc) {
      firstOsc.onended = () => {
        for (const osc of oscs) {
          osc.disconnect();
        }
        filter.disconnect();
        env.disconnect();
      };
    }
  }

  // ==========================================================================
  // CLEANUP & LIFECYCLE
  // ==========================================================================

  /**
   * Immediately stop and disconnect all continuous oscillators (reactor hum, suspense riser).
   * Safe to call on phase exit or React unmount.
   */
  public stopAllContinuous(immediate = false): void {
    this.stopReactorHum(immediate);
    this.stopEjectionSuspense(immediate);
  }

  /**
   * Full engine teardown: stops & disconnects all continuous oscillators and closes AudioContext.
   */
  public dispose(): void {
    this.stopAllContinuous(true);

    if (this.ctx) {
      if (this.stateChangeHandler) {
        this.ctx.removeEventListener("statechange", this.stateChangeHandler);
        this.stateChangeHandler = null;
      }
      try {
        this.masterGain?.disconnect();
        this.compressor?.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      if (this.ctx.state !== "closed") {
        void this.ctx.close().catch(() => {
          // Ignore close errors
        });
      }
    }

    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.noiseBuffer = null;
    this._isUnlocked = false;
    this.emitState();
  }
}

let sharedHostAudioEngine: HostAudioEngine | null = null;

/**
 * Shared Host TV audio engine singleton so clicking "Create Room" on /host
 * preserves the unlocked AudioContext across client-side navigation to /host/[code].
 */
export function getHostAudioEngine(): HostAudioEngine {
  if (!sharedHostAudioEngine) {
    sharedHostAudioEngine = new HostAudioEngine();
  }
  return sharedHostAudioEngine;
}
