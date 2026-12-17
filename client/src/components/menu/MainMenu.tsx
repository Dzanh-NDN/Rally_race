import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crown,
  Eye,
  Flag,
  Gauge,
  KeyRound,
  MapPin,
  Maximize2,
  Minimize2,
  Moon,
  Mountain,
  Navigation,
  RefreshCw,
  Settings,
  Users,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  clampRaceLaps,
  DEFAULT_RACE_LAPS,
  LobbyRoomSummary,
  MAP_CATALOG,
  MAX_RACE_LAPS,
  MAX_RACERS_PER_ROOM,
  MAX_SPECTATORS_PER_ROOM,
  MIN_RACE_LAPS,
  MapId,
  PlayerRole,
  RoomAction,
  RoomMode,
  getMapLabel,
} from '../../types/game.types';
import { requestLobbyRooms, subscribeLobbyRooms } from '../../services/socketService';
import { loadPlayerName, savePlayerName } from '../../services/storageService';

const MAX_NAME_LENGTH = 15;
const APP_VERSION_LABEL = 'v2.5 - Night City & Headlights';

function sanitizePlayerName(rawName: string): string {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  if (cleaned.length > 0) return cleaned;
  return `Racer_${Math.floor(1000 + Math.random() * 9000)}`;
}

function sanitizeRoomId(rawRoom: string): string {
  return String(rawRoom || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
}

function renderMapIcon(mapId: MapId) {
  if (mapId === 'circuit') return <Flag size={14} />;
  if (mapId === 'drag') return <Gauge size={14} />;
  if (mapId === 'mulsanne') return <Zap size={14} />;
  if (mapId === 'night_city') return <Moon size={14} />;
  if (mapId === 'endless_highway') return <Navigation size={14} />;
  return <Mountain size={14} />;
}

export interface MainMenuProps {
  isOpen: boolean;
  isMobile?: boolean;
  isFullscreen?: boolean;
  isLoading: boolean;
  errorMessage: string;
  onSubmit: (payload: {
    action: RoomAction;
    name: string;
    roomId: string;
    mode: RoomMode;
    mapId?: MapId;
    totalLaps?: number;
    role?: PlayerRole;
  }) => void;
  onOpenGarage: () => void;
  onOpenSettings: () => void;
  onToggleFullscreen?: () => void;
  carPrimaryColor?: string;
  carSecondaryColor?: string;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  isOpen,
  isMobile = false,
  isFullscreen = false,
  isLoading,
  errorMessage,
  onSubmit,
  onOpenGarage,
  onOpenSettings,
  onToggleFullscreen,
  carPrimaryColor = '#d62828',
  carSecondaryColor = '#1e2228',
}) => {
  const [playerName, setPlayerName] = useState<string>(() => loadPlayerName());
  const [createRoomId, setCreateRoomId] = useState<string>('');
  const [quickRoomCode, setQuickRoomCode] = useState<string>('');
  const [actionType, setActionType] = useState<RoomAction>('join');
  const [selectedMode, setSelectedMode] = useState<RoomMode>('FREE_ROAM');
  const [selectedMapId, setSelectedMapId] = useState<MapId>('mountain');
  const [totalLapsInput, setTotalLapsInput] = useState<string>(String(DEFAULT_RACE_LAPS));
  const [rooms, setRooms] = useState<LobbyRoomSummary[]>([]);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string>('');

  const nameInputRef = useRef<HTMLInputElement>(null);
  const mapViewportRef = useRef<HTMLDivElement>(null);
  const mapCardRefs = useRef<Partial<Record<MapId, HTMLLabelElement | null>>>({});
  const refreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setLocalError(errorMessage);
  }, [errorMessage]);

  useEffect(() => {
    const unsubscribe = subscribeLobbyRooms((nextRooms) => {
      setRooms(nextRooms);
      setIsRefreshing(false);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    requestLobbyRooms();
    if (isMobile) return;
    const timer = window.setTimeout(() => {
      if (nameInputRef.current && document.activeElement !== nameInputRef.current) {
        nameInputRef.current.focus();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, isMobile]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  const isCreate = actionType === 'create';
  const selectedMapIndex = Math.max(
    0,
    MAP_CATALOG.findIndex((m) => m.id === selectedMapId)
  );

  useEffect(() => {
    if (!isOpen || !isCreate) return;
    const cardEl = mapCardRefs.current[selectedMapId];
    if (cardEl) {
      cardEl.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [isOpen, isCreate, selectedMapId]);

  if (!isOpen) return null;

  const displayedError = localError || errorMessage;

  const handleStepMap = (delta: -1 | 1) => {
    const len = MAP_CATALOG.length;
    const nextIdx = (selectedMapIndex + delta + len) % len;
    setSelectedMapId(MAP_CATALOG[nextIdx].id);
  };

  const preparePlayerName = (): string => {
    const finalName = sanitizePlayerName(playerName);
    setPlayerName(finalName);
    savePlayerName(finalName);
    return finalName;
  };

  const handleActionChange = (nextAction: RoomAction) => {
    setActionType(nextAction);
    setLocalError('');
    if (nextAction === 'join') {
      requestLobbyRooms();
    }
  };

  const handleRefreshRooms = () => {
    setIsRefreshing(true);
    requestLobbyRooms();
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = window.setTimeout(() => {
      setIsRefreshing(false);
      refreshTimerRef.current = null;
    }, 600);
  };

  const handleJoinListedRoom = (room: LobbyRoomSummary) => {
    const racerCount = room.racerCount ?? room.playerCount;
    const maxRacers = room.maxRacers ?? room.maxPlayers ?? MAX_RACERS_PER_ROOM;
    const spectatorCount = room.spectatorCount ?? 0;
    const maxSpectators = room.maxSpectators ?? MAX_SPECTATORS_PER_ROOM;
    const isRacing = room.status === 'RACING';
    const canJoinRacer = !isRacing && racerCount < maxRacers;
    const canJoinSpectator = spectatorCount < maxSpectators;
    if ((!canJoinRacer && !canJoinSpectator) || isLoading) return;

    setLocalError('');
    const finalName = preparePlayerName();
    const preferredRole: PlayerRole = isRacing || !canJoinRacer ? 'spectator' : 'racer';

    onSubmit({
      action: 'join',
      name: finalName,
      roomId: room.roomId,
      mode: room.mode,
      mapId: room.mapId,
      role: preferredRole,
    });
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    const finalName = preparePlayerName();
    const finalRoom = sanitizeRoomId(createRoomId);
    setCreateRoomId(finalRoom);
    const resolvedLaps = clampRaceLaps(
      totalLapsInput === '' ? DEFAULT_RACE_LAPS : totalLapsInput,
      DEFAULT_RACE_LAPS
    );
    setTotalLapsInput(String(resolvedLaps));

    onSubmit({
      action: 'create',
      name: finalName,
      roomId: finalRoom,
      mode: selectedMode,
      mapId: selectedMapId,
      totalLaps: selectedMode === 'RACE' ? resolvedLaps : undefined,
    });
  };

  const handleQuickJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalCode = sanitizeRoomId(quickRoomCode);
    if (!finalCode) {
      setLocalError('Vui lòng nhập mã phòng để vào nhanh.');
      return;
    }

    setLocalError('');
    setQuickRoomCode(finalCode);
    const finalName = preparePlayerName();

    onSubmit({
      action: 'join',
      name: finalName,
      roomId: finalCode,
      mode: 'FREE_ROAM',
    });
  };

  return (
    <div
      className="menu-overlay"
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Đăng nhập đường đua"
    >
      <div className="menu-panel menu-panel-wide">
        <div className="login-header">
          <div className="login-kicker">
            <span>Multiplayer Rally</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">Tối đa 5 tay đua · 5 khán giả</span>
          </div>
          <h1>ĐÈO NÚI RALLY 3D</h1>
          <p>Tham gia phòng đang hoạt động hoặc tạo phòng mới với chế độ bạn muốn.</p>
        </div>

        <div className="login-field">
          <label htmlFor="login-name">Tên tay đua</label>
          <input
            ref={nameInputRef}
            type="text"
            id="login-name"
            maxLength={MAX_NAME_LENGTH}
            autoComplete="off"
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            placeholder="VD: SpeedRacer (tối đa 15 ký tự)"
          />
          <span className="field-hint">Bỏ trống sẽ tự tạo tên mặc định (Racer_xxxx)</span>
        </div>

        <div className="login-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={!isCreate}
            className={`login-tab ${!isCreate ? 'active' : ''}`}
            onClick={() => handleActionChange('join')}
          >
            PHÒNG ĐANG HOẠT ĐỘNG
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isCreate}
            className={`login-tab ${isCreate ? 'active' : ''}`}
            onClick={() => handleActionChange('create')}
          >
            TẠO PHÒNG MỚI
          </button>
        </div>

        {!isCreate ? (
          <div className="rooms-board">
            <div className="rooms-board-header">
              <div className="rooms-board-title">
                <span>Danh sách phòng đang hoạt động</span>
                <span className="rooms-count-pill tabular-nums">{rooms.length}</span>
              </div>
              <button
                type="button"
                className="rooms-refresh-btn"
                onClick={handleRefreshRooms}
                disabled={isRefreshing}
                title="Làm mới danh sách phòng"
              >
                <RefreshCw size={13} className={isRefreshing ? 'spin' : ''} />
                <span>Làm mới</span>
              </button>
            </div>

            {rooms.length === 0 ? (
              <div className="rooms-empty">
                <p>Chưa có phòng nào đang hoạt động.</p>
                <button
                  type="button"
                  className="rooms-empty-create-btn"
                  onClick={() => handleActionChange('create')}
                >
                  + Tạo phòng đầu tiên
                </button>
              </div>
            ) : (
              <ul className="rooms-list">
                {rooms.map((room) => {
                  const racerCount = room.racerCount ?? room.playerCount;
                  const maxRacers = room.maxRacers ?? room.maxPlayers ?? MAX_RACERS_PER_ROOM;
                  const spectatorCount = room.spectatorCount ?? 0;
                  const maxSpectators = room.maxSpectators ?? MAX_SPECTATORS_PER_ROOM;
                  const isRacing = room.status === 'RACING';
                  const canJoinRacer = !isRacing && racerCount < maxRacers;
                  const canJoinSpectator = spectatorCount < maxSpectators;
                  const canJoin = isRacing ? canJoinSpectator : canJoinRacer || canJoinSpectator;
                  const isDisabled = !canJoin || isLoading;
                  const modeLabel = room.mode === 'RACE' ? 'Đua tranh hạng' : 'Chạy tự do';
                  const statusLabel = isRacing ? 'Đang đua' : 'Đang chờ';
                  const buttonLabel = isRacing
                    ? canJoinSpectator
                      ? 'Xem trực tiếp'
                      : 'Đủ khán giả'
                    : canJoinRacer
                      ? 'Tham gia'
                      : canJoinSpectator
                        ? 'Vào xem'
                        : 'Đã đầy';

                  return (
                    <li key={room.roomId} className="room-card">
                      <div className="room-card-info">
                        <div className="room-card-top">
                          <span className="room-code-badge tabular-nums">{room.roomId}</span>
                          <span className="room-host-name">
                            <Crown size={12} />
                            <span>{room.hostName}</span>
                          </span>
                        </div>
                        <div className="room-card-meta">
                          <span className="room-meta-chip mode">{modeLabel}</span>
                          {room.mode === 'RACE' && (
                            <span className="room-meta-chip tabular-nums">
                              {clampRaceLaps(room.totalLaps, DEFAULT_RACE_LAPS)} vòng
                            </span>
                          )}
                          <span className="room-meta-chip">
                            <MapPin size={11} />
                            <span>{getMapLabel(room.mapId)}</span>
                          </span>
                          <span className="room-meta-chip tabular-nums">
                            <Users size={11} />
                            <span>
                              {racerCount}/{maxRacers} tay đua
                            </span>
                          </span>
                          <span className="room-meta-chip spectator tabular-nums">
                            <Eye size={11} />
                            <span>
                              {spectatorCount}/{maxSpectators} khán giả
                            </span>
                          </span>
                          <span
                            className={`room-status-badge ${isRacing ? 'racing' : 'waiting'}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`room-join-btn ${isRacing && canJoinSpectator ? 'spectate' : ''}`}
                        disabled={isDisabled}
                        onClick={() => handleJoinListedRoom(room)}
                      >
                        {buttonLabel}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
          <form onSubmit={handleCreateSubmit} noValidate>
            <div className="login-field">
              <label htmlFor="login-room">
                Mã phòng tự đặt <span className="opt-tag">(Không bắt buộc)</span>
              </label>
              <input
                type="text"
                id="login-room"
                maxLength={12}
                autoComplete="off"
                value={createRoomId}
                onChange={(e) => setCreateRoomId(e.target.value)}
                placeholder="Để trống để tạo mã ngẫu nhiên (VD: RL-XXXX)"
              />
              <span className="field-hint">
                Chia sẻ mã phòng này cho bạn bè để cùng tham gia.
              </span>
            </div>

            <div className="login-field">
              <div className="map-field-header">
                <label>Chọn bản đồ</label>
                <span className="map-counter-label tabular-nums">
                  {selectedMapIndex + 1} / {MAP_CATALOG.length}
                </span>
              </div>
              <div className="map-carousel">
                <button
                  type="button"
                  className="map-carousel-btn"
                  onClick={() => handleStepMap(-1)}
                  aria-label="Bản đồ trước"
                  title="Bản đồ trước"
                >
                  <ChevronLeft size={16} />
                </button>
                <div
                  ref={mapViewportRef}
                  className="map-carousel-viewport"
                >
                  <div className="map-carousel-track">
                    {MAP_CATALOG.map((mapItem) => {
                      const isActive = selectedMapId === mapItem.id;
                      return (
                        <label
                          key={mapItem.id}
                          ref={(node) => {
                            mapCardRefs.current[mapItem.id] = node;
                          }}
                          className={`map-card ${isActive ? 'active' : ''}`}
                        >
                          <input
                            type="radio"
                            name="roomMap"
                            value={mapItem.id}
                            checked={isActive}
                            onChange={() => setSelectedMapId(mapItem.id)}
                          />
                          <div className="map-card-head">
                            <span className="map-card-icon">{renderMapIcon(mapItem.id)}</span>
                            <span className="map-card-tag">{mapItem.tag}</span>
                          </div>
                          <div className="map-card-title">{mapItem.name}</div>
                          <div className="map-card-desc">{mapItem.shortDesc}</div>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  className="map-carousel-btn"
                  onClick={() => handleStepMap(1)}
                  aria-label="Bản đồ tiếp theo"
                  title="Bản đồ tiếp theo"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <div className="map-carousel-steps" aria-label="Điều hướng nhanh bản đồ">
                {MAP_CATALOG.map((mapItem) => {
                  const isActive = selectedMapId === mapItem.id;
                  return (
                    <button
                      key={mapItem.id}
                      type="button"
                      className={`map-step-bar ${isActive ? 'active' : ''}`}
                      onClick={() => setSelectedMapId(mapItem.id)}
                      aria-label={`Chọn ${mapItem.name}`}
                      title={mapItem.name}
                    />
                  );
                })}
              </div>
            </div>

            <div className="login-field">
              <label>Chọn chế độ chơi</label>
              <div className="mode-grid">
                <label
                  className={`race-mode-card ${selectedMode === 'FREE_ROAM' ? 'active' : ''}`}
                >
                  <input
                    type="radio"
                    name="roomMode"
                    value="FREE_ROAM"
                    checked={selectedMode === 'FREE_ROAM'}
                    onChange={() => setSelectedMode('FREE_ROAM')}
                  />
                  <div className="race-mode-title">Chạy Tự Do</div>
                  <div className="race-mode-desc">
                    Vào thẳng bản đồ đã chọn, chạy tự do, bạn bè vào/ra bất kỳ lúc nào.
                  </div>
                </label>

                <label className={`race-mode-card ${selectedMode === 'RACE' ? 'active' : ''}`}>
                  <input
                    type="radio"
                    name="roomMode"
                    value="RACE"
                    checked={selectedMode === 'RACE'}
                    onChange={() => setSelectedMode('RACE')}
                  />
                  <div className="race-mode-title">Đua Tranh Hạng</div>
                  <div className="race-mode-desc">
                    Vào phòng chờ Lobby, chủ phòng bấm Bắt đầu, xếp vạch xuất phát 3-2-1.
                  </div>
                </label>
              </div>
            </div>

            {selectedMode === 'RACE' && (
              <div className="login-field race-laps-field">
                <div className="race-laps-row">
                  <div>
                    <label htmlFor="race-total-laps">Số vòng đua (Laps)</label>
                    <span className="field-hint">
                      Giới hạn từ {MIN_RACE_LAPS} đến {MAX_RACE_LAPS} vòng (mặc định {DEFAULT_RACE_LAPS}).
                    </span>
                  </div>
                  <input
                    id="race-total-laps"
                    type="number"
                    className="race-laps-input tabular-nums"
                    min={MIN_RACE_LAPS}
                    max={MAX_RACE_LAPS}
                    step={1}
                    value={totalLapsInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '') {
                        setTotalLapsInput('');
                        return;
                      }
                      const parsed = Math.round(Number(val));
                      if (Number.isFinite(parsed)) {
                        setTotalLapsInput(String(clampRaceLaps(parsed, DEFAULT_RACE_LAPS)));
                      }
                    }}
                    onBlur={() => {
                      setTotalLapsInput((prev) =>
                        String(clampRaceLaps(prev === '' ? DEFAULT_RACE_LAPS : prev, DEFAULT_RACE_LAPS))
                      );
                    }}
                  />
                </div>
              </div>
            )}

            <button type="submit" className="login-submit-btn" disabled={isLoading}>
              {isLoading ? 'ĐANG TẠO PHÒNG...' : 'TẠO PHÒNG & VÀO'}
            </button>
          </form>
        )}

        {displayedError && (
          <div className="login-error" role="alert">
            {displayedError}
          </div>
        )}

        <div className="login-footer-actions login-footer-split">
          <div className="login-footer-left-btns">
            <button
              type="button"
              className="login-garage-btn"
              onClick={(e) => {
                e.stopPropagation();
                onOpenGarage();
              }}
            >
              <Wrench size={15} />
              <span>GARAGE</span>
              <span
                className="garage-btn-swatch"
                style={{
                  background: `linear-gradient(135deg, ${carPrimaryColor} 55%, ${carSecondaryColor} 55%)`,
                }}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              className="login-settings-btn compact"
              onClick={(e) => {
                e.stopPropagation();
                onOpenSettings();
              }}
            >
              <Settings size={15} />
              <span>Cài đặt</span>
            </button>

            {onToggleFullscreen && (
              <button
                type="button"
                className="login-fullscreen-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFullscreen();
                }}
                aria-pressed={isFullscreen}
                title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
              >
                {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                <span>{isFullscreen ? 'Thu nhỏ' : 'Toàn màn hình'}</span>
              </button>
            )}
          </div>

          <form className="quick-join-form" onSubmit={handleQuickJoinSubmit} noValidate>
            <KeyRound size={14} className="quick-join-icon" />
            <input
              type="text"
              className="quick-join-input"
              maxLength={12}
              autoComplete="off"
              value={quickRoomCode}
              onChange={(e) => setQuickRoomCode(e.target.value)}
              placeholder="Mã phòng riêng..."
              aria-label="Nhập mã phòng riêng"
            />
            <button
              type="submit"
              className="quick-join-btn"
              disabled={isLoading || !quickRoomCode.trim()}
            >
              Vào mã
            </button>
          </form>
        </div>
      </div>

      <div
        className="menu-version-badge"
        style={{
          position: 'fixed',
          right: '16px',
          bottom: '12px',
          fontSize: '11px',
          fontFamily: 'var(--font-mono, monospace)',
          color: 'rgba(255, 224, 178, 0.78)',
          background: 'rgba(12, 9, 7, 0.76)',
          border: '1px solid rgba(255, 183, 77, 0.28)',
          borderRadius: '6px',
          padding: '4px 9px',
          letterSpacing: '0.4px',
          pointerEvents: 'none',
          userSelect: 'none',
        }}
      >
        {APP_VERSION_LABEL}
      </div>
    </div>
  );
};