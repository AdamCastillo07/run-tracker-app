import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useColorScheme, LayoutChangeEvent, AppState } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { IN_M, M_MI, Summary, fmtPace, fmtTime } from './src/core';
import * as E from './src/engine';

const RED = '#c8402a';
const theme = (dark: boolean) => ({
  bg: dark ? '#15100e' : '#ffffff', ink: dark ? '#f3ece7' : '#1a1614',
  mute: dark ? '#a79a93' : '#6d635e', card: dark ? '#1e1714' : '#f7f3f0', line: dark ? '#2e2420' : '#ece6e2',
});

export default function App() {
  return <SafeAreaProvider><Main /></SafeAreaProvider>;
}

function Main() {
  const dark = useColorScheme() === 'dark';
  const c = theme(dark);
  useSyncExternalStore(E.subscribe, E.getVersion);
  const [, setTick] = useState(0);
  const [units, setU] = useState<'mi' | 'km'>('mi');
  const [hist, setHist] = useState<Summary[]>([]);
  const t = E.tracker, now = Date.now();
  const unitM = units === 'mi' ? M_MI : 1000;

  useEffect(() => {
    E.getUnits().then(setU); E.loadHistory().then(setHist); E.warmGps();
    const iv = setInterval(() => setTick(x => x + 1), 1000);
    const sub = AppState.addEventListener('change', s => { if (s === 'active') E.warmGps(); });
    return () => { clearInterval(iv); sub.remove(); };
  }, []);

  const toggleUnits = () => { const u = units === 'mi' ? 'km' : 'mi'; setU(u); E.setUnits(u); };
  const finish = async () => { await E.finishRun(); setHist(await E.loadHistory()); };
  const del = async (i: number) => { await E.deleteRun(i); setHist(await E.loadHistory()); };

  const el = t.elapsed(now), cs = t.curSpeed(now);
  const acc = t.lastAcc;
  const gpsColor = acc == null ? c.mute : acc <= 10 ? '#2f9e5b' : acc <= 35 ? '#d99a1e' : RED;
  const spl = t.splits(unitM);
  const inch = (m: number) => (m ? (m * IN_M).toFixed(1) : '–');
  const active = t.state === 'running' || t.state === 'paused';

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <SafeAreaView style={{ flex: 1 }} edges={['top']}>
        <ScrollView contentContainerStyle={s.wrap}>
          <View style={s.header}>
            <Text style={[s.brand]}>Stride</Text>
            <View style={[s.dot, { backgroundColor: gpsColor }]} />
            <Text style={{ color: c.mute, fontSize: 13 }}>{acc == null ? 'Finding GPS…' : `GPS ±${Math.round(acc)} m`}</Text>
            <Pressable onPress={toggleUnits} style={[s.small, { backgroundColor: c.card }]} accessibilityLabel="Switch units">
              <Text style={{ color: c.ink, fontWeight: '600' }}>{units}</Text>
            </Pressable>
          </View>

          {!!E.status.message && <Text style={[s.banner, { color: c.ink }]}>{E.status.message}</Text>}

          <View style={s.hero}>
            <Text style={s.heroLbl}>{{ idle: 'Ready', running: 'Running', paused: 'Paused', done: 'Finished' }[t.state]}</Text>
            <Text style={s.heroBig} adjustsFontSizeToFit numberOfLines={1}>
              {(t.dist / unitM).toFixed(2)}<Text style={s.heroUnit}> {units}</Text>
            </Text>
            <Text style={s.heroTime}>{fmtTime(el)}</Text>
          </View>

          <View style={s.grid}>
            <Metric c={c} label="Current pace" value={fmtPace(cs, unitM)} unit={'/' + units} />
            <Metric c={c} label="Average pace" value={t.dist > 20 ? fmtPace(t.dist / (el / 1000), unitM) : '–:––'} unit={'/' + units} />
            <Metric c={c} label="Current speed" value={(cs * (units === 'mi' ? 2.236936 : 3.6)).toFixed(1)} unit={units === 'mi' ? 'mph' : 'km/h'} />
            <Metric c={c} label="Cadence" value={t.cadence() ? String(Math.round(t.cadence())) : '–'} unit="steps/min" />
            <Metric c={c} label="Average bounce" value={inch(t.avgBounce())} unit="in" />
            <Metric c={c} label="Last 10 steps" value={inch(t.recentBounce())} unit="in" />
          </View>

          <Text style={[s.h2, { color: c.ink }]}>Bounce trace</Text>
          <Trace c={c} pts={t.trace} />
          <Text style={[s.note, { color: c.mute }]}>
            {E.status.motion === 'denied' ? 'Motion access is off, so bounce and cadence can’t be measured. Turn on Settings › Stride › Motion & Fitness.'
              : E.status.motion === 'unavailable' ? 'This phone isn’t providing motion data, so bounce and cadence are off.'
              : 'Your body’s up-and-down path over the last 4 seconds.'}
          </Text>

          <Text style={[s.h2, { color: c.ink }]}>Route</Text>
          <Route c={c} pts={t.track} />

          {spl.length > 0 && <>
            <Text style={[s.h2, { color: c.ink }]}>Splits</Text>
            {spl.map((ms, i) => (
              <View key={i} style={[s.row, { borderColor: c.line }]}>
                <Text style={{ color: c.ink }}>{units === 'mi' ? 'Mile' : 'Km'} {i + 1}</Text>
                <Text style={[s.rowNum, { color: c.ink }]}>{fmtTime(ms)}</Text>
              </View>))}
          </>}

          <Text style={[s.h2, { color: c.ink }]}>Past runs</Text>
          {hist.length === 0 && <Text style={[s.note, { color: c.mute }]}>Finished runs are saved on this phone.</Text>}
          {hist.map((r, i) => (
            <View key={r.date + '-' + i} style={[s.row, { borderColor: c.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.ink, fontWeight: '600' }}>
                  {(r.dist / unitM).toFixed(2)} {units} · {fmtTime(r.ms)} · {r.dist > 20 ? fmtPace(r.dist / (r.ms / 1000), unitM) : '–'}/{units}
                </Text>
                <Text style={{ color: c.mute, fontSize: 13 }}>
                  {new Date(r.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                  {r.bounce ? ` · bounce ${(r.bounce * IN_M).toFixed(1)} in` : ''}{r.cadence ? ` · ${Math.round(r.cadence)} spm` : ''}
                </Text>
              </View>
              <Pressable onPress={() => del(i)} hitSlop={8} accessibilityLabel="Delete run"><Text style={{ color: c.mute }}>Delete</Text></Pressable>
            </View>))}

          <View style={[s.tips, { backgroundColor: c.card }]}>
            <Text style={{ color: c.ink, fontWeight: '600', marginBottom: 6 }}>Getting accurate numbers</Text>
            <Text style={{ color: c.ink, lineHeight: 21 }}>
              • Lock the screen whenever you like. Tracking carries on, and a blue pill in the status bar shows GPS is on.{'\n'}
              • For bounce, carry the phone near your hips: waistband, running belt or tight shorts pocket. A phone on your arm or in your hand reads high.{'\n'}
              • Wait for the green GPS dot before you press Start.{'\n'}
              • Bounce is vertical oscillation: how far your body rises and falls each step. Most runners land around 2.5–4.5 in.
            </Text>
          </View>
        </ScrollView>

        <SafeAreaView edges={['bottom']} style={[s.controls, { backgroundColor: c.bg, borderColor: c.line }]}>
          {!active && <Btn label={t.state === 'done' ? 'New run' : 'Start'} primary onPress={t.state === 'done' ? E.newRun : E.startRun} c={c} />}
          {active && <Btn label={t.state === 'paused' ? 'Resume' : 'Pause'} primary={t.state === 'paused'} onPress={t.state === 'paused' ? E.resumeRun : E.pauseRun} c={c} />}
          {active && <Btn label="Finish" onPress={finish} c={c} />}
        </SafeAreaView>
      </SafeAreaView>
    </View>
  );
}

type C = ReturnType<typeof theme>;
function Metric({ c, label, value, unit }: { c: C; label: string; value: string; unit: string }) {
  return (
    <View style={[s.m, { backgroundColor: c.card }]}>
      <Text style={{ color: c.mute, fontSize: 13 }}>{label}</Text>
      <Text style={[s.mVal, { color: c.ink }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}<Text style={{ fontSize: 13, color: c.mute, fontWeight: '500' }}> {unit}</Text>
      </Text>
    </View>
  );
}
function Btn({ label, onPress, primary, c }: { label: string; onPress: () => void; primary?: boolean; c: C }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.btn, { backgroundColor: primary ? RED : c.card, opacity: pressed ? 0.8 : 1 }]}>
      <Text style={{ color: primary ? '#fff' : c.ink, fontSize: 18, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}
function useSize() {
  const [w, setW] = useState(0);
  return [w, (e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)] as const;
}
function Trace({ c, pts }: { c: C; pts: { t: number; y: number }[] }) {
  const [W, onLayout] = useSize(), H = 130;
  const end = pts.length ? pts[pts.length - 1].t : 0, k = (H / 2 - 12) / 0.07;   // ±7 cm fills the box
  const line = pts.map(p => `${(W - (end - p.t) / 4 * W).toFixed(1)},${(H / 2 - p.y * k).toFixed(1)}`).join(' ');
  return (
    <View style={[s.fig, { height: H, backgroundColor: c.card }]} onLayout={onLayout}>
      {W > 0 && <Svg width={W} height={H}>
        <Line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke={c.ink} strokeOpacity={0.15} />
        {pts.length > 1 && <Polyline points={line} fill="none" stroke={RED} strokeWidth={3} strokeLinejoin="round" />}
      </Svg>}
    </View>
  );
}
function Route({ c, pts }: { c: C; pts: { lat: number; lon: number }[] }) {
  const [W, onLayout] = useSize(), H = 200;
  let body = null;
  if (W > 0 && pts.length > 1) {
    const cos = Math.cos(pts[0].lat * Math.PI / 180), xs = pts.map(p => p.lon * cos), ys = pts.map(p => p.lat);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const k = Math.min((W - 30) / ((x1 - x0) || 1e-9), (H - 30) / ((y1 - y0) || 1e-9));
    const ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2;
    const P = xs.map((x, i) => [ox + (x - x0) * k, H - oy - (ys[i] - y0) * k]);
    body = <>
      <Polyline points={P.map(p => p.join(',')).join(' ')} fill="none" stroke={RED} strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={P[0][0]} cy={P[0][1]} r={6} fill={c.card} stroke={RED} strokeWidth={3} />
      <Circle cx={P[P.length - 1][0]} cy={P[P.length - 1][1]} r={7} fill={RED} />
    </>;
  }
  return (
    <View style={[s.fig, { height: H, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' }]} onLayout={onLayout}>
      {body ? <Svg width={W} height={H} style={StyleSheet.absoluteFill}>{body}</Svg>
        : <Text style={{ color: c.mute }}>Your route draws here</Text>}
    </View>
  );
}

const num = { fontWeight: '800' as const, fontVariant: ['tabular-nums' as const] };
const s = StyleSheet.create({
  wrap: { padding: 16, paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  brand: { color: RED, fontSize: 26, fontWeight: '800', flex: 1 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  small: { minHeight: 44, minWidth: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  banner: { backgroundColor: '#fde8c8', borderRadius: 12, padding: 12, marginBottom: 10, overflow: 'hidden' },
  hero: { backgroundColor: RED, borderRadius: 20, padding: 20 },
  heroLbl: { color: '#fff', opacity: 0.85, fontSize: 14 },
  heroBig: { color: '#fff', fontSize: 96, ...num, letterSpacing: -2 },
  heroUnit: { fontSize: 22, fontWeight: '600', letterSpacing: 0 },
  heroTime: { color: '#fff', fontSize: 40, ...num, marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  m: { width: '48.5%', flexGrow: 1, flexBasis: '45%', borderRadius: 14, padding: 14 },
  mVal: { fontSize: 34, ...num, marginTop: 4 },
  h2: { fontSize: 20, fontWeight: '800', marginTop: 24, marginBottom: 8 },
  note: { fontSize: 13, marginTop: 6 },
  fig: { borderRadius: 14, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, gap: 12 },
  rowNum: { fontSize: 20, ...num },
  tips: { borderRadius: 14, padding: 14, marginTop: 24 },
  controls: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1 },
  btn: { flex: 1, minHeight: 56, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
});
