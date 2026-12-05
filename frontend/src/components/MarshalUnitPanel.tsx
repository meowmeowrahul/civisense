import type { CSSProperties } from 'react';
import { AlertLevel } from '../data/simulation';
import { ZoneSnapshot } from '../hooks/useCrowdSimulation';

interface MarshalUnitPanelProps {
  shownLevel: AlertLevel;
  acked: boolean;
  evacConfirmed: boolean;
  latencyMs: number;
  tttSeconds: number | null;
  activeZone: ZoneSnapshot;
  zoneAZone: ZoneSnapshot;
  onAcknowledge: () => void;
  onConfirmEvacuation: () => void;
}

const LED_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315] as const;
const RING_COLORS = ['#098b89', '#f89b15', '#c9312b', '#c9312b'] as const;

export function MarshalUnitPanel({
  shownLevel,
  acked,
  evacConfirmed,
  latencyMs,
  tttSeconds,
  activeZone,
  zoneAZone,
  onAcknowledge,
  onConfirmEvacuation,
}: MarshalUnitPanelProps) {
  const ringClass = `ring${shownLevel >= 2 && !acked ? ` p${shownLevel}` : ''}`;
  const ledColor = RING_COLORS[shownLevel];

  const oledLines: [string, string] = [
    ['SAFE', `Zone A: ${zoneAZone.count} ppl, ${zoneAZone.density.toFixed(1)}/m²`],
    ['ADVISORY', tttSeconds !== null ? `Level 2 in ~${tttSeconds} s` : `Zone ${activeZone.id} busy`],
    [
      'WARN: OVERCROWDED',
      `Zone ${activeZone.id}: ${activeZone.count} ppl, ${activeZone.density.toFixed(1)}/m²`,
    ],
    ['CRITICAL: SURGE', acked ? 'ACK received' : 'Press ACK to silence'],
  ][shownLevel] as [string, string];

  const buzzerLabel =
    shownLevel < 1
      ? 'Silent'
      : shownLevel === 1
        ? 'Single beep'
        : acked
          ? 'Silenced'
          : shownLevel === 2
            ? 'Intermittent'
            : 'Continuous';

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Marshal Alert Unit</h2>
        <span className="panel-sub">
          {latencyMs ? `Dispatch latency: ${latencyMs} ms` : 'Awaiting alert'}
        </span>
      </div>

      <div className="unit">
        <div className={`ring-case ${shownLevel >= 2 && !acked ? `is-alerting level-${shownLevel}` : ''}`}>
          <div className={ringClass} style={{ '--ledc': ledColor } as CSSProperties}>
            {LED_ANGLES.map((deg) => (
              <b key={deg} style={{ transform: `rotate(${deg}deg) translateY(-41px)` }} />
            ))}
          </div>
          <div className="ring-core">UNIT</div>
        </div>

        <div className={`oled level-${shownLevel}`}>
          <span key={oledLines[0]} className="oled-head">{oledLines[0]}</span>
          <span key={oledLines[1]} className="oled-sub">{oledLines[1]}</span>
        </div>
      </div>

      <div className="dev-row">
        <span>
          Buzzer: <b>{buzzerLabel}</b>
        </span>
        <button
          type="button"
          className="btn"
          disabled={shownLevel < 2 || acked}
          onClick={onAcknowledge}
        >
          Acknowledge
        </button>
      </div>

      <div className="escalation">
        <button
          type="button"
          className="btn red"
          disabled={shownLevel < 3 || evacConfirmed}
          onClick={onConfirmEvacuation}
        >
          {evacConfirmed ? 'Public alarm confirmed' : 'Confirm public evacuation alarm'}
        </button>
        <p className="note">
          Marshals are alerted first. Public alarm activates only after operator confirmation.
        </p>
      </div>
    </section>
  );
}
