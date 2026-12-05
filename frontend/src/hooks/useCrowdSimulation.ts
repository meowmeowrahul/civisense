import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ALERT_TYPES,
  AlertLevel,
  LogEntry,
  Person,
  SCENARIOS,
  TelemetryPayload,
  ToastState,
  ZONES,
  createInitialCrowd,
  getZoneLevel,
  rampCrowd,
} from '../data/simulation';

export interface ZoneSnapshot {
  id: string;
  name: string;
  kind: string;
  count: number;
  density: number;
  level: AlertLevel;
  thresholds: readonly [number, number, number];
}

export interface SimulationSnapshot {
  step: number;
  play: boolean;
  shownLevel: AlertLevel;
  acked: boolean;
  evacConfirmed: boolean;
  latencyMs: number;
  tttSeconds: number | null;
  totalPeople: number;
  peakDensity: number;
  meanSpeed: number;
  zones: ZoneSnapshot[];
  activeZoneIndex: number;
  topic: string;
  payload: TelemetryPayload;
  logs: LogEntry[];
  toast: ToastState;
}

function formatTime(): string {
  return new Date().toLocaleTimeString('en-GB');
}

function buildToast(
  level: AlertLevel,
  zoneId: string,
  count: number,
  densityStr: string,
  ttt: number | null,
  maxZoneLevel: AlertLevel
): ToastState {
  if (level === 0) {
    return { visible: false, level: 0, title: '', message: '' };
  }
  const titles = [
    '',
    'Advisory: crowd density increasing',
    `Warning: overcrowding in Zone ${zoneId}`,
    `Critical: panic surge in Zone ${zoneId}`,
  ];
  const message =
    level === 1
      ? maxZoneLevel < 1 && ttt !== null
        ? `Zone ${zoneId} projected to reach Level 2 in ~${ttt} s. Throttle entry.`
        : `Zone ${zoneId} approaching advisory threshold (${count} people).`
      : `${count} people at ${densityStr} /m². Hold entry and open relief lane.`;

  return {
    visible: true,
    level,
    title: titles[level],
    message,
  };
}

export function useCrowdSimulation(enabled = true) {
  const peopleRef = useRef<Person[]>(createInitialCrowd());
  const stepRef = useRef(0);
  const shownRef = useRef<AlertLevel>(0);
  const pendRef = useRef<AlertLevel>(0);
  const holdRef = useRef(0);
  const ackedRef = useRef(false);
  const evacRef = useRef(false);
  const speedRef = useRef(0.6);
  const latRef = useRef(0);
  const logIdRef = useRef(1);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const zoneLevelsRef = useRef<[AlertLevel, AlertLevel, AlertLevel]>([0, 0, 0]);
  const countsRef = useRef<[number, number, number]>([14, 10, 4]);

  const [step, setStep] = useState(0);
  const [play, setPlay] = useState(false);

  const appendLog = useCallback((level: AlertLevel, text: string, prev: LogEntry[]): LogEntry[] => {
    const entry: LogEntry = {
      id: logIdRef.current++,
      level,
      time: formatTime(),
      text,
    };
    return [entry, ...prev].slice(0, 25);
  }, []);

  const [snapshot, setSnapshot] = useState<Omit<SimulationSnapshot, 'step' | 'play'>>(() => {
    const counts = [14, 10, 4];
    const zones: ZoneSnapshot[] = ZONES.map((z, i) => ({
      id: z.id,
      name: z.name,
      kind: z.kind,
      count: counts[i],
      density: counts[i] / z.area,
      level: 0,
      thresholds: z.t,
    }));
    return {
      shownLevel: 0,
      acked: false,
      evacConfirmed: false,
      latencyMs: 0,
      tttSeconds: null,
      totalPeople: 28,
      peakDensity: 0.7,
      meanSpeed: 0.6,
      zones,
      activeZoneIndex: 0,
      topic: 'civisense/venue_1/zones/zone_a/alert (retained)',
      payload: {
        status: 'CLEARED',
        zone_id: 'zone_a',
        alert_level: 0,
        alert_type: 'NONE',
        people_count: 14,
        density_per_sqm: 0.7,
        net_inflow_per_min: SCENARIOS[0].inflow,
        ttt_seconds: null,
        mean_speed_mps: 0.6,
      },
      logs: [
        {
          id: 0,
          level: 0,
          time: formatTime(),
          text: 'Monitoring started. All zones normal.',
        },
      ],
      toast: { visible: false, level: 0, title: '', message: '' },
    };
  });

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== undefined) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = undefined;
    }
    setSnapshot((prev) => ({
      ...prev,
      toast: { ...prev.toast, visible: false },
    }));
  }, []);

  const selectScenario = useCallback((index: number) => {
    stepRef.current = index;
    setStep(index);
  }, []);

  const togglePlay = useCallback(() => {
    setPlay((prev) => {
      const next = !prev;
      if (next && stepRef.current === 4) {
        stepRef.current = 0;
        setStep(0);
      }
      return next;
    });
  }, []);

  const acknowledge = useCallback(() => {
    ackedRef.current = true;
    dismissToast();
    setSnapshot((prev) => ({
      ...prev,
      acked: true,
      logs: appendLog(shownRef.current, 'Marshal acknowledged alert. Buzzer silenced.', prev.logs),
    }));
  }, [appendLog, dismissToast]);

  const confirmEvacuation = useCallback(() => {
    evacRef.current = true;
    setSnapshot((prev) => ({
      ...prev,
      evacConfirmed: true,
      logs: appendLog(3, 'Operator confirmed public evacuation alarm.', prev.logs),
    }));
  }, [appendLog]);

  useEffect(() => {
    if (!enabled) {
      if (toastTimerRef.current !== undefined) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = undefined;
      }
      setSnapshot((prev) => (
        prev.toast.visible ? { ...prev, toast: { ...prev.toast, visible: false } } : prev
      ));
      return;
    }
    const rampId = window.setInterval(() => {
      rampCrowd(peopleRef.current, stepRef.current);
    }, 110);

    const tickId = window.setInterval(() => {
      const people = peopleRef.current;
      const counts: [number, number, number] = [0, 0, 0];
      for (const p of people) {
        counts[p.z]++;
      }
      countsRef.current = counts;

      const densities = ZONES.map((z, i) => counts[i] / z.area);
      const levels = ZONES.map((z, i) => getZoneLevel(densities[i], z.t)) as [
        AlertLevel,
        AlertLevel,
        AlertLevel,
      ];
      zoneLevelsRef.current = levels;

      const sc = SCENARIOS[stepRef.current];
      const thr2 = ZONES[0].t[1] * ZONES[0].area;
      let ttt: number | null = null;
      if (levels[0] < 2 && sc.inflow > 0) {
        const s = (thr2 - counts[0]) / (sc.inflow / 60);
        if (s > 0 && s <= 120) ttt = Math.round(s);
      }

      const maxZoneLevel = Math.max(...levels) as AlertLevel;
      const raw = Math.max(maxZoneLevel, ttt !== null ? 1 : 0) as AlertLevel;
      const activeZoneIndex = maxZoneLevel > 0 ? levels.indexOf(maxZoneLevel) : 0;

      let transitionLog: { level: AlertLevel; text: string } | null = null;
      let nextToast: ToastState | null = null;

      if (raw !== shownRef.current) {
        if (raw === pendRef.current) {
          holdRef.current += 1;
        } else {
          pendRef.current = raw;
          holdRef.current = 1;
        }

        if (holdRef.current >= (raw > shownRef.current ? 3 : 5)) {
          shownRef.current = raw;
          holdRef.current = 0;
          ackedRef.current = false;
          latRef.current = 140 + Math.round(Math.random() * 180);
          if (raw < 2) evacRef.current = false;

          const activeCount = counts[activeZoneIndex];
          const activeDensityStr = densities[activeZoneIndex].toFixed(1);
          const zoneId = ZONES[activeZoneIndex].id;

          const text =
            raw === 3
              ? `Level 3 critical: panic surge in Zone ${zoneId} (${activeCount} people, ${activeDensityStr} /m²).`
              : raw === 2
                ? `Level 2 warning: Zone ${zoneId} overcrowded (${activeCount} people, ${activeDensityStr} /m²).`
                : raw === 1
                  ? maxZoneLevel < 1
                    ? `Level 1 advisory: Zone A projected to reach Level 2 in ~${ttt} s.`
                    : `Level 1 advisory: Zone ${zoneId} density rising.`
                  : 'All zones normal. Cleared state published.';

          transitionLog = { level: raw, text };
          nextToast = buildToast(raw, zoneId, activeCount, activeDensityStr, ttt, maxZoneLevel);

          if (toastTimerRef.current !== undefined) {
            window.clearTimeout(toastTimerRef.current);
            toastTimerRef.current = undefined;
          }
          if (raw > 0 && raw < 3) {
            toastTimerRef.current = window.setTimeout(() => {
              setSnapshot((prev) => ({
                ...prev,
                toast: { ...prev.toast, visible: false },
              }));
            }, 9000);
          }
        }
      } else {
        holdRef.current = 0;
        pendRef.current = raw;
      }

      speedRef.current += (sc.sp - speedRef.current) * 0.15;
      const shown = shownRef.current;
      const activeZone = ZONES[activeZoneIndex];
      const activeCount = counts[activeZoneIndex];
      const activeDensity = +densities[activeZoneIndex].toFixed(1);

      setSnapshot((prev) => ({
        shownLevel: shown,
        acked: ackedRef.current,
        evacConfirmed: evacRef.current,
        latencyMs: latRef.current,
        tttSeconds: ttt,
        totalPeople: counts[0] + counts[1] + counts[2],
        peakDensity: Math.max(...densities),
        meanSpeed: +(speedRef.current + (Math.random() - 0.5) * 0.06).toFixed(1),
        zones: ZONES.map((z, i) => ({
          id: z.id,
          name: z.name,
          kind: z.kind,
          count: counts[i],
          density: densities[i],
          level: levels[i],
          thresholds: z.t,
        })),
        activeZoneIndex,
        topic: `civisense/venue_1/zones/zone_${activeZone.id.toLowerCase()}/alert (retained)`,
        payload: {
          status: shown ? 'ACTIVE' : 'CLEARED',
          zone_id: `zone_${activeZone.id.toLowerCase()}`,
          alert_level: shown,
          alert_type: ALERT_TYPES[shown === 1 && ttt !== null && maxZoneLevel < 1 ? 1 : shown],
          people_count: activeCount,
          density_per_sqm: activeDensity,
          net_inflow_per_min: sc.inflow,
          ttt_seconds: ttt,
          mean_speed_mps: +speedRef.current.toFixed(1),
        },
        logs: transitionLog ? appendLog(transitionLog.level, transitionLog.text, prev.logs) : prev.logs,
        toast: nextToast ?? prev.toast,
      }));
    }, 300);

    return () => {
      window.clearInterval(rampId);
      window.clearInterval(tickId);
      if (toastTimerRef.current !== undefined) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [appendLog, enabled]);

  useEffect(() => {
    if (!enabled || !play) return;
    const id = window.setInterval(() => {
      const next = (stepRef.current + 1) % SCENARIOS.length;
      stepRef.current = next;
      setStep(next);
    }, 9000);
    return () => window.clearInterval(id);
  }, [enabled, play]);

  return {
    snapshot: { ...snapshot, step, play },
    peopleRef,
    stepRef,
    zoneLevelsRef,
    countsRef,
    selectScenario,
    togglePlay,
    acknowledge,
    confirmEvacuation,
    dismissToast,
  };
}
