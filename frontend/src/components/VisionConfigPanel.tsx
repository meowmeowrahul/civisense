import { FormEvent, useState } from 'react';

const defaultImagePoints = '[[120,80],[980,80],[1120,680],[60,680]]';
const defaultGroundPoints = '[[0,0],[12,0],[12,8],[0,8]]';
const defaultPolygon = '[[120,80],[980,80],[1120,680],[60,680]]';

async function readResponse(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail ?? `Request failed (${response.status})`);
  return body;
}

function uploadWithProgress(url: string, data: FormData, onProgress: (value: number) => void): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onerror = () => reject(new Error('Upload failed. Check the backend connection and try again.'));
    request.onload = () => {
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(request.responseText); } catch { /* handled as request error below */ }
      if (request.status < 200 || request.status >= 300) reject(new Error(String(body.detail ?? `Upload failed (${request.status})`)));
      else resolve(body);
    };
    request.send(data);
  });
}

export function VisionConfigPanel() {
  const [zoneId, setZoneId] = useState('platform');
  const [imagePoints, setImagePoints] = useState(defaultImagePoints);
  const [groundPoints, setGroundPoints] = useState(defaultGroundPoints);
  const [polygon, setPolygon] = useState(defaultPolygon);
  const [area, setArea] = useState('96');
  const [thresholds, setThresholds] = useState(['1.5', '2.5', '4']);
  const [confidence, setConfidence] = useState('0.35');
  const [imgsz, setImgsz] = useState('960');
  const [cameraId, setCameraId] = useState('replay-1');
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'info' | 'success' | 'error'>('info');
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('Working…');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  const run = async (label: string, action: () => Promise<string>) => {
    setBusy(true);
    setUploadProgress(null);
    setBusyLabel(label);
    setMessage(label);
    setMessageType('info');
    try { setMessage(await action()); setMessageType('success'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Request failed'); setMessageType('error'); }
    finally { setBusy(false); setBusyLabel('Working…'); setUploadProgress(null); }
  };

  const saveGeometry = async (event: FormEvent) => {
    event.preventDefault();
    await run('Saving zone…', async () => {
      const roi = await fetch(`/api/v1/zones/${encodeURIComponent(zoneId)}/roi`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zone_id: zoneId, polygon: JSON.parse(polygon) }),
      });
      await readResponse(roi);
      const calibration = await fetch(`/api/v1/zones/${encodeURIComponent(zoneId)}/calibration`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zone_id: zoneId, image_points: JSON.parse(imagePoints),
          ground_points_m: JSON.parse(groundPoints), area_sqm: Number(area),
          thresholds: thresholds.map(Number) }),
      });
      await readResponse(calibration);
      return `ROI and calibration saved for ${zoneId}.`;
    });
  };

  const uploadModel = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('model');
    if (!(file instanceof File) || !file.size) { setMessageType('error'); setMessage('Choose a model file first.'); return; }
    await run('Uploading and loading model…', async () => {
      const data = new FormData(); data.append('file', file); data.append('confidence', confidence); data.append('imgsz', imgsz);
      const result = await uploadWithProgress('/api/v1/uploads/model', data, setUploadProgress);
      return `Loaded ${result.filename} · ${result.imgsz}px inference · ${result.confidence} confidence.`;
    });
  };

  const applyModelSettings = async () => run('Applying model settings…', async () => {
    const result = await readResponse(await fetch('/api/v1/vision/model/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confidence: Number(confidence), imgsz: Number(imgsz) }),
    }));
    return `Inference updated · ${result.imgsz}px · ${result.confidence} confidence.`;
  });

  const uploadVideo = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('video');
    if (!(file instanceof File) || !file.size) { setMessageType('error'); setMessage('Choose a video file first.'); return; }
    await run('Uploading replay…', async () => {
      const data = new FormData(); data.append('file', file); data.append('camera_id', cameraId); data.append('zone_id', zoneId);
      const result = await uploadWithProgress('/api/v1/uploads/video', data, setUploadProgress);
      return `Replay camera ${result.camera_id} registered.`;
    });
  };

  return (
    <section className="panel vision-config">
      <div className="panel-head">
        <h2>Vision setup</h2><span className="panel-sub">Local camera and model configuration</span>
      </div>
      <form onSubmit={saveGeometry} className="config-form">
        <h3>Zone geometry</h3>
        <label>Zone ID<input value={zoneId} onChange={(e) => setZoneId(e.target.value)} required /></label>
        <div className="config-columns">
          <label>ROI polygon · image pixels<textarea value={polygon} onChange={(e) => setPolygon(e.target.value)} required /></label>
          <label>Calibration image points<textarea value={imagePoints} onChange={(e) => setImagePoints(e.target.value)} required /></label>
          <label>Ground points · metres<textarea value={groundPoints} onChange={(e) => setGroundPoints(e.target.value)} required /></label>
        </div>
        <label className="area-field">Floor area · m²<input type="number" min="0.1" step="0.1" value={area} onChange={(e) => setArea(e.target.value)} required /></label>
        <div className="threshold-fields">
          {['Advisory', 'Warning', 'Critical'].map((label, index) => <label key={label}>{label} · people/m²<input type="number" min="0.1" step="0.1" value={thresholds[index]} onChange={(event) => setThresholds((values) => values.map((value, i) => i === index ? event.target.value : value))} required /></label>)}
        </div>
        <button className="config-button" disabled={busy}>{busy && busyLabel === 'Saving zone…' ? busyLabel : 'Save ROI and calibration'}</button>
      </form>

      <div className="upload-grid">
        <form onSubmit={uploadModel} className="upload-card">
          <h3>Person model</h3>
          <p>Upload local Ultralytics weights (.pt, .onnx, .engine), up to 500 MB. Larger input helps detect distant people.</p>
          <label>Model file<input name="model" type="file" accept=".pt,.onnx,.engine" required /></label>
          <label>Confidence threshold<input type="number" min="0" max="1" step="0.05" value={confidence} onChange={(e) => setConfidence(e.target.value)} /></label>
          <label>Inference image size<select value={imgsz} onChange={(e) => setImgsz(e.target.value)}><option value="960">960 px · balanced</option><option value="1280">1280 px · more detail, slower</option></select></label>
          <button type="button" className="config-button secondary-config-button" disabled={busy} onClick={() => void applyModelSettings()}>{busy && busyLabel === 'Applying model settings…' ? busyLabel : 'Apply to loaded model'}</button>
          <button className="config-button" disabled={busy}>{busy && busyLabel === 'Uploading and loading model…' ? busyLabel : 'Upload and load model'}</button>
        </form>
        <form onSubmit={uploadVideo} className="upload-card">
          <h3>Replay video</h3>
          <p>Upload a clip to register it as a local replay camera.</p>
          <label>Camera ID<input value={cameraId} onChange={(e) => setCameraId(e.target.value)} required /></label>
          <label>Video file<input name="video" type="file" accept=".mp4,.avi,.mov,.mkv" required /></label>
          <button className="config-button" disabled={busy}>{busy && busyLabel === 'Uploading replay…' ? busyLabel : 'Upload and add camera'}</button>
        </form>
      </div>
      {busy && uploadProgress !== null && <div className="upload-progress" role="status"><div><span>{busyLabel}</span><b>{uploadProgress}%</b></div><progress value={uploadProgress} max="100" /></div>}
      {message && <p className={`config-message is-${messageType}`} role={messageType === 'error' ? 'alert' : 'status'}>{message}</p>}
    </section>
  );
}
