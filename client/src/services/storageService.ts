import { CarTuningConfig, GameSettings } from '../types/game.types';

const STORAGE_NAME_KEY = 'rally_player_name';
const STORAGE_GARAGE_KEY = 'rally_garage_config_v1';
const STORAGE_AUDIO_KEY = 'rally_audio_settings';
const STORAGE_CONTROL_KEY = 'rally_control_settings_v1';

export const DEFAULT_TUNING: CarTuningConfig = {
  enginePower: 1.0,
  tireGrip: 1.0,
  rideHeight: 0.0,
  suspensionStiffness: 1.0,
  gearRatio: 1.0,
  color: '#d62828',
  rearWing: false,
  fogLights: false,
};

export const DEFAULT_SETTINGS: GameSettings = {
  controlMode: 'mouse',
  transmissionMode: 'manual',
  steerSensitivity: 1.0,
  volume: 0.7,
  muted: false,
};

export function loadPlayerName(): string {
  try {
    return (localStorage.getItem(STORAGE_NAME_KEY) || '').slice(0, 15);
  } catch {
    return '';
  }
}

export function savePlayerName(name: string): void {
  try {
    localStorage.setItem(STORAGE_NAME_KEY, name.slice(0, 15));
  } catch {
    // Ignore storage quota/privacy restrictions
  }
}

export function loadGarageConfig(): CarTuningConfig {
  try {
    const raw = localStorage.getItem(STORAGE_GARAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CarTuningConfig>;
      return { ...DEFAULT_TUNING, ...parsed };
    }
    // Fallback compatibility with legacy keys if present
    const legacyKeys = ['rally_car_config', 'carConfig', 'garageConfig', 'rallyCarConfig'];
    for (const key of legacyKeys) {
      const legacyRaw = localStorage.getItem(key);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as Partial<CarTuningConfig>;
        if (parsed && typeof parsed === 'object') {
          return { ...DEFAULT_TUNING, ...parsed };
        }
      }
    }
  } catch {
    // Ignore invalid JSON
  }
  return { ...DEFAULT_TUNING };
}

export function saveGarageConfig(config: CarTuningConfig): void {
  try {
    localStorage.setItem(STORAGE_GARAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage errors
  }
}

export function loadAudioSettings(): { volume: number; muted: boolean } {
  try {
    const raw = localStorage.getItem(STORAGE_AUDIO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { volume?: unknown; muted?: unknown };
      return {
        volume:
          typeof parsed.volume === 'number'
            ? Math.min(1, Math.max(0, parsed.volume))
            : DEFAULT_SETTINGS.volume,
        muted: Boolean(parsed.muted),
      };
    }
  } catch {
    // Ignore invalid JSON
  }
  return { volume: DEFAULT_SETTINGS.volume, muted: DEFAULT_SETTINGS.muted };
}

export function saveAudioSettings(audio: { volume: number; muted: boolean }): void {
  try {
    localStorage.setItem(STORAGE_AUDIO_KEY, JSON.stringify(audio));
  } catch {
    // Ignore storage errors
  }
}

export function loadControlSettings(): Pick<
  GameSettings,
  'controlMode' | 'transmissionMode' | 'steerSensitivity'
> {
  try {
    const raw = localStorage.getItem(STORAGE_CONTROL_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GameSettings>;
      return {
        controlMode: parsed.controlMode === 'keyboard' ? 'keyboard' : 'mouse',
        transmissionMode: parsed.transmissionMode === 'auto' ? 'auto' : 'manual',
        steerSensitivity:
          typeof parsed.steerSensitivity === 'number'
            ? Math.min(2.0, Math.max(0.4, parsed.steerSensitivity))
            : DEFAULT_SETTINGS.steerSensitivity,
      };
    }
  } catch {
    // Ignore invalid JSON
  }
  return {
    controlMode: DEFAULT_SETTINGS.controlMode,
    transmissionMode: DEFAULT_SETTINGS.transmissionMode,
    steerSensitivity: DEFAULT_SETTINGS.steerSensitivity,
  };
}

export function saveControlSettings(
  ctrl: Pick<GameSettings, 'controlMode' | 'transmissionMode' | 'steerSensitivity'>
): void {
  try {
    localStorage.setItem(STORAGE_CONTROL_KEY, JSON.stringify(ctrl));
  } catch {
    // Ignore storage errors
  }
}

export function loadAllGameSettings(): GameSettings {
  return {
    ...loadControlSettings(),
    ...loadAudioSettings(),
  };
}
