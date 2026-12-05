import { useCallback, useEffect, useRef, useState } from 'react';
import { BrandLogo } from './BrandLogo';

interface SplashScreenProps {
  onComplete: () => void;
}

export function SplashScreen({ onComplete }: SplashScreenProps) {
  const [exiting, setExiting] = useState(false);
  const skipTimerRef = useRef<number | null>(null);
  const exitingRef = useRef(false);

  const dismiss = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setExiting(true);
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    skipTimerRef.current = window.setTimeout(onComplete, prefersReducedMotion ? 160 : 440);
  }, [onComplete]);

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const totalDuration = prefersReducedMotion ? 700 : 2300;
    const exitDuration = prefersReducedMotion ? 160 : 460;

    const exitTimer = window.setTimeout(() => {
      if (!exitingRef.current) {
        exitingRef.current = true;
        setExiting(true);
      }
    }, totalDuration);

    const doneTimer = window.setTimeout(() => {
      onComplete();
    }, totalDuration + exitDuration);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        dismiss();
      }
    };

    document.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      if (skipTimerRef.current !== null) window.clearTimeout(skipTimerRef.current);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [dismiss, onComplete]);

  return (
    <div
      className={`splash-screen ${exiting ? 'is-exiting' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="CiviSense"
      onClick={dismiss}
    >
      {/* Animated themed background layers */}
      <div className="splash-bg-grid" aria-hidden="true" />
      <div className="splash-bg-sweep" aria-hidden="true" />
      <div className="splash-bg-glow" aria-hidden="true" />
      <div className="splash-bg-waves" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="splash-bg-nodes" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>

      {/* Logo & Name */}
      <div className="splash-lockup">
        <div className="splash-emblem-wrap" aria-hidden="true">
          <div className="splash-beacon-ring" />
          <BrandLogo className="splash-shield" animated />
        </div>

        <h1 className="splash-wordmark">CiviSense</h1>
      </div>
    </div>
  );
}
