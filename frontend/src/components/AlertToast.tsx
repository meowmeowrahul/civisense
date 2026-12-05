import { useEffect, useRef, useState } from 'react';
import { ToastState } from '../data/simulation';

interface AlertToastProps {
  toast: ToastState;
  zone: string;
  count: number;
  onActivateSensors: () => Promise<void>;
  onCheckLiveFeed: () => void;
  onDismiss?: () => void;
}

export function AlertToast({ toast, zone, count, onActivateSensors, onCheckLiveFeed, onDismiss }: AlertToastProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const yesRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const critical = toast.level >= 2;

  useEffect(() => {
    setError('');
    if (toast.visible && critical) yesRef.current?.focus();
    if (!toast.visible || !critical) return;
    const keepFocusInside = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        (onDismiss ?? onCheckLiveFeed)();
        return;
      }
      if (event.key !== 'Tab') return;
      const actions = dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
      if (!actions?.length) return;
      const first = actions[0];
      const last = actions[actions.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', keepFocusInside);
    return () => document.removeEventListener('keydown', keepFocusInside);
  }, [critical, toast.visible, toast.level, onDismiss, onCheckLiveFeed]);

  if (!toast.visible) return null;

  const activate = async () => {
    setBusy(true);
    setError('');
    try { await onActivateSensors(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Alert could not be sent'); }
    finally { setBusy(false); }
  };

  if (!critical) {
    return <aside className="advisory-alert" role="status" aria-live="polite">
      <div><b>{toast.title}</b><p>{toast.message}</p></div>
      <button type="button" className="btn" onClick={onCheckLiveFeed}>Check Live Feed</button>
    </aside>;
  }

  return (
    <div className="alert-backdrop">
      <section ref={dialogRef} className="alert-dialog" role="alertdialog" aria-modal="true"
        aria-labelledby="crowd-alert-title" aria-describedby="crowd-alert-message">
        <span className={`alert-level level-${toast.level}`}>{toast.level === 3 ? 'LEVEL 3 · CRITICAL' : 'LEVEL 2 · WARNING'}</span>
        <h2 id="crowd-alert-title">Crowd critical detected</h2>
        <p id="crowd-alert-message">{toast.message}</p>
        <p className="activate-prompt">Activate sensors for Zone {zone}? {count} people detected.</p>
        {error && <p className="alert-error" role="alert">{error}</p>}
        <div className="alert-actions">
          <button ref={yesRef} type="button" className="btn activate-button" disabled={busy} onClick={() => void activate()}>
            {busy ? 'Sending alert…' : 'Yes'}
          </button>
          <button type="button" className="btn check-feed-button" disabled={busy} onClick={onCheckLiveFeed}>
            Check Live Feed
          </button>
        </div>
      </section>
    </div>
  );
}
