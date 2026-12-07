// Pure tracking logic: no React Native imports, so it can be tested anywhere.
// All "now" values are wall-clock milliseconds (Date.now()).

export const M_MI = 1609.344;
export const IN_M = 39.3701;

const MAX_SPEED = 12;   // m/s: faster than this between fixes is a GPS glitch
const MAX_ACC = 35;     // m: ignore fixes less accurate than this
const Q = 3;            // m/s: Kalman process noise
const PEAK_MIN = 4;     // m/s²: vertical accel needed to count a running step
const MOVE_MIN = 1.5;   // m/s²: any motion above this means walking or running

export type TrackPt = { lat: number; lon: number; t: number; d: number; el: number };
export type State = 'idle' | 'running' | 'paused' | 'done';
export type Summary = { date: number; dist: number; ms: number; bounce: number; cadence: number };

type Kf = { lat: number; lon: number; v: number; t: number; acc: number };

export function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371008.8, r = Math.PI / 180;
  const dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export class Tracker {
  state: State = 'idle';
  date = 0;
  activeMs = 0;
  resumedAt = 0;
  dist = 0;
  track: TrackPt[] = [];
  lastAcc: number | null = null;
  // bounce
  bSum = 0; bN = 0; recent: number[] = [];
  tSum = 0; tN = 0; recentT: number[] = [];
  trace: { t: number; y: number }[] = [];

  private kf: Kf | null = null;
  private anchor: { lat: number; lon: number; t: number } | null = null;
  private rejects = 0;
  private sm: number[] = [];
  private seg: { t: number; v: number }[] = [];
  private p1: { t: number; s: number } | null = null;
  private p2: { t: number; s: number } | null = null;
  private lastPeak: number | null = null;
  private motionRx = 0;
  private lastMoveAt = -1e12;

  start(now: number) {
    Object.assign(this, new Tracker());
    this.state = 'running'; this.date = now; this.resumedAt = now;
  }
  pause(now: number) {
    if (this.state !== 'running') return;
    this.activeMs += now - this.resumedAt; this.state = 'paused';
  }
  resume(now: number) {
    if (this.state !== 'paused') return;
    this.resumedAt = now; this.state = 'running';
    this.kf = null; this.anchor = null;          // don't count distance moved while paused
    this.seg = []; this.lastPeak = null;
  }
  finish(now: number): Summary {
    this.pause(now);
    this.state = 'done';
    return { date: this.date, dist: this.dist, ms: this.activeMs,
      bounce: this.bN ? this.bSum / this.bN : 0, cadence: this.tN ? 60 / (this.tSum / this.tN) : 0 };
  }
  elapsed(now: number) { return this.activeMs + (this.state === 'running' ? now - this.resumedAt : 0); }

  /* ---------- GPS ---------- */
  feedPos(lat: number, lon: number, acc: number, t: number, now: number) {
    this.lastAcc = acc;
    if (this.state !== 'running' || acc > MAX_ACC) return;
    const k = this.kf;
    if (!k) { this.kf = { lat, lon, v: acc * acc, t, acc }; return this.place(now); }
    const dt = Math.max(0, (t - k.t) / 1000);
    const jump = haversine(k, { lat, lon });
    if (dt > 0 && jump > 2 * acc && jump / dt > MAX_SPEED) {
      if (++this.rejects >= 5) { this.kf = { lat, lon, v: acc * acc, t, acc }; this.anchor = null; this.rejects = 0; this.place(now); }
      return;
    }
    this.rejects = 0;
    k.v += dt * Q * Q;
    const K = k.v / (k.v + acc * acc);
    k.lat += K * (lat - k.lat); k.lon += K * (lon - k.lon); k.v *= 1 - K; k.t = t; k.acc = acc;
    this.place(now);
  }
  private place(now: number) {
    const k = this.kf!, f = { lat: k.lat, lon: k.lon, t: k.t };
    const el = this.elapsed(now);
    if (!this.anchor) { this.anchor = f; this.track.push({ ...f, d: this.dist, el }); return; }
    const d = haversine(this.anchor, f);
    if (d < Math.min(12, Math.max(4, k.acc * 0.75))) return;   // standing-still wander
    // motion sensor says you're standing still: this is GPS drift, not movement
    if (now - this.motionRx < 2000 && now - this.lastMoveAt > 3000) { this.anchor = f; return; }
    this.dist += d; this.anchor = f;
    this.track.push({ ...f, d: this.dist, el });
  }

  /* ---------- Bounce ---------- */
  // v: vertical acceleration with gravity removed (m/s²); t: sensor time in seconds.
  feedVertical(v: number, t: number, now: number) {
    this.motionRx = now;
    this.sm.push(v); if (this.sm.length > 3) this.sm.shift();
    const s = this.sm.reduce((a, b) => a + b, 0) / this.sm.length;
    if (Math.abs(s) > MOVE_MIN) this.lastMoveAt = now;
    if (this.state !== 'running') { this.seg = []; this.lastPeak = null; this.p1 = this.p2 = null; return; }
    this.seg.push({ t, v });
    const p1 = this.p1, p2 = this.p2;
    if (p1 && p2 && p1.s > p2.s && p1.s >= s && p1.s > PEAK_MIN) {
      const pt = p1.t;
      if (this.lastPeak == null || pt - this.lastPeak >= 0.25) {
        if (this.lastPeak != null && pt - this.lastPeak <= 0.6) this.step(this.lastPeak, pt);
        this.lastPeak = pt;
        this.seg = this.seg.filter(q => q.t >= pt);
      }
    }
    this.p2 = this.p1; this.p1 = { t, s };
    if (this.seg.length > 300) this.seg.splice(0, this.seg.length - 300);
  }
  // One step = one rise and fall: integrate twice with drift removed, take peak-to-peak.
  private step(t0: number, t1: number) {
    const s = this.seg.filter(q => q.t >= t0 && q.t <= t1), n = s.length, T = t1 - t0;
    if (n < 8) return;
    let A = 0; for (let i = 1; i < n; i++) A += (s[i].v + s[i - 1].v) / 2 * (s[i].t - s[i - 1].t);
    const am = A / T, vel = [0];
    for (let i = 1; i < n; i++) vel[i] = vel[i - 1] + ((s[i].v + s[i - 1].v) / 2 - am) * (s[i].t - s[i - 1].t);
    let V = 0; for (let i = 1; i < n; i++) V += (vel[i] + vel[i - 1]) / 2 * (s[i].t - s[i - 1].t);
    const vm = V / T, pos = [0];
    for (let i = 1; i < n; i++) pos[i] = pos[i - 1] + ((vel[i] + vel[i - 1]) / 2 - vm) * (s[i].t - s[i - 1].t);
    const drift = pos[n - 1];
    for (let i = 0; i < n; i++) pos[i] -= drift * (s[i].t - t0) / T;
    const hi = Math.max(...pos), lo = Math.min(...pos), pp = hi - lo;
    this.tSum += T; this.tN++; this.recentT.push(T); if (this.recentT.length > 10) this.recentT.shift();
    if (pp < 0.01 || pp > 0.25) return;          // outside 0.4–10 in: not a clean running step
    this.bSum += pp; this.bN++; this.recent.push(pp); if (this.recent.length > 10) this.recent.shift();
    const mid = (hi + lo) / 2;
    for (let i = 0; i < n; i++) this.trace.push({ t: s[i].t, y: pos[i] - mid });
    while (this.trace.length && this.trace[0].t < t1 - 4) this.trace.shift();
  }

  /* ---------- Derived ---------- */
  curSpeed(now: number) {
    const tr = this.track;
    if (this.state !== 'running' || tr.length < 2) return 0;
    const el = this.elapsed(now);
    if (el - tr[tr.length - 1].el > 12000) return 0;          // no movement lately
    const p = tr.find(q => q.el >= el - 20000) ?? tr[tr.length - 1];
    const span = (el - p.el) / 1000;
    return span < 4 ? 0 : (this.dist - p.d) / span;
  }
  splits(unitM: number) {
    const out: number[] = [], tr = this.track;
    let next = unitM, prevEl = 0;
    for (let i = 1; i < tr.length; i++) {
      while (tr[i].d >= next) {
        const a = tr[i - 1], b = tr[i], f = (next - a.d) / ((b.d - a.d) || 1);
        const el = a.el + f * (b.el - a.el);
        out.push(el - prevEl); prevEl = el; next += unitM;
      }
    }
    return out;
  }
  avgBounce() { return this.bN ? this.bSum / this.bN : 0; }
  recentBounce() { return this.recent.length ? this.recent.reduce((a, b) => a + b, 0) / this.recent.length : 0; }
  cadence() { return this.recentT.length >= 3 ? 60 / (this.recentT.reduce((a, b) => a + b, 0) / this.recentT.length) : 0; }

  /* ---------- Save / restore (in case iOS closes the app mid-run) ---------- */
  snapshot(now: number) {
    const { state, date, activeMs, resumedAt, dist, track, bSum, bN, tSum, tN } = this;
    return { state, date, activeMs, resumedAt, dist, track, bSum, bN, tSum, tN, savedAt: now };
  }
  // The time the app was closed counts as paused; the runner then taps Resume.
  restore(s: ReturnType<Tracker['snapshot']>) {
    const { savedAt, ...rest } = s;
    Object.assign(this, new Tracker(), rest);
    if (this.state === 'running') { this.activeMs += Math.max(0, savedAt - this.resumedAt); this.state = 'paused'; }
  }
}

/* ---------- Formatting ---------- */
export const fmtTime = (ms: number) => {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};
export const fmtPace = (mps: number, unitM: number) => {
  if (!mps || mps < 0.5) return '–:––';
  const s = Math.round(unitM / mps);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
