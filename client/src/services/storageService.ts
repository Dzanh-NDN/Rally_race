import {
  CarTuningConfig,
  ExhaustType,
  FrontBumperType,
  GameSettings,
  GraphicsPreset,
  GraphicsSettings,
  HoodStyleType,
  KeyAction,
  KeyBindings,
  PixelRatioOption,
  RenderDistanceOption,
  RimStyleType,
} from '../types/game.types';

const STORAGE_NAME_KEY = 'rally_player_name';
const STORAGE_GARAGE_KEY = 'rally_garage_config_v2';
const STORAGE_AUDIO_KEY = 'rally_audio_settings';
const STORAGE_CONTROL_KEY = 'rally_control_settings_v1';
const STORAGE_KEYBINDINGS_KEY = 'rally_key_bindings_v1';
const STORAGE_GRAPHICS_KEY = 'rally_graphics_settings_v1';

export const GRAPHICS_PRESETS: Record<'low' | 'medium' | 'high', GraphicsSettings> = {
  low: {
    preset: 'low',
    pixelRatio: 0.75,
    shadows: false,
    dynamicLights: false,
    renderDistance: 250,
  },
  medium: {
    preset: 'medium',
    pixelRatio: 1,
    shadows: true,
    dynamicLights: true,
    renderDistance: 500,
  },
  high: {
    preset: 'high',
    pixelRatio: 'native',
    shadows: true,
    dynamicLights: true,
    renderDistance: 1000,
  },
};

const VALID_EXHAUST_TYPES: ExhaustType[] = ['stock', 'dual_titanium', 'jdm_blast', 'side_exit'];
const VALID_FRONT_BUMPERS: FrontBumperType[] = ['stock', 'splitter_canards', 'rally_guard'];
const VALID_HOOD_STYLES: HoodStyleType[] = ['stock', 'turbo_scoop', 'exposed_engine'];
const VALID_RIM_STYLES: RimStyleType[] = ['sport_5spoke', 'rally_turbofan', 'deep_dish'];

export const DEFAULT_TUNING: CarTuningConfig = {
  primaryColor: '#d62828',
  secondaryColor: '#1e2228',
  hoodLength: 0.5,
  noseSlope: 0.45,
  rearLength: 0.5,
  roofSlope: 0.45,
  bodyWidth: 0.5,
  fenderFlare: 0.35,
  rideHeight: 0.5,
  wheelSize: 0.5,
  wheelOffset: 0.5,
  wheelCamber: 0.5,
  spoilerSize: 0.5,
  wingAngle: 0.35,
  exhaustType: 'stock',
  frontBumper: 'stock',
  hoodStyle: 'stock',
  fenderFlares: false,
  rimStyle: 'sport_5spoke',
  enginePower: 1.0,
  tireGrip: 1.0,
  suspensionStiffness: 1.0,
  gearRatio: 1.0,
  fogLights: false,
};

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  throttle: 'KeyW',
  brake: 'KeyS',
  steerLeft: 'KeyA',
  steerRight: 'KeyD',
  shiftUp: 'ShiftLeft',
  shiftDown: 'ControlLeft',
  handbrake: 'Space',
  camera: 'KeyV',
  resetCar: 'KeyR',
  toggleHeadlights: 'KeyL',
  horn: 'KeyH',
};

export const DEFAULT_SETTINGS: GameSettings = {
  controlMode: 'mouse',
  transmissionMode: 'manual',
  steerSensitivity: 1.0,
  volume: 0.7,
  muted: false,
  keyBindings: { ...DEFAULT_KEY_BINDINGS },
  graphics: { ...GRAPHICS_PRESETS.high },
};

const KEY_ACTIONS: KeyAction[] = [
  'throttle',
  'brake',
  'steerLeft',
  'steerRight',
  'shiftUp',
  'shiftDown',
  'handbrake',
  'camera',
  'resetCar',
  'toggleHeadlights',
  'horn',
];

const RESERVED_KEY_CODES = new Set([
  'Escape',
  'Tab',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ContextMenu',
]);

export function formatKeyCode(code: string): string {
  if (!code) return '---';
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code.startsWith('Numpad') && code.length === 7) return `Num ${code.slice(6)}`;

  const labels: Record<string, string> = {
    Space: 'Space',
    ShiftLeft: 'L-Shift',
    ShiftRight: 'R-Shift',
    ControlLeft: 'L-Ctrl',
    ControlRight: 'R-Ctrl',
    AltLeft: 'L-Alt',
    AltRight: 'R-Alt',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'Enter',
    NumpadEnter: 'Num Enter',
    Backspace: 'Backspace',
    CapsLock: 'CapsLock',
    Comma: ',',
    Period: '.',
    Slash: '/',
    Semicolon: ';',
    Quote: "'",
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Minus: '-',
    Equal: '=',
    Backquote: '`',
  };

  return labels[code] || code;
}

function sanitizeKeyBindings(raw?: Partial<KeyBindings> | null): KeyBindings {
  const result: KeyBindings = { ...DEFAULT_KEY_BINDINGS };
  if (!raw || typeof raw !== 'object') return result;

  const usedCodes = new Set<string>();

  for (const action of KEY_ACTIONS) {
    const candidate = raw[action];
    if (
      typeof candidate === 'string' &&
      candidate.trim().length > 0 &&
      !RESERVED_KEY_CODES.has(candidate) &&
      !usedCodes.has(candidate)
    ) {
      result[action] = candidate;
      usedCodes.add(candidate);
    } else {
      result[action] = '';
    }
  }

  for (const action of KEY_ACTIONS) {
    if (!result[action]) {
      const def = DEFAULT_KEY_BINDINGS[action];
      if (!usedCodes.has(def)) {
        result[action] = def;
        usedCodes.add(def);
      } else {
        const fallback = Object.values(DEFAULT_KEY_BINDINGS).find((c) => !usedCodes.has(c)) || def;
        result[action] = fallback;
        usedCodes.add(fallback);
      }
    }
  }

  return result;
}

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

function clamp01(value: unknown, fallback = 0.5): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(0, Math.round(num * 100) / 100));
}

function clampRange(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim();
  }
  return fallback;
}

function sanitizeEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

export function normalizeCarTuningConfig(
  raw?: Partial<CarTuningConfig> | Record<string, unknown> | null,
  isLegacy = false
): CarTuningConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TUNING };
  }
  const src = raw as Record<string, unknown>;
  const primaryColor = sanitizeHexColor(
    src.primaryColor ?? src.color,
    DEFAULT_TUNING.primaryColor
  );
  const secondaryColor = sanitizeHexColor(src.secondaryColor, DEFAULT_TUNING.secondaryColor);

  let rideHeight = DEFAULT_TUNING.rideHeight;
  if (typeof src.rideHeight === 'number' && Number.isFinite(src.rideHeight)) {
    if (isLegacy || src.rideHeight < 0) {
      rideHeight = clamp01((src.rideHeight + 0.1) / 0.28, DEFAULT_TUNING.rideHeight);
    } else {
      rideHeight = clamp01(src.rideHeight, DEFAULT_TUNING.rideHeight);
    }
  }

  let spoilerSize = DEFAULT_TUNING.spoilerSize;
  if (typeof src.spoilerSize === 'number' && Number.isFinite(src.spoilerSize)) {
    spoilerSize = clamp01(src.spoilerSize, DEFAULT_TUNING.spoilerSize);
  } else if (typeof src.rearWing === 'boolean') {
    spoilerSize = src.rearWing ? 0.65 : 0;
  }

  return {
    primaryColor,
    secondaryColor,
    hoodLength: clamp01(src.hoodLength, DEFAULT_TUNING.hoodLength),
    noseSlope: clamp01(src.noseSlope, DEFAULT_TUNING.noseSlope),
    rearLength: clamp01(src.rearLength, DEFAULT_TUNING.rearLength),
    roofSlope: clamp01(src.roofSlope, DEFAULT_TUNING.roofSlope),
    bodyWidth: clamp01(src.bodyWidth, DEFAULT_TUNING.bodyWidth),
    fenderFlare: clamp01(src.fenderFlare, DEFAULT_TUNING.fenderFlare),
    rideHeight,
    wheelSize: clamp01(src.wheelSize, DEFAULT_TUNING.wheelSize),
    wheelOffset: clamp01(src.wheelOffset, DEFAULT_TUNING.wheelOffset),
    wheelCamber: clamp01(src.wheelCamber, DEFAULT_TUNING.wheelCamber),
    spoilerSize,
    wingAngle: clamp01(src.wingAngle, DEFAULT_TUNING.wingAngle),
    exhaustType: sanitizeEnum(src.exhaustType, VALID_EXHAUST_TYPES, DEFAULT_TUNING.exhaustType),
    frontBumper: sanitizeEnum(src.frontBumper, VALID_FRONT_BUMPERS, DEFAULT_TUNING.frontBumper),
    hoodStyle: sanitizeEnum(src.hoodStyle, VALID_HOOD_STYLES, DEFAULT_TUNING.hoodStyle),
    fenderFlares: Boolean(src.fenderFlares ?? DEFAULT_TUNING.fenderFlares),
    rimStyle: sanitizeEnum(src.rimStyle, VALID_RIM_STYLES, DEFAULT_TUNING.rimStyle),
    enginePower: clampRange(src.enginePower, 0.8, 1.6, DEFAULT_TUNING.enginePower),
    tireGrip: clampRange(src.tireGrip, 0.45, 1.45, DEFAULT_TUNING.tireGrip),
    suspensionStiffness: clampRange(
      src.suspensionStiffness,
      0.5,
      1.8,
      DEFAULT_TUNING.suspensionStiffness
    ),
    gearRatio: clampRange(src.gearRatio, 0.75, 1.3, DEFAULT_TUNING.gearRatio),
    fogLights: Boolean(src.fogLights),
  };
}

const RANDOM_PRIMARY_PALETTE = [
  '#d62828',
  '#1d4ed8',
  '#eab308',
  '#ea580c',
  '#10b981',
  '#06b6d4',
  '#e8e8e8',
  '#22262e',
  '#7c3aed',
];

const RANDOM_SECONDARY_PALETTE = [
  '#1e2228',
  '#f8fafc',
  '#f59e0b',
  '#ef4444',
  '#0f172a',
  '#38bdf8',
  '#d4d4d8',
];

export function createRandomCarTuning(current?: Partial<CarTuningConfig>): CarTuningConfig {
  const rand01 = () => Math.round(Math.random() * 20) / 20;
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];
  const primaryColor = pick(RANDOM_PRIMARY_PALETTE);
  const candidates = RANDOM_SECONDARY_PALETTE.filter(
    (c) => c.toLowerCase() !== primaryColor.toLowerCase()
  );
  const secondaryColor = pick(candidates) || '#1e2228';

  return normalizeCarTuningConfig({
    ...current,
    primaryColor,
    secondaryColor,
    hoodLength: rand01(),
    noseSlope: rand01(),
    rearLength: rand01(),
    roofSlope: rand01(),
    bodyWidth: rand01(),
    fenderFlare: rand01(),
    rideHeight: rand01(),
    wheelSize: rand01(),
    wheelOffset: rand01(),
    wheelCamber: rand01(),
    spoilerSize: Math.random() < 0.15 ? 0 : Math.max(0.05, rand01()),
    wingAngle: rand01(),
    exhaustType: pick(VALID_EXHAUST_TYPES),
    frontBumper: pick(VALID_FRONT_BUMPERS),
    hoodStyle: pick(VALID_HOOD_STYLES),
    fenderFlares: Math.random() >= 0.4,
    rimStyle: pick(VALID_RIM_STYLES),
  });
}

export function loadGarageConfig(): CarTuningConfig {
  try {
    const raw = localStorage.getItem(STORAGE_GARAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CarTuningConfig>;
      return normalizeCarTuningConfig(parsed, false);
    }
    const legacyKeys = [
      'rally_garage_config_v1',
      'rally_car_config',
      'carConfig',
      'garageConfig',
      'rallyCarConfig',
    ];
    for (const key of legacyKeys) {
      const legacyRaw = localStorage.getItem(key);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as Partial<CarTuningConfig>;
        if (parsed && typeof parsed === 'object') {
          const migrated = normalizeCarTuningConfig(parsed, true);
          saveGarageConfig(migrated);
          return migrated;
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
    const normalized = normalizeCarTuningConfig(config, false);
    localStorage.setItem(STORAGE_GARAGE_KEY, JSON.stringify(normalized));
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

export function loadKeyBindings(): KeyBindings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYBINDINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<KeyBindings>;
      return sanitizeKeyBindings(parsed);
    }
  } catch {
    // Ignore invalid JSON
  }
  return { ...DEFAULT_KEY_BINDINGS };
}

export function saveKeyBindings(bindings: KeyBindings): void {
  try {
    const sanitized = sanitizeKeyBindings(bindings);
    localStorage.setItem(STORAGE_KEYBINDINGS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage errors
  }
}

export function resetKeyBindings(): KeyBindings {
  const defaults = { ...DEFAULT_KEY_BINDINGS };
  saveKeyBindings(defaults);
  return defaults;
}

function normalizePixelRatioOption(
  raw: unknown,
  fallback: PixelRatioOption
): PixelRatioOption {
  if (raw === 'native') return 'native';
  const num = Number(raw);
  if (num === 0.75) return 0.75;
  if (num === 1) return 1;
  return fallback;
}

function normalizeRenderDistanceOption(
  raw: unknown,
  fallback: RenderDistanceOption
): RenderDistanceOption {
  const num = Number(raw);
  if (num === 250) return 250;
  if (num === 500) return 500;
  if (num === 1000) return 1000;
  return fallback;
}

function detectMatchingGraphicsPreset(cfg: Omit<GraphicsSettings, 'preset'>): GraphicsPreset {
  for (const key of ['low', 'medium', 'high'] as const) {
    const p = GRAPHICS_PRESETS[key];
    if (
      p.pixelRatio === cfg.pixelRatio &&
      p.shadows === cfg.shadows &&
      p.dynamicLights === cfg.dynamicLights &&
      p.renderDistance === cfg.renderDistance
    ) {
      return key;
    }
  }
  return 'custom';
}

export function normalizeGraphicsSettings(
  raw?: Partial<GraphicsSettings> | null,
  isSoftwareGl = false
): GraphicsSettings {
  const fallback = isSoftwareGl ? GRAPHICS_PRESETS.low : GRAPHICS_PRESETS.high;
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }
  const pixelRatio = normalizePixelRatioOption(raw.pixelRatio, fallback.pixelRatio);
  const shadows = typeof raw.shadows === 'boolean' ? raw.shadows : fallback.shadows;
  const dynamicLights =
    typeof raw.dynamicLights === 'boolean' ? raw.dynamicLights : fallback.dynamicLights;
  const renderDistance = normalizeRenderDistanceOption(raw.renderDistance, fallback.renderDistance);
  return {
    preset: detectMatchingGraphicsPreset({
      pixelRatio,
      shadows,
      dynamicLights,
      renderDistance,
    }),
    pixelRatio,
    shadows,
    dynamicLights,
    renderDistance,
  };
}

export function loadGraphicsSettings(isSoftwareGl = false): GraphicsSettings {
  try {
    const raw = localStorage.getItem(STORAGE_GRAPHICS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GraphicsSettings>;
      return normalizeGraphicsSettings(parsed, isSoftwareGl);
    }
  } catch {
    // Ignore invalid JSON
  }
  return { ...(isSoftwareGl ? GRAPHICS_PRESETS.low : GRAPHICS_PRESETS.high) };
}

export function saveGraphicsSettings(graphics: GraphicsSettings): void {
  try {
    const normalized = normalizeGraphicsSettings(graphics, false);
    localStorage.setItem(STORAGE_GRAPHICS_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage errors
  }
}

export function loadAllGameSettings(isSoftwareGl = false): GameSettings {
  return {
    ...loadControlSettings(),
    ...loadAudioSettings(),
    keyBindings: loadKeyBindings(),
    graphics: loadGraphicsSettings(isSoftwareGl),
  };
}