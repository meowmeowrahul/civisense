import { ChangeEvent, MouseEvent, useEffect, useMemo, useRef, useState } from 'react';

type Point = [number, number];
type PickMode = 'roi' | 'calibration';

interface ZonePointPickerProps {
  polygonText: string;
  imagePointsText: string;
  onPolygonChange: (next: string) => void;
  onImagePointsChange: (next: string) => void;
}

interface CameraOption {
  camera_id: string;
  status: string;
}

function parsePoints(text: string): Point[] {
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is [number, number] =>
          Array.isArray(item) &&
          item.length === 2 &&
          typeof item[0] === 'number' &&
          Number.isFinite(item[0]) &&
          typeof item[1] === 'number' &&
          Number.isFinite(item[1]),
      )
      .map(([x, y]) => [Math.round(x), Math.round(y)]);
  } catch {
    return [];
  }
}

export function ZonePointPicker({
  polygonText,
  imagePointsText,
  onPolygonChange,
  onImagePointsChange,
}: ZonePointPickerProps) {
  const [mode, setMode] = useState<PickMode>('roi');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [cameras, setCameras] = useState<CameraOption[]>([]);
  const [selectedCamera, setSelectedCamera] = useState('');
  const [hoverPoint, setHoverPoint] = useState<Point | null>(null);
  const [error, setError] = useState('');
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const roiPoints = useMemo(() => parsePoints(polygonText), [polygonText]);
  const calPoints = useMemo(() => parsePoints(imagePointsText), [imagePointsText]);

  useEffect(() => {
    let active = true;
    const loadCameras = async () => {
      try {
        const res = await fetch('/api/v1/pipeline');
        if (!res.ok) return;
        const data = await res.json();
        if (!active || !Array.isArray(data.cameras)) return;
        setCameras(data.cameras);
        setSelectedCamera((prev) =>
          data.cameras.some((c: CameraOption) => c.camera_id === prev)
            ? prev
            : data.cameras[0]?.camera_id ?? '',
        );
      } catch {
        /* ignore offline backend */
      }
    };
    void loadCameras();
    return () => {
      active = false;
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (!imageUrl) {
      loadedImageRef.current = null;
      setImageSize(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      loadedImageRef.current = img;
      setImageSize({ width: img.naturalWidth, height: img.naturalHeight });
      setError('');
    };
    img.onerror = () => {
      if (cancelled) return;
      setError('Could not decode the selected image.');
    };
    img.src = imageUrl;
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = loadedImageRef.current;
    if (!canvas || !img || !imageSize) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height } = imageSize;
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(img, 0, 0, width, height);

    const scale = Math.max(1, Math.max(width, height) / 680);

    const drawShape = (
      points: Point[],
      prefix: string,
      strokeColor: string,
      fillColor: string,
      active: boolean,
    ) => {
      if (!points.length) return;
      ctx.save();
      ctx.strokeStyle = strokeColor;
      ctx.fillStyle = fillColor;
      ctx.lineWidth = (active ? 2.5 : 1.6) * scale;
      ctx.globalAlpha = active ? 1 : 0.72;

      ctx.beginPath();
      points.forEach(([x, y], index) => {
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      if (points.length >= 3) {
        ctx.closePath();
        ctx.fill();
      }
      ctx.stroke();

      const radius = 5 * scale;
      const fontPx = Math.round(12 * scale);
      ctx.font = `600 ${fontPx}px "IBM Plex Mono", monospace`;
      ctx.textBaseline = 'middle';

      points.forEach(([x, y], index) => {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();
        ctx.strokeStyle = '#071723';
        ctx.lineWidth = 1.5 * scale;
        ctx.stroke();

        const label = `${prefix}${index + 1} (${x},${y})`;
        const textWidth = ctx.measureText(label).width;
        const padX = 5 * scale;
        const boxW = textWidth + padX * 2;
        const boxH = fontPx + 6 * scale;
        const labelX = Math.min(Math.max(4, x + 8 * scale), width - boxW - 4);
        const labelY = y - boxH - 4 * scale < 4 ? y + 8 * scale : y - boxH - 4 * scale;

        ctx.fillStyle = 'rgba(7, 23, 35, 0.84)';
        ctx.fillRect(labelX, labelY, boxW, boxH);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, labelX + padX, labelY + boxH / 2);
      });
      ctx.restore();
    };

    drawShape(roiPoints, 'R', '#30dc61', 'rgba(48, 220, 97, 0.16)', mode === 'roi');
    drawShape(calPoints, 'C', '#ffb020', 'rgba(255, 176, 32, 0.14)', mode === 'calibration');
  }, [imageSize, roiPoints, calPoints, mode]);

  const toNativePoint = (event: MouseEvent<HTMLCanvasElement>): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas || !imageSize) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.min(
      imageSize.width,
      Math.max(0, Math.round(((event.clientX - rect.left) / rect.width) * imageSize.width)),
    );
    const y = Math.min(
      imageSize.height,
      Math.max(0, Math.round(((event.clientY - rect.top) / rect.height) * imageSize.height)),
    );
    return [x, y];
  };

  const handleImageUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setImageUrl(url);
  };

  const grabCameraFrame = async () => {
    if (!selectedCamera) return;
    setLoadingSnapshot(true);
    setError('');
    try {
      const response = await fetch(
        `/api/v1/cameras/${encodeURIComponent(selectedCamera)}/snapshot?t=${Date.now()}`,
      );
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail ?? 'Could not capture frame from camera');
      }
      const blob = await response.blob();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      setImageUrl(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not capture frame');
    } finally {
      setLoadingSnapshot(false);
    }
  };

  const handleCanvasClick = (event: MouseEvent<HTMLCanvasElement>) => {
    const pt = toNativePoint(event);
    if (!pt) return;
    if (mode === 'roi') {
      onPolygonChange(JSON.stringify([...roiPoints, pt]));
    } else {
      const next = calPoints.length >= 4 ? [pt] : [...calPoints, pt];
      onImagePointsChange(JSON.stringify(next));
    }
  };

  const undoPoint = () => {
    if (mode === 'roi') {
      onPolygonChange(JSON.stringify(roiPoints.slice(0, -1)));
    } else {
      onImagePointsChange(JSON.stringify(calPoints.slice(0, -1)));
    }
  };

  const clearPoints = () => {
    if (mode === 'roi') onPolygonChange('[]');
    else onImagePointsChange('[]');
  };

  const setFullFrameRoi = () => {
    if (!imageSize) return;
    const { width, height } = imageSize;
    onPolygonChange(JSON.stringify([[0, 0], [width, 0], [width, height], [0, height]]));
  };

  const copyRoiToCalibration = () => {
    if (roiPoints.length !== 4) return;
    onImagePointsChange(JSON.stringify(roiPoints));
    setMode('calibration');
  };

  return (
    <div className="point-picker">
      <div className="point-picker-toolbar">
        <div className="source-switch point-picker-mode" role="group" aria-label="Click target">
          <button
            type="button"
            className={mode === 'roi' ? 'selected' : ''}
            aria-pressed={mode === 'roi'}
            onClick={() => setMode('roi')}
          >
            Pick ROI ({roiPoints.length} pts)
          </button>
          <button
            type="button"
            className={mode === 'calibration' ? 'selected' : ''}
            aria-pressed={mode === 'calibration'}
            onClick={() => setMode('calibration')}
          >
            Pick Calibration ({calPoints.length}/4)
          </button>
        </div>

        <label className="picker-file-button">
          <span>Load image</span>
          <input type="file" accept="image/*" onChange={handleImageUpload} />
        </label>

        {cameras.length > 0 && (
          <div className="picker-camera-grab">
            <select
              aria-label="Camera for frame snapshot"
              value={selectedCamera}
              onChange={(e) => setSelectedCamera(e.target.value)}
            >
              {cameras.map((cam) => (
                <option key={cam.camera_id} value={cam.camera_id}>
                  {cam.camera_id}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="config-button secondary-config-button"
              disabled={loadingSnapshot || !selectedCamera}
              onClick={() => void grabCameraFrame()}
            >
              {loadingSnapshot ? 'Grabbing…' : 'Grab camera frame'}
            </button>
          </div>
        )}
      </div>

      {imageSize ? (
        <>
          <div className="point-picker-stage">
            <canvas
              ref={canvasRef}
              onClick={handleCanvasClick}
              onMouseMove={(event) => setHoverPoint(toNativePoint(event))}
              onMouseLeave={() => setHoverPoint(null)}
            />
          </div>
          <div className="point-picker-meta">
            <span>
              Native: <b>{imageSize.width} × {imageSize.height}</b> px
              {hoverPoint ? <> · Cursor: <b>({hoverPoint[0]}, {hoverPoint[1]})</b></> : null}
              {mode === 'calibration' && calPoints.length === 4 ? ' · 4/4 set (next click restarts)' : ''}
            </span>
            <div className="point-picker-actions">
              <button type="button" className="zone-apply-button" onClick={undoPoint}>Undo</button>
              <button type="button" className="zone-apply-button" onClick={clearPoints}>Clear</button>
              <button type="button" className="zone-apply-button" onClick={setFullFrameRoi}>Full frame ROI</button>
              {roiPoints.length === 4 && (
                <button type="button" className="zone-apply-button" onClick={copyRoiToCalibration}>
                  Copy 4 ROI → Calibration
                </button>
              )}
            </div>
          </div>
        </>
      ) : (
        <p className="point-picker-hint">
          Load a screenshot/image or grab a frame from a running camera, then click directly on the image to auto-fill ROI or 4-point calibration coordinates in exact native pixels.
        </p>
      )}
      {error && <p className="config-message is-error" role="alert">{error}</p>}
    </div>
  );
}
