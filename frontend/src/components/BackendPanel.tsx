import { useEffect, useState } from 'react';

interface BackendInfo {
  online: boolean;
  cameraCount: number;
  activeCameras: number;
  calibratedZones: number;
  roiZones: number;
  modelLoaded: boolean;
  error: string | null;
}

export function BackendPanel() {
  const [info, setInfo] = useState<BackendInfo>({
    online: false, cameraCount: 0, activeCameras: 0, calibratedZones: 0,
    roiZones: 0, modelLoaded: false, error: null,
  });

  useEffect(() => {
    let alive = true;
    const sync = async () => {
      try {
        const [healthResponse, pipelineResponse, zonesResponse, modelResponse] = await Promise.all([
          fetch('/health'), fetch('/api/v1/pipeline'), fetch('/api/v1/zones'), fetch('/api/v1/vision/model'),
        ]);
        if (!healthResponse.ok || !pipelineResponse.ok || !zonesResponse.ok || !modelResponse.ok) throw new Error('Backend returned an error');
        const pipeline = await pipelineResponse.json();
        const zones = await zonesResponse.json();
        const model = await modelResponse.json();
        if (alive) setInfo({
          online: true,
          cameraCount: pipeline.cameras.length,
          activeCameras: pipeline.cameras.filter((camera: { status: string }) => camera.status === 'ACTIVE').length,
          calibratedZones: zones.filter((zone: { calibrated: boolean }) => zone.calibrated).length,
          roiZones: zones.filter((zone: { roi_configured: boolean }) => zone.roi_configured).length,
          modelLoaded: model.loaded,
          error: null,
        });
      } catch (error) {
        if (alive) setInfo((prev) => ({ ...prev, online: false, error: error instanceof Error ? error.message : 'Connection failed' }));
      }
    };
    void sync();
    const timer = window.setInterval(() => void sync(), 1500);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  return (
    <section className="panel backend-panel" aria-live="polite">
      <div className="panel-head">
        <h2>Edge backend</h2>
        <span className={`connection-state ${info.online ? 'is-online' : 'is-offline'}`}>
          <i />{info.online ? 'CONNECTED' : 'OFFLINE'}
        </span>
      </div>
      <div className="backend-grid">
        <div><span className="metric-label">API</span><b>FastAPI · localhost:8000</b></div>
        <div><span className="metric-label">Camera feeds</span><b>{info.activeCameras} active / {info.cameraCount} configured</b></div>
        <div><span className="metric-label">Vision pipeline</span><b>{info.modelLoaded ? 'Person model ready' : 'Model not loaded'} · {info.roiZones} ROIs · {info.calibratedZones} calibrated</b></div>
      </div>
      {info.error && <p className="backend-hint">Start the API with <code>uvicorn app.main:app --reload</code> from <code>backend/</code>.</p>}
    </section>
  );
}
