export type AlertLevel = 0 | 1 | 2 | 3;

export interface ZoneDef {
  id: string;
  name: string;
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  area: number;
  t: readonly [number, number, number];
}

export interface ScenarioDef {
  n: string;
  t: readonly [number, number, number];
  inflow: number;
  sp: number;
  panic?: boolean;
}

export interface Person {
  z: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface LogEntry {
  id: number;
  level: AlertLevel;
  time: string;
  text: string;
}

export interface ToastState {
  visible: boolean;
  level: AlertLevel;
  title: string;
  message: string;
}

export interface TelemetryPayload {
  status: 'ACTIVE' | 'CLEARED';
  zone_id: string;
  alert_level: AlertLevel;
  alert_type: string;
  people_count: number;
  density_per_sqm: number;
  net_inflow_per_min: number;
  ttt_seconds: number | null;
  mean_speed_mps: number;
}

export const CANVAS_WIDTH = 640;
export const CANVAS_HEIGHT = 360;

export const ZONES: readonly ZoneDef[] = [
  { id: 'A', name: 'Platform queue', kind: 'Queuing zone', x: 24, y: 24, w: 304, h: 312, area: 20, t: [1.5, 2.5, 4] },
  { id: 'B', name: 'Concourse', kind: 'Walkway', x: 348, y: 24, w: 268, h: 164, area: 24, t: [1, 1.5, 2.2] },
  { id: 'C', name: 'Exit tunnel', kind: 'Walkway', x: 348, y: 208, w: 268, h: 128, area: 10, t: [1, 1.5, 2.2] },
];

export const SCENARIOS: readonly ScenarioDef[] = [
  { n: 'Normal', t: [14, 10, 4], inflow: 2, sp: 0.6 },
  { n: 'Building up', t: [34, 14, 5], inflow: 18, sp: 0.7 },
  { n: 'Overcrowded', t: [56, 22, 8], inflow: 6, sp: 0.6 },
  { n: 'Panic surge', t: [84, 30, 14], inflow: 22, sp: 2.6, panic: true },
  { n: 'Cleared', t: [14, 10, 4], inflow: -14, sp: 0.6 },
];

export const ALERT_TYPES = ['NONE', 'DENSITY_ADVISORY', 'OVERCROWDING', 'PANIC_SURGE'] as const;

export function spawnPerson(zoneIndex: number): Person {
  const Q = ZONES[zoneIndex];
  return {
    z: zoneIndex,
    x: Q.x + 12 + Math.random() * (Q.w - 24),
    y: Q.y + 46 + Math.random() * (Q.h - 58),
    vx: (Math.random() - 0.5) * 0.6,
    vy: (Math.random() - 0.5) * 0.6,
  };
}

export function createInitialCrowd(): Person[] {
  const people: Person[] = [];
  SCENARIOS[0].t.forEach((count, zoneIndex) => {
    for (let i = 0; i < count; i++) {
      people.push(spawnPerson(zoneIndex));
    }
  });
  return people;
}

export function rampCrowd(people: Person[], scenarioIndex: number): void {
  SCENARIOS[scenarioIndex].t.forEach((target, zoneIndex) => {
    let current = 0;
    for (const p of people) {
      if (p.z === zoneIndex) current++;
    }
    const delta = target - current;
    const batch = Math.min(Math.abs(delta), delta > 10 ? 2 : 1);
    for (let k = 0; k < batch; k++) {
      if (delta > 0) {
        people.push(spawnPerson(zoneIndex));
      } else {
        for (let i = people.length - 1; i >= 0; i--) {
          if (people[i].z === zoneIndex) {
            people.splice(i, 1);
            break;
          }
        }
      }
    }
  });
}

export function stepCrowd(people: Person[], scenarioIndex: number): void {
  const sc = SCENARIOS[scenarioIndex];
  for (const p of people) {
    const Q = ZONES[p.z];
    const isPanic = Boolean(sc.panic && p.z === 0);
    const cap = isPanic ? sc.sp * 0.9 : 0.5;
    if (isPanic) {
      p.vx += 0.1;
      p.vy += (Math.random() - 0.5) * 0.6;
    } else {
      p.vx += (Math.random() - 0.5) * 0.14;
      p.vy += (Math.random() - 0.5) * 0.14;
    }
    const mag = Math.hypot(p.vx, p.vy);
    if (mag > cap) {
      p.vx *= cap / mag;
      p.vy *= cap / mag;
    }
    p.x += p.vx;
    p.y += p.vy;
    if (p.x < Q.x + 8 || p.x > Q.x + Q.w - 8) p.vx *= -1;
    if (p.y < Q.y + 8 || p.y > Q.y + Q.h - 8) p.vy *= -1;
    p.x = Math.min(Q.x + Q.w - 8, Math.max(Q.x + 8, p.x));
    p.y = Math.min(Q.y + Q.h - 8, Math.max(Q.y + 8, p.y));
  }
}

export function getZoneLevel(density: number, thresholds: readonly [number, number, number]): AlertLevel {
  if (density > thresholds[2]) return 3;
  if (density >= thresholds[1]) return 2;
  if (density >= thresholds[0]) return 1;
  return 0;
}
