import { useCallback, useEffect, useState } from 'react';

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
}

interface OrientationLockable {
  lock?: (orientation: 'landscape' | 'landscape-primary' | 'landscape-secondary' | 'portrait') => Promise<void>;
}

export function detectMobileTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const noHover =
    typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;
  const uaMobile =
    typeof navigator !== 'undefined' &&
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  const touchSmallScreen =
    ('ontouchstart' in window || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)) &&
    Math.min(window.innerWidth, window.innerHeight) <= 950;
  return Boolean(coarse || noHover || uaMobile || touchSmallScreen);
}

export function isPortraitOrientation(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerHeight > window.innerWidth;
}

export function isFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  return Boolean(
    doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.mozFullScreenElement ||
      doc.msFullscreenElement
  );
}

export function canRequestFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement as FullscreenElement;
  return Boolean(
    el.requestFullscreen ||
      el.webkitRequestFullscreen ||
      el.mozRequestFullScreen ||
      el.msRequestFullscreen
  );
}

export async function tryLockLandscape(): Promise<void> {
  if (typeof screen === 'undefined' || !screen.orientation) return;
  const orientation = screen.orientation as unknown as OrientationLockable;
  if (typeof orientation.lock !== 'function') return;
  try {
    await orientation.lock('landscape');
  } catch {
    // Ignore when browser or OS blocks orientation lock outside fullscreen/gesture
  }
}

export async function requestAppFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement as FullscreenElement;
  let entered = isFullscreenActive();

  if (!entered) {
    try {
      if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
        entered = true;
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        await el.webkitRequestFullscreen();
        entered = true;
      } else if (typeof el.mozRequestFullScreen === 'function') {
        await el.mozRequestFullScreen();
        entered = true;
      } else if (typeof el.msRequestFullscreen === 'function') {
        await el.msRequestFullscreen();
        entered = true;
      }
    } catch {
      entered = isFullscreenActive();
    }
  }

  await tryLockLandscape();
  return entered;
}

export async function exitAppFullscreen(): Promise<void> {
  if (typeof document === 'undefined' || !isFullscreenActive()) return;
  const doc = document as FullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore exit fullscreen failure
  }
}

export async function toggleAppFullscreen(): Promise<boolean> {
  if (isFullscreenActive()) {
    await exitAppFullscreen();
    return false;
  }
  return requestAppFullscreen();
}

export function useMobileViewport() {
  const [isMobile, setIsMobile] = useState<boolean>(() => detectMobileTouchDevice());
  const [isPortrait, setIsPortrait] = useState<boolean>(() => isPortraitOrientation());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isFullscreenActive());

  useEffect(() => {
    const syncViewport = () => {
      setIsMobile(detectMobileTouchDevice());
      setIsPortrait(isPortraitOrientation());
    };
    const syncFullscreen = () => {
      setIsFullscreen(isFullscreenActive());
    };
    const onFirstTouchDetect = () => {
      setIsMobile(true);
    };

    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    window.addEventListener('touchstart', onFirstTouchDetect, { once: true, passive: true });
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);

    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
      window.removeEventListener('touchstart', onFirstTouchDetect);
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  const enterFullscreen = useCallback(async () => {
    const ok = await requestAppFullscreen();
    setIsFullscreen(isFullscreenActive() || ok);
    return ok;
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const next = await toggleAppFullscreen();
    setIsFullscreen(isFullscreenActive() || next);
    return next;
  }, []);

  return {
    isMobile,
    isPortrait,
    isFullscreen,
    enterFullscreen,
    toggleFullscreen,
  };
}