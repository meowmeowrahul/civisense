import { FormEvent, useCallback, useEffect, useState } from 'react';
import { ZonePointPicker } from './ZonePointPicker';

const defaultImagePoints = '[[120,80],[980,80],[1120,680],[60,680]]';
const defaultGroundPoints = '[[0,0],[12,0],[12,8],[0,8]]';
const defaultPolygon = '[[120,80],[980,80],[1120,680],[60,680]]';

interface UploadedFile {
  filename: string;
  size_bytes: number;
  modified_at: string;
  in_use: boolean;
}

interface UploadsResponse {
  models: UploadedFile[];
  videos: UploadedFile[];
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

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

export function VisionConfigPanel({ onCameraAdded }: { onCameraAdded: (cameraId: string) => void }) {
  const [zoneId, setZoneId] = useState('platform');
  const [imagePoints, setImagePoints] = useState(defaultImagePoints);
  const [groundPoints, setGroundPoints] = useState(defaultGroundPoints);
  const [polygon, setPolygon] = useState(defaultPolygon);
  const [area, setArea] = useState('96');
  const [thresholds, setThresholds] = useState(['1.5', '2.5', '4']);
  const [confidence, setConfidence] = useState('0.35');
  const [imgsz, setImgsz] = useState('960');
  const [cameraId, setCameraId] = useState('replay-1');
  const [sourceMode, setSourceMode] = useState<'upload' | 'camera'>('upload');
  const [cameraType, setCameraType] = useState<'webcam' | 'rtsp'>('webcam');
  const [cameraSource, setCameraSource] = useState('0');
  const [uploads, setUploads] = useState<UploadsResponse>({ models: [], videos: [] });
  const [selectedModelFile, setSelectedModelFile] = useState('');
  const [selectedVideoFile, setSelectedVideoFile] = useState('');
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'info' | 'success' | 'error'>('info');
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('Working…');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  const refreshUploads = useCallback(async () => {
    try {
      const response = await fetch('/api/v1/uploads');
      if (!response.ok) return;
      const data: UploadsResponse = await response.json();
      setUploads(data);
      setSelectedModelFile((prev) => (data.models.some((m) => m.filename === prev) ? prev : data.models[0]?.filename ?? ''));
      setSelectedVideoFile((prev) => (data.videos.some((v) => v.filename === prev) ? prev : data.videos[0]?.filename ?? ''));
    } catch {
      /* ignore transient fetch failure */
    }
  }, []);

  useEffect(() => {
    void refreshUploads();
  }, [refreshUploads]);

  const run = async (label: string, action: () => Promise<string>) => {
    setBusy(true);
    setUploadProgress(null);
    setBusyLabel(label);
    setMessage(label);
    setMessageType('info');
    try {
      setMessage(await action());
      setMessageType('success');
      await refreshUploads();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Request failed');
      setMessageType('error');
    } finally {
      setBusy(false);
      setBusyLabel('Working…');
      setUploadProgress(null);
    }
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
      return `Loaded ${result.filename} · ${result.imgsz}px inference · ${result.confidence} confidence${result.deduplicated ? ' (reused existing file)' : ''}.`;
    });
  };

  const loadExistingModel = async () => {
    if (!selectedModelFile) return;
    await run('Loading saved model…', async () => {
      const result = await readResponse(await fetch('/api/v1/uploads/model/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: selectedModelFile, confidence: Number(confidence), imgsz: Number(imgsz) }),
      }));
      return `Loaded ${result.filename} · ${result.imgsz}px inference · ${result.confidence} confidence.`;
    });
  };

  const deleteUploadedFile = async (filename: string) => {
    if (!filename) return;
    await run(`Deleting ${filename}…`, async () => {
      const response = await fetch(`/api/v1/uploads/${encodeURIComponent(filename)}`, { method: 'DELETE' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail ?? `Delete failed (${response.status})`);
      }
      return `Deleted ${filename}.`;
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
      onCameraAdded(String(result.camera_id));
      return `Replay camera ${result.camera_id} registered${result.deduplicated ? ' (reused existing clip)' : ''}.`;
    });
  };

  const useExistingVideo = async () => {
    if (!selectedVideoFile) return;
    await run('Adding saved replay…', async () => {
      const result = await readResponse(await fetch('/api/v1/uploads/video/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: selectedVideoFile, camera_id: cameraId, zone_id: zoneId }),
      }));
      onCameraAdded(String(result.camera_id));
      return `Replay camera ${result.camera_id} registered from ${result.filename}.`;
    });
  };

  const connectCamera = async () => run('Connecting camera…', async () => {
    const result = await readResponse(await fetch('/api/v1/cameras', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ camera_id: cameraId, source: cameraSource.trim(), zone_id: zoneId }),
    }));
    onCameraAdded(String(result.camera_id));
    return `Camera ${result.camera_id} registered.`;
  });

  return (
    <section className="panel vision-config">
      <div className="panel-head">
        <h2>Vision setup</h2><span className="panel-sub">Local camera and model configuration</span>
      </div>
      <form onSubmit={saveGeometry} className="config-form">
        <h3>Zone geometry</h3>
        <label>Zone ID<input value={zoneId} onChange={(e) => setZoneId(e.target.value)} required /></label>
        <ZonePointPicker
          polygonText={polygon}
          imagePointsText={imagePoints}
          onPolygonChange={setPolygon}
          onImagePointsChange={setImagePoints}
        />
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
          <p>Use local Ultralytics weights (.onnx preferred, .pt, .engine), up to 500 MB. Larger input helps detect distant people.</p>
          {uploads.models.length > 0 && (
            <div className="saved-uploads">
              <label>Saved models
                <select value={selectedModelFile} onChange={(e) => setSelectedModelFile(e.target.value)}>
                  {uploads.models.map((item) => (
                    <option key={item.filename} value={item.filename}>
                      {item.filename} ({formatSize(item.size_bytes)}){item.in_use ? ' · active' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div className="saved-upload-actions">
                <button type="button" className="config-button secondary-config-button" disabled={busy || !selectedModelFile} onClick={() => void loadExistingModel()}>
                  Load saved
                </button>
                <button type="button" className="config-button danger-config-button" disabled={busy || !selectedModelFile} onClick={() => void deleteUploadedFile(selectedModelFile)}>
                  Delete
                </button>
              </div>
            </div>
          )}
          <label>Upload model file<input name="model" type="file" accept=".onnx,.pt,.engine" required /></label>
          <label>Confidence threshold<input type="number" min="0" max="1" step="0.05" value={confidence} onChange={(e) => setConfidence(e.target.value)} /></label>
          <label>Inference image size<select value={imgsz} onChange={(e) => setImgsz(e.target.value)}>
            <option value="640">640 px · fastest (edge)</option>
            <option value="960">960 px · balanced</option>
            <option value="1280">1280 px · more detail, slower</option>
          </select></label>
          <button type="button" className="config-button secondary-config-button" disabled={busy} onClick={() => void applyModelSettings()}>{busy && busyLabel === 'Applying model settings…' ? busyLabel : 'Apply to loaded model'}</button>
          <button className="config-button" disabled={busy}>{busy && busyLabel === 'Uploading and loading model…' ? busyLabel : 'Upload and load model'}</button>
        </form>
        <section className="upload-card">
          <h3>Camera source</h3>
          <p>Use a replay clip, attached webcam, or IP camera stream.</p>
          <div className="source-switch" role="group" aria-label="Camera source type">
            <button type="button" className={sourceMode === 'upload' ? 'selected' : ''} aria-pressed={sourceMode === 'upload'} onClick={() => setSourceMode('upload')}>Upload replay</button>
            <button type="button" className={sourceMode === 'camera' ? 'selected' : ''} aria-pressed={sourceMode === 'camera'} onClick={() => setSourceMode('camera')}>Connect camera</button>
          </div>
          <label>Camera ID<input value={cameraId} onChange={(e) => setCameraId(e.target.value)} required /></label>
          {sourceMode === 'upload' ? <div className="source-form">
            {uploads.videos.length > 0 && (
              <div className="saved-uploads">
                <label>Saved replay clips
                  <select value={selectedVideoFile} onChange={(e) => setSelectedVideoFile(e.target.value)}>
                    {uploads.videos.map((item) => (
                      <option key={item.filename} value={item.filename}>
                        {item.filename} ({formatSize(item.size_bytes)}){item.in_use ? ' · in use' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="saved-upload-actions">
                  <button type="button" className="config-button secondary-config-button" disabled={busy || !selectedVideoFile || !cameraId.trim()} onClick={() => void useExistingVideo()}>
                    Use saved clip
                  </button>
                  <button type="button" className="config-button danger-config-button" disabled={busy || !selectedVideoFile} onClick={() => void deleteUploadedFile(selectedVideoFile)}>
                    Delete
                  </button>
                </div>
              </div>
            )}
            <form onSubmit={uploadVideo} className="source-form">
              <label>Upload video file<input name="video" type="file" accept=".mp4,.avi,.mov,.mkv" required /></label>
              <button className="config-button" disabled={busy}>{busy && busyLabel === 'Uploading replay…' ? busyLabel : 'Upload and add camera'}</button>
            </form>
          </div> : <div className="source-form">
            <label>Connection type<select value={cameraType} onChange={(e) => {
              const type = e.target.value as 'webcam' | 'rtsp'; setCameraType(type); setCameraSource(type === 'webcam' ? '0' : 'rtsp://');
            }}><option value="webcam">Attached webcam</option><option value="rtsp">RTSP / IP camera</option></select></label>
            <label>{cameraType === 'webcam' ? 'Device index' : 'Stream URL'}<input value={cameraSource} onChange={(e) => setCameraSource(e.target.value)} placeholder={cameraType === 'webcam' ? '0' : 'rtsp://camera-address/stream'} /></label>
            <button type="button" className="config-button" disabled={busy || !cameraSource.trim()} onClick={() => void connectCamera()}>{busy && busyLabel === 'Connecting camera…' ? busyLabel : 'Connect camera'}</button>
          </div>}
        </section>
      </div>
      {busy && uploadProgress !== null && <div className="upload-progress" role="status"><div><span>{busyLabel}</span><b>{uploadProgress}%</b></div><progress value={uploadProgress} max="100" /></div>}
      {message && <p className={`config-message is-${messageType}`} role={messageType === 'error' ? 'alert' : 'status'}>{message}</p>}
    </section>
  );
}
