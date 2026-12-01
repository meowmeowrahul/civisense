import { ToastState } from '../data/simulation';

interface AlertToastProps {
  toast: ToastState;
  onDismiss: () => void;
}

export function AlertToast({ toast, onDismiss }: AlertToastProps) {
  const className = `toast${toast.visible ? ' show' : ''}${toast.level === 1 ? ' t1' : ''}`;

  return (
    <div className={className} role="alert" aria-live="assertive">
      <div>
        <b>{toast.title}</b>
        <p>{toast.message}</p>
      </div>
      <button type="button" className="btn" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
