import { useEffect, useRef, useState } from 'react';

interface Camera { camera_id: string; status: string; message?: string | null }
interface Analytics {
  detection_count: number;
  density_per_sqm: number | null;
  alert_level: number;
  net_inflow_per_min: number | null;
  ttt_seconds: number | null;
  inference_fps: number;
  model_loaded: boolean;
  error: string | null;
}

export function LiveVideoPanel({ onConfigureUpload, selectedCameraId, onCameraChange }: {
  onConfigureUpload: () => void;
  selectedCameraId: string;
  onCameraChange: (cameraId: string) => void;
}) {
  const [cameras, setCameras] = useState<Camera[]>([]);
  const selectedId = selectedCameraId;
  const [zoneId, setZoneId] = useState('platform');
  const [connected, setConnected] = useState(true);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [activating, setActivating] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const statusButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!statusOpen) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setStatusOpen(false);
        statusButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [statusOpen]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch('/api/v1/pipeline');
        if (!response.ok) throw new Error('API unavailable');
        const data = await response.json();
        if (!active) return;
        const next: Camera[] = data.cameras;
        setCameras(next);
        setConnected(true);
        if (!selectedId && next.length) onCameraChange(next.at(-1)!.camera_id);
      } catch {
        if (active) setConnected(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selectedId, onCameraChange]);

  useEffect(() => {
    if (!selectedId) { setAnalytics(null); return; }
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/v1/cameras/${encodeURIComponent(selectedId)}/analytics`);
        if (!response.ok) throw new Error('Analytics unavailable');
        const data: Analytics = await response.json();
        if (active) setAnalytics(data);
      } catch { if (active) setAnalytics(null); }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selectedId]);

  const stream = selectedId
    ? `/api/v1/cameras/${encodeURIComponent(selectedId)}/stream?zone_id=${encodeURIComponent(zoneId)}`
    : '';

  const activateSensors = async () => {
    const level = analytics?.alert_level || 1;
    const count = analytics?.detection_count ?? 0;
    setActivating(true);
    setActionMessage('Sending alert to ESP32…');
    try {
      const response = await fetch('/api/v1/actuator/alert', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level, zone: zoneId, count }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.detail ?? 'Alert delivery failed');
      setActionMessage(`Level ${level} alert sent to ESP32.`);
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : 'Alert delivery failed');
    } finally { setActivating(false); }
  };

  const closeStatus = () => {
    setStatusOpen(false);
    statusButtonRef.current?.focus();
  };

  return (
    <section className="panel live-video-panel">
      <div className="panel-head">
        <div><h2>Live feed</h2></div>
        <span className={`connection-state ${connected ? 'is-online' : 'is-offline'}`}><i />{connected ? 'EDGE LINK' : 'API OFFLINE'}</span>
      </div>
      <div className="video-tools">
        <label>Camera<select value={selectedId} onChange={(event) => onCameraChange(event.target.value)}>
          {!cameras.length && <option value="">No uploaded video yet</option>}
          {cameras.map((item) => <option key={item.camera_id} value={item.camera_id}>{item.camera_id}</option>)}
        </select></label>
        <label>Detection zone<input value={zoneId} onChange={(event) => setZoneId(event.target.value)} /></label>
        <button ref={statusButtonRef} type="button"
          className={`video-state ${analytics?.model_loaded ? `crowd-level-${analytics.alert_level}` : 'crowd-level-unknown'}`}
          aria-label={`Open live crowd status, ${analytics?.model_loaded ? `${analytics.detection_count} people, alert level ${analytics.alert_level}` : 'count unavailable'}`}
          onClick={() => { setActionMessage(''); setStatusOpen(true); }}>
          <span className="crowd-state-dot" aria-hidden="true" />
          <span>Live crowd · {analytics?.model_loaded ? `${analytics.detection_count} people` : 'count unavailable'}</span>
          <svg className="crowd-arrow" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M10 5l5 5-5 5" /></svg>
        </button>
      </div>
      <div className="video-stage">
        {stream ? <img src={stream} alt={`Live camera view for ${selectedId}, with person detection boxes when a model is loaded`} /> :
          <button type="button" className="video-empty" onClick={onConfigureUpload}>
            <span className="video-crosshair" aria-hidden="true">＋</span><b>Upload a replay clip to begin</b>
            <p>Open backend setup to add a video. A loaded person model adds green detection boxes.</p>
          </button>}
      </div>
      <div className="live-metrics" aria-live="polite">
        <div><span>People tracked</span><b>{analytics?.model_loaded ? analytics.detection_count : '—'}</b></div>
        <div><span>Zone density</span><b>{analytics?.density_per_sqm == null ? 'Uncalibrated' : `${analytics.density_per_sqm.toFixed(2)} /m²`}</b></div>
        <div><span>Time to Level 2</span><b>{analytics?.ttt_seconds == null ? '—' : `~${analytics.ttt_seconds}s`}</b></div>
        <div><span>Net inflow</span><b>{analytics?.net_inflow_per_min == null ? '—' : `${analytics.net_inflow_per_min.toFixed(1)} /min`}</b></div>
        <div><span>Inference</span><b>{analytics?.model_loaded ? `${analytics.inference_fps.toFixed(1)} FPS` : 'Model not loaded'}</b></div>
      </div>
      <div className="video-legend"><span><i />Person detection</span></div>
      {statusOpen && <div className="crowd-status-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeStatus(); }}>
        <section className="crowd-status-dialog" role="dialog" aria-modal="true" aria-labelledby="crowd-status-title">
          <button ref={closeButtonRef} className="crowd-status-close" type="button" aria-label="Close crowd status" onClick={closeStatus}>×</button>
          <span className="alert-level">LIVE ZONE STATUS</span>
          <h2 id="crowd-status-title">Crowd status · Zone {zoneId}</h2>
          {!analytics?.model_loaded && <p className="crowd-status-note">Occupancy is unavailable. Manual activation will send a Level 1 advisory.</p>}
          <div className="crowd-status-metrics">
            <div><span>People detected</span><b>{analytics?.model_loaded ? analytics.detection_count : '—'}</b></div>
            <div><span>Alert level</span><b>{analytics?.model_loaded ? `Level ${analytics.alert_level}` : '—'}</b></div>
            <div><span>Density</span><b>{analytics?.density_per_sqm == null ? 'Uncalibrated' : `${analytics.density_per_sqm.toFixed(2)} /m²`}</b></div>
            <div><span>Time to Level 2</span><b>{analytics?.ttt_seconds == null ? '—' : `~${analytics.ttt_seconds}s`}</b></div>
          </div>
          <button type="button" className="btn activate-button crowd-activate" disabled={activating}
            onClick={() => void activateSensors()}>{activating ? 'Sending…' : 'Activate Sensors'}</button>
          {analytics?.model_loaded && !analytics.alert_level && <p className="crowd-status-note">No active crowd alert. Manual activation sends a Level 1 advisory.</p>}
          {actionMessage && <p className={`crowd-action-message ${actionMessage.includes('failed') || actionMessage.includes('Configure') ? 'is-error' : ''}`} role="status">{actionMessage}</p>}
        </section>
      </div>}
    </section>
  );
}
