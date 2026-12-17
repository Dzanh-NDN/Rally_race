import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdminState,
  AppState,
  CarTuningConfig,
  ControlMode,
  DEFAULT_RACE_LAPS,
  DriftNotice,
  GameSettings,
  GraphicsSettings,
  KeyBindings,
  LeaderboardEntry,
  MapId,
  PlayerRole,
  RACE_CHECKPOINT_COUNT,
  RoomInfo,
  SpectateTarget,
  SpectatorHudState,
  TelemetryData,
  ToastItem,
  ToastType,
  TransmissionMode,
} from './types/game.types';
import {
  createRandomCarTuning,
  DEFAULT_SETTINGS,
  DEFAULT_TUNING,
  loadAllGameSettings,
  loadGarageConfig,
  normalizeGraphicsSettings,
  resetKeyBindings,
  saveGarageConfig,
  saveGraphicsSettings,
  saveKeyBindings,
} from './services/storageService';
import {
  GameEngine,
  RaceCountdownBannerData,
  RaceEndedSummaryData,
  ScreenPhase,
} from './engine/GameEngine';
import { MainMenu } from './components/menu/MainMenu';
import { LobbyModal } from './components/lobby/LobbyModal';
import { GarageModal } from './components/modals/GarageModal';
import { SettingsModal, SettingsTab } from './components/modals/SettingsModal';
import { AdminModal } from './components/modals/AdminModal';
import { GameHUD } from './components/hud/GameHUD';
import { GraphicsQuickMenu } from './components/hud/GraphicsQuickMenu';
import { Leaderboard } from './components/hud/Leaderboard';
import { RaceResultModal } from './components/hud/RaceResultModal';
import { SpectateBar } from './components/hud/SpectateBar';
import { RotateDeviceOverlay } from './components/hud/RotateDeviceOverlay';
import { useMobileViewport } from './utils/mobileViewport';
import { Settings } from 'lucide-react';
import './styles/race-laps.css';

const INITIAL_TELEMETRY: TelemetryData = {
  speedKmh: 0,
  surfaceText: 'Đất phẳng',
  surfaceWarn: false,
  gear: 1,
  gearLabel: '1',
  rpmInt: 1000,
  steerNorm: 0,
  camMode: 0,
  camName: 'Đuôi xe',
  isPointerLocked: false,
  isDrifting: false,
  isInTheZone: false,
  driftScore: 0,
  driftRings: 0,
  headlightsOn: true,
  hornActive: false,
  currentLap: 1,
  totalLaps: DEFAULT_RACE_LAPS,
  currentCheckpoint: 0,
  totalCheckpoints: RACE_CHECKPOINT_COUNT,
  currentLapTimeMs: 0,
  bestLapMs: null,
};

const INITIAL_ADMIN: AdminState = {
  isUnlocked: false,
  speedMultiplier: 1,
  noclip: false,
  lowGravity: false,
  autopilot: false,
  steerMultiplier: 1,
};

const INITIAL_SPECTATOR_HUD: SpectatorHudState = {
  isSpectating: false,
  isSpectatorRole: false,
  viewMode: 'follow',
  flySpeed: 32,
  fov: 68,
  wheelTarget: 'speed',
  isPointerLocked: false,
  raceElapsedMs: 0,
};

function mapPhaseToAppState(phase: ScreenPhase): AppState {
  if (phase === 'menu') return 'MENU';
  if (phase === 'lobby') return 'LOBBY';
  return 'PLAYING';
}

export function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const toastTimersRef = useRef<number[]>([]);
  const driftNoticeTimerRef = useRef<number | null>(null);
  const hasTriedAutoFullscreenRef = useRef(false);

  const { isMobile, isPortrait, isFullscreen, enterFullscreen, toggleFullscreen } =
    useMobileViewport();

  const [appState, setAppState] = useState<AppState>('MENU');
  const [isCountingDown, setIsCountingDown] = useState(false);
  const [roomInfo, setRoomInfo] = useState<RoomInfo | null>(null);
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [countdown, setCountdown] = useState<number | 'GO' | null>(null);
  const [garageOpen, setGarageOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('general');
  const [tuning, setTuning] = useState<CarTuningConfig>(() => loadGarageConfig() || DEFAULT_TUNING);
  const [settings, setSettings] = useState<GameSettings>(
    () => loadAllGameSettings() || DEFAULT_SETTINGS
  );
  const [telemetry, setTelemetry] = useState<TelemetryData>(INITIAL_TELEMETRY);
  const [driftNotice, setDriftNotice] = useState<DriftNotice | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [adminState, setAdminState] = useState<AdminState>(INITIAL_ADMIN);
  const [adminPanelOpen, setAdminPanelOpen] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardCollapsed, setLeaderboardCollapsed] = useState(false);
  const [spectateTargets, setSpectateTargets] = useState<SpectateTarget[]>([]);
  const [activeSpectateId, setActiveSpectateId] = useState<string | null>(null);
  const [spectatorHud, setSpectatorHud] = useState<SpectatorHudState>(INITIAL_SPECTATOR_HUD);
  const [myRaceFinished, setMyRaceFinished] = useState(false);
  const [raceEnded, setRaceEnded] = useState(false);
  const [raceEndCountdown, setRaceEndCountdown] = useState<RaceCountdownBannerData | null>(null);
  const [raceResultData, setRaceResultData] = useState<RaceEndedSummaryData | null>(null);

  const pushToast = useCallback((message: string, type: ToastType = 'join') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { id, message, type }]);
    const timer = window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3500);
    toastTimersRef.current.push(timer);
  }, []);

  const clearToasts = useCallback(() => {
    toastTimersRef.current.forEach((t) => window.clearTimeout(t));
    toastTimersRef.current = [];
    setToasts([]);
  }, []);

  const showDriftNotice = useCallback((notice: Omit<DriftNotice, 'id'>) => {
    if (driftNoticeTimerRef.current !== null) {
      window.clearTimeout(driftNoticeTimerRef.current);
      driftNoticeTimerRef.current = null;
    }
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setDriftNotice({ id, ...notice });
    driftNoticeTimerRef.current = window.setTimeout(() => {
      setDriftNotice((prev) => (prev?.id === id ? null : prev));
      driftNoticeTimerRef.current = null;
    }, 1700);
  }, []);

  const clearDriftNotice = useCallback(() => {
    if (driftNoticeTimerRef.current !== null) {
      window.clearTimeout(driftNoticeTimerRef.current);
      driftNoticeTimerRef.current = null;
    }
    setDriftNotice(null);
  }, []);

  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const engine = new GameEngine(mountEl, {
      onTelemetry: (data) => setTelemetry(data),
      onPhaseChange: (nextPhase) => {
        setAppState(mapPhaseToAppState(nextPhase));
        setIsCountingDown(nextPhase === 'countdown');
        if (nextPhase === 'menu' || nextPhase === 'lobby' || nextPhase === 'countdown') {
          setMyRaceFinished(false);
          setRaceEnded(false);
          setRaceEndCountdown(null);
          setRaceResultData(null);
          setSpectateTargets([]);
          setActiveSpectateId(null);
          clearDriftNotice();
        }
      },
      onRoomInfoChange: (info) => setRoomInfo(info),
      onJoinError: (msg) => setJoinError(msg),
      onJoinLoadingChange: (loading) => setJoinLoading(loading),
      onToast: (msg, type) => pushToast(msg, type),
      onClearToasts: () => clearToasts(),
      onCountdownTick: (val) => setCountdown(val),
      onGarageOpenChange: (open) => setGarageOpen(open),
      onSettingsOpenChange: (open) => setSettingsOpen(open),
      onSettingsValuesChange: (next) => setSettings(next),
      onAdminAuthChange: (unlocked) => {
        // Xác thực thành công qua window.unlockAdmin(...) -> mở luôn Admin Panel
        if (unlocked) {
          setAdminState((prev) => ({ ...prev, isUnlocked: true }));
          setAdminPanelOpen(true);
        }
      },
      onAdminStateChange: (partial) => {
        setAdminState((prev) => ({ ...prev, ...partial }));
      },
      onLeaderboardChange: (entries) => setLeaderboard(entries),
      onSpectateTargetsChange: (targets, activeId) => {
        setSpectateTargets(targets);
        setActiveSpectateId(activeId);
      },
      onSpectatorHudChange: (nextHud) => setSpectatorHud(nextHud),
      onToggleLeaderboard: () => setLeaderboardCollapsed((c) => !c),
      onDriftNotice: (notice) => showDriftNotice(notice),
      onRaceFinished: () => setMyRaceFinished(true),
      onRaceCountdownEnd: (data) => setRaceEndCountdown(data),
      onRaceEnded: (summary) => {
        setRaceResultData(summary);
        setRaceEnded(true);
        setRaceEndCountdown(null);
        setLeaderboardCollapsed(false);
        clearDriftNotice();
      },
    });

    engineRef.current = engine;
    engine.setMobileMode(isMobile);
    setTuning(engine.getTuning());

    return () => {
      clearToasts();
      clearDriftNotice();
      engine.dispose();
      engineRef.current = null;
    };
  }, [clearDriftNotice, clearToasts, pushToast, showDriftNotice]);

  useEffect(() => {
    engineRef.current?.setMobileMode(isMobile);
  }, [isMobile]);

  const handleJoinSubmit = (payload: {
    action: 'join' | 'create';
    name: string;
    roomId: string;
    mode: 'FREE_ROAM' | 'RACE';
    mapId?: MapId;
    totalLaps?: number;
    role?: PlayerRole;
  }) => {
    setJoinError('');
    engineRef.current?.joinOrCreateRoom(payload);
  };

  const handleOpenSettings = (tab: SettingsTab = 'general') => {
    setSettingsInitialTab(tab);
    if (engineRef.current) {
      engineRef.current.setSettingsOpen(true);
    } else {
      setSettingsOpen(true);
    }
  };

  const handleCloseSettings = () => {
    setSettingsInitialTab('general');
    if (engineRef.current) {
      engineRef.current.setSettingsOpen(false);
    } else {
      setSettingsOpen(false);
    }
  };

  const handleChangeKeyBindings = (bindings: KeyBindings) => {
    if (engineRef.current) {
      engineRef.current.setKeyBindings(bindings);
    } else {
      saveKeyBindings(bindings);
      setSettings((prev) => ({ ...prev, keyBindings: bindings }));
    }
  };

  const handleResetKeyBindings = () => {
    if (engineRef.current) {
      engineRef.current.resetKeyBindings();
    } else {
      const defaults = resetKeyBindings();
      setSettings((prev) => ({ ...prev, keyBindings: defaults }));
    }
  };

  const handleChangeGraphics = (partial: Partial<GraphicsSettings>) => {
    if (engineRef.current) {
      const next = engineRef.current.setGraphicsSettings(partial);
      setSettings((prev) => ({ ...prev, graphics: next }));
    } else {
      setSettings((prev) => {
        const nextGfx = normalizeGraphicsSettings({ ...prev.graphics, ...partial }, false);
        saveGraphicsSettings(nextGfx);
        return { ...prev, graphics: nextGfx };
      });
    }
  };

  const handleOpenGarage = () => {
    if (engineRef.current) {
      engineRef.current.setGarageOpen(true);
    } else {
      setGarageOpen(true);
    }
  };

  const handleCloseGarage = () => {
    if (engineRef.current) {
      engineRef.current.setGarageOpen(false);
    } else {
      setGarageOpen(false);
    }
  };

  const handleUpdateTuning = (partial: Partial<CarTuningConfig>) => {
    if (engineRef.current) {
      setTuning(engineRef.current.updateTuning(partial));
    } else {
      setTuning((prev) => {
        const next = { ...prev, ...partial };
        saveGarageConfig(next);
        return next;
      });
    }
  };

  const handleRandomizeTuning = () => {
    const randomized = createRandomCarTuning(tuning);
    if (engineRef.current) {
      setTuning(engineRef.current.updateTuning(randomized));
    } else {
      saveGarageConfig(randomized);
      setTuning(randomized);
    }
  };

  const handleResetTuning = () => {
    if (engineRef.current) {
      setTuning(engineRef.current.resetTuning(DEFAULT_TUNING));
    } else {
      saveGarageConfig(DEFAULT_TUNING);
      setTuning({ ...DEFAULT_TUNING });
    }
  };

  const handleUpdateAdmin = (partial: Partial<AdminState>) => {
    setAdminState((prev) => ({ ...prev, ...partial }));
    engineRef.current?.updateAdminState(partial);
  };

  // Ctrl + Shift + L (không phân biệt hoa thường): chỉ hoạt động khi đang ở trong game
  // VÀ đã xác thực Admin trước đó qua window.unlockAdmin('<mật khẩu>'). Chưa xác thực -> phím tắt không làm gì.
  useEffect(() => {
    if (!adminState.isUnlocked) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
      if (e.code !== 'KeyL' && e.key.toLowerCase() !== 'l') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || appState === 'MENU') return;
      setAdminPanelOpen((open) => !open);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [appState, adminState.isUnlocked]);

  useEffect(() => {
    engineRef.current?.setAdminPanelOpen(adminPanelOpen);
  }, [adminPanelOpen]);

  useEffect(() => {
    if (appState === 'MENU') {
      setAdminPanelOpen(false);
    }
  }, [appState]);

  const isInGameOrLobby = appState !== 'MENU';
  const showHUD = appState === 'LOBBY' || appState === 'PLAYING';
  const isPlayingActive = appState === 'PLAYING' && !isCountingDown;
  const isRaceMode = roomInfo?.mode === 'RACE';
  const isSpectatorRole = spectatorHud.isSpectatorRole || roomInfo?.myRole === 'spectator';
  const isSpectatingAny =
    isSpectatorRole ||
    spectatorHud.isSpectating ||
    (isRaceMode && (activeSpectateId !== null || myRaceFinished || raceEnded));

  const showLeaderboard =
    (!isMobile || isSpectatingAny || raceEnded) &&
    (isPlayingActive || (appState === 'PLAYING' && isSpectatorRole)) &&
    !garageOpen &&
    !raceEnded &&
    ((isRaceMode && leaderboard.length > 0) ||
      (isSpectatorRole && leaderboard.length > 0) ||
      leaderboard.length > 1);

  const showSpectateBar =
    (isPlayingActive || (appState === 'PLAYING' && isSpectatorRole)) &&
    !garageOpen &&
    !raceEnded &&
    (isSpectatorRole || (isRaceMode && myRaceFinished));

  const handleFirstGameTouchCapture = () => {
    if (!isMobile || appState === 'MENU') return;
    engineRef.current?.unlockSound();
    if (!hasTriedAutoFullscreenRef.current && !isFullscreen) {
      hasTriedAutoFullscreenRef.current = true;
      void enterFullscreen();
    }
  };

  return (
    <div
      className="rally-viewport-root"
      onTouchStartCapture={handleFirstGameTouchCapture}
    >
      <div ref={canvasMountRef} className="rally-canvas-mount" />

      {appState === 'MENU' && !garageOpen && !settingsOpen && (
        <div className="top-actions" onMouseDown={(e) => e.stopPropagation()}>
          {!isMobile && (
            <GraphicsQuickMenu
              graphics={settings.graphics}
              onChangeGraphics={handleChangeGraphics}
              onOpenFullGraphics={() => handleOpenSettings('graphics')}
            />
          )}
          <button
            type="button"
            className="hud-action-btn"
            onClick={() => handleOpenSettings('general')}
          >
            <Settings size={14} />
            <span>Cài đặt</span>
          </button>
        </div>
      )}

      <MainMenu
        isOpen={appState === 'MENU'}
        isMobile={isMobile}
        isFullscreen={isFullscreen}
        isLoading={joinLoading}
        errorMessage={joinError}
        onSubmit={handleJoinSubmit}
        onOpenGarage={handleOpenGarage}
        onOpenSettings={() => handleOpenSettings('general')}
        onToggleFullscreen={() => {
          void toggleFullscreen();
        }}
        carPrimaryColor={tuning.primaryColor}
        carSecondaryColor={tuning.secondaryColor}
      />

      <LobbyModal
        isOpen={appState === 'LOBBY'}
        roomInfo={roomInfo}
        onStartRace={() => engineRef.current?.startRace()}
        onOpenGarage={handleOpenGarage}
        onSwitchRole={(targetRole) => engineRef.current?.switchRole(targetRole)}
        onLeaveRoom={() => engineRef.current?.leaveRoom()}
      />

      {countdown !== null && (
        <div className="countdown-overlay" aria-live="assertive">
          <div className={`countdown-text ${countdown === 'GO' ? 'go' : ''}`}>
            {countdown === 'GO' ? 'XUẤT PHÁT!' : countdown}
          </div>
        </div>
      )}

      {isPlayingActive && raceEndCountdown && !raceEnded && (
        <div
          className={`race-end-banner ${raceEndCountdown.remainingSec <= 5 ? 'urgent' : ''}`}
          role="status"
          aria-live="polite"
        >
          <div className="race-end-banner-info">
            <span className="race-end-banner-title">
              🏁 {raceEndCountdown.finisherName} đã cán vạch đích!
            </span>
            <span className="race-end-banner-sub">
              {myRaceFinished
                ? 'Đang chờ các tay đua còn lại hoàn thành'
                : 'Hãy cán vạch đích trước khi hết giờ!'}
            </span>
          </div>
          <div className="race-end-timer tabular-nums">{raceEndCountdown.remainingSec}s</div>
        </div>
      )}

      {isInGameOrLobby && toasts.length > 0 && (
        <div className="toast-container" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item toast-${t.type}`}>
              {t.message}
            </div>
          ))}
        </div>
      )}

      <GameHUD
        visible={showHUD}
        isMobile={isMobile}
        isGarageOpen={garageOpen}
        isLobbyOpen={appState === 'LOBBY'}
        isSpectating={isSpectatingAny}
        telemetry={telemetry}
        spectatorHud={spectatorHud}
        driftNotice={driftNotice}
        controlMode={settings.controlMode}
        transmissionMode={settings.transmissionMode}
        steerSensitivity={settings.steerSensitivity}
        keyBindings={settings.keyBindings}
        graphics={settings.graphics}
        roomInfo={roomInfo}
        onOpenSettings={() => handleOpenSettings('general')}
        onOpenGraphicsSettings={() => handleOpenSettings('graphics')}
        onChangeGraphics={handleChangeGraphics}
        onLeaveRoom={() => engineRef.current?.leaveRoom()}
        onCycleCamera={() => engineRef.current?.cycleCamera()}
        onToggleHeadlights={() => engineRef.current?.toggleHeadlights()}
        onHornChange={(active) => engineRef.current?.setHornActive(active)}
        onShiftUp={() => engineRef.current?.shiftUp()}
        onShiftDown={() => engineRef.current?.shiftDown()}
        onSteerLeftChange={(active) => engineRef.current?.setTouchSteerLeft(active)}
        onSteerRightChange={(active) => engineRef.current?.setTouchSteerRight(active)}
        onWheelSteer={(active, norm) => engineRef.current?.setTouchWheelSteer(active, norm)}
        onThrottleChange={(active) => engineRef.current?.setTouchThrottle(active)}
        onBrakeChange={(active) => engineRef.current?.setTouchBrake(active)}
        onHandbrakeChange={(active) => engineRef.current?.setTouchHandbrake(active)}
      />

      <Leaderboard
        visible={showLeaderboard}
        collapsed={leaderboardCollapsed}
        shiftedByAdmin={adminState.isUnlocked && adminPanelOpen}
        mode={roomInfo?.mode || 'FREE_ROAM'}
        raceFinished={raceEnded}
        isSpectator={isSpectatorRole}
        entries={leaderboard}
        activeSpectateId={activeSpectateId}
        onToggleCollapse={() => setLeaderboardCollapsed((c) => !c)}
        onSelectSpectate={(playerId) => {
          if (isRaceMode || isSpectatorRole) engineRef.current?.setSpectateTarget(playerId);
        }}
      />

      <SpectateBar
        visible={showSpectateBar}
        isRaceMode={isRaceMode}
        targets={spectateTargets}
        activeTargetId={activeSpectateId}
        raceFinished={myRaceFinished}
        requireFinished={isRaceMode}
        canReturnToCar={!myRaceFinished && !isSpectatorRole}
        camName={telemetry.camName}
        spectatorHud={spectatorHud}
        onCycleCamera={() => engineRef.current?.cycleCamera()}
        onResetOrbit={() => engineRef.current?.resetFollowOrbit()}
        onToggleViewMode={() => engineRef.current?.toggleSpectatorViewMode()}
        onToggleWheelTarget={() => engineRef.current?.toggleSpectatorWheelTarget()}
        onRequestPointerLock={() => engineRef.current?.requestSpectatorPointerLock()}
        onSelectTarget={(playerId) => engineRef.current?.setSpectateTarget(playerId)}
      />

      <RaceResultModal
        isOpen={isPlayingActive && isRaceMode && raceEnded}
        mapId={raceResultData?.mapId || roomInfo?.mapId}
        totalLaps={raceResultData?.totalLaps ?? roomInfo?.totalLaps ?? DEFAULT_RACE_LAPS}
        reason={raceResultData?.reason}
        results={raceResultData?.results || leaderboard}
        isHost={Boolean(roomInfo && roomInfo.myId === roomInfo.hostId)}
        onLeaveToMenu={() => engineRef.current?.leaveRoom()}
        onReturnToLobby={() => engineRef.current?.returnToLobby()}
      />

      <GarageModal
        isOpen={garageOpen && (appState === 'MENU' || (appState === 'LOBBY' && !isSpectatorRole))}
        tuning={tuning}
        onUpdateTuning={handleUpdateTuning}
        onRandomizeTuning={handleRandomizeTuning}
        onResetTuning={handleResetTuning}
        onClose={handleCloseGarage}
      />

      <SettingsModal
        isOpen={settingsOpen}
        isMobile={isMobile}
        isFullscreen={isFullscreen}
        canResetCar={isPlayingActive && !isSpectatingAny && !myRaceFinished && !raceEnded}
        canLeaveRoom={isInGameOrLobby}
        initialTab={settingsInitialTab}
        settings={settings}
        onChangeControlMode={(m: ControlMode) => engineRef.current?.setControlMode(m)}
        onChangeTransmissionMode={(m: TransmissionMode) =>
          engineRef.current?.setTransmissionMode(m)
        }
        onChangeSensitivity={(v: number) => engineRef.current?.setSteerSensitivity(v)}
        onChangeVolume={(v: number) => engineRef.current?.setVolume(v)}
        onToggleMute={() => engineRef.current?.toggleMute()}
        onChangeKeyBindings={handleChangeKeyBindings}
        onResetKeyBindings={handleResetKeyBindings}
        onChangeGraphics={handleChangeGraphics}
        onResetCar={() => engineRef.current?.resetCarOnTrack()}
        onLeaveRoom={() => engineRef.current?.leaveRoom()}
        onToggleFullscreen={
          isMobile
            ? () => {
                void toggleFullscreen();
              }
            : undefined
        }
        onClose={handleCloseSettings}
      />

      <AdminModal
        adminState={adminState}
        panelOpen={adminPanelOpen && isInGameOrLobby}
        onUpdateAdminState={handleUpdateAdmin}
        onTeleportFinish={() => engineRef.current?.teleportToFinish()}
        onBoost={() => engineRef.current?.boostSpeed(80)}
        onClosePanel={() => setAdminPanelOpen(false)}
      />

      <RotateDeviceOverlay
        visible={isMobile && isPortrait}
        onRequestLandscapeFullscreen={() => {
          void enterFullscreen();
        }}
      />
    </div>
  );
}

export default App;