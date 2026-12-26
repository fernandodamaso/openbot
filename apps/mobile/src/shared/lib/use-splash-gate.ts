import { createContext, useCallback, useEffect, useRef, useState } from "react";

export interface SplashController {
  hide: () => void;
}

export const SplashContentReadyContext = createContext(() => {});

export const SPLASH_HANDOFF_DEADLINE_MS = 1500;

export function useSplashGate(busy: boolean, splash: SplashController, nativeReady = true) {
  const artworkShown = useRef(false);
  const uncovered = useRef(false);
  const [handedOff, setHandedOff] = useState(false);
  const [contentReady, setContentReady] = useState(false);
  const reportContentReady = useCallback(() => setContentReady(true), []);

  const handOff = useCallback(() => {
    if (uncovered.current || !nativeReady) return;
    uncovered.current = true;
    splash.hide();
    setHandedOff(true);
  }, [nativeReady, splash]);

  useEffect(() => {
    if (!nativeReady) return;
    if (artworkShown.current) handOff();
    const deadline = setTimeout(handOff, SPLASH_HANDOFF_DEADLINE_MS);
    return () => clearTimeout(deadline);
  }, [handOff, nativeReady]);

  const reportArtwork = useCallback(() => {
    artworkShown.current = true;
    handOff();
  }, [handOff]);

  return {
    covered: busy || !handedOff || !contentReady,
    nativeHidden: handedOff,
    reportArtwork,
    reportContentReady,
  };
}
