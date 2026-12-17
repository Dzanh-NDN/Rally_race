import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChevronDown,
  ChevronUp,
  Flag,
  Lightbulb,
  Menu,
  Volume2,
} from 'lucide-react';
import {
  ControlMode,
  RoomInfo,
  TelemetryData,
  TransmissionMode,
} from '../../types/game.types';

export interface MobileControlsProps {
  telemetry: TelemetryData;
  controlMode: ControlMode;
  transmissionMode: TransmissionMode;
  steerSensitivity: number;
  roomInfo: RoomInfo | null;
  onOpenSettings: () => void;
  onCycleCamera: () => void;
  onToggleHeadlights: () => void;
  onHornChange: (active: boolean) => void;
  onShiftUp: () => void;
  onShiftDown: () => void;
  onSteerLeftChange: (active: boolean) => void;
  onSteerRightChange: (active: boolean) => void;
  onWheelSteer: (active: boolean, norm?: number) => void;
  onThrottleChange: (active: boolean) => void;
  onBrakeChange: (active: boolean) => void;
  onHandbrakeChange: (active: boolean) => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatCompactLapTime(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const MobileControls: React.FC<MobileControlsProps> = ({
  telemetry,
  controlMode,
  transmissionMode,
  steerSensitivity,
  roomInfo,
  onOpenSettings,
  onCycleCamera,
  onToggleHeadlights,
  onHornChange,
  onShiftUp,
  onShiftDown,
  onSteerLeftChange,
  onSteerRightChange,
  onWheelSteer,
  onThrottleChange,
  onBrakeChange,
  onHandbrakeChange,
}) => {
  const [leftPressed, setLeftPressed] = useState(false);
  const [rightPressed, setRightPressed] = useState(false);
  const [gasPressed, setGasPressed] = useState(false);
  const [brakePressed, setBrakePressed] = useState(false);
  const [handbrakePressed, setHandbrakePressed] = useState(false);
  const [shiftUpPressed, setShiftUpPressed] = useState(false);
  const [shiftDownPressed, setShiftDownPressed] = useState(false);
  const [wheelDragging, setWheelDragging] = useState(false);
  const [wheelDragNorm, setWheelDragNorm] = useState(0);

  const leftPointerIdRef = useRef<number | null>(null);
  const rightPointerIdRef = useRef<number | null>(null);
  const gasPointerIdRef = useRef<number | null>(null);
  const brakePointerIdRef = useRef<number | null>(null);
  const handbrakePointerIdRef = useRef<number | null>(null);
  const shiftUpPointerIdRef = useRef<number | null>(null);
  const shiftDownPointerIdRef = useRef<number | null>(null);
  const wheelPointerIdRef = useRef<number | null>(null);
  const wheelStartXRef = useRef<number>(0);
  const wheelBaseNormRef = useRef<number>(0);

  const hornTouchActiveRef = useRef(false);
  const hornMouseActiveRef = useRef(false);

  const callbacksRef = useRef({
    onOpenSettings,
    onCycleCamera,
    onToggleHeadlights,
    onHornChange,
    onShiftUp,
    onShiftDown,
    onSteerLeftChange,
    onSteerRightChange,
    onWheelSteer,
    onThrottleChange,
    onBrakeChange,
    onHandbrakeChange,
  });

  callbacksRef.current = {
    onOpenSettings,
    onCycleCamera,
    onToggleHeadlights,
    onHornChange,
    onShiftUp,
    onShiftDown,
    onSteerLeftChange,
    onSteerRightChange,
    onWheelSteer,
    onThrottleChange,
    onBrakeChange,
    onHandbrakeChange,
  };

  useEffect(() => {
    return () => {
      leftPointerIdRef.current = null;
      rightPointerIdRef.current = null;
      gasPointerIdRef.current = null;
      brakePointerIdRef.current = null;
      handbrakePointerIdRef.current = null;
      shiftUpPointerIdRef.current = null;
      shiftDownPointerIdRef.current = null;
      wheelPointerIdRef.current = null;
      const hadHorn = hornTouchActiveRef.current || hornMouseActiveRef.current;
      hornTouchActiveRef.current = false;
      hornMouseActiveRef.current = false;
      const cb = callbacksRef.current;
      cb.onSteerLeftChange(false);
      cb.onSteerRightChange(false);
      cb.onWheelSteer(false, 0);
      cb.onThrottleChange(false);
      cb.onBrakeChange(false);
      cb.onHandbrakeChange(false);
      if (hadHorn) {
        cb.onHornChange(false);
      }
    };
  }, []);

  useEffect(() => {
    // Release opposite steering inputs only when switching between arrow & wheel modes
    leftPointerIdRef.current = null;
    rightPointerIdRef.current = null;
    wheelPointerIdRef.current = null;
    setLeftPressed(false);
    setRightPressed(false);
    setWheelDragging(false);
    const cb = callbacksRef.current;
    cb.onSteerLeftChange(false);
    cb.onSteerRightChange(false);
    cb.onWheelSteer(false, 0);
  }, [controlMode]);

  // Left arrow handlers
  const handleLeftPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (leftPointerIdRef.current !== null) return;
    leftPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unsupported
    }
    setLeftPressed(true);
    onSteerLeftChange(true);
  };

  const handleLeftPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (leftPointerIdRef.current !== e.pointerId) return;
    leftPointerIdRef.current = null;
    setLeftPressed(false);
    onSteerLeftChange(false);
  };

  // Right arrow handlers
  const handleRightPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (rightPointerIdRef.current !== null) return;
    rightPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setRightPressed(true);
    onSteerRightChange(true);
  };

  const handleRightPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (rightPointerIdRef.current !== e.pointerId) return;
    rightPointerIdRef.current = null;
    setRightPressed(false);
    onSteerRightChange(false);
  };

  // Virtual Steering Wheel handlers
  const getWheelThrowPx = () => {
    const sens = clamp(steerSensitivity || 1, 0.4, 2.0);
    return clamp(92 / Math.sqrt(sens), 52, 130);
  };

  const handleWheelPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (wheelPointerIdRef.current !== null) return;
    wheelPointerIdRef.current = e.pointerId;
    wheelStartXRef.current = e.clientX;
    wheelBaseNormRef.current = clamp(telemetry.steerNorm, -1, 1);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setWheelDragging(true);
    setWheelDragNorm(wheelBaseNormRef.current);
    onWheelSteer(true, wheelBaseNormRef.current);
  };

  const handleWheelPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (wheelPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    const dx = e.clientX - wheelStartXRef.current;
    const nextNorm = clamp(wheelBaseNormRef.current + dx / getWheelThrowPx(), -1, 1);
    setWheelDragNorm(nextNorm);
    onWheelSteer(true, nextNorm);
  };

  const handleWheelPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (wheelPointerIdRef.current !== e.pointerId) return;
    wheelPointerIdRef.current = null;
    setWheelDragging(false);
    onWheelSteer(false, 0);
  };

  // Brake pedal handlers
  const handleBrakePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (brakePointerIdRef.current !== null) return;
    brakePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setBrakePressed(true);
    onBrakeChange(true);
  };

  const handleBrakePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (brakePointerIdRef.current !== e.pointerId) return;
    brakePointerIdRef.current = null;
    setBrakePressed(false);
    onBrakeChange(false);
  };

  // Gas pedal handlers
  const handleGasPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (gasPointerIdRef.current !== null) return;
    gasPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setGasPressed(true);
    onThrottleChange(true);
  };

  const handleGasPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (gasPointerIdRef.current !== e.pointerId) return;
    gasPointerIdRef.current = null;
    setGasPressed(false);
    onThrottleChange(false);
  };

  // Handbrake / Drift handlers (multi-touch safe via isolated pointerId)
  const handleHandbrakePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (handbrakePointerIdRef.current !== null) return;
    handbrakePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setHandbrakePressed(true);
    callbacksRef.current.onHandbrakeChange(true);
  };

  const handleHandbrakePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (handbrakePointerIdRef.current !== e.pointerId) return;
    handbrakePointerIdRef.current = null;
    setHandbrakePressed(false);
    callbacksRef.current.onHandbrakeChange(false);
  };

  // Gear shift handlers
  const handleShiftUpDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (shiftUpPointerIdRef.current !== null) return;
    shiftUpPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setShiftUpPressed(true);
    callbacksRef.current.onShiftUp();
  };

  const handleShiftUpEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (shiftUpPointerIdRef.current !== e.pointerId) return;
    shiftUpPointerIdRef.current = null;
    setShiftUpPressed(false);
  };

  const handleShiftDownDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (shiftDownPointerIdRef.current !== null) return;
    shiftDownPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setShiftDownPressed(true);
    callbacksRef.current.onShiftDown();
  };

  const handleShiftDownEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (shiftDownPointerIdRef.current !== e.pointerId) return;
    shiftDownPointerIdRef.current = null;
    setShiftDownPressed(false);
  };

  // Horn handlers (explicit onTouchStart for instant audio response + safe desktop fallback)
  const handleHornTouchStart = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    hornTouchActiveRef.current = true;
    onHornChange(true);
  };

  const handleHornTouchEnd = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    hornTouchActiveRef.current = false;
    onHornChange(false);
  };

  const handleHornMouseDown = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (hornTouchActiveRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    hornMouseActiveRef.current = true;
    onHornChange(true);
  };

  const handleHornMouseUp = () => {
    if (!hornMouseActiveRef.current) return;
    hornMouseActiveRef.current = false;
    onHornChange(false);
  };

  const activeWheelNorm = wheelDragging ? wheelDragNorm : telemetry.steerNorm;
  const wheelAngleDeg = clamp(activeWheelNorm, -1, 1) * 135;
  const gearClass = telemetry.gear === -1 ? 'rev' : telemetry.gear === 0 ? 'neu' : '';
  const isRaceMode = roomInfo?.mode === 'RACE';

  return (
    <div className="mobile-hud-root" aria-label="Bảng điều khiển di động">
      {/* Top-Left: ONLY 1 Menu button */}
      <div className="mobile-top-left">
        <button
          type="button"
          className="mobile-icon-btn mobile-menu-btn"
          onClick={(e) => {
            e.stopPropagation();
            onOpenSettings();
          }}
          aria-label="Mở menu cài đặt"
          title="Menu cài đặt"
        >
          <Menu size={22} strokeWidth={2.4} />
        </button>
      </div>

      {/* Slim minimal lap indicator during active RACE mode (away from PIP mirror) */}
      {isRaceMode && telemetry.camMode !== 3 && (
        <div className="mobile-race-pill tabular-nums" aria-live="polite">
          <Flag size={12} />
          <span>
            LAP {Math.min(telemetry.currentLap, telemetry.totalLaps)}/{telemetry.totalLaps}
          </span>
          <span className="mobile-race-sep" aria-hidden="true">
            ·
          </span>
          <span>{formatCompactLapTime(telemetry.currentLapTimeMs)}</span>
        </div>
      )}

      {/* Top-Right: 3 compact utility icon buttons */}
      <div className="mobile-top-right">
        <button
          type="button"
          className="mobile-icon-btn"
          onClick={(e) => {
            e.stopPropagation();
            onCycleCamera();
          }}
          aria-label={`Đổi góc nhìn (${telemetry.camName})`}
          title={`Đổi góc nhìn: ${telemetry.camName}`}
        >
          <Camera size={20} strokeWidth={2.2} />
          <span className="mobile-cam-tag tabular-nums">{telemetry.camMode + 1}</span>
        </button>

        <button
          type="button"
          className={`mobile-icon-btn ${telemetry.headlightsOn ? 'lit-amber' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleHeadlights();
          }}
          aria-pressed={telemetry.headlightsOn}
          aria-label={telemetry.headlightsOn ? 'Tắt đèn pha' : 'Bật đèn pha'}
          title="Bật/Tắt đèn pha"
        >
          <Lightbulb size={20} strokeWidth={2.2} />
        </button>

        <button
          type="button"
          className={`mobile-icon-btn ${telemetry.hornActive ? 'lit-horn' : ''}`}
          onTouchStart={handleHornTouchStart}
          onTouchEnd={handleHornTouchEnd}
          onTouchCancel={handleHornTouchEnd}
          onMouseDown={handleHornMouseDown}
          onMouseUp={handleHornMouseUp}
          onMouseLeave={handleHornMouseUp}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="Còi xe"
          title="Còi xe"
        >
          <Volume2 size={20} strokeWidth={2.2} />
        </button>
      </div>

      {/* Bottom-Left: Steering Controls */}
      <div className="mobile-bottom-left">
        {controlMode === 'keyboard' ? (
          <div className="mobile-steer-arrows" role="group" aria-label="Điều hướng trái phải">
            <button
              type="button"
              className={`mobile-arrow-btn ${leftPressed ? 'pressed' : ''}`}
              onPointerDown={handleLeftPointerDown}
              onPointerUp={handleLeftPointerEnd}
              onPointerCancel={handleLeftPointerEnd}
              onLostPointerCapture={handleLeftPointerEnd}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Rẽ trái"
            >
              <ArrowLeft size={34} strokeWidth={2.6} />
            </button>
            <button
              type="button"
              className={`mobile-arrow-btn ${rightPressed ? 'pressed' : ''}`}
              onPointerDown={handleRightPointerDown}
              onPointerUp={handleRightPointerEnd}
              onPointerCancel={handleRightPointerEnd}
              onLostPointerCapture={handleRightPointerEnd}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Rẽ phải"
            >
              <ArrowRight size={34} strokeWidth={2.6} />
            </button>
          </div>
        ) : (
          <div
            className={`mobile-wheel-pad ${wheelDragging ? 'dragging' : ''}`}
            onPointerDown={handleWheelPointerDown}
            onPointerMove={handleWheelPointerMove}
            onPointerUp={handleWheelPointerEnd}
            onPointerCancel={handleWheelPointerEnd}
            onLostPointerCapture={handleWheelPointerEnd}
            onContextMenu={(e) => e.preventDefault()}
            role="slider"
            aria-label="Vô lăng ảo"
            aria-valuemin={-100}
            aria-valuemax={100}
            aria-valuenow={Math.round(activeWheelNorm * 100)}
          >
            <div
              className="mobile-wheel-rotor"
              style={{ transform: `rotate(${wheelAngleDeg.toFixed(1)}deg)` }}
            >
              <svg viewBox="0 0 120 120" className="mobile-wheel-svg" aria-hidden="true">
                {/* Outer Steering Rim */}
                <circle
                  cx="60"
                  cy="60"
                  r="49"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.85)"
                  strokeWidth="12"
                />
                {/* Grip highlights */}
                <circle
                  cx="60"
                  cy="60"
                  r="49"
                  fill="none"
                  stroke="rgba(24, 18, 14, 0.55)"
                  strokeWidth="6"
                />
                {/* Top Center Rally Stripe */}
                <path
                  d="M 52 11 A 49 49 0 0 1 68 11"
                  fill="none"
                  stroke="#ff9100"
                  strokeWidth="12"
                  strokeLinecap="butt"
                />
                {/* Left, Right & Bottom Spokes */}
                <line
                  x1="16"
                  y1="56"
                  x2="45"
                  y2="58"
                  stroke="rgba(255, 255, 255, 0.78)"
                  strokeWidth="9"
                  strokeLinecap="round"
                />
                <line
                  x1="104"
                  y1="56"
                  x2="75"
                  y2="58"
                  stroke="rgba(255, 255, 255, 0.78)"
                  strokeWidth="9"
                  strokeLinecap="round"
                />
                <line
                  x1="60"
                  y1="75"
                  x2="60"
                  y2="104"
                  stroke="rgba(255, 255, 255, 0.78)"
                  strokeWidth="10"
                  strokeLinecap="round"
                />
                {/* Center Hub */}
                <circle
                  cx="60"
                  cy="60"
                  r="17"
                  fill="rgba(28, 22, 18, 0.9)"
                  stroke="#ffb74d"
                  strokeWidth="2.5"
                />
                <circle cx="60" cy="60" r="5" fill="#ffb74d" />
              </svg>
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Right: Gear/Speed Readout + 2-Column Right Control Cluster */}
      <div className="mobile-bottom-right">
        {/* Compact Gear & Speed Indicator */}
        <div className="mobile-telemetry-pill" aria-live="off">
          <span className={`mobile-gear-badge ${gearClass} tabular-nums`}>
            {telemetry.gearLabel}
          </span>
          <span className="mobile-speed-group tabular-nums">
            <strong className="mobile-speed-num">{telemetry.speedKmh}</strong>
            <span className="mobile-speed-unit">km/h</span>
          </span>
        </div>

        {/* 2-Column Right Control Cluster */}
        <div className="mobile-right-columns" role="group" aria-label="Cụm điều khiển bên phải">
          {/* Inner Left Column: DRIFT (16px above) & PHANH (bottom row) */}
          <div className="mobile-right-col">
            <button
              type="button"
              className={`mobile-drift-btn ${handbrakePressed ? 'pressed' : ''}`}
              onPointerDown={handleHandbrakePointerDown}
              onPointerUp={handleHandbrakePointerEnd}
              onPointerCancel={handleHandbrakePointerEnd}
              onLostPointerCapture={handleHandbrakePointerEnd}
              onContextMenu={(e) => e.preventDefault()}
              aria-pressed={handbrakePressed}
              aria-label="Phanh tay / Drift"
              title="Drift (Phanh tay)"
            >
              <svg
                viewBox="0 0 28 24"
                width="26"
                height="22"
                className="mobile-drift-icon"
                aria-hidden="true"
              >
                <path
                  d="M3 19 C7 19, 10 16, 12 13"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  opacity="0.7"
                />
                <path
                  d="M6 21 C11 21, 14 18, 16 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  opacity="0.95"
                />
                <g transform="translate(17 10) rotate(-24)">
                  <rect
                    x="-4.5"
                    y="-7.5"
                    width="9"
                    height="15"
                    rx="2.6"
                    fill="rgba(20, 12, 6, 0.55)"
                    stroke="currentColor"
                    strokeWidth="2.2"
                  />
                  <line
                    x1="-2"
                    y1="-4"
                    x2="2"
                    y2="-4"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                  <line
                    x1="-2"
                    y1="0"
                    x2="2"
                    y2="0"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                  <line
                    x1="-2"
                    y1="4"
                    x2="2"
                    y2="4"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </g>
              </svg>
              <span className="mobile-drift-label">DRIFT</span>
            </button>

            <button
              type="button"
              className={`mobile-pedal-btn brake ${brakePressed ? 'pressed' : ''}`}
              onPointerDown={handleBrakePointerDown}
              onPointerUp={handleBrakePointerEnd}
              onPointerCancel={handleBrakePointerEnd}
              onLostPointerCapture={handleBrakePointerEnd}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Phanh / Lùi"
            >
              <span className="mobile-pedal-bars" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="mobile-pedal-label">PHANH</span>
            </button>
          </div>

          {/* Outer Right Column: Manual Shift +/- (16px above) & GA (bottom row) */}
          <div className="mobile-right-col outer">
            {transmissionMode === 'manual' && (
              <div className="mobile-shifter-cluster" role="group" aria-label="Sang số tay">
                <button
                  type="button"
                  className={`mobile-shift-btn up ${shiftUpPressed ? 'pressed' : ''}`}
                  onPointerDown={handleShiftUpDown}
                  onPointerUp={handleShiftUpEnd}
                  onPointerCancel={handleShiftUpEnd}
                  onLostPointerCapture={handleShiftUpEnd}
                  onContextMenu={(e) => e.preventDefault()}
                  aria-label="Lên số"
                >
                  <ChevronUp size={20} strokeWidth={2.8} />
                  <span>+</span>
                </button>
                <button
                  type="button"
                  className={`mobile-shift-btn down ${shiftDownPressed ? 'pressed' : ''}`}
                  onPointerDown={handleShiftDownDown}
                  onPointerUp={handleShiftDownEnd}
                  onPointerCancel={handleShiftDownEnd}
                  onLostPointerCapture={handleShiftDownEnd}
                  onContextMenu={(e) => e.preventDefault()}
                  aria-label="Giảm số"
                >
                  <ChevronDown size={20} strokeWidth={2.8} />
                  <span>-</span>
                </button>
              </div>
            )}

            <button
              type="button"
              className={`mobile-pedal-btn gas ${gasPressed ? 'pressed' : ''}`}
              onPointerDown={handleGasPointerDown}
              onPointerUp={handleGasPointerEnd}
              onPointerCancel={handleGasPointerEnd}
              onLostPointerCapture={handleGasPointerEnd}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Ga"
            >
              <span className="mobile-pedal-bars" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
              </span>
              <span className="mobile-pedal-label">GA</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
