import { loadAudioSettings, saveAudioSettings } from '../services/storageService';

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export interface EngineAudioInput {
  rpm?: number;
  speedKmh?: number;
  throttle?: number;
  active?: boolean;
}

export interface ScreechAudioInput {
  speedKmh?: number;
  isDrifting?: boolean;
  isBraking?: boolean;
  steerNorm?: number;
  surfaceText?: string;
  active?: boolean;
}

export class SoundSynth {
  private settings = loadAudioSettings();
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineOscMain: OscillatorNode | null = null;
  private engineOscSub: OscillatorNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private screechSource: AudioBufferSourceNode | null = null;
  private sfxGain: GainNode | null = null;
  private initialized = false;

  private applyMasterVolume(): void {
    if (!this.ctx || !this.masterGain) return;
    const effective = this.settings.muted ? 0 : this.settings.volume * 0.85;
    this.masterGain.gain.setTargetAtTime(effective, this.ctx.currentTime, 0.025);
  }

  private createNoiseBuffer(audioCtx: AudioContext): AudioBuffer {
    const sampleRate = audioCtx.sampleRate;
    const length = sampleRate * 2;
    const buffer = audioCtx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private initGraph(): void {
    if (this.initialized) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
    } catch {
      return;
    }

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.15;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.settings.muted ? 0 : this.settings.volume * 0.85;
    this.masterGain.connect(compressor);
    compressor.connect(this.ctx.destination);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.9;
    this.sfxGain.connect(this.masterGain);

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 220;
    this.engineFilter.Q.value = 2.2;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;

    this.engineOscMain = this.ctx.createOscillator();
    this.engineOscMain.type = 'sawtooth';
    this.engineOscMain.frequency.value = 42;

    this.engineOscSub = this.ctx.createOscillator();
    this.engineOscSub.type = 'triangle';
    this.engineOscSub.frequency.value = 21;

    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.65;

    this.engineOscMain.connect(this.engineFilter);
    this.engineOscSub.connect(subGain);
    subGain.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.engineOscMain.start();
    this.engineOscSub.start();

    this.screechFilter = this.ctx.createBiquadFilter();
    this.screechFilter.type = 'bandpass';
    this.screechFilter.frequency.value = 1300;
    this.screechFilter.Q.value = 3.2;

    this.screechGain = this.ctx.createGain();
    this.screechGain.gain.value = 0;

    this.screechSource = this.ctx.createBufferSource();
    this.screechSource.buffer = this.createNoiseBuffer(this.ctx);
    this.screechSource.loop = true;
    this.screechSource.connect(this.screechFilter);
    this.screechFilter.connect(this.screechGain);
    this.screechGain.connect(this.masterGain);
    this.screechSource.start();

    this.initialized = true;
  }

  public unlock(): void {
    if (!this.initialized) {
      this.initGraph();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.applyMasterVolume();
  }

  public updateEngine({
    rpm = 1000,
    speedKmh = 0,
    throttle = 0,
    active = true,
  }: EngineAudioInput = {}): void {
    if (
      !this.initialized ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.engineGain ||
      !this.engineOscMain ||
      !this.engineOscSub ||
      !this.engineFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const rpmNorm = clamp((rpm - 1000) / 7000, 0, 1);
    const speedNorm = clamp(speedKmh / 160, 0, 1);
    const throttleBoost = throttle > 0 ? 1 : 0;

    const mainFreq = 38 + rpmNorm * 118 + speedNorm * 18;
    const subFreq = mainFreq * 0.5;
    const filterCutoff = 190 + rpmNorm * 780 + throttleBoost * 180;
    const targetGain = 0.08 + rpmNorm * 0.14 + throttleBoost * 0.06;

    this.engineOscMain.frequency.setTargetAtTime(mainFreq, now, 0.045);
    this.engineOscSub.frequency.setTargetAtTime(subFreq, now, 0.045);
    this.engineFilter.frequency.setTargetAtTime(filterCutoff, now, 0.05);
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.05);
  }

  public updateScreech({
    speedKmh = 0,
    isDrifting = false,
    isBraking = false,
    steerNorm = 0,
    surfaceText = '',
    active = true,
  }: ScreechAudioInput = {}): void {
    if (
      !this.initialized ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.screechGain ||
      !this.screechFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active || speedKmh < 16) {
      this.screechGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const absSteer = Math.abs(steerNorm);
    const hardBrake = isBraking && speedKmh > 36 ? clamp((speedKmh - 36) / 75, 0, 1) : 0;
    const driftFactor = isDrifting && speedKmh > 18 ? clamp((speedKmh - 18) / 70, 0.25, 1) : 0;
    const sharpTurn =
      absSteer > 0.68 && speedKmh > 52
        ? clamp((absSteer - 0.68) / 0.32, 0, 1) * clamp((speedKmh - 52) / 60, 0, 1)
        : 0;

    let intensity = Math.max(hardBrake * 0.85, driftFactor, sharpTurn * 0.75);
    if (surfaceText === 'Ngoài đường') {
      intensity *= 0.55;
    }

    const targetGain = intensity * 0.11;
    const centerFreq = 1050 + clamp(speedKmh / 140, 0, 1) * 520 + absSteer * 180;

    this.screechFilter.frequency.setTargetAtTime(centerFreq, now, 0.05);
    this.screechGain.gain.setTargetAtTime(targetGain, now, 0.055);
  }

  public stopDrivingSounds(): void {
    if (!this.initialized || !this.ctx || !this.engineGain || !this.screechGain) return;
    const now = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, now, 0.05);
    this.screechGain.gain.setTargetAtTime(0, now, 0.05);
  }

  private playTone({
    freq = 523.25,
    type = 'sine' as OscillatorType,
    startOffset = 0,
    duration = 0.18,
    gainPeak = 0.25,
  }): void {
    if (!this.initialized || !this.ctx || !this.sfxGain) return;
    const t0 = this.ctx.currentTime + startOffset;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  public playCountdownBeep(isGo = false): void {
    this.unlock();
    if (!this.initialized || !this.ctx) return;

    if (isGo) {
      this.playTone({ freq: 880, type: 'triangle', startOffset: 0, duration: 0.42, gainPeak: 0.32 });
      this.playTone({ freq: 1318.51, type: 'sine', startOffset: 0.02, duration: 0.45, gainPeak: 0.22 });
    } else {
      this.playTone({ freq: 587.33, type: 'sine', startOffset: 0, duration: 0.19, gainPeak: 0.26 });
      this.playTone({ freq: 1174.66, type: 'triangle', startOffset: 0, duration: 0.14, gainPeak: 0.08 });
    }
  }

  public playFinishBell(): void {
    this.unlock();
    if (!this.initialized || !this.ctx) return;
    const notes = [1046.5, 1318.51, 1567.98, 2093.0];
    notes.forEach((freq, idx) => {
      this.playTone({
        freq,
        type: 'sine',
        startOffset: idx * 0.09,
        duration: idx === notes.length - 1 ? 0.65 : 0.32,
        gainPeak: 0.24,
      });
      this.playTone({
        freq: freq * 2,
        type: 'triangle',
        startOffset: idx * 0.09,
        duration: 0.25,
        gainPeak: 0.06,
      });
    });
  }

  public playDriftBonus(): void {
    this.unlock();
    if (!this.initialized || !this.ctx) return;
    const notes = [587.33, 880, 1174.66];
    notes.forEach((freq, idx) => {
      this.playTone({
        freq,
        type: 'triangle',
        startOffset: idx * 0.055,
        duration: idx === notes.length - 1 ? 0.34 : 0.16,
        gainPeak: 0.24,
      });
      this.playTone({
        freq: freq * 1.5,
        type: 'sine',
        startOffset: idx * 0.055,
        duration: 0.14,
        gainPeak: 0.08,
      });
    });
  }

  public setVolume(vol: number): void {
    this.settings.volume = clamp(Number(vol) || 0, 0, 1);
    saveAudioSettings(this.settings);
    this.applyMasterVolume();
  }

  public setMuted(muted: boolean): void {
    this.settings.muted = Boolean(muted);
    if (!this.settings.muted && this.settings.volume === 0) {
      this.settings.volume = 0.7;
    }
    saveAudioSettings(this.settings);
    this.applyMasterVolume();
  }

  public toggleMute(): boolean {
    this.setMuted(!this.settings.muted);
    return this.settings.muted;
  }

  public getSettings(): { volume: number; muted: boolean } {
    return { ...this.settings };
  }

  public dispose(): void {
    this.stopDrivingSounds();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
  }
}
