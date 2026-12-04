import logoUrl from '../assets/civisense-logo.png';
import { useEffect, useRef } from 'react';

export type DashboardPage = 'live' | 'esp32' | 'backend';

interface HeaderProps {
  activePage: DashboardPage;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onNavigate: (page: DashboardPage) => void;
}

const pages: { id: DashboardPage; title: string; detail: string }[] = [
  { id: 'live', title: 'Live feed', detail: 'Camera and crowd metrics' },
  { id: 'esp32', title: 'ESP32 unit', detail: 'Alert delivery and ACK' },
  { id: 'backend', title: 'Backend', detail: 'Cameras, model and zones' },
];

export function Header({ activePage, menuOpen, onToggleMenu, onNavigate }: HeaderProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) onToggleMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onToggleMenu();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen, onToggleMenu]);

  return (
    <header>
      <div className="brand">
        <img className="brand-logo" src={logoUrl} alt="CiviSense" />
        <div className="brand-divider" aria-hidden="true" />
        <div className="brand-text">
          <h1>CiviSense - Crowd Monitoring System</h1>
          <p className="venue">Platform Hall</p>
        </div>
      </div>
      <div className="header-menu-wrap" ref={menuRef}>
        <button className={`hamburger ${menuOpen ? 'is-open' : ''}`} type="button"
          ref={triggerRef}
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={menuOpen} aria-controls="dashboard-menu" onClick={onToggleMenu}>
          <span /><span /><span />
        </button>
        {menuOpen && <nav id="dashboard-menu" className="dashboard-menu" aria-label="Dashboard pages">
          {pages.map((page) => <button type="button" key={page.id}
            className={activePage === page.id ? 'active' : ''}
            aria-current={activePage === page.id ? 'page' : undefined}
            onClick={() => onNavigate(page.id)}>
            <b>{page.title}</b><small>{page.detail}</small>
          </button>)}
        </nav>}
      </div>
    </header>
  );
}
