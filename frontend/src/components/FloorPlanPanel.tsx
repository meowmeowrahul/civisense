import { MutableRefObject, useEffect, useRef } from 'react';
import {
  AlertLevel,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  Person,
  SCENARIOS,
  ZONES,
  stepCrowd,
} from '../data/simulation';

interface FloorPlanPanelProps {
  totalPeople: number;
  peakDensity: number;
  tttSeconds: number | null;
  shownLevel: AlertLevel;
  meanSpeed: number;
  step: number;
  play: boolean;
  peopleRef: MutableRefObject<Person[]>;
  stepRef: MutableRefObject<number>;
  zoneLevelsRef: MutableRefObject<[AlertLevel, AlertLevel, AlertLevel]>;
  countsRef: MutableRefObject<[number, number, number]>;
  onSelectScenario: (index: number) => void;
  onTogglePlay: () => void;
}

const LEVEL_STROKES = ['#b8ccd0', '#f89b15', '#c9312b', '#c9312b'] as const;
const LEVEL_RGB = ['9,139,137', '248,155,21', '201,49,43', '201,49,43'] as const;
const HALO_RADIUS = 28;

function createHaloSprites(): HTMLCanvasElement[] {
  const size = HALO_RADIUS * 2;
  return LEVEL_RGB.map((rgb) => {
    const offscreen = document.createElement('canvas');
    offscreen.width = size;
    offscreen.height = size;
    const octx = offscreen.getContext('2d');
    if (octx) {
      const grad = octx.createRadialGradient(HALO_RADIUS, HALO_RADIUS, 0, HALO_RADIUS, HALO_RADIUS, HALO_RADIUS);
      grad.addColorStop(0, `rgba(${rgb}, 0.22)`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);
      octx.fillStyle = grad;
      octx.fillRect(0, 0, size, size);
    }
    return offscreen;
  });
}

export function FloorPlanPanel({
  totalPeople,
  peakDensity,
  tttSeconds,
  shownLevel,
  meanSpeed,
  step,
  play,
  peopleRef,
  stepRef,
  zoneLevelsRef,
  countsRef,
  onSelectScenario,
  onTogglePlay,
}: FloorPlanPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = CANVAS_WIDTH * dpr;
      canvas.height = CANVAS_HEIGHT * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);
    const haloSprites = createHaloSprites();

    let rafId = 0;
    const render = () => {
      const people = peopleRef.current;
      const zl = zoneLevelsRef.current;
      const counts = countsRef.current;

      stepCrowd(people, stepRef.current);

      ctx.fillStyle = '#eef5f6';
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      ctx.strokeStyle = 'rgba(9, 36, 62, 0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = 24; gx < CANVAS_WIDTH; gx += 24) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, CANVAS_HEIGHT);
      }
      for (let gy = 24; gy < CANVAS_HEIGHT; gy += 24) {
        ctx.moveTo(0, gy);
        ctx.lineTo(CANVAS_WIDTH, gy);
      }
      ctx.stroke();

      ZONES.forEach((Q, i) => {
        ctx.fillStyle =
          zl[i] > 0 ? `rgba(${LEVEL_RGB[zl[i]]}, 0.06)` : 'rgba(255, 255, 255, 0.55)';
        ctx.fillRect(Q.x, Q.y, Q.w, Q.h);
        ctx.strokeStyle = LEVEL_STROKES[zl[i]];
        ctx.lineWidth = zl[i] ? 2 : 1.25;
        ctx.strokeRect(Q.x, Q.y, Q.w, Q.h);
      });

      for (const p of people) {
        ctx.drawImage(haloSprites[zl[p.z]], p.x - HALO_RADIUS, p.y - HALO_RADIUS);
      }

      ctx.fillStyle = '#09243e';
      for (const p of people) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      ZONES.forEach((Q, i) => {
        ctx.fillStyle = 'rgba(244, 250, 250, 0.86)';
        ctx.fillRect(Q.x + 6, Q.y + 6, 178, 38);

        ctx.fillStyle = '#09243e';
        ctx.font = '600 12.5px "IBM Plex Sans", sans-serif';
        ctx.fillText(`${Q.id} · ${Q.name}`, Q.x + 12, Q.y + 21);

        ctx.fillStyle = '#4f687c';
        ctx.font = '500 11.5px "IBM Plex Mono", monospace';
        ctx.fillText(
          `${counts[i]} ppl · ${(counts[i] / Q.area).toFixed(1)}/m²`,
          Q.x + 12,
          Q.y + 37
        );
      });

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [countsRef, peopleRef, stepRef, zoneLevelsRef]);

  const tttText = tttSeconds !== null ? `~${tttSeconds} s` : shownLevel >= 2 ? 'Reached' : 'None';

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Floor Plan &amp; Density</h2>
        <span className="panel-sub">Top-down zone occupancy</span>
      </div>

      <div className="metrics">
        <div className="metric">
          <span className="metric-label">People in view</span>
          <b className="metric-val">{totalPeople}</b>
        </div>
        <div className="metric">
          <span className="metric-label">Peak density</span>
          <b className="metric-val">
            {peakDensity.toFixed(1)}
            <span className="metric-unit">/m²</span>
          </b>
        </div>
        <div className="metric">
          <span className="metric-label">Time to Level 2</span>
          <b className="metric-val">{tttText}</b>
        </div>
        <div className="metric">
          <span className="metric-label">Mean speed</span>
          <b className="metric-val">
            {meanSpeed.toFixed(1)}
            <span className="metric-unit">m/s</span>
          </b>
        </div>
      </div>

      <div className={`plan-frame level-${shownLevel}`}>
        <canvas
          ref={canvasRef}
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
          aria-label="Top-down floor plan with crowd heatmap"
        />
      </div>

      <div className="controls">
        <div className="segmented" role="group" aria-label="Simulation scenarios">
          {SCENARIOS.map((sc, i) => (
            <button
              key={sc.n}
              type="button"
              className="step"
              aria-pressed={step === i}
              onClick={() => onSelectScenario(i)}
            >
              {sc.n}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="play"
          aria-pressed={play}
          onClick={onTogglePlay}
        >
          {play ? 'Pause demo' : 'Play demo'}
        </button>
      </div>
    </section>
  );
}
