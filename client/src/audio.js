const STORAGE_AUDIO_KEY = 'rally_audio_settings';

function loadAudioSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_AUDIO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        volume: typeof parsed.volume === 'number' ? Math.min(1, Math.max(0, parsed.volume)) : 0.7,
        muted: Boolean(parsed.muted)
      };
    }
  } catch {
    // Bỏ qua nếu JSON lỗi
  }
  return { volume: 0.7, muted: false };
}

function saveAudioSettings(settings) {
  try {
    localStorage.setItem(STORAGE_AUDIO_KEY, JSON.stringify(settings));
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export function createAudio() {
  const settings = loadAudioSettings();

  let ctx = null;
  let masterGain = null;
  let engineGain = null;
  let engineFilter = null;
  let engineOscMain = null;
  let engineOscSub = null;
  let screechGain = null;
  let screechFilter = null;
  let screechSource = null;
  let sfxGain = null;
  let initialized = false;

  function applyMasterVolume() {
    if (!ctx || !masterGain) return;
    const effective = settings.muted ? 0 : settings.volume * 0.85;
    masterGain.gain.setTargetAtTime(effective, ctx.currentTime, 0.025);
  }

  function createNoiseBuffer(audioCtx) {
    const sampleRate = audioCtx.sampleRate;
    const length = sampleRate * 2;
    const buffer = audioCtx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  function initGraph() {
    if (initialized) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }

    // Master Gain + Compressor chống vỡ tiếng
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.15;

    masterGain = ctx.createGain();
    masterGain.gain.value = settings.muted ? 0 : settings.volume * 0.85;
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);

    // Kênh hiệu ứng SFX (Countdown, Finish Bell)
    sfxGain = ctx.createGain();
    sfxGain.gain.value = 0.9;
    sfxGain.connect(masterGain);

    // 1. Chuỗi âm thanh Động cơ (Sawtooth + Sub Triangle -> Lowpass -> EngineGain)
    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 220;
    engineFilter.Q.value = 2.2;

    engineGain = ctx.createGain();
    engineGain.gain.value = 0;

    engineOscMain = ctx.createOscillator();
    engineOscMain.type = 'sawtooth';
    engineOscMain.frequency.value = 42;

    engineOscSub = ctx.createOscillator();
    engineOscSub.type = 'triangle';
    engineOscSub.frequency.value = 21;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.65;

    engineOscMain.connect(engineFilter);
    engineOscSub.connect(subGain);
    subGain.connect(engineFilter);

    engineFilter.connect(engineGain);
    engineGain.connect(masterGain);

    engineOscMain.start();
    engineOscSub.start();

    // 2. Chuỗi âm thanh Rít lốp / Drift (White Noise -> Bandpass -> ScreechGain)
    screechFilter = ctx.createBiquadFilter();
    screechFilter.type = 'bandpass';
    screechFilter.frequency.value = 1300;
    screechFilter.Q.value = 3.2;

    screechGain = ctx.createGain();
    screechGain.gain.value = 0;

    screechSource = ctx.createBufferSource();
    screechSource.buffer = createNoiseBuffer(ctx);
    screechSource.loop = true;

    screechSource.connect(screechFilter);
    screechFilter.connect(screechGain);
    screechGain.connect(masterGain);

    screechSource.start();
    initialized = true;
  }

  function unlock() {
    if (!initialized) {
      initGraph();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    applyMasterVolume();
  }

  function updateEngine({ rpm = 1000, speedKmh = 0, throttle = 0, active = true } = {}) {
    if (!initialized || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (!active) {
      engineGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const rpmNorm = clamp((rpm - 1000) / 7000, 0, 1);
    const speedNorm = clamp(speedKmh / 160, 0, 1);
    const throttleBoost = throttle > 0 ? 1 : 0;

    // Tần số gầm động cơ thay đổi mượt theo RPM và tốc độ
    const mainFreq = 38 + rpmNorm * 118 + speedNorm * 18;
    const subFreq = mainFreq * 0.5;
    const filterCutoff = 190 + rpmNorm * 780 + throttleBoost * 180;
    const targetGain = 0.08 + rpmNorm * 0.14 + throttleBoost * 0.06;

    engineOscMain.frequency.setTargetAtTime(mainFreq, now, 0.045);
    engineOscSub.frequency.setTargetAtTime(subFreq, now, 0.045);
    engineFilter.frequency.setTargetAtTime(filterCutoff, now, 0.05);
    engineGain.gain.setTargetAtTime(targetGain, now, 0.05);
  }

  function updateScreech({
    speedKmh = 0,
    isDrifting = false,
    isBraking = false,
    steerNorm = 0,
    surfaceText = '',
    active = true
  } = {}) {
    if (!initialized || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (!active || speedKmh < 16) {
      screechGain.gain.setTargetAtTime(0, now, 0.06);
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

    screechFilter.frequency.setTargetAtTime(centerFreq, now, 0.05);
    screechGain.gain.setTargetAtTime(targetGain, now, 0.055);
  }

  function stopDrivingSounds() {
    if (!initialized || !ctx) return;
    const now = ctx.currentTime;
    engineGain.gain.setTargetAtTime(0, now, 0.05);
    screechGain.gain.setTargetAtTime(0, now, 0.05);
  }

  function playTone({ freq = 523.25, type = 'sine', startOffset = 0, duration = 0.18, gainPeak = 0.25 }) {
    if (!initialized || !ctx || !sfxGain) return;
    const t0 = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(g);
    g.connect(sfxGain);

    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  function playCountdownBeep(isGo = false) {
    unlock();
    if (!initialized || !ctx) return;

    if (isGo) {
      // Tiếng GO! sáng & mạnh hơn
      playTone({ freq: 880, type: 'triangle', startOffset: 0, duration: 0.42, gainPeak: 0.32 });
      playTone({ freq: 1318.51, type: 'sine', startOffset: 0.02, duration: 0.45, gainPeak: 0.22 });
    } else {
      // Tiếng bíp 3 - 2 - 1
      playTone({ freq: 587.33, type: 'sine', startOffset: 0, duration: 0.19, gainPeak: 0.26 });
      playTone({ freq: 1174.66, type: 'triangle', startOffset: 0, duration: 0.14, gainPeak: 0.08 });
    }
  }

  function playFinishBell() {
    unlock();
    if (!initialized || !ctx) return;

    // Chuông báo hoàn thành vòng đua (arpeggio C6 - E6 - G6 - C7)
    const notes = [1046.5, 1318.51, 1567.98, 2093.0];
    notes.forEach((freq, idx) => {
      playTone({
        freq,
        type: 'sine',
        startOffset: idx * 0.09,
        duration: idx === notes.length - 1 ? 0.65 : 0.32,
        gainPeak: 0.24
      });
      playTone({
        freq: freq * 2,
        type: 'triangle',
        startOffset: idx * 0.09,
        duration: 0.25,
        gainPeak: 0.06
      });
    });
  }

  function setVolume(vol) {
    settings.volume = clamp(Number(vol) || 0, 0, 1);
    saveAudioSettings(settings);
    applyMasterVolume();
  }

  function setMuted(muted) {
    settings.muted = Boolean(muted);
    if (!settings.muted && settings.volume === 0) {
      settings.volume = 0.7;
    }
    saveAudioSettings(settings);
    applyMasterVolume();
  }

  function toggleMute() {
    setMuted(!settings.muted);
    return settings.muted;
  }

  function getSettings() {
    return { ...settings };
  }

  return {
    unlock,
    updateEngine,
    updateScreech,
    stopDrivingSounds,
    playCountdownBeep,
    playFinishBell,
    setVolume,
    setMuted,
    toggleMute,
    getSettings
  };
}