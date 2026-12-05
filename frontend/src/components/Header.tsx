import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BrandLogo } from './BrandLogo';

export type DashboardPage = 'live' | 'demo' | 'esp32' | 'backend';

interface HeaderProps {
  activePage: DashboardPage;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onNavigate: (page: DashboardPage) => void;
}

const pages: { id: DashboardPage; title: string }[] = [
  { id: 'live', title: 'Live feed' },
  { id: 'esp32', title: 'ESP32 unit' },
  { id: 'backend', title: 'Backend' },
  { id: 'demo', title: 'Simulation demo' },
];

function PageIcon({ id }: { id: DashboardPage }) {
  if (id === 'live') {
    return (
      <svg className="drawer-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect x="2.5" y="4.5" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="1.6" />
        <path d="M13.5 8.2L17.5 6v8l-4-2.2" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    );
  }
  if (id === 'esp32') {
    return (
      <svg className="drawer-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle cx="10" cy="10" r="2.2" fill="currentColor" />
        <path d="M6.6 6.6a4.8 4.8 0 0 0 0 6.8M13.4 6.6a4.8 4.8 0 0 1 0 6.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M4.1 4.1a8.3 8.3 0 0 0 0 11.8M15.9 4.1a8.3 8.3 0 0 1 0 11.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === 'backend') {
    return (
      <svg className="drawer-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect x="3" y="3.5" width="14" height="5" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
        <rect x="3" y="11.5" width="14" height="5" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="6" cy="6" r="0.9" fill="currentColor" />
        <circle cx="6" cy="14" r="0.9" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className="drawer-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="3" y="3.5" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8.2 7.2L13 10l-4.8 2.8V7.2Z" fill="currentColor" />
    </svg>
  );
}

export function Header({
  activePage,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onNavigate,
}: HeaderProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Partial<Record<DashboardPage, HTMLAnchorElement | null>>>({});
  const closeTimerRef = useRef<number | null>(null);
  const [pillStyle, setPillStyle] = useState<{ top: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const updatePill = () => {
      const el = itemRefs.current[activePage];
      if (el) {
        setPillStyle({ top: el.offsetTop, height: el.offsetHeight });
      }
    };
    updatePill();
    window.addEventListener('resize', updatePill);
    return () => window.removeEventListener('resize', updatePill);
  }, [activePage, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseMenu();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, onCloseMenu]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const handleSelectPage = (pageId: DashboardPage) => {
    onNavigate(pageId);
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    closeTimerRef.current = window.setTimeout(onCloseMenu, reduced ? 0 : 220);
  };

  return (
    <>
      <header>
        <div className="brand">
          <BrandLogo className="brand-logo" label="CiviSense" />
          <div className="brand-divider" aria-hidden="true" />
          <div className="brand-text">
            <h1>
              CiviSense <span className="brand-sub">Crowd Monitoring System</span>
            </h1>
          </div>
        </div>
        <div className="header-menu-wrap">
          <button
            className={`hamburger ${menuOpen ? 'is-open' : ''}`}
            type="button"
            ref={triggerRef}
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
            aria-controls="dashboard-menu"
            onClick={onToggleMenu}
          >
            <span />
            <span />
            <span />
          </button>
        </div>
      </header>

      <div
        className={`drawer-backdrop ${menuOpen ? 'is-open' : ''}`}
        aria-hidden="true"
        onClick={onCloseMenu}
      />

      <aside
        id="dashboard-menu"
        className={`nav-drawer ${menuOpen ? 'is-open' : ''}`}
        aria-label="Dashboard navigation"
        aria-hidden={!menuOpen}
      >
        <div className="drawer-head">
          <span className="drawer-title">CiviSense</span>
          <button
            ref={closeButtonRef}
            type="button"
            className="drawer-close"
            aria-label="Close navigation menu"
            onClick={() => {
              onCloseMenu();
              triggerRef.current?.focus();
            }}
          >
            ×
          </button>
        </div>

        <nav className="drawer-nav" aria-label="Dashboard pages">
          {pillStyle && (
            <div
              className="drawer-active-pill"
              aria-hidden="true"
              style={{
                height: `${pillStyle.height}px`,
                transform: `translateY(${pillStyle.top}px)`,
              }}
            />
          )}
          {pages.map((page) => {
            const isActive = activePage === page.id;
            return (
              <a
                key={page.id}
                ref={(el) => { itemRefs.current[page.id] = el; }}
                href={`#${page.id}`}
                className={`drawer-nav-item ${isActive ? 'active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  handleSelectPage(page.id);
                }}
              >
                <PageIcon id={page.id} />
                <span className="drawer-item-title">{page.title}</span>
              </a>
            );
          })}
        </nav>
      </aside>
    </>
  );
}
