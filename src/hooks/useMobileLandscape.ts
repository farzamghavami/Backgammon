import { useCallback, useEffect, useState } from 'react';

interface OrientationLike {
  lock?: (orientation: 'landscape' | 'portrait' | 'any') => Promise<void>;
}

export function useMobileLandscape() {
  const [viewport, setViewport] = useState(() => {
    if (typeof window === 'undefined') {
      return { width: 1024, height: 768 };
    }
    return { width: window.innerWidth, height: window.innerHeight };
  });

  useEffect(() => {
    const update = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  const isPortraitPhone =
    viewport.height > viewport.width && viewport.width < 640;
  const isLandscapePhone =
    viewport.width > viewport.height && viewport.height <= 540;

  const requestLandscapeMode = useCallback(async () => {
    try {
      const docEl = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (!document.fullscreenElement) {
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen();
        } else if (docEl.webkitRequestFullscreen) {
          await docEl.webkitRequestFullscreen();
        }
      }
    } catch {
      // Fullscreen may be unsupported on iOS Safari; ignore gracefully
    }

    try {
      const orientation = (
        window.screen as Screen & { orientation?: OrientationLike }
      ).orientation;
      if (orientation?.lock) {
        await orientation.lock('landscape');
      }
    } catch {
      // Orientation lock requires fullscreen or installed PWA on Android
    }
  }, []);

  // Automatically attempt landscape orientation lock when running as installed PWA
  useEffect(() => {
    try {
      const isStandalone =
        Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
        (window.navigator as unknown as { standalone?: boolean }).standalone ===
          true;
      if (!isStandalone) return;

      const orientation = (
        window.screen as Screen & { orientation?: OrientationLike }
      )?.orientation;
      if (orientation?.lock) {
        orientation.lock('landscape').catch(() => {});
      }
    } catch {
      // Ignore unsupported orientation APIs on iOS Safari
    }
  }, []);

  return {
    isPortraitPhone,
    isLandscapePhone,
    requestLandscapeMode,
  };
}
