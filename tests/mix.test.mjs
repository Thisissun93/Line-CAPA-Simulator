import test from 'node:test';
import assert from 'node:assert/strict';
import { MIX_DEFAULT, validateMix, applyMix, onlyModel, mixDetail, shareSweep, sampleMix } from '../src/mix.js';
import { lineCapacity } from '../src/capa.js';
import { compareSwap } from '../src/layout.js';
import { rankCombos } from '../src/portfolio.js';
import { CELLS, SLOTS, MODELS, DEFAULT_SELECTION, HOURS } from '../src/presets.js';
import { cellSteps } from '../src/layout.js';
import { simulateLine } from '../src/linesim.js';

const cell = CELLS.find((c) => c.id === 'L3');
const ST = cellSteps(cell, SLOTS, MODELS, DEFAULT_SELECTION);
const NAMES = ST.map((s) => s.name);

test('혼류를 끄거나 모델 1개·배수 1·전환 0이면 단계가 그대로(회귀)', () => {
  assert.equal(applyMix(ST, MIX_DEFAULT(), HOURS), ST);
  const one = { on: true, models: [{ name: '모델 A', share: 100, f: {} }], setupMin: {}, changes: 0 };
  assert.deepEqual(applyMix(ST, one, HOURS), ST);
  assert.equal(lineCapacity(applyMix(ST, one, HOURS), HOURS, cell.demand).capacity, lineCapacity(ST, HOURS, cell.demand).capacity);
});

test('등가 CT = 기준 CT × Σ 비율 × 배수, 전환은 계획 정지로 더하고 가동률은 (1 − p − c) ÷ (1 − p)배', () => {
  const mx = sampleMix(NAMES);
  const E = applyMix(ST, mx, HOURS);
  E.forEach((s, i) => {
    const f = mx.models.reduce((a, m) => a + (m.share / 100) * (m.f[NAMES[i]] ?? 1), 0);
    assert.ok(Math.abs(s.ctMin - ST[i].ctMin * f) < 1e-12);
    const coH = (mx.setupMin[NAMES[i]] * mx.changes) / 60;
    assert.ok(Math.abs(s.plannedH - (ST[i].plannedH + coH)) < 1e-12);
    assert.equal(s.plannedPerMonth, ST[i].plannedPerMonth + mx.changes);
    const p = ST[i].plannedH / HOURS; const c = coH / HOURS;
    assert.ok(Math.abs(s.availability - ST[i].availability * (1 - p - c) / (1 - p)) < 1e-12);
  });
  assert.deepEqual(ST, cellSteps(cell, SLOTS, MODELS, DEFAULT_SELECTION)); // 원본 불변
});

test('예시 3모델: 단일 제품 병목(AOI)과 혼류 병목이 다르고, 모델 단독 병목도 다르다', () => {
  const mx = sampleMix(NAMES);
  const D = mixDetail(ST, mx, HOURS, cell.demand);
  assert.notEqual(D.bottleneck, lineCapacity(ST, HOURS, cell.demand).bottleneck);
  assert.ok(D.bnChange);
  assert.ok(Math.abs(D.models.reduce((a, m) => a + m.output, 0) - D.capacity) < 1e-6); // 모델별 생산 합 = 혼류 CAPA
  assert.equal(D.models[0].soloCapacity, lineCapacity(onlyModel(ST, mx.models[0]), HOURS, cell.demand).capacity);
});

test('shareSweep: 0~100 %에서 비율 합 100 %, 지금 비율 점은 mixDetail과 같다', () => {
  const mx = sampleMix(NAMES);
  const pts = shareSweep(ST, mx, HOURS, cell.demand, 1, 11); // 모델 B 0, 10, …, 100 %
  assert.equal(pts.length, 11);
  const at30 = pts.find((p) => p.x === 30);
  assert.ok(Math.abs(at30.capacity - mixDetail(ST, mx, HOURS, cell.demand).capacity) < 1e-6);
  assert.ok(new Set(pts.map((p) => p.bottleneck)).size >= 2); // 구성에 따라 병목 이동
});

test('validateMix: 비율 합·배수·전환 시간 한도', () => {
  const ok = sampleMix(NAMES);
  assert.deepEqual(validateMix(ok, NAMES, HOURS), []);
  assert.ok(validateMix({ ...ok, models: ok.models.map((m, i) => ({ ...m, share: i ? m.share : 50 })) }, NAMES, HOURS).some((e) => e.includes('비율 합')));
  assert.ok(validateMix({ ...ok, models: [{ ...ok.models[0], f: { [NAMES[0]]: 0 } }, ...ok.models.slice(1)] }, NAMES, HOURS).some((e) => e.includes('CT 배수')));
  assert.ok(validateMix({ ...ok, changes: 1000, setupMin: { [NAMES[0]]: 60 } }, NAMES, HOURS).some((e) => e.includes('월 가동 시간')));
  assert.ok(validateMix({ ...ok, models: [...ok.models, { name: '모델 A', share: 0, f: {} }] }, NAMES, HOURS).some((e) => e.includes('겹칩니다')));
  const bad = { ...ok, models: [{ ...ok.models[0], share: 10 }] };
  assert.equal(applyMix(ST, bad, HOURS), ST); // 틀린 입력은 반영하지 않음
});

test('compareSwap·rankCombos에 혼류 transform을 주면 같은 등가 단계로 계산한다', () => {
  const mx = sampleMix(NAMES);
  const tf = (st) => applyMix(st, mx, HOURS);
  const live = { ...cell };
  const r = compareSwap({ cell: live, slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: DEFAULT_SELECTION, hours: HOURS, transform: tf });
  assert.equal(r.before.capacity, lineCapacity(tf(ST), HOURS, cell.demand).capacity);
  const P = rankCombos({ cells: [live], slots: SLOTS, models: MODELS, selection: DEFAULT_SELECTION, hours: HOURS, transformOf: () => tf });
  const P0 = rankCombos({ cells: [live], slots: SLOTS, models: MODELS, selection: DEFAULT_SELECTION, hours: HOURS });
  // 조합마다 셀 CAPA는 그 조합을 등가 단계로 계산한 값과 같아야 한다
  for (const x of P) {
    const after = { ...DEFAULT_SELECTION, ...x.pick };
    const one = compareSwap({ cell: live, slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after, hours: HOURS, transform: tf });
    assert.ok(Math.abs(x.gainWon - one.gainWon) < 1e-6);
  }
  assert.ok(P.some((x, i) => Math.abs(x.gainWon - P0[i].gainWon) > 1)); // 혼류가 투자 이익을 바꾼다
});

test('전환 정지는 시뮬레이션에서도 계획 정지로 돈다(가동 시간이 준다)', () => {
  const one = { on: true, models: [{ name: '모델 A', share: 100, f: {} }], setupMin: { [NAMES[2]]: 60 }, changes: 30 };
  const a = simulateLine(ST, { hours: 200, warmupHours: 24, reps: 2, seed: 3 });
  const b = simulateLine(applyMix(ST, one, 200), { hours: 200, warmupHours: 24, reps: 2, seed: 3 });
  assert.ok(b.throughput.mean < a.throughput.mean);
});

test('mixDetail 실효 시간: 월 가동 시간 × 3600 ÷ 가장 긴 실효 시간 = 혼류 CAPA, 가장 긴 단계 = 병목', () => {
  const D = mixDetail(ST, sampleMix(NAMES), HOURS, cell.demand);
  const top = D.load.reduce((a, r) => (r.totalS > a.totalS ? r : a));
  assert.equal(top.name, D.bottleneck);
  assert.ok(Math.abs((HOURS * 3600) / top.totalS - D.capacity) < 1e-6);
  assert.ok(Math.abs(D.taktS - (HOURS * 3600) / cell.demand) < 1e-9);
});

test('validateMix(steps): 계획 정지 + 전환 정지가 월 가동 시간 이상이면 오류이고 반영하지 않는다', () => {
  const st = ST.map((s) => ({ ...s, plannedH: 50, plannedPerMonth: 5, availability: 0.8 }));
  const mx = { on: true, models: [{ name: '모델 A', share: 100, f: {} }], setupMin: { [NAMES[0]]: 60 }, changes: 60 }; // 60 h
  assert.ok(validateMix(mx, NAMES, 100, st).some((e) => e.includes('계획 정지')));
  assert.equal(applyMix(st, mx, 100), st);
});

import { mixSimModels } from '../src/mix.js';
import { simulateOnce } from '../src/linesim.js';
test('혼류 시뮬레이션: 1모델·배수 1이면 단일 제품과 같은 결과(난수열 그대로)', () => {
  const one = { on: true, models: [{ name: '모델 A', share: 100, f: {} }], setupMin: {}, changes: 0 };
  const M = mixSimModels(ST, one, 200);
  const a = simulateLine(ST, { hours: 200, warmupHours: 24, reps: 2, seed: 9 });
  const b = simulateLine(ST, { hours: 200, warmupHours: 24, reps: 2, seed: 9, models: M });
  assert.deepEqual(b.runs, a.runs);
  assert.equal(b.byModel[0].throughput.mean, a.throughput.mean);
});

test('혼류 시뮬레이션: 모델별 완성 합 = 전체, WIP 합 ≈ 전체, 완성 비율 ≈ 수요 비율, 비율 가중 평균 배수 = 1', () => {
  const mx = sampleMix(NAMES);
  const E = applyMix(ST, mx, HOURS);
  const M = mixSimModels(ST, mx, HOURS);
  M.rel[0].forEach((_, i) => assert.ok(Math.abs(mx.models.reduce((a, m, k) => a + (m.share / 100) * M.rel[k][i], 0) - 1) < 1e-12));
  const r = simulateOnce(E.map((s) => ({ ...s })), { hours: 300, warmupHours: 48, seed: 4, models: M });
  assert.equal(r.byModel.reduce((a, x) => a + x.throughput, 0), r.throughput);
  assert.ok(Math.abs(r.byModel.reduce((a, x) => a + x.avgWip, 0) - r.avgWip) < 1e-6);
  r.byModel.forEach((x, k) => assert.ok(Math.abs(x.throughput / r.throughput - mx.models[k].share / 100) < 0.03, `${k}`));
});

test('혼류 시뮬레이션: 1회 생산 단위는 월 전환 횟수에 맞고, 전환 0회면 1개씩 섞음 · 형식 오류는 거부', () => {
  const mx = sampleMix(NAMES);
  const M = mixSimModels(ST, mx, HOURS);
  const sw = M.lots.filter((k, j) => k !== M.lots[(j + 1) % M.lots.length]).length;
  const cap = lineCapacity(applyMix(ST, mx, HOURS), HOURS, 0).capacity;
  assert.ok(Math.abs((cap / M.lot) * (sw / M.lots.length) - mx.changes) / mx.changes < 0.02);
  assert.equal(mixSimModels(ST, { ...mx, changes: 0 }, HOURS).lot, 1);
  assert.equal(mixSimModels(ST, MIX_DEFAULT(), HOURS), null);
  assert.throws(() => simulateLine(ST, { hours: 100, warmupHours: 0, reps: 2, models: { rel: [[1]], lots: [0], lot: 1 } }), /CT 배수/);
});

test('혼류 시뮬레이션: 5 % 단위가 아닌 비율(99 %/1 %)도 한 바퀴 투입 비율이 정확하다', () => {
  const mx = { on: true, models: [{ name: '모델 A', share: 99, f: {} }, { name: '모델 B', share: 1, f: { [NAMES[0]]: 10 } }], setupMin: {}, changes: 0 };
  const M = mixSimModels(ST, mx, HOURS);
  assert.equal(M.lots.length, 100);
  assert.equal(M.lots.filter((k) => k === 1).length, 1);
  const m2 = mixSimModels(ST, { ...mx, models: [{ name: 'A', share: 33.3, f: {} }, { name: 'B', share: 66.7, f: {} }] }, HOURS);
  assert.equal(m2.lots.filter((k) => k === 0).length / m2.lots.length, 0.333);
});

test('혼류 시뮬레이션: 일부 회차에만 완성이 있어도 리드타임은 그 회차들로 낸다', () => {
  const st = [{ name: 'S', ctMin: 1.2, machines: 1, availability: 1, reworkRate: 0, cv: 1, mttrMin: 30, buffer: 10, batch: 1, plannedH: 0, plannedPerMonth: 0, idealCtMin: 1.2 }];
  const M = { rel: [[1], [1]], lots: [...Array(99).fill(0), 1], lot: 1 };
  const r = simulateLine(st, { hours: 1, warmupHours: 0, reps: 5, seed: 101, models: M });
  const counts = [0, 1, 2, 3, 4].map((k) => simulateOnce(st.map((x) => ({ ...x })), { hours: 1, warmupHours: 0, seed: 101 + k * 7919, models: M }).byModel[1].throughput);
  if (counts.some((c) => c > 0)) { assert.ok(Number.isFinite(r.byModel[1].avgLeadH)); assert.ok(Number.isFinite(r.byModel[1].p90LeadH)); }
  else assert.ok(Number.isNaN(r.byModel[1].avgLeadH));
});

test('혼류 시뮬레이션: 전환이 아주 적어도 한 바퀴(묶음 × 칸 수)가 한 달 CAPA 안에 들어간다', () => {
  const mx = { on: true, models: [{ name: 'A', share: 50, f: {} }, { name: 'B', share: 50, f: { [NAMES[0]]: 2 } }], setupMin: {}, changes: 1 };
  const M = mixSimModels(ST, mx, HOURS);
  const cap = lineCapacity(applyMix(ST, mx, HOURS), HOURS, 0).capacity;
  assert.ok(M.lot * M.lots.length <= cap);
  assert.ok(M.clipped && M.effChanges > 1);
  const r = simulateLine(applyMix(ST, mx, HOURS), { hours: HOURS, warmupHours: 0, reps: 2, seed: 7, models: M });
  assert.ok(r.byModel.every((x) => x.throughput.mean > 0)); // 두 모델 모두 완성
});
