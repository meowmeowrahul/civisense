import { useEffect, useState } from 'react';

interface Camera { camera_id: string; status: string; message?: string | null }

export function LiveVideoPanel() {
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [zoneId, setZoneId] = useState('platform');
  const [connected, setConnected] = useState(true);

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
        setSelectedId((current) => current || next.at(-1)?.camera_id || '');
      } catch {
        if (active) setConnected(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const camera = cameras.find(({ camera_id }) => camera_id === selectedId);
  const stream = selectedId
    ? `/api/v1/cameras/${encodeURIComponent(selectedId)}/stream?zone_id=${encodeURIComponent(zoneId)}`
    : '';

  return (
    <section className="panel live-video-panel">
      <div className="panel-head">
        <div><h2>Live edge view</h2><span className="panel-sub">Local video · person detections overlay</span></div>
        <span className={`connection-state ${connected ? 'is-online' : 'is-offline'}`}><i />{connected ? 'EDGE LINK' : 'API OFFLINE'}</span>
      </div>
      <div className="video-tools">
        <label>Replay camera<select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
          {!cameras.length && <option value="">No uploaded video yet</option>}
          {cameras.map((item) => <option key={item.camera_id} value={item.camera_id}>{item.camera_id} · {item.status}</option>)}
        </select></label>
        <label>Detection zone<input value={zoneId} onChange={(event) => setZoneId(event.target.value)} /></label>
        <span className="video-state">{camera?.status ?? (connected ? 'Waiting for video' : 'Backend disconnected')}</span>
      </div>
      <div className="video-stage">
        {stream ? <img src={stream} alt={`Live camera view for ${selectedId}, with person detection boxes when a model is loaded`} /> :
          <div className="video-empty"><span className="video-crosshair">＋</span><b>Upload a replay clip to begin</b><p>Use the Vision setup panel to add a video. Its feed will appear here with green boxes after a person model is loaded.</p></div>}
      </div>
      <div className="video-legend"><span><i />Person detection</span><span>Processed locally · frames are streamed from the edge API</span></div>
    </section>
  );
}
