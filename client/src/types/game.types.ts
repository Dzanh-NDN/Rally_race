export type AppState = 'MENU' | 'LOBBY' | 'PLAYING';
export type ControlMode = 'mouse' | 'keyboard';
export type TransmissionMode = 'auto' | 'manual';
export type RoomMode = 'FREE_ROAM' | 'RACE';
export type RoomStatus = 'FREE_ROAM' | 'WAITING' | 'RACING' | 'FINISHED';
export type LobbyRoomStatus = 'WAITING' | 'RACING';
export type CameraMode = 0 | 1 | 2 | 3;
export type PlayerRole = 'racer' | 'spectator';
export type SpectatorViewMode = 'follow' | 'free';
export type SpectatorWheelTarget = 'speed' | 'fov';
export type RoomAction = 'join' | 'create';
export type ToastType = 'join' | 'leave' | 'host';
export type RaceEndReason = 'timeout' | 'all_finished';
export type MapId =
  | 'mountain'
  | 'circuit'
  | 'drag'
  | 'mulsanne'
  | 'night_city'
  | 'endless_highway';

export const MAX_RACERS_PER_ROOM = 5;
export const MAX_SPECTATORS_PER_ROOM = 5;
export const MIN_RACE_LAPS = 1;
export const MAX_RACE_LAPS = 20;
export const DEFAULT_RACE_LAPS = 3;
export const RACE_CHECKPOINT_COUNT = 4;
export const RACE_FINISH_COUNTDOWN_SECONDS = 30;

export function clampRaceLaps(raw: unknown, fallback = DEFAULT_RACE_LAPS): number {
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(MAX_RACE_LAPS, Math.max(MIN_RACE_LAPS, num));
}

export type TrafficNpcTuple = [
  number,
  number,
  number,
  number,
  number,
  0 | 1,
  -1 | 0 | 1,
];

export interface MapDefinition {
  id: MapId;
  name: string;
  shortDesc: string;
  tag: string;
}

export const MAP_CATALOG: MapDefinition[] = [
  {
    id: 'mountain',
    name: 'Đường Đèo Núi',
    shortDesc: 'Đèo đất dốc quanh co, đoạn gồ ghề, biển báo cua & rừng thông.',
    tag: 'Rally Đèo',
  },
  {
    id: 'circuit',
    name: 'Trường Đua Phẳng',
    shortDesc: 'Đường nhựa bám cao khép kín, dải lề đỏ-trắng & khán đài.',
    tag: 'Circuit GP',
  },
  {
    id: 'drag',
    name: 'Đường Đua Thẳng',
    shortDesc: 'Đường thẳng 3000m, 5 xe xếp ngang, cột mốc 500m & giảm tốc.',
    tag: '3000m Drag',
  },
  {
    id: 'mulsanne',
    name: 'Đường Đua Mulsanne',
    shortDesc: 'Đoạn thẳng tốc độ ~2750m xen kẽ 2 khúc cua Chicane gắt & bảng phanh.',
    tag: 'Le Mans 2.75km',
  },
  {
    id: 'night_city',
    name: 'Đêm Thành Phố',
    shortDesc: 'Đường phố đêm thẳng tắp, ngã tư 90° chốt rào sáng đèn & cao ốc.',
    tag: 'Night City',
  },
  {
    id: 'endless_highway',
    name: 'Cao Tốc Vô Tận',
    shortDesc: 'Cao tốc 5 làn bất tận, xe NPC chuyển làn bật xi-nhan & thưởng lạng lách.',
    tag: '5-Lane Traffic',
  },
];

export const MAP_LABELS: Record<string, string> = {
  mountain: 'Đường Đèo Núi',
  mountain_pass: 'Đường Đèo Núi',
  circuit: 'Trường Đua Phẳng',
  drag: 'Đường Đua Thẳng 3000m',
  mulsanne: 'Đường Đua Mulsanne',
  night_city: 'Đêm Thành Phố',
  endless_highway: 'Cao Tốc Vô Tận',
};

export function normalizeMapId(raw?: string | null): MapId {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'circuit') return 'circuit';
  if (val === 'drag') return 'drag';
  if (val === 'mulsanne') return 'mulsanne';
  if (val === 'night_city' || val === 'nightcity') return 'night_city';
  if (val === 'endless_highway' || val === 'endlesshighway') return 'endless_highway';
  return 'mountain';
}

export function getMapLabel(mapId?: string | null): string {
  const normalized = normalizeMapId(mapId);
  return MAP_LABELS[normalized] || 'Đường Đèo Núi';
}

export type KeyAction =
  | 'throttle'
  | 'brake'
  | 'steerLeft'
  | 'steerRight'
  | 'shiftUp'
  | 'shiftDown'
  | 'handbrake'
  | 'camera'
  | 'resetCar'
  | 'toggleHeadlights'
  | 'horn';

export type KeyBindings = Record<KeyAction, string>;

export type ExhaustType = 'stock' | 'dual_titanium' | 'jdm_blast' | 'side_exit';
export type FrontBumperType = 'stock' | 'splitter_canards' | 'rally_guard';
export type HoodStyleType = 'stock' | 'turbo_scoop' | 'exposed_engine';
export type RimStyleType = 'sport_5spoke' | 'rally_turbofan' | 'deep_dish';

export interface CarTuningConfig {
  primaryColor: string;
  secondaryColor: string;
  hoodLength: number;
  noseSlope: number;
  rearLength: number;
  roofSlope: number;
  bodyWidth: number;
  fenderFlare: number;
  rideHeight: number;
  wheelSize: number;
  wheelOffset: number;
  wheelCamber: number;
  spoilerSize: number;
  wingAngle: number;
  exhaustType: ExhaustType;
  frontBumper: FrontBumperType;
  hoodStyle: HoodStyleType;
  fenderFlares: boolean;
  rimStyle: RimStyleType;
  enginePower: number;
  tireGrip: number;
  suspensionStiffness: number;
  gearRatio: number;
  fogLights: boolean;
  /** Legacy aliases kept optional for backward compatibility */
  color?: string;
  rearWing?: boolean;
}

export type GraphicsPreset = 'low' | 'medium' | 'high' | 'custom';
export type PixelRatioOption = 0.75 | 1 | 'native';
export type RenderDistanceOption = 250 | 500 | 1000;

export interface GraphicsSettings {
  preset: GraphicsPreset;
  pixelRatio: PixelRatioOption;
  shadows: boolean;
  dynamicLights: boolean;
  renderDistance: RenderDistanceOption;
}

export interface GameSettings {
  controlMode: ControlMode;
  transmissionMode: TransmissionMode;
  steerSensitivity: number;
  volume: number;
  muted: boolean;
  keyBindings: KeyBindings;
  graphics: GraphicsSettings;
}

export interface PlayerState {
  id: string;
  name: string;
  roomId: string;
  slot: number | null;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  gear: number;
  speed: number;
  steer?: number;
  progress?: number;
  currentLap?: number;
  completedLaps?: number;
  currentCheckpoint?: number;
  distToNextCheckpoint?: number;
  bestLapMs?: number | null;
  lapTimesMs?: number[];
  finished?: boolean;
  finishTimeMs?: number | null;
  finishOrder?: number | null;
  driftScore?: number;
  driftRings?: number;
  headlightsOn?: boolean;
  role?: PlayerRole;
  carConfig: Partial<CarTuningConfig>;
}

/**
 * Gói tin nén Client -> Server:
 * [x, y, z, qx, qy, qz, qw, gear, speed, steer, progress, driftScore, driftRings, currentLap, currentCheckpoint, distToNextCheckpoint, bestLapMs]
 */
export type CompactPlayerMoveTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

/**
 * Gói tin nén Server -> Client:
 * [id, x, y, z, qx, qy, qz, qw, gear, speed, steer, progress, driftScore, driftRings, currentLap, currentCheckpoint, distToNextCheckpoint, bestLapMs]
 */
export type CompactPlayerMovedTuple = [
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface RoomInfo {
  roomId: string;
  mode: RoomMode;
  mapId: MapId;
  totalLaps: number;
  status: RoomStatus;
  hostId: string;
  myId: string;
  myRole?: PlayerRole;
  racerCount?: number;
  spectatorCount?: number;
  maxRacers?: number;
  maxSpectators?: number;
  raceStartAtMs?: number | null;
  raceEndDeadlineMs?: number | null;
  firstFinisherId?: string | null;
  firstFinisherName?: string | null;
  serverNowMs?: number;
  players: Record<string, PlayerState>;
}

export interface LobbyRoomSummary {
  roomId: string;
  hostName: string;
  mode: RoomMode;
  mapId: MapId;
  totalLaps: number;
  playerCount: number;
  maxPlayers: number;
  racerCount: number;
  spectatorCount: number;
  maxRacers: number;
  maxSpectators: number;
  status: LobbyRoomStatus;
}

export interface TelemetryData {
  speedKmh: number;
  surfaceText: string;
  surfaceWarn: boolean;
  gear: number;
  gearLabel: string;
  rpmInt: number;
  steerNorm: number;
  camMode: CameraMode;
  camName: string;
  isPointerLocked: boolean;
  isDrifting: boolean;
  isInTheZone: boolean;
  driftScore: number;
  driftRings: number;
  headlightsOn: boolean;
  hornActive: boolean;
  currentLap: number;
  totalLaps: number;
  currentCheckpoint: number;
  totalCheckpoints: number;
  currentLapTimeMs: number;
  bestLapMs: number | null;
}

export interface DriftNotice {
  id: string;
  text: string;
  type: 'bonus' | 'hint';
}

export interface AdminState {
  isUnlocked: boolean;
  speedMultiplier: number;
  noclip: boolean;
  lowGravity: boolean;
  /** Bot tự động lái (Autopilot). */
  autopilot: boolean;
  /** Hệ số nhân góc đánh lái tối đa, 1.0 - 2.5. */
  steerMultiplier: number;
}

export interface AdminVerifyResult {
  success: boolean;
  error?: string;
}

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  isMe: boolean;
  speedKmh: number;
  progress: number;
  currentLap?: number;
  completedLaps?: number;
  totalLaps?: number;
  currentCheckpoint?: number;
  totalCheckpoints?: number;
  distToNextCheckpoint?: number;
  bestLapMs?: number | null;
  lapTimesMs?: number[];
  isFastestLap?: boolean;
  fiaPoints?: number;
  fastestLapBonus?: number;
  finished: boolean;
  finishTimeMs?: number | null;
  statusText?: string | null;
  driftScore?: number;
  driftRings?: number;
  timeScore?: number;
  totalScore?: number;
  rank: number;
}

export interface SpectateTarget {
  id: string;
  name: string;
  color: string;
  speedKmh: number;
  rank?: number;
}

export interface SpectatorHudState {
  isSpectatorRole: boolean;
  isSpectating: boolean;
  viewMode: SpectatorViewMode;
  flySpeed: number;
  fov: number;
  wheelTarget: SpectatorWheelTarget;
  isPointerLocked: boolean;
  raceElapsedMs: number;
}

export interface RaceCountdownEndPayload {
  roomId: string;
  finisherId: string;
  finisherName: string;
  countdownSec: number;
  endTimeMs: number;
}

export interface RaceEndedResultItem {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  speedKmh: number;
  progress: number;
  completedLaps: number;
  totalLaps: number;
  bestLapMs: number | null;
  lapTimesMs: number[];
  isFastestLap: boolean;
  fiaPoints: number;
  fastestLapBonus: number;
  finished: boolean;
  finishTimeMs: number | null;
  statusText: string | null;
  driftScore: number;
  driftRings: number;
  timeScore: number;
  totalScore: number;
  rank: number;
}

export interface RaceEndedPayload {
  roomId: string;
  mapId?: MapId;
  totalLaps?: number;
  fastestLapPlayerId?: string | null;
  fastestLapMs?: number | null;
  reason: RaceEndReason;
  results: RaceEndedResultItem[];
}

export interface JoinRoomPayload {
  action: RoomAction;
  name: string;
  roomId: string;
  mode: RoomMode;
  mapId?: MapId;
  totalLaps?: number;
  role?: PlayerRole;
  carConfig: CarTuningConfig;
}

declare global {
  interface Window {
    adminState?: AdminState;
    unlockAdmin?: (password: string) => string | boolean;
  }
}