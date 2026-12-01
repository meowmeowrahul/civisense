import { ZoneSnapshot } from '../hooks/useCrowdSimulation';

interface ZoneThresholdsPanelProps {
  zones: ZoneSnapshot[];
}

export function ZoneThresholdsPanel({ zones }: ZoneThresholdsPanelProps) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Zone Thresholds</h2>
        <span className="panel-sub">Density relative to Level 1–3 limits</span>
      </div>
      <div>
        {zones.map((z) => {
          const maxScale = z.thresholds[2] * 1.15;
          const widthPct = Math.min(z.density / maxScale, 1) * 100;
          return (
            <div className="zrow" key={z.id}>
              <div>
                <div className="zname">
                  <span className="zcode">{z.id}</span>
                  {z.name}
                </div>
                <span className="zmeta">
                  {z.count} people · {z.density.toFixed(1)} /m²
                </span>
              </div>
              <div className="bar">
                <u className={`l${z.level}`} style={{ width: `${widthPct}%` }} />
                {z.thresholds.map((thr, idx) => (
                  <s key={idx} style={{ left: `${Math.min(thr / maxScale, 1) * 100}%` }} />
                ))}
              </div>
              <div className={`chip l${z.level}`}>Level {z.level}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
