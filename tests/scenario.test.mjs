import test from 'node:test';
import assert from 'node:assert/strict';
import { makeScenario, parseScenario, cleanScenarioData, compareScenarios, SCENARIO_MAX_BYTES } from '../src/scenario.js';
import { HOURS, CELLS, SLOTS, MODELS, DEFAULT_SELECTION, SAMPLE_DT } from '../src/presets.js';
import { cellSteps } from '../src/layout.js';
import { lineCapacity } from '../src/capa.js';
import { LOSS_BUCKETS, OWNERS } from '../src/statelog.js';
import { MIX_DEFAULT, sampleMix } from '../src/mix.js';

const SAMPLE = '예시 로그 7일(합성)';
const steps = (sel = DEFAULT_SELECTION) => Object.fromEntries(CELLS.map((c) => [c.id, cellSteps(c, SLOTS, MODELS, sel)]));
const ctx = { cells: CELLS, slots: SLOTS, models: MODELS, defaultSteps: steps(), equipIds: ['AOI-A', 'AOI-B', 'PRT-1'], ownerKeys: Object.keys(LOSS_BUCKETS), owners: OWNERS, sampleLossName: SAMPLE };
const base = () => ({
  hours: HOURS, cellSel: 'L3', cellSteps: steps(), cellMix: Object.fromEntries(CELLS.map((c) => [c.id, MIX_DEFAULT()])), cellPlan: Object.fromEntries(CELLS.map((c) => [c.id, null])), cellDemand: Object.fromEntries(CELLS.map((c) => [c.id, c.demand])), cellMargin: Object.fromEntries(CELLS.map((c) => [c.id, c.marginWon])),
  selection: { ...DEFAULT_SELECTION }, budgetM: 800, sim: { warmupHours: 72, reps: 5, marginWon: 2000, sensPct: 20 }, invOpts: null, pfOnlyFit: false,
  dt: { csv: SAMPLE_DT, name: '작업 지침', autoRemainPct: 20, lossWonPerHour: 1500000, kitInvestM: 80, lineStep: '① 솔더 인쇄' }, dtApplied: {}, logAvail: {}, logAvailAuto: false,
  loss: { name: SAMPLE, thresholdS: null, ownerOf: Object.fromEntries(Object.entries(LOSS_BUCKETS).map(([k, v]) => [k, v.owner])), csv: '', timerCsv: '', timerCustom: false },
  seqEdits: {}, equipSel: 'AOI-A', seqPipeline: false, customEquips: [],
});
const file = (d, extra = {}) => JSON.stringify({ app: 'line-capa-simulator', kind: 'scenario', version: 1, name: 'A안', savedAt: '2026-12-25T01:00:00Z', data: d, ...extra });

test('저장 → 불러오기 왕복: 입력값이 그대로 돌아온다', () => {
  const d = base();
  d.selection.AOI = 'AOI-B'; d.cellSteps = steps(d.selection); d.cellDemand.L3 = 90000;
  d.invOpts = [{ type: 'machine', step: '③ AOI 검사', amount: 1, costM: 300 }];
  d.seqEdits = { 'AOI-A': { S1: { afterS: 1.2, note: '메모' } } };
  d.dtApplied = { '① 솔더 인쇄': { base: 0.88, gain: 0.01, result: 0.89, basePlan: { h: 0, n: 0 }, resultPlan: { h: 0, n: 0 } } };
  d.logAvail = { AOI: { base: 0.92, result: 0.9 } }; d.logAvailAuto = true;
  const p = parseScenario(makeScenario(d, { name: 'B안' }), ctx);
  assert.deepEqual(p.data, d);
  assert.equal(p.name, 'B안');
  assert.deepEqual(p.warnings, []);
});

test('다른 파일·버전·깨진 JSON·너무 큰 파일은 거부', () => {
  assert.throws(() => parseScenario('{', ctx), /JSON/);
  assert.throws(() => parseScenario(file(base(), { app: 'x' }), ctx), /시나리오 파일이 아닙니다/);
  assert.throws(() => parseScenario(file(base(), { version: 2 }), ctx), /버전/);
  assert.throws(() => parseScenario(' '.repeat(SCENARIO_MAX_BYTES + 1) + '{}', ctx), /너무 큽니다/);
  assert.throws(() => parseScenario('', ctx), /빈 파일/);
});

test('값 검사: 가동률 범위·단계 이름·설비·투자안·직접 로그 본문', () => {
  const bad = (f, re) => { const d = base(); f(d); assert.throws(() => parseScenario(file(d), ctx), re); };
  bad((d) => { d.cellSteps.L3[0].availability = 1.5; }, /가동률/);
  bad((d) => { d.cellSteps.L3[0].name = '다른 이름'; }, /단계 이름/);
  bad((d) => { d.cellSteps.L3.pop(); }, /단계 수/);
  bad((d) => { d.cellSteps.L3[1].ctMin = '1'; }, /숫자가 아닙니다/);
  bad((d) => { d.selection.AOI = 'PRT-1'; }, /찾을 수 없습니다/);
  bad((d) => { d.invOpts = [{ type: 'machine', step: '없는 단계', amount: 1, costM: 1 }]; }, /개선안/);
  bad((d) => { d.loss.name = '내 로그'; d.loss.csv = ''; }, /로그 본문/);
  bad((d) => { d.sim.reps = 100; }, /시뮬레이션 설정/);
  bad((d) => { d.hours = 0; }, /월 가동 시간/);
});

test('__proto__ 같은 칸은 무시하고 프로토타입을 오염시키지 않는다 · 모르는 칸은 알림', () => {
  const t = file(base()).replace('"seqEdits":{}', '"seqEdits":{"__proto__":{"polluted":1},"AOI-A":{"__proto__":{"x":1},"S1":{"afterS":2}}}').replace('"dtApplied":{}', '"dtApplied":{"__proto__":{"base":0.5}}').replace('"hours":', '"extraKey":1,"hours":');
  const p = parseScenario(t, ctx);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(p.data.seqEdits), Object.prototype);
  assert.deepEqual(Object.keys(p.data.seqEdits), ['AOI-A']);
  assert.deepEqual(p.data.seqEdits['AOI-A'], { S1: { afterS: 2 } });
  assert.deepEqual(p.data.dtApplied, {});
  assert.ok(p.warnings.some((w) => w.includes('extraKey')));
});

test('정리한 결과는 원본과 참조를 공유하지 않는다', () => {
  const d = base();
  const r = cleanScenarioData(d, ctx);
  r.data.cellSteps.L3[0].ctMin = 999; r.data.selection.AOI = 'x';
  assert.notEqual(d.cellSteps.L3[0].ctMin, 999); assert.equal(d.selection.AOI, 'AOI-A');
});

test('compareScenarios: 셀별 값은 lineCapacity와 같고, 설비를 바꾸면 그 셀만 달라진다', () => {
  const a = base(); const b = base();
  b.selection.AOI = 'AOI-B'; b.cellSteps = steps(b.selection);
  const rows = compareScenarios(a, b, CELLS);
  for (const r of rows) {
    const la = lineCapacity(a.cellSteps[r.id], a.hours, a.cellDemand[r.id]);
    assert.equal(r.capA, la.capacity); assert.equal(r.bnA, la.bottleneck);
  }
  assert.ok(rows.find((r) => r.id === 'L3').capB > rows.find((r) => r.id === 'L3').capA);
  for (const id of ['L1', 'L2']) { const r = rows.find((x) => x.id === id); assert.equal(r.capA, r.capB); }
});

test('직접 등록한 설비는 CSV 원문으로 왕복하고, 같은 파서로 다시 검사한다', async () => {
  const { SEQ_AOI_A } = await import('../src/presets.js');
  const d = base();
  d.customEquips = [{ id: 'U13', name: '내 설비', csv: SEQ_AOI_A }];
  d.seqEdits = { U13: { S1: { afterS: 1 } } }; d.equipSel = 'U13';
  const p = parseScenario(file(d), ctx);
  assert.deepEqual(p.data.customEquips, d.customEquips);
  assert.equal(p.data.equipSel, 'U13');
  assert.deepEqual(Object.keys(p.data.seqEdits), ['U13']);
  const bad = base(); bad.customEquips = [{ id: 'U1', name: 'x', csv: 'not,a,sequence' }];
  assert.throws(() => parseScenario(file(bad), ctx), /직접 등록한 설비/);
  const dup = base(); dup.customEquips = [{ id: 'AOI-A', name: 'x', csv: SEQ_AOI_A }];
  assert.throws(() => parseScenario(file(dup), ctx), /형식이 맞지 않습니다/);
});

test('직접 넣은 타이머 로그는 예시 상태 로그와 함께여도 남는다', () => {
  const d = base(); d.loss.timerCustom = true; d.loss.timerCsv = 'time,eq,timer,value\n0,A,T1,1';
  const p = parseScenario(file(d), ctx);
  assert.equal(p.data.loss.timerCustom, true);
  assert.equal(p.data.loss.timerCsv, d.loss.timerCsv);
  const e = base(); e.loss.timerCustom = true; e.loss.timerCsv = '';
  assert.throws(() => parseScenario(file(e), ctx), /타이머/);
});

test('혼류 입력도 왕복하고, 이전 파일(cellMix 없음)은 단일 제품으로 연다 · 잘못된 혼류는 거부', () => {
  const d = base(); d.cellMix.L3 = sampleMix(d.cellSteps.L3.map((x) => x.name));
  assert.deepEqual(parseScenario(file(d), ctx).data.cellMix, d.cellMix);
  const old = base(); delete old.cellMix;
  assert.deepEqual(parseScenario(file(old), ctx).data.cellMix.L3, MIX_DEFAULT());
  const bad = base(); bad.cellMix.L3 = { ...sampleMix(bad.cellSteps.L3.map((x) => x.name)) }; bad.cellMix.L3.models[0].share = 10;
  assert.throws(() => parseScenario(file(bad), ctx), /비율 합/);
});

test('혼류 숫자 칸에 문자열이 오면 거부(조용히 기본값으로 바꾸지 않음) · compareScenarios는 혼류를 반영', () => {
  const d = base(); d.cellMix.L3 = sampleMix(d.cellSteps.L3.map((x) => x.name));
  const t = JSON.parse(file(d)); t.data.cellMix.L3.models[1].f[d.cellSteps.L3[0].name] = '2';
  assert.throws(() => parseScenario(JSON.stringify(t), ctx), /숫자가 아닙니다/);
  const t2 = JSON.parse(file(d)); t2.data.cellMix.L3.setupMin[d.cellSteps.L3[0].name] = '60';
  assert.throws(() => parseScenario(JSON.stringify(t2), ctx), /숫자가 아닙니다/);
  const rows = compareScenarios(base(), d, CELLS);
  const r = rows.find((x) => x.id === 'L3');
  assert.notEqual(r.capA, r.capB);
  assert.notEqual(r.bnA, r.bnB);
});

test('월별 수요 계획도 왕복하고, 형식·비율이 틀리면 거부', () => {
  const d = base();
  d.cellPlan.L3 = { start: '2027-01', months: [90000, 95000, 100000].map((v) => ({ demand: v, shares: null })), leadWeeks: 16, installWeeks: 4 };
  assert.deepEqual(parseScenario(file(d), ctx).data.cellPlan, d.cellPlan);
  const bad = base(); bad.cellPlan.L3 = { start: '2027-1', months: [{ demand: 1, shares: null }], leadWeeks: 1, installWeeks: 1 };
  assert.throws(() => parseScenario(file(bad), ctx), /수요 계획/);
  const mixd = base(); mixd.cellMix.L3 = sampleMix(mixd.cellSteps.L3.map((x) => x.name));
  mixd.cellPlan.L3 = { start: '2027-01', months: [[60, 30, 10], [50, 40, 10], [40, 40, 10]].map((sh) => ({ demand: 80000, shares: sh })), leadWeeks: 16, installWeeks: 4 };
  assert.throws(() => parseScenario(file(mixd), ctx), /100 %/);
});

test('혼류를 꺼 둔 시나리오도 달별 비율을 그대로 왕복한다', () => {
  const d = base(); d.cellMix.L3 = { ...sampleMix(d.cellSteps.L3.map((x) => x.name)), on: false };
  d.cellPlan.L3 = { start: '2027-01', months: [[60, 30, 10], [50, 40, 10], [40, 50, 10]].map((sh) => ({ demand: 80000, shares: sh })), leadWeeks: 16, installWeeks: 4 };
  assert.deepEqual(parseScenario(file(d), ctx).data.cellPlan.L3, d.cellPlan.L3);
});
