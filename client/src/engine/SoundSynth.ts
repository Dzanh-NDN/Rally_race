import { loadAudioSettings, saveAudioSettings } from '../services/storageService';

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export interface EngineAudioInput {
  rpm?: number;
  speedKmh?: number;
  throttle?: number;
  active?: boolean;
  isInTheZone?: boolean;
}

export interface ScreechAudioInput {
  speedKmh?: number;
  isDrifting?: boolean;
  isBraking?: boolean;
  steerNorm?: number;
  surfaceText?: string;
  active?: boolean;
  isInTheZone?: boolean;
}

export class SoundSynth {
  private settings = loadAudioSettings();
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineWarmthFilter: BiquadFilterNode | null = null;
  private engineSubGain: GainNode | null = null;
  private engineOscMain: OscillatorNode | null = null;
  private engineOscSub: OscillatorNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private screechSource: AudioBufferSourceNode | null = null;
  private sfxGain: GainNode | null = null;
  private hornOscA: OscillatorNode | null = null;
  private hornOscB: OscillatorNode | null = null;
  private hornFilter: BiquadFilterNode | null = null;
  private hornPeakFilter: BiquadFilterNode | null = null;
  private hornGain: GainNode | null = null;
  private localHornActive = false;
  private remoteHorns = new Map<
    string,
    {
      oscA: OscillatorNode;
      oscB: OscillatorNode;
      filter: BiquadFilterNode;
      gain: GainNode;
      timeoutId: number;
      stopping: boolean;
    }
  >();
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

    this.engineWarmthFilter = this.ctx.createBiquadFilter();
    this.engineWarmthFilter.type = 'lowshelf';
    this.engineWarmthFilter.frequency.value = 185;
    this.engineWarmthFilter.gain.value = 0;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;

    this.engineOscMain = this.ctx.createOscillator();
    this.engineOscMain.type = 'sawtooth';
    this.engineOscMain.frequency.value = 42;

    this.engineOscSub = this.ctx.createOscillator();
    this.engineOscSub.type = 'triangle';
    this.engineOscSub.frequency.value = 21;

    this.engineSubGain = this.ctx.createGain();
    this.engineSubGain.gain.value = 0.65;

    this.engineOscMain.connect(this.engineFilter);
    this.engineOscSub.connect(this.engineSubGain);
    this.engineSubGain.connect(this.engineFilter);
    this.engineFilter.connect(this.engineWarmthFilter);
    this.engineWarmthFilter.connect(this.engineGain);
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

    // Dual-tone car horn (~400Hz & ~500Hz sawtooth/triangle blend qua bộ lọc âm sắc)
    this.hornFilter = this.ctx.createBiquadFilter();
    this.hornFilter.type = 'lowpass';
    this.hornFilter.frequency.value = 1850;
    this.hornFilter.Q.value = 1.6;

    this.hornPeakFilter = this.ctx.createBiquadFilter();
    this.hornPeakFilter.type = 'peaking';
    this.hornPeakFilter.frequency.value = 920;
    this.hornPeakFilter.Q.value = 1.8;
    this.hornPeakFilter.gain.value = 4.5;

    this.hornGain = this.ctx.createGain();
    this.hornGain.gain.value = 0;

    this.hornOscA = this.ctx.createOscillator();
    this.hornOscA.type = 'sawtooth';
    this.hornOscA.frequency.value = 400;

    this.hornOscB = this.ctx.createOscillator();
    this.hornOscB.type = 'sawtooth';
    this.hornOscB.frequency.value = 500;

    const hornMixA = this.ctx.createGain();
    hornMixA.gain.value = 0.55;
    const hornMixB = this.ctx.createGain();
    hornMixB.gain.value = 0.45;

    this.hornOscA.connect(hornMixA);
    this.hornOscB.connect(hornMixB);
    hornMixA.connect(this.hornPeakFilter);
    hornMixB.connect(this.hornPeakFilter);
    this.hornPeakFilter.connect(this.hornFilter);
    this.hornFilter.connect(this.hornGain);
    this.hornGain.connect(this.masterGain);

    this.hornOscA.start();
    this.hornOscB.start();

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
    isInTheZone = false,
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
      this.engineWarmthFilter?.gain.setTargetAtTime(0, now, 0.12);
      this.engineSubGain?.gain.setTargetAtTime(0.65, now, 0.12);
      this.engineFilter.Q.setTargetAtTime(2.2, now, 0.12);
      return;
    }

    const rpmNorm = clamp((rpm - 1000) / 7000, 0, 1);
    const speedNorm = clamp(speedKmh / 160, 0, 1);
    const throttleBoost = throttle > 0 ? 1 : 0;

    const mainFreq = 38 + rpmNorm * 118 + speedNorm * 18;
    const subFreq = mainFreq * 0.5;
    const baseCutoff = 190 + rpmNorm * 780 + throttleBoost * 180;
    const filterCutoff = isInTheZone ? baseCutoff * 1.12 : baseCutoff;
    const baseGain = 0.08 + rpmNorm * 0.14 + throttleBoost * 0.06;
    const targetGain = isInTheZone ? baseGain * 1.16 : baseGain;

    this.engineOscMain.frequency.setTargetAtTime(mainFreq, now, 0.045);
    this.engineOscSub.frequency.setTargetAtTime(subFreq, now, 0.045);
    this.engineFilter.frequency.setTargetAtTime(filterCutoff, now, 0.05);
    this.engineFilter.Q.setTargetAtTime(isInTheZone ? 1.5 : 2.2, now, 0.18);
    this.engineWarmthFilter?.gain.setTargetAtTime(isInTheZone ? 5.5 : 0, now, 0.22);
    this.engineSubGain?.gain.setTargetAtTime(isInTheZone ? 0.9 : 0.65, now, 0.22);
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.05);
  }

  public updateScreech({
    speedKmh = 0,
    isDrifting = false,
    isBraking = false,
    steerNorm = 0,
    surfaceText = '',
    active = true,
    isInTheZone = false,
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

    const targetGain = intensity * 0.11 * (isInTheZone ? 0.34 : 1.0);
    const centerFreq =
      (1050 + clamp(speedKmh / 140, 0, 1) * 520 + absSteer * 180) * (isInTheZone ? 0.82 : 1.0);

    this.screechFilter.frequency.setTargetAtTime(centerFreq, now, 0.05);
    this.screechFilter.Q.setTargetAtTime(isInTheZone ? 1.9 : 3.2, now, 0.16);
    this.screechGain.gain.setTargetAtTime(targetGain, now, 0.055);
  }

  public setLocalHorn(active: boolean): void {
    const next = Boolean(active);
    if (next) {
      this.unlock();
    }
    if (this.localHornActive === next) return;
    this.localHornActive = next;
    if (!this.initialized || !this.ctx || !this.hornGain || !this.hornOscA || !this.hornOscB) {
      return;
    }
    const now = this.ctx.currentTime;
    this.hornGain.gain.cancelScheduledValues(now);
    this.hornGain.gain.setValueAtTime(this.hornGain.gain.value, now);
    if (next) {
      this.hornOscA.frequency.setValueAtTime(398, now);
      this.hornOscB.frequency.setValueAtTime(498, now);
      this.hornGain.gain.linearRampToValueAtTime(0.24, now + 0.018);
    } else {
      this.hornGain.gain.setTargetAtTime(0, now, 0.025);
    }
  }

  private getRemoteHornBaseFreqs(playerId: string): [number, number] {
    let hash = 0;
    for (let i = 0; i < playerId.length; i++) {
      hash = (hash * 31 + playerId.charCodeAt(i)) | 0;
    }
    const offset = ((Math.abs(hash) % 9) - 4) * 3.5;
    return [402 + offset, 502 + offset * 1.25];
  }

  public setRemoteHorn(playerId: string, active: boolean, distanceMeters = 12): void {
    if (!playerId) return;
    if (!active) {
      this.clearRemoteHorn(playerId);
      return;
    }
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running' || !this.masterGain) {
      return;
    }

    const existing = this.remoteHorns.get(playerId);
    const atten = 1 / (1 + Math.max(0, distanceMeters) * 0.032);
    const targetGain = clamp(0.22 * atten, 0.025, 0.22);

    if (existing && !existing.stopping) {
      window.clearTimeout(existing.timeoutId);
      existing.gain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.03);
      existing.timeoutId = window.setTimeout(() => this.clearRemoteHorn(playerId), 5500);
      return;
    }

    if (existing) {
      this.disposeRemoteHornEntry(playerId, true);
    }

    const [freqA, freqB] = this.getRemoteHornBaseFreqs(playerId);
    const now = this.ctx.currentTime;
    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';
    oscA.frequency.setValueAtTime(freqA, now);
    oscB.frequency.setValueAtTime(freqB, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = clamp(1900 - distanceMeters * 14, 700, 1900);
    filter.Q.value = 1.5;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(targetGain, now + 0.022);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    oscA.start(now);
    oscB.start(now);

    const timeoutId = window.setTimeout(() => this.clearRemoteHorn(playerId), 5500);
    this.remoteHorns.set(playerId, {
      oscA,
      oscB,
      filter,
      gain,
      timeoutId,
      stopping: false,
    });
  }

  public updateRemoteHornDistance(playerId: string, distanceMeters: number): void {
    const entry = this.remoteHorns.get(playerId);
    if (!entry || entry.stopping || !this.ctx) return;
    const atten = 1 / (1 + Math.max(0, distanceMeters) * 0.032);
    const targetGain = clamp(0.22 * atten, 0.02, 0.22);
    entry.gain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.05);
    entry.filter.frequency.setTargetAtTime(
      clamp(1900 - distanceMeters * 14, 700, 1900),
      this.ctx.currentTime,
      0.06
    );
  }

  private disposeRemoteHornEntry(playerId: string, immediate = false): void {
    const entry = this.remoteHorns.get(playerId);
    if (!entry) return;
    window.clearTimeout(entry.timeoutId);
    this.remoteHorns.delete(playerId);
    if (!this.ctx || immediate) {
      try {
        entry.oscA.stop();
        entry.oscB.stop();
      } catch {
        // Ignore already stopped
      }
      entry.oscA.disconnect();
      entry.oscB.disconnect();
      entry.filter.disconnect();
      entry.gain.disconnect();
      return;
    }
    entry.stopping = true;
    const now = this.ctx.currentTime;
    entry.gain.gain.cancelScheduledValues(now);
    entry.gain.gain.setValueAtTime(entry.gain.gain.value, now);
    entry.gain.gain.setTargetAtTime(0, now, 0.025);
    window.setTimeout(() => {
      try {
        entry.oscA.stop();
        entry.oscB.stop();
      } catch {
        // Ignore already stopped
      }
      entry.oscA.disconnect();
      entry.oscB.disconnect();
      entry.filter.disconnect();
      entry.gain.disconnect();
    }, 110);
  }

  public clearRemoteHorn(playerId: string): void {
    this.disposeRemoteHornEntry(playerId, false);
  }

  public clearAllRemoteHorns(): void {
    for (const id of Array.from(this.remoteHorns.keys())) {
      this.disposeRemoteHornEntry(id, true);
    }
  }

  public getActiveRemoteHornIds(): string[] {
    return Array.from(this.remoteHorns.keys());
  }

  public stopDrivingSounds(): void {
    this.setLocalHorn(false);
    this.clearAllRemoteHorns();
    if (!this.initialized || !this.ctx || !this.engineGain || !this.screechGain) return;
    const now = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, now, 0.05);
    this.engineWarmthFilter?.gain.setTargetAtTime(0, now, 0.08);
    this.engineSubGain?.gain.setTargetAtTime(0.65, now, 0.08);
    this.screechGain.gain.setTargetAtTime(0, now, 0.05);
    if (this.hornGain) {
      this.hornGain.gain.setTargetAtTime(0, now, 0.03);
    }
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