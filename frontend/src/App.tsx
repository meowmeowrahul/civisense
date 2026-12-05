import { useCallback, useEffect, useState } from 'react';
import { AlertToast } from './components/AlertToast';
import { BackendPanel } from './components/BackendPanel';
import { VisionConfigPanel } from './components/VisionConfigPanel';
import { LiveVideoPanel } from './components/LiveVideoPanel';
import { ActuatorPanel } from './components/ActuatorPanel';
import { EventLogPanel } from './components/EventLogPanel';
import { FloorPlanPanel } from './components/FloorPlanPanel';
import { Header, type DashboardPage } from './components/Header';
import { MarshalUnitPanel } from './components/MarshalUnitPanel';
import { SplashScreen } from './components/SplashScreen';
import { TelemetryPanel } from './components/TelemetryPanel';
import { ZoneThresholdsPanel } from './components/ZoneThresholdsPanel';
import { useCrowdSimulation } from './hooks/useCrowdSimulation';

const VALID_PAGES: DashboardPage[] = ['live', 'demo', 'esp32', 'backend'];

function pageFromHash(): DashboardPage {
  const hash = window.location.hash.replace(/^#\/?/, '') as DashboardPage;
  return VALID_PAGES.includes(hash) ? hash : 'live';
}

export function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [activePage, setActivePage] = useState<DashboardPage>(pageFromHash);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const demoMode = activePage === 'demo';
  const handleSplashComplete = useCallback(() => setShowSplash(false), []);

  const selectPage = useCallback((page: DashboardPage) => {
    setActivePage(page);
    const nextHash = `#${page}`;
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
  }, []);

  const navigateTo = useCallback((page: DashboardPage) => {
    selectPage(page);
    setMenuOpen(false);
  }, [selectPage]);

  useEffect(() => {
    const onHashChange = () => {
      setActivePage(pageFromHash());
      setMenuOpen(false);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const {
    snapshot,
    peopleRef,
    stepRef,
    zoneLevelsRef,
    countsRef,
    selectScenario,
    togglePlay,
    acknowledge,
    confirmEvacuation,
    dismissToast,
  } = useCrowdSimulation(demoMode);

  const activeZone = snapshot.zones[snapshot.activeZoneIndex];

  const activateSensors = async () => {
    const response = await fetch('/api/v1/actuator/alert', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        level: snapshot.payload.alert_level,
        zone: snapshot.payload.zone_id.replace(/^zone_/, '').toUpperCase(),
        count: snapshot.payload.people_count,
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail ?? 'Could not send alert to the ESP32');
    dismissToast();
  };

  const checkLiveFeed = () => {
    navigateTo('live');
    dismissToast();
  };

  return (
    <>
      {showSplash && <SplashScreen onComplete={handleSplashComplete} />}
      <div className={`wrap ${showSplash ? 'is-masked' : 'is-ready'}`} aria-hidden={showSplash}>
        <Header
          activePage={activePage}
          menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen((open) => !open)}
          onCloseMenu={() => setMenuOpen(false)}
          onNavigate={selectPage}
        />
        <main
          key={activePage}
          className={`page-enter page-${demoMode ? 'live' : activePage} ${activePage === 'live' ? 'is-live' : ''}`}
        >
          {activePage === 'live' && (
            <LiveVideoPanel
              onConfigureUpload={() => navigateTo('backend')}
              selectedCameraId={selectedCameraId}
              onCameraChange={setSelectedCameraId}
            />
          )}
          {activePage === 'esp32' && <ActuatorPanel />}
          {activePage === 'backend' && (
            <div className="backend-page-content">
              <BackendPanel />
              <VisionConfigPanel
                onCameraAdded={(cameraId) => {
                  setSelectedCameraId(cameraId);
                  navigateTo('live');
                }}
              />
            </div>
          )}
          {demoMode && <>
            <div className="col">
              <FloorPlanPanel
                totalPeople={snapshot.totalPeople} peakDensity={snapshot.peakDensity}
                tttSeconds={snapshot.tttSeconds} shownLevel={snapshot.shownLevel}
                meanSpeed={snapshot.meanSpeed} step={snapshot.step} play={snapshot.play}
                peopleRef={peopleRef} stepRef={stepRef} zoneLevelsRef={zoneLevelsRef}
                countsRef={countsRef} onSelectScenario={selectScenario} onTogglePlay={togglePlay}
              />
              <ZoneThresholdsPanel zones={snapshot.zones} />
            </div>
            <div className="col">
              <MarshalUnitPanel shownLevel={snapshot.shownLevel} acked={snapshot.acked}
                evacConfirmed={snapshot.evacConfirmed} latencyMs={snapshot.latencyMs}
                tttSeconds={snapshot.tttSeconds} activeZone={activeZone} zoneAZone={snapshot.zones[0]}
                onAcknowledge={acknowledge} onConfirmEvacuation={confirmEvacuation} />
              <TelemetryPanel topic={snapshot.topic} payload={snapshot.payload} />
              <EventLogPanel logs={snapshot.logs} />
            </div>
          </>}
        </main>
      </div>

      {demoMode && <AlertToast toast={snapshot.toast}
        zone={snapshot.payload.zone_id.replace(/^zone_/, '').toUpperCase()}
        count={snapshot.payload.people_count} onActivateSensors={activateSensors}
        onCheckLiveFeed={checkLiveFeed} onDismiss={dismissToast} />}
    </>
  );
}

export default App;
