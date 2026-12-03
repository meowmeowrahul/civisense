import { FormEvent, useEffect, useState } from 'react';

interface ActuatorStatus {
  configured: boolean;
  connected: boolean;
  ip?: string;
  device?: { level?: number; acked?: boolean } | null;
  error?: string;
  last_delivery?: { sent: boolean; error?: string | null; level?: number; zone?: string; count?: number };
}

export function ActuatorPanel() {
  const [ip, setIp] = useState('');
  const [status, setStatus] = useState<ActuatorStatus | null>(null);
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch('/api/v1/actuator/status');
        const data: ActuatorStatus = await response.json();
        if (!active) return;
        setStatus(data);
        if (data.ip) setIp((current) => current || data.ip || '');
      } catch {
        if (active) setStatus(null);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const configure = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setMessage('Saving target…'); setMessageError(false);
    try {
      const response = await fetch('/api/v1/actuator/config', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip: ip.trim() }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail ?? 'Could not configure ESP32');
      setMessage(`Target saved: ${body.ip}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Request failed');
      setMessageError(true);
    } finally { setBusy(false); }
  };

  const deviceLevel = status?.device?.level;
  return (
    <section className="panel actuator-panel">
      <div className="panel-head">
        <div><h2>ESP32 alert unit</h2><span className="panel-sub">HTTP alert dispatch · device ACK</span></div>
        <span className={`connection-state ${status?.connected ? 'is-online' : 'is-offline'}`}><i />{status?.connected ? 'CONNECTED' : status?.configured ? 'UNREACHABLE' : 'NOT SET'}</span>
      </div>
      <form className="actuator-form" onSubmit={configure}>
        <label>ESP32 IP or hostname<input value={ip} onChange={(event) => setIp(event.target.value)} placeholder="192.168.1.42" required /></label>
        <button className="config-button" disabled={busy}>{busy ? 'Saving…' : 'Save target'}</button>
      </form>
      <div className="actuator-readout">
        <div><span>Device level</span><b>{deviceLevel == null ? '—' : `Level ${deviceLevel}`}</b></div>
        <div><span>Marshal ACK</span><b>{status?.device?.acked == null ? '—' : status.device.acked ? 'Acknowledged' : 'Waiting'}</b></div>
        <div><span>Last dispatch</span><b>{status?.last_delivery?.sent ? `Level ${status.last_delivery.level} · Zone ${status.last_delivery.zone}` : status?.last_delivery?.error || 'No alert sent'}</b></div>
      </div>
      {message && <p className={`config-message ${messageError ? 'is-error' : 'is-success'}`} role={messageError ? 'alert' : 'status'}>{message}</p>}
      {status?.error && <p className="actuator-error">{status.error}</p>}
    </section>
  );
}
