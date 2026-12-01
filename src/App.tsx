import { AlertToast } from './components/AlertToast';
import { EventLogPanel } from './components/EventLogPanel';
import { FloorPlanPanel } from './components/FloorPlanPanel';
import { Header } from './components/Header';
import { MarshalUnitPanel } from './components/MarshalUnitPanel';
import { TelemetryPanel } from './components/TelemetryPanel';
import { ZoneThresholdsPanel } from './components/ZoneThresholdsPanel';
import { useCrowdSimulation } from './hooks/useCrowdSimulation';

export function App() {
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
  } = useCrowdSimulation();

  const activeZone = snapshot.zones[snapshot.activeZoneIndex];

  return (
    <>
      <div className="wrap">
        <Header />
        <main>
          <div className="col">
            <FloorPlanPanel
              totalPeople={snapshot.totalPeople}
              peakDensity={snapshot.peakDensity}
              tttSeconds={snapshot.tttSeconds}
              shownLevel={snapshot.shownLevel}
              meanSpeed={snapshot.meanSpeed}
              step={snapshot.step}
              play={snapshot.play}
              peopleRef={peopleRef}
              stepRef={stepRef}
              zoneLevelsRef={zoneLevelsRef}
              countsRef={countsRef}
              onSelectScenario={selectScenario}
              onTogglePlay={togglePlay}
            />
            <ZoneThresholdsPanel zones={snapshot.zones} />
          </div>

          <div className="col">
            <MarshalUnitPanel
              shownLevel={snapshot.shownLevel}
              acked={snapshot.acked}
              evacConfirmed={snapshot.evacConfirmed}
              latencyMs={snapshot.latencyMs}
              tttSeconds={snapshot.tttSeconds}
              activeZone={activeZone}
              zoneAZone={snapshot.zones[0]}
              onAcknowledge={acknowledge}
              onConfirmEvacuation={confirmEvacuation}
            />
            <TelemetryPanel topic={snapshot.topic} payload={snapshot.payload} />
            <EventLogPanel logs={snapshot.logs} />
          </div>
        </main>
      </div>

      <AlertToast toast={snapshot.toast} onDismiss={dismissToast} />
    </>
  );
}

export default App;
