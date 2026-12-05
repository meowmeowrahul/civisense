import { useCallback, useEffect, useRef, useState } from 'react';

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
          <svg
            className="splash-shield"
            viewBox="0 0 120 132"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            {/* Outer CiviSense Navy Shield */}
            <path
              className="shield-body"
              d="M60 6C42 6 24 11 14 17C12.2 18.1 11 20 11 22.1V58.5C11 91.5 34.4 115.2 57.1 124.8C59 125.6 61 125.6 62.9 124.8C85.6 115.2 109 91.5 109 58.5V22.1C109 20 107.8 18.1 106 17C96 11 78 6 60 6Z"
              fill="var(--navy)"
            />

            {/* Three Teal Crowd-Flow Lanes */}
            <path
              className="shield-flow flow-1"
              d="M27 25L49 47C53 51 55 56 55 62V105"
              stroke="var(--teal)"
              strokeWidth="7.5"
              strokeLinecap="round"
            />
            <path
              className="shield-flow flow-2"
              d="M24 41L41 58C44 61 46 65 46 70V100"
              stroke="var(--teal)"
              strokeWidth="7.5"
              strokeLinecap="round"
            />
            <path
              className="shield-flow flow-3"
              d="M24 58L32 66C35 69 36.5 72.5 36.5 77V93"
              stroke="var(--teal)"
              strokeWidth="7.5"
              strokeLinecap="round"
            />

            {/* Concentric Teal Signal Arcs */}
            <path
              className="shield-arc arc-inner"
              d="M66 29C79.5 31.5 89 43 89 57C89 65.5 85 73 78.5 78"
              stroke="var(--teal)"
              strokeWidth="6.5"
              strokeLinecap="round"
            />
            <path
              className="shield-arc arc-outer"
              d="M61 18C81.5 19.5 98 36.5 98 57.5C98 70.5 91.5 82 81 89"
              stroke="var(--teal)"
              strokeWidth="6.5"
              strokeLinecap="round"
            />

            {/* Amber Beacon Node */}
            <circle
              className="shield-beacon-pulse"
              cx="69"
              cy="47"
              r="11"
              fill="var(--amber-beacon)"
              opacity="0.35"
            />
            <circle
              className="shield-beacon"
              cx="69"
              cy="47"
              r="7.2"
              fill="var(--amber-beacon)"
            />
          </svg>
        </div>

        <h1 className="splash-wordmark">CiviSense</h1>
      </div>
    </div>
  );
}
