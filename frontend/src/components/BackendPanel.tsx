import { useEffect, useRef, useState } from 'react';
import { SimulationSnapshot } from '../hooks/useCrowdSimulation';

interface BackendInfo {
  online: boolean;
  cameraCount: number;
  activeCameras: number;
  calibratedZones: number;
  roiZones: number;
  modelLoaded: boolean;
  lastSync: string | null;
  error: string | null;
}

export function BackendPanel({ snapshot }: { snapshot: SimulationSnapshot }) {
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [info, setInfo] = useState<BackendInfo>({
    online: false, cameraCount: 0, activeCameras: 0, calibratedZones: 0,
    roiZones: 0, modelLoaded: false, lastSync: null, error: null,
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
        const telemetryResponse = await fetch('/api/v1/simulation/telemetry', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scenario: ['Normal', 'Building up', 'Overcrowded', 'Panic surge', 'Cleared'][snapshotRef.current.step],
            people_count: snapshotRef.current.totalPeople,
            peak_density: Number(snapshotRef.current.peakDensity.toFixed(2)),
            alert_level: snapshotRef.current.shownLevel,
            mean_speed_mps: snapshotRef.current.meanSpeed,
            ttt_seconds: snapshotRef.current.tttSeconds,
            zones: snapshotRef.current.zones.map(({ id, count, density, level }) => ({
              zone_id: id.toLowerCase(), people_count: count,
              density_per_sqm: Number(density.toFixed(2)), alert_level: level,
            })),
          }),
        });
        if (!telemetryResponse.ok) throw new Error('Telemetry was rejected');
        if (alive) setInfo({
          online: true,
          cameraCount: pipeline.cameras.length,
          activeCameras: pipeline.cameras.filter((camera: { status: string }) => camera.status === 'ACTIVE').length,
          calibratedZones: zones.filter((zone: { calibrated: boolean }) => zone.calibrated).length,
          roiZones: zones.filter((zone: { roi_configured: boolean }) => zone.roi_configured).length,
          modelLoaded: model.loaded,
          lastSync: new Date().toLocaleTimeString(),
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
        <div><span className="metric-label">Input mode</span><b>Scenario simulator → API</b></div>
        <div><span className="metric-label">Last telemetry sync</span><b>{info.lastSync ?? 'Waiting for connection'}</b></div>
      </div>
      {info.error && <p className="backend-hint">Start the API with <code>uvicorn app.main:app --reload</code> from <code>backend/</code>.</p>}
    </section>
  );
}
