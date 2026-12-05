import { TelemetryPayload } from '../data/simulation';

interface TelemetryPanelProps {
  topic: string;
  payload: TelemetryPayload;
}

export function TelemetryPanel({ topic, payload }: TelemetryPanelProps) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Telemetry Payload</h2>
        <span className="panel-sub">Retained alert frame</span>
      </div>
      <div className="topic">
        <span className="topic-dot" aria-hidden="true" />
        {topic}
      </div>
      <pre>{JSON.stringify(payload, null, 2)}</pre>
    </section>
  );
}
