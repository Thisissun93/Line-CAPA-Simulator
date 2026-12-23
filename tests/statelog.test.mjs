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
  // A 활동 0~100 s, B 활동 50~200 s → 0~50 A, 50~200 B, 겹침 50 s는 병목 이동으로 반씩
  const p = parseStateLog(csv([row(0, 'A', 'RUN'), row(0, 'B', 'IDLE'), row(50, 'B', 'RUN'), row(100, 'A', 'IDLE'), row(199, 'A', 'IDLE')]));
  const by = toIntervals(p.rows, 200);
  const ab = activeBottleneck(by, ['A', 'B'], 0, 200);
  const a = ab.shares.find((x) => x.eq === 'A'); const b = ab.shares.find((x) => x.eq === 'B');
  close(a.sole, 25 / 200); close(a.shifting, 25 / 200); close(b.sole, 125 / 200); close(b.shifting, 25 / 200);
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
});

test('작업자 교육 항목: 심어 둔 패턴(OP-04 이동, OP-03 진단)을 찾는다', () => {
  const st = analyzeStates(ivs, {});
  const mt = mttrBreakdown(parsed.rows, ivs, { thresholdS: st.threshold.thresholdS });
  const sk = skillMatrix(mt);
  assert.ok(sk.find((x) => x.op === 'OP-04').flags.some((f) => f.seg === 'travel'));
  assert.ok(sk.find((x) => x.op === 'OP-03').flags.some((f) => f.seg === 'diag'));
  assert.ok(!sk.find((x) => x.op === 'OP-01').flags.some((f) => f.seg === 'travel' || f.seg === 'diag'));
});

test('타이머 여유값: 줄일 폭 = 설정값 − 실제 최대 × 1.2, 안전 항목 0, 품질 항목 표시', () => {
  const rows = parseTimerLog('equipment,step,setpoint_s,actual_s\nA,S1,1.0,0.2\nA,S1,1.0,0.3\nA,S2,1.0,0.3\nA,S3,0.5,0.6\nA,S4,1,0.1').rows;
  const t = timerMargins(rows, { names: { 'A|S2': '도어 인터록 확인', 'A|S4': '접촉 안정화 대기' } });
  close(t.find((x) => x.step === 'S1').reduceS, 1 - 0.36);
  assert.equal(t.find((x) => x.step === 'S2').reduceS, 0);
  assert.equal(t.find((x) => x.step === 'S3').reduceS, 0);
  assert.equal(t.find((x) => x.step === 'S4').quality, true);
  assert.equal(parseTimerLog('equipment,step,setpoint_s,actual_s\nA,S1,0,1').errors.length, 1);
});

test('타이머 CT 효과: 검사부 접촉 안정화(품질 항목)는 검증 포함일 때만 핸들러 CT를 줄인다', () => {
  const names = { '테스트 핸들러|H27': '접촉 안정화 고정 대기' };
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
