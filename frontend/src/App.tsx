import { useCallback, useState } from 'react';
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

export function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [activePage, setActivePage] = useState<DashboardPage>('live');
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const handleSplashComplete = useCallback(() => setShowSplash(false), []);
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
    setActivePage('live');
    setDemoMode(false);
    dismissToast();
  };

  return (
    <>
      {showSplash && <SplashScreen onComplete={handleSplashComplete} />}
      <div className={`wrap ${showSplash ? 'is-masked' : 'is-ready'}`} aria-hidden={showSplash}>
        <Header activePage={activePage} menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen((open) => !open)}
          onNavigate={(page) => { setActivePage(page); setMenuOpen(false); }} />
        {activePage === 'live' && <div className={`mode-toolbar ${demoMode ? 'demo-active' : ''}`}>
          {demoMode && <b>Simulation demo</b>}
          <button type="button" className="mode-toggle" aria-pressed={demoMode} onClick={() => setDemoMode((value) => !value)}>
            {demoMode ? 'Return to live video' : 'Play demo'}
          </button>
        </div>}
        <main key={`${activePage}-${demoMode}`} className={`page-enter page-${activePage} ${activePage === 'live' && !demoMode ? 'is-live' : ''}`}>
          {activePage === 'live' && !demoMode && <LiveVideoPanel onConfigureUpload={() => setActivePage('backend')}
            selectedCameraId={selectedCameraId} onCameraChange={setSelectedCameraId} />}
          {activePage === 'esp32' && <ActuatorPanel />}
          {activePage === 'backend' && <div className="backend-page-content"><BackendPanel /><VisionConfigPanel onCameraAdded={(cameraId) => {
            setSelectedCameraId(cameraId); setActivePage('live'); setDemoMode(false);
          }} /></div>}
          {activePage === 'live' && demoMode && <>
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

      {activePage === 'live' && demoMode && <AlertToast toast={snapshot.toast}
        zone={snapshot.payload.zone_id.replace(/^zone_/, '').toUpperCase()}
        count={snapshot.payload.people_count} onActivateSensors={activateSensors}
        onCheckLiveFeed={checkLiveFeed} />}
    </>
  );
}

export default App;
