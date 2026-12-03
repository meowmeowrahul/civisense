import { LogEntry } from '../data/simulation';

interface EventLogPanelProps {
  logs: LogEntry[];
}

export function EventLogPanel({ logs }: EventLogPanelProps) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Event Log</h2>
        <span className="panel-sub">Recent state transitions</span>
      </div>
      <ul>
        {logs.map((entry) => (
          <li key={entry.id} className={`l${entry.level}`}>
            <time>{entry.time}</time>
            <i />
            <span>{entry.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
