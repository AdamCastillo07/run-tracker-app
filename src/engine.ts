// Connects the tracker to the phone: background GPS, motion sensor, saving.
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { DeviceMotion } from 'expo-sensors';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Tracker, Summary } from './core';

export const LOC_TASK = 'stride-location';
export const tracker = new Tracker();

/* ---------- Tiny store so the screen re-renders on new data ---------- */
let version = 0;
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const getVersion = () => version;
const notify = () => { version++; listeners.forEach(f => f()); };

export const status = { motion: 'unknown' as 'unknown' | 'on' | 'denied' | 'unavailable', message: '' };

/* ---------- Background GPS ----------
   Must be defined at the top level so iOS can deliver locations while the screen is locked. */
TaskManager.defineTask(LOC_TASK, async ({ data, error }) => {
  if (error || !data) return;
  const { locations } = data as { locations: Location.LocationObject[] };
  const now = Date.now();
  for (const l of locations) tracker.feedPos(l.coords.latitude, l.coords.longitude, l.coords.accuracy ?? 99, l.timestamp, now);
  notify();
  autosave(now);
});

async function startLocationTask() {
  if (await Location.hasStartedLocationUpdatesAsync(LOC_TASK)) return;
  await Location.startLocationUpdatesAsync(LOC_TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 1000,
    distanceInterval: 0,
    activityType: Location.ActivityType.Fitness,
    pausesUpdatesAutomatically: false,          // never let iOS stop GPS mid-run
    showsBackgroundLocationIndicator: true,     // the blue pill in the status bar while running
    foregroundService: { notificationTitle: 'Stride', notificationBody: 'Tracking your run' },
  });
}
async function stopLocationTask() {
  try { if (await Location.hasStartedLocationUpdatesAsync(LOC_TASK)) await Location.stopLocationUpdatesAsync(LOC_TASK); } catch {}
}

/* ---------- GPS warm-up before a run (screen on only) ---------- */
let warmSub: Location.LocationSubscription | null = null;
export async function warmGps() {
  if (warmSub || tracker.state === 'running' || tracker.state === 'paused') return;
  const p = await Location.getForegroundPermissionsAsync();
  if (p.status !== 'granted') return;
  warmSub = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
    l => { tracker.lastAcc = l.coords.accuracy ?? null; notify(); });
}
function stopWarm() { warmSub?.remove(); warmSub = null; }

/* ---------- Motion sensor ---------- */
let motionSub: { remove(): void } | null = null;
async function startMotion() {
  if (motionSub) return;
  try {
    if (!(await DeviceMotion.isAvailableAsync())) { status.motion = 'unavailable'; return; }
    const p = await DeviceMotion.requestPermissionsAsync();
    if (!p.granted) { status.motion = 'denied'; return; }
    DeviceMotion.setUpdateInterval(16);   // ~60 readings a second
    motionSub = DeviceMotion.addListener(m => {
      const a = m.acceleration, ag = m.accelerationIncludingGravity;
      if (!a || !ag) return;
      // iOS separates gravity for us; it points down, so upward accel is minus the projection onto it.
      const gx = ag.x - a.x, gy = ag.y - a.y, gz = ag.z - a.z, gm = Math.hypot(gx, gy, gz);
      if (gm < 5) return;
      const up = -(a.x * gx + a.y * gy + a.z * gz) / gm;
      const t = (a as { timestamp?: number }).timestamp ?? Date.now() / 1000;
      tracker.feedVertical(up, t, Date.now());
    });
    status.motion = 'on';
  } catch { status.motion = 'unavailable'; }
}
function stopMotion() { motionSub?.remove(); motionSub = null; }

/* ---------- Run controls ---------- */
export async function startRun() {
  status.message = '';
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    status.message = 'Stride needs your location. Turn it on in Settings › Stride › Location ("While Using the App" is enough).';
    return notify();
  }
  await startMotion();
  stopWarm();
  tracker.start(Date.now());
  try { await startLocationTask(); }
  catch (e) { status.message = 'Could not start GPS: ' + String((e as Error)?.message ?? e); }
  notify(); autosave(Date.now(), true);
}
export function pauseRun() { tracker.pause(Date.now()); notify(); autosave(Date.now(), true); }
export async function resumeRun() {
  await startMotion(); await startLocationTask();
  tracker.resume(Date.now()); notify(); autosave(Date.now(), true);
}
export async function finishRun() {
  const s = tracker.finish(Date.now());
  await stopLocationTask(); stopMotion();
  if (s.dist > 10 || s.ms > 30000) {
    const h = await loadHistory(); h.unshift(s);
    await AsyncStorage.setItem('history', JSON.stringify(h.slice(0, 500)));
  }
  await AsyncStorage.removeItem('run');
  notify(); warmGps();
}
export function newRun() { Object.assign(tracker, new Tracker()); notify(); }

/* ---------- Saving ---------- */
let lastSave = 0;
function autosave(now: number, force = false) {
  if (!force && now - lastSave < 10000) return;
  lastSave = now;
  if (tracker.state === 'running' || tracker.state === 'paused')
    AsyncStorage.setItem('run', JSON.stringify(tracker.snapshot(now))).catch(() => {});
}
// Called on launch. If iOS closed the app mid-run, pick the run back up.
export async function restoreRun() {
  try {
    const raw = await AsyncStorage.getItem('run');
    if (!raw || tracker.state !== 'idle') return;
    tracker.restore(JSON.parse(raw));
    if (await Location.hasStartedLocationUpdatesAsync(LOC_TASK)) {   // GPS still on: carry on running
      await startMotion(); tracker.resume(Date.now());
    }
    notify();
  } catch {}
}
export async function loadHistory(): Promise<Summary[]> {
  try { return JSON.parse((await AsyncStorage.getItem('history')) ?? '[]'); } catch { return []; }
}
export async function deleteRun(i: number) {
  const h = await loadHistory(); h.splice(i, 1);
  await AsyncStorage.setItem('history', JSON.stringify(h));
}
export async function getUnits(): Promise<'mi' | 'km'> { return ((await AsyncStorage.getItem('units')) as 'mi' | 'km') ?? 'mi'; }
export async function setUnits(u: 'mi' | 'km') { await AsyncStorage.setItem('units', u); }

restoreRun();
