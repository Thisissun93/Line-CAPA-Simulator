import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStateLog, toIntervals, inferIdle, otsuThreshold, analyzeStates, activeBottleneck, mttrBreakdown, skillMatrix, timerMargins, parseTimerLog, ownerMap, groupOwners, minuteBands, logHistogram, generateLog, generateTimerLog, analyzeLoss, yellowPrecursor, LOSS_BUCKETS, LOG_HEAD } from '../src/statelog.js';
import { LOG_MACHINES, LOG_LINE, LOG_OPERATORS, TIMER_ITEMS, PROC_ALARMS, MODELS } from '../src/presets.js';
import { timerCtEffect } from '../src/layout.js';

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const T = (s) => { const d = new Date(Date.UTC(2026, 11, 1) + s * 1000); return d.toISOString().slice(0, 19); };
const row = (s, eq, state, extra = {}) => [T(s), eq, state, extra.light ?? '', extra.alarm ?? '', extra.reason ?? '', extra.cnt ?? '', extra.event ?? '', extra.op ?? ''].join(',');
const csv = (rows) => `${LOG_HEAD}\n${rows.join('\n')}`;

// 예시 로그는 한 번만 만든다(약 1 s)
const SAMPLE = generateLog({ machines: LOG_MACHINES, line: LOG_LINE, operators: LOG_OPERATORS, days: 7, withTruth: true });
const parsed = parseStateLog(SAMPLE.csv);
const ivs = inferIdle(toIntervals(parsed.rows, SAMPLE.endT), LOG_LINE);

test('로그 읽기: 형식·순서·값 오류는 행 번호와 함께 알리고 건너뜀', () => {
  const p = parseStateLog(csv([row(0, 'A', 'RUN'), 'bad-time,A,RUN,,,,,,', row(10, 'A', 'WALK'), row(5, 'A', 'STOP'), row(20, 'A', 'STOP', { reason: 'XX' }), row(30, 'A', 'IDLE', { cnt: -1 }), row(40, 'A', '', { event: 'CALL' })]));
  assert.equal(p.rows.length, 2);
  assert.equal(p.errors.length, 5);
  assert.ok(p.errors.some((e) => e.startsWith('3행'))); // 머리글 = 1행
  assert.ok(p.errors.some((e) => e.includes('앞 행보다 이릅니다')));
  assert.deepEqual(parseStateLog('foo,bar\n1,2').rows, []);
});

test('구간: 같은 상태 행은 합치고 누적 배출 수는 시계열로 둔다', () => {
  const p = parseStateLog(csv([row(0, 'A', 'RUN', { cnt: 0 }), row(10, 'A', 'RUN', { cnt: 1 }), row(20, 'A', 'RUN', { cnt: 2 }), row(25, 'A', 'STOP', { alarm: 'E1', cnt: 2 }), row(40, 'A', 'RUN', { cnt: 2 })]));
  const iv = toIntervals(p.rows, 60).get('A');
  assert.deepEqual(iv.map((x) => [x.state, x.start, x.end]), [['RUN', 0, 25], ['STOP', 25, 40], ['RUN', 40, 60]]);
  assert.equal(iv.counts.length, 5);
});

test('대기 원인 추정: 예시 로그의 실제 원인과 99 % 이상 일치', () => {
  const truth = new Map();
  for (const [eq, t, c] of SAMPLE.truth) truth.set(`${eq}|${t}`, c);
  let ok = 0; let n = 0;
  for (const [eq, iv] of ivs) for (const it of iv) if (it.state === 'IDLE') for (let t = it.start; t < it.end; t++) { const c = truth.get(`${eq}|${t}`); if (c) { n++; if (c === it.cause) ok++; } }
  assert.ok(n > 100000, `${n}`);
  assert.ok(ok / n >= 0.99, `${ok / n}`);
});

test('짧은 정지 기준(Otsu): 두 봉우리 사이, 적으면 기본값', () => {
  const xs = [...Array.from({ length: 200 }, (_, i) => 40 + (i % 40)), ...Array.from({ length: 50 }, (_, i) => 1500 + i * 20)];
  const th = otsuThreshold(xs);
  assert.ok(th.auto && th.thresholdS > 80 && th.thresholdS < 1500, `${th.thresholdS}`);
  assert.equal(otsuThreshold([10, 20, 30]).thresholdS, 300);
  assert.equal(otsuThreshold([10, 20, 30]).auto, false);
  // 범위 제한 60~600 s
  assert.equal(otsuThreshold([...Array(40).fill(5), ...Array(40).fill(20)]).thresholdS, 60);
});

test('시간 구성: 설비마다 구간 합 = 로그 시간, 사용자 기준 시간이면 짧은 정지가 바뀐다', () => {
  const st = analyzeStates(ivs, { procAlarms: PROC_ALARMS });
  for (const e of st.equipment) close(e.total, SAMPLE.endT / 3600 - (ivs.get(e.eq)[0].start / 3600), 1e-6);
  const st2 = analyzeStates(ivs, { thresholdS: 60, procAlarms: PROC_ALARMS });
  const sum = (x) => x.equipment.reduce((a, e) => a + e.h.micro + e.h.bm, 0);
  close(sum(st), sum(st2), 1e-6); // 짧은 정지 + 고장 = 계획 외 정지 전체(기준만 바뀜)
  assert.ok(st2.equipment.reduce((a, e) => a + e.microN, 0) < st.equipment.reduce((a, e) => a + e.microN, 0));
});

test('순간 병목(Active Period): 손 계산 예시와 같다', () => {
  // A 활동 0~100 s, B 활동 50~200 s → 0~50 A 단독, 50~100 겹침(병목 이동, 반씩), 100~200 B 단독
  const p = parseStateLog(csv([row(0, 'A', 'RUN'), row(0, 'B', 'IDLE'), row(50, 'B', 'RUN'), row(100, 'A', 'IDLE'), row(199, 'A', 'IDLE')]));
  const by = toIntervals(p.rows, 200);
  const ab = activeBottleneck(by, ['A', 'B'], 0, 200);
  const a = ab.shares.find((x) => x.eq === 'A'); const b = ab.shares.find((x) => x.eq === 'B');
  close(a.sole, 50 / 200); close(a.shifting, 25 / 200); close(b.sole, 100 / 200); close(b.shifting, 25 / 200);
  // 짧은 병목이 두 번의 전환 사이에 끼어도 합이 100 %를 넘지 않는다(A 0~40, B 35~65, C 43~80)
  const q = parseStateLog(csv([row(0, 'A', 'RUN'), row(0, 'B', 'IDLE'), row(0, 'C', 'IDLE'), row(35, 'B', 'RUN'), row(40, 'A', 'IDLE'), row(43, 'C', 'RUN'), row(65, 'B', 'IDLE')]));
  const ab2 = activeBottleneck(toIntervals(q.rows, 80), ['A', 'B', 'C'], 0, 80);
  const sum = ab2.shares.reduce((x, y) => x + y.total, 0);
  assert.ok(sum <= 1 + 1e-9, `${sum}`);
  for (const sh of ab2.shares) assert.ok(sh.sole >= 0 && sh.shifting >= 0);
});

test('순간 병목: 예시 라인에서 AOI가 주 병목(정적 계산과 같은 방향)', () => {
  const ab = activeBottleneck(ivs, LOG_LINE.map((x) => x.eq), 0, SAMPLE.endT);
  const top = [...ab.shares].sort((x, y) => y.total - x.total)[0];
  assert.equal(top.eq, 'AOI 검사기');
  assert.equal(ab.hourly.length, 168);
});

test('MTTR 쪼개기: 구간 합 = 정지 시간, 이벤트가 빠지면 따로 센다', () => {
  const p = parseStateLog(csv([row(0, 'A', 'RUN'), row(100, 'A', 'STOP', { alarm: 'E1', reason: 'BM' }), row(160, 'A', '', { event: 'CALL', op: 'OP-9' }), row(400, 'A', '', { event: 'ARRIVE', op: 'OP-9' }), row(700, 'A', '', { event: 'REPAIR_START', op: 'OP-9' }), row(1300, 'A', '', { event: 'REPAIR_END', op: 'OP-9' }), row(1500, 'A', '', { event: 'RESTART', op: 'OP-9' }), row(1500, 'A', 'RUN'), row(2000, 'A', 'STOP', { reason: 'BM' }), row(2900, 'A', 'RUN')]));
  const mt = mttrBreakdown(p.rows, toIntervals(p.rows, 3000), { thresholdS: 300 });
  assert.equal(mt.stops.length, 2); assert.equal(mt.missing, 1);
  const s = mt.stops.find((x) => x.seg).seg;
  close(s.cog, 1); close(s.travel, 4); close(s.diag, 5); close(s.repair, 10); close(s.restart, 200 / 60);
  close(Object.values(s).reduce((a, b) => a + b, 0), (1500 - 100) / 60);
  // RESTART가 RUN보다 먼저면 재가동 확인 구간을 정지 끝까지 늘려 구간 합 = 정지 시간
  const p2 = parseStateLog(csv([row(0, 'A', 'STOP', { reason: 'BM' }), ...[['CALL', 60], ['ARRIVE', 120], ['REPAIR_START', 180], ['REPAIR_END', 240], ['RESTART', 300]].map(([e, t]) => row(t, 'A', '', { event: e })), row(600, 'A', 'RUN')]));
  const m2 = mttrBreakdown(p2.rows, toIntervals(p2.rows, 700), { thresholdS: 300 });
  close(Object.values(m2.stops[0].seg).reduce((a, b) => a + b, 0), 10);
  // RESTART가 빠지면 불완전으로 센다
  const p3 = parseStateLog(csv([row(0, 'A', 'STOP', { reason: 'BM' }), ...[['CALL', 60], ['ARRIVE', 120], ['REPAIR_START', 180], ['REPAIR_END', 240]].map(([e, t]) => row(t, 'A', '', { event: e })), row(600, 'A', 'RUN')]));
  assert.equal(mttrBreakdown(p3.rows, toIntervals(p3.rows, 700), { thresholdS: 300 }).missing, 1);
});

test('재발: 수리가 끝난 뒤 4 h 안 같은 알람이면 재발(긴 수리도)', () => {
  const ev = (t0, len) => [['CALL', 60], ['ARRIVE', 120], ['REPAIR_START', 180], ['REPAIR_END', len - 60], ['RESTART', len]].map(([e, t]) => row(t0 + t, 'A', '', { event: e, op: 'OP-9' }));
  const rows = [];
  for (const t0 of [0, 18100, 36200]) rows.push(row(t0, 'A', 'STOP', { alarm: 'E1', reason: 'BM' }), ...ev(t0, 18000), row(t0 + 18000, 'A', 'RUN'));
  const p = parseStateLog(csv(rows));
  const mt = mttrBreakdown(p.rows, toIntervals(p.rows, 60000), { thresholdS: 300 });
  const sk = skillMatrix(mt);
  close(sk[0].repeatRate, 2 / 3);
});

test('시작 시각 반영: 08시에 시작한 로그의 첫 고장은 주간, 띠 앞은 기록 없음', () => {
  const ev = [['CALL', 60], ['ARRIVE', 120], ['REPAIR_START', 180], ['REPAIR_END', 900], ['RESTART', 1000]].map(([e, t]) => row(8 * 3600 + 600 + t, 'A', '', { event: e, op: 'OP-9' }));
  const r = analyzeLoss({ csv: csv([row(8 * 3600, 'A', 'RUN'), row(8 * 3600 + 600, 'A', 'STOP', { reason: 'BM', alarm: 'E1' }), ...ev, row(8 * 3600 + 1600, 'A', 'RUN'), row(10 * 3600, 'A', 'RUN')]), thresholdS: 300 });
  assert.equal(r.mttr.byShift[0].key, '주간');
  assert.equal(r.offsetS, 8 * 3600);
  assert.ok(r.bands.A.startsWith('.'.repeat(480)));
});

test('라인 설비가 1대만 있는 로그: 대기 손실을 빼지 않는다', () => {
  const r = analyzeLoss({ csv: csv([row(0, '솔더 인쇄기', 'RUN'), row(600, '솔더 인쇄기', 'IDLE'), row(4200, '솔더 인쇄기', 'RUN'), row(4300, '솔더 인쇄기', 'RUN')]), line: LOG_LINE, thresholdS: 300 });
  assert.equal(r.bottleneck, null);
  close(r.owners.buckets.idle_unknown, 1); // 뒤 설비 로그가 없어 원인 미확인으로 남지만 손실에서 빠지지 않음
});

test('작업자 교육 항목: 심어 둔 패턴(OP-04 이동, OP-03 진단)을 찾는다', () => {
  const st = analyzeStates(ivs, {});
  const mt = mttrBreakdown(parsed.rows, ivs, { thresholdS: st.threshold.thresholdS });
  const sk = skillMatrix(mt);
  assert.ok(sk.find((x) => x.op === 'OP-04').flags.some((f) => f.seg === 'travel'));
  assert.ok(sk.find((x) => x.op === 'OP-03').flags.some((f) => f.seg === 'diag'));
  // 심지 않은 작업자는 진단 표시가 없고, 이동이 걸려도 OP-04보다 훨씬 작다(7일 표본의 우연 변동)
  const op1 = sk.find((x) => x.op === 'OP-01');
  assert.ok(!op1.flags.some((f) => f.seg === 'diag'));
  const tr = (o) => o.flags.find((f) => f.seg === 'travel')?.ratio ?? 0;
  assert.ok(tr(op1) < tr(sk.find((x) => x.op === 'OP-04')) * 0.6);
});

test('타이머 여유값: 줄일 폭 = 설정값 − 실제 최대 × 1.2, 안전 항목 0, 품질 항목 표시', () => {
  const rows = parseTimerLog('equipment,step,setpoint_s,actual_s\nA,S1,1.0,0.2\nA,S1,1.0,0.3\nA,S2,1.0,0.3\nA,S3,0.5,0.6\nA,S4,1,0.1').rows;
  const t = timerMargins(rows, { names: { 'A|S1': '센서 확인', 'A|S3': '도착 확인', 'A|S2': '도어 인터록 확인', 'A|S4': '접촉 안정화 대기' } });
  close(t.find((x) => x.step === 'S1').reduceS, 1 - 0.36);
  assert.equal(t.find((x) => x.step === 'S2').reduceS, 0);
  assert.equal(t.find((x) => x.step === 'S3').reduceS, 0);
  assert.equal(t.find((x) => x.step === 'S4').quality, true);
  assert.equal(parseTimerLog('equipment,step,setpoint_s,actual_s\nA,S1,0,1').errors.length, 1);
  // 분류 정보가 없는 업로드: 줄이자고 권하지 않음 · 동작 칸에 안전어가 있으면 안전 · name 열이 있으면 그 이름으로 분류
  const up = timerMargins(parseTimerLog('equipment,step,setpoint_s,actual_s,name\nA,안전 도어 인터록,10,1,\nA,X1,10,1,\nA,X2,10,1,접촉 안정화 대기\nA,X3,10,1,컨베이어 도착 확인').rows);
  assert.equal(up.find((x) => x.step === '안전 도어 인터록').reduceS, 0);
  assert.equal(up.find((x) => x.step === '안전 도어 인터록').safety, true);
  assert.equal(up.find((x) => x.step === 'X1').classified, false);
  assert.equal(up.find((x) => x.step === 'X1').reduceS, 0);
  assert.equal(up.find((x) => x.step === 'X2').quality, true);
  close(up.find((x) => x.step === 'X3').reduceS, 10 - 1.2);
});

test('타이머 CT 효과: 검사부 접촉 안정화(품질 항목)는 검증 포함일 때만 핸들러 CT를 줄인다', () => {
  const names = Object.fromEntries(TIMER_ITEMS.map((t) => [`${t.eq}|${t.step}`, t.step === 'H27' ? '접촉 안정화 고정 대기' : '도달 확인']));
  const tm = timerMargins(parseTimerLog(generateTimerLog(TIMER_ITEMS)).rows, { names });
  const e = timerCtEffect(tm, LOG_MACHINES, MODELS).find((x) => x.eq === '테스트 핸들러');
  assert.ok(e.all < e.before - 0.1, `${e.all} ${e.before}`);
  assert.ok(e.safe > e.all);
});

test('손실 담당 지도: 항목 합 = 손실 시간, 담당 바꾸기 반영, 비병목 대기 제외', () => {
  const st = analyzeStates(ivs, { procAlarms: PROC_ALARMS });
  const mt = mttrBreakdown(parsed.rows, ivs, { thresholdS: st.threshold.thresholdS });
  const om = ownerMap(st, mt, undefined, { idleSkip: [] });
  const loss = st.equipment.reduce((a, e) => a + e.total - e.h.run - e.h.warn, 0);
  close(Object.values(om.buckets).reduce((a, b) => a + b, 0), loss, 1e-6);
  const skip = ownerMap(st, mt, undefined, { idleSkip: ['솔더 인쇄기', '리플로우'] });
  assert.ok(skip.buckets.blocked < om.buckets.blocked);
  const g = groupOwners(om.buckets, { ...Object.fromEntries(Object.entries(LOSS_BUCKETS).map(([k, v]) => [k, v.owner])), starved: '품질' });
  close(g.reduce((a, o) => a + o.h, 0), loss, 1e-6);
  close(g.find((o) => o.owner === '품질').h, om.buckets.starved);
});

test('차트용 값: 분 단위 띠 길이, 히스토그램 건수, 황색 전조 비율 0~1', () => {
  assert.equal(minuteBands(ivs.get('AOI 검사기'), SAMPLE.endT, 300).length, Math.ceil(SAMPLE.endT / 60));
  const d = [5, 30, 90, 900, 20000];
  assert.equal(logHistogram(d).reduce((a, b) => a + b.n, 0), d.length);
  for (const y of yellowPrecursor(ivs)) if (y.bmPreceded !== null) assert.ok(y.bmPreceded >= 0 && y.bmPreceded <= 1);
});

test('합성 로그: 같은 seed는 같은 로그, 한 번에 분석 결과가 이어진다', () => {
  const a = generateLog({ machines: LOG_MACHINES.slice(0, 1), operators: LOG_OPERATORS, days: 1, seed: 3 });
  const b = generateLog({ machines: LOG_MACHINES.slice(0, 1), operators: LOG_OPERATORS, days: 1, seed: 3 });
  assert.equal(a.csv, b.csv);
  const r = analyzeLoss({ csv: SAMPLE.csv, timerCsv: generateTimerLog(TIMER_ITEMS), line: LOG_LINE, procAlarms: PROC_ALARMS });
  assert.deepEqual(r.errors, []);
  assert.equal(r.mainBn, 'AOI 검사기');
  close(r.monthFactor, 600 / r.logHours);
  assert.equal(Object.keys(r.bands).length, 5);
  assert.deepEqual(analyzeLoss({ csv: 'time,equipment\n' }).errors.length > 0, true);
});

test('라인 가운데 설비 로그가 빠지면 그쪽 대기는 원인 미확인, 순간 병목은 구하지 않음', () => {
  // 인쇄기·AOI만 있고 리플로우가 없는 로그: AOI 앞은 리플로우라서 자재 대기를 판정할 수 없다
  const rows = [row(0, '솔더 인쇄기', 'RUN', { cnt: 0 }), row(0, 'AOI 검사기', 'IDLE', { cnt: 0 }), row(100, 'AOI 검사기', 'RUN', { cnt: 0 }), row(200, '솔더 인쇄기', 'RUN', { cnt: 5 }), row(300, 'AOI 검사기', 'RUN', { cnt: 3 })];
  const r = analyzeLoss({ csv: csv(rows), line: LOG_LINE, thresholdS: 300 });
  const aoi = r.equipment.find((e) => e.eq === 'AOI 검사기');
  close(aoi.h.idle_unknown, 100 / 3600); assert.equal(aoi.h.starved, 0);
  assert.equal(r.bottleneck, null);
});

test('상태 구간이 하나도 없으면 오류로 알린다', () => {
  const r = analyzeLoss({ csv: csv([row(0, 'A', '', { event: 'CALL' }), row(10, 'A', '', { event: 'ARRIVE' })]) });
  assert.ok(r.errors.length && !r.equipment);
});

test('타이머 CT 효과: 설정값이 동작 Sequence 시간과 다르면 빼고 건수만 알린다', () => {
  const tm = timerMargins(parseTimerLog('equipment,step,setpoint_s,actual_s,name\n테스트 핸들러,H27,10,5,접촉 확인').rows);
  const e = timerCtEffect(tm, LOG_MACHINES, MODELS).find((x) => x.eq === '테스트 핸들러');
  assert.equal(e.before, null); assert.equal(e.mismatch, 1);
});

test('계획 정지 여러 일정은 시각 순으로: 인쇄기 PM이 58 h에 시작', () => {
  const g = generateLog({ machines: LOG_MACHINES.slice(0, 1), operators: LOG_OPERATORS, days: 3 });
  const p = parseStateLog(g.csv);
  const pm = p.rows.find((x) => x.reason === 'PM');
  assert.ok(pm && Math.abs(pm.t - 58 * 3600) < 2, `${pm?.t}`);
});

test('짧은 정지 히트맵은 로그 기간만큼 행이 늘어난다(10일)', () => {
  const rows = [];
  for (let d = 0; d < 10; d++) rows.push(row(d * 86400, 'A', 'RUN'), row(d * 86400 + 3600, 'A', 'STOP', { alarm: 'E1' }), row(d * 86400 + 3630, 'A', 'RUN'));
  rows.push(row(10 * 86400, 'A', 'RUN'));
  const st = analyzeStates(toIntervals(parseStateLog(csv(rows)).rows, 10 * 86400), { thresholdS: 300 });
  assert.equal(st.equipment[0].microN, 10);
  assert.equal(st.equipment[0].heat.flat().reduce((a, b) => a + b, 0), 10);
});

test('순간 병목: 잦은 전환 16만 구간도 몇 초 안에 끝난다', () => {
  const rows = [];
  for (let k = 0; k < 40000; k++) { const t = k * 4; rows.push(row(t, 'A', 'RUN'), row(t + 3, 'A', 'IDLE')); rows.push(row(t + 1, 'B', 'RUN'), row(t + 2, 'B', 'IDLE')); }
  rows.sort((x, y) => (x < y ? -1 : 1));
  const by = toIntervals(parseStateLog(csv(rows)).rows, 160000);
  const t0 = Date.now();
  const ab = activeBottleneck(by, ['A', 'B'], 0, 160000);
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
  assert.ok(ab.shares.reduce((a, b) => a + b.total, 0) <= 1 + 1e-9);
});

test('올린 타이머 이름의 안전 표시는 예시 이름보다 우선해 지킨다', () => {
  const names = { '테스트 핸들러|H27': '접촉 안정화 고정 대기' };
  const t = timerMargins(parseTimerLog('equipment,step,setpoint_s,actual_s,name\n테스트 핸들러,H27,1,0.2,안전 도어 인터록').rows, { names })[0];
  assert.equal(t.safety, true); assert.equal(t.reduceS, 0);
});

test('누적 배출 수가 없는 로그: 대기 원인을 0으로 채워 추정하지 않고 원인 미확인', () => {
  const rows = [row(0, '솔더 인쇄기', 'RUN'), row(0, '리플로우', 'IDLE'), row(0, 'AOI 검사기', 'RUN'), row(3600, '솔더 인쇄기', 'RUN'), row(3600, '리플로우', 'IDLE'), row(3600, 'AOI 검사기', 'RUN')];
  const r = analyzeLoss({ csv: csv(rows), line: LOG_LINE, thresholdS: 300 });
  const rf = r.equipment.find((e) => e.eq === '리플로우');
  close(rf.h.idle_unknown, 1); assert.equal(rf.h.starved, 0); assert.equal(rf.h.blocked, 0);
});

test('합성 로그 기간은 정확히 관측 기간(7일 = 168 h)', () => {
  const r = analyzeLoss({ csv: SAMPLE.csv, line: LOG_LINE });
  close(r.logHours, 168, 1e-9);
});

test('구간 가동률은 실제 상태 시간으로 계산(짧은 정지도 비가동으로 셈)', async () => {
  const { runShare } = await import('../src/statelog.js');
  const spans = [[0, 60, 'RUN'], [60, 120, 'STOP'], [120, 180, 'IDLE']];
  assert.equal(runShare(spans, 0, 120), 0.5);
  assert.equal(runShare(spans, 30, 90), 0.5);
  assert.equal(runShare(spans, 0, 180), 1 / 3);
  assert.equal(runShare(spans, 500, 600), null);
});

test('기간 요약: 기간·근무조로 거르고 설비·알람·시간대를 셈', async () => {
  const { stopSummary } = await import('../src/statelog.js');
  const H = 3600;
  const stops = { A: [[9 * H, 9 * H + 600, 'B', 'E-1 x'], [9 * H + 900, 9 * H + 1200, 'B', 'E-1 x'], [22 * H, 22 * H + 60, 'M', 'm'], [86400 + 10 * H, 86400 + 10 * H + 1200, 'B', 'E-2']], B: [[21 * H, 21 * H + 300, 'B', 'E-9'], [5 * H, 5 * H + 999, 'P', 'PM']] };
  const all = stopSummary(stops, { fromDay: 0, toDay: 1 });
  assert.equal(all.n, 4); assert.equal(all.min, 10 + 5 + 20 + 5);
  assert.equal(all.byEq[0].eq, 'A'); assert.equal(all.byAlarm[0].code, 'E-2'); assert.equal(all.byAlarm[1].code, 'E-1'); assert.equal(all.byAlarm[1].n, 2);
  assert.equal(all.peakHour, 9);
  assert.equal(stopSummary(stops, { fromDay: 0, toDay: 0, shift: 'night' }).n, 1);
  assert.equal(stopSummary(stops, { fromDay: 1, toDay: 1 }).n, 1);
  assert.equal(stopSummary(stops, { fromDay: 0, toDay: 1, kinds: ['M'] }).n, 1);
  // 로그 시작 시각 반영: 8시 시작 로그의 0 s = 8시
  assert.equal(stopSummary({ A: [[3600, 3700, 'B', 'E']] }, { offsetS: 8 * H }).peakHour, 9);
  assert.throws(() => stopSummary(stops, { fromDay: 2, toDay: 1 }));
});

test('기간 요약: 근무조·일자 경계를 넘는 고장은 겹치는 시간만 더함', async () => {
  const { stopSummary } = await import('../src/statelog.js');
  const H = 3600;
  const stops = { A: [[19 * H + 59 * 60, 20 * H + 59 * 60, 'B', 'E-1'], [23 * H + 30 * 60, 24 * H + 30 * 60, 'B', 'E-2']] };
  const day = stopSummary(stops, { fromDay: 0, toDay: 1, shift: 'day' });
  const night = stopSummary(stops, { fromDay: 0, toDay: 1, shift: 'night' });
  assert.equal(day.n, 1); assert.ok(Math.abs(day.min - 1) < 1e-9);
  assert.equal(night.n, 1); assert.ok(Math.abs(night.min - (59 + 60)) < 1e-9);
  // 전날 시작해 다음 날로 넘어온 고장: 다음 날만 고르면 건수 0, 시간 30 min
  const d1 = stopSummary(stops, { fromDay: 1, toDay: 1 });
  assert.equal(d1.n, 0); assert.ok(Math.abs(d1.min - 30) < 1e-9);
});

test('효과 지표: 알람 지정·전체, 하루당 환산, 가동률은 RUN ÷ (RUN+STOP)', async () => {
  const { effectMetrics } = await import('../src/statelog.js');
  const res = { logHours: 48, stops: { A: [[0, 600, 'B', 'E-1 x'], [1000, 1060, 'M', 'E-2'], [2000, 2300, 'B', 'E-3'], [3000, 9000, 'P', 'PM']] }, spans: { A: [[0, 600, 'STOP'], [600, 3600, 'RUN'], [3600, 172800, 'IDLE']] } };
  const m = effectMetrics(res, { eq: 'A', code: 'E-1' });
  assert.equal(m.days, 2); assert.equal(m.counts.codeN, 1); assert.equal(m.counts.bmN, 2); assert.equal(m.counts.microN, 1);
  assert.equal(m.perDay.bmN, 1); assert.ok(Math.abs(m.avail - 3000 / 3600) < 1e-12); assert.equal(m.mttrMin, 7.5);
  assert.equal(effectMetrics(res, { eq: 'A' }).counts.codeN, 2); // 알람 없으면 고장 전체
  assert.throws(() => effectMetrics(res, { eq: 'B' }));
  assert.throws(() => effectMetrics(null));
});

test('적용 후 예시 로그: 대상 알람만 줄고(약 30 %), 다른 알람 빈도는 비슷', async () => {
  const { afterSample, lossSample } = await import('../src/lossjobs.js');
  const { effectMetrics } = await import('../src/statelog.js');
  const { LOG_LINE: line } = await import('../src/presets.js');
  const before = lossSample({ line });
  const after = afterSample({ eq: '테스트 핸들러', code: 'E-905', line, days: 28 });
  const b = effectMetrics(before, { eq: '테스트 핸들러', code: 'E-905' }); const a = effectMetrics(after, { eq: '테스트 핸들러', code: 'E-905' });
  assert.ok(a.perDay.codeN < b.perDay.codeN * 0.7, `${a.perDay.codeN} vs ${b.perDay.codeN}`);
  const other = (m) => Object.entries(m.byCode).filter(([k]) => k.startsWith('테스트 핸들러|') && !k.endsWith('E-905')).reduce((x, [, n]) => x + n, 0) / m.days;
  assert.ok(Math.abs(other(a) / other(b) - 1) < 0.35);
});

test('효과 지표의 하루당 환산은 그 설비가 기록된 시간 기준', async () => {
  const { effectMetrics } = await import('../src/statelog.js');
  const res = { logHours: 24 * 7, stops: { A: [[6 * 86400, 6 * 86400 + 60, 'B', 'E-1']], B: [] }, spans: { A: [[6 * 86400, 7 * 86400, 'RUN']], B: [[0, 7 * 86400, 'RUN']] } };
  assert.equal(effectMetrics(res, { eq: 'A' }).days, 1);
  assert.equal(effectMetrics(res, { eq: 'A' }).perDay.bmN, 1);
  assert.equal(effectMetrics(res, {}).days, 7);
});
