import { useState } from 'react';
import { AlertToast } from './components/AlertToast';
import { BackendPanel } from './components/BackendPanel';
import { VisionConfigPanel } from './components/VisionConfigPanel';
import { LiveVideoPanel } from './components/LiveVideoPanel';
import { ActuatorPanel } from './components/ActuatorPanel';
import { EventLogPanel } from './components/EventLogPanel';
import { FloorPlanPanel } from './components/FloorPlanPanel';
import { Header } from './components/Header';
import { MarshalUnitPanel } from './components/MarshalUnitPanel';
import { TelemetryPanel } from './components/TelemetryPanel';
import { ZoneThresholdsPanel } from './components/ZoneThresholdsPanel';
import { useCrowdSimulation } from './hooks/useCrowdSimulation';

export function App() {
  const [demoMode, setDemoMode] = useState(false);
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

  return (
    <>
      <div className="wrap">
        <Header />
        <div className="mode-toolbar">
          <div><b>{demoMode ? 'Simulation demo' : 'Live camera mode'}</b><span>{demoMode ? 'Synthetic crowd and alert telemetry' : 'Uploaded video with edge detection overlay'}</span></div>
          <button type="button" className="mode-toggle" aria-pressed={demoMode} onClick={() => setDemoMode((value) => !value)}>
            {demoMode ? 'Return to live video' : 'Play demo'}
          </button>
        </div>
        <main>
          {!demoMode ? <>
            <div className="col"><LiveVideoPanel /></div>
            <div className="col"><ActuatorPanel /><BackendPanel snapshot={snapshot} /><VisionConfigPanel /></div>
          </> : <>
            <div className="col">
              <FloorPlanPanel
                totalPeople={snapshot.totalPeople} peakDensity={snapshot.peakDensity}
                tttSeconds={snapshot.tttSeconds} shownLevel={snapshot.shownLevel}
                meanSpeed={snapshot.meanSpeed} step={snapshot.step} play={snapshot.play}
                peopleRef={peopleRef} stepRef={stepRef} zoneLevelsRef={zoneLevelsRef}
                countsRef={countsRef} onSelectScenario={selectScenario} onTogglePlay={togglePlay}
              />
              <ZoneThresholdsPanel zones={snapshot.zones} />
              <BackendPanel snapshot={snapshot} />
              <ActuatorPanel />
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

      {demoMode && <AlertToast toast={snapshot.toast} onDismiss={dismissToast} />}
    </>
  );
}

export default App;
