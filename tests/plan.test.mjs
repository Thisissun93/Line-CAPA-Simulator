import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, defaultPlan, validatePlan, planTimeline } from '../src/plan.js';
import { sampleMix, applyMix } from '../src/mix.js';
import { lineCapacity } from '../src/capa.js';
import { CELLS, SLOTS, MODELS, DEFAULT_SELECTION, HOURS } from '../src/presets.js';
import { cellSteps } from '../src/layout.js';

const cell = CELLS.find((c) => c.id === 'L3');
const ST = cellSteps(cell, SLOTS, MODELS, DEFAULT_SELECTION);
const CAP = lineCapacity(ST, HOURS, 1).capacity;

test('addMonths: 연도 넘김', () => {
  assert.equal(addMonths('2026-11', 2), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.throws(() => addMonths('2026-13', 1));
});

test('처음 부족한 달과 발주 마감 = 그 달 1일 − (리드타임 + 설치)주', () => {
  const plan = { start: '2027-01', months: [{ demand: CAP * 0.9 }, { demand: CAP * 0.99 }, { demand: CAP * 1.05 }, { demand: CAP * 1.2 }].map((m) => ({ ...m, shares: null })), leadWeeks: 16, installWeeks: 4 };
  const r = planTimeline(ST, null, HOURS, plan, '2026-12-25');
  assert.equal(r.first, 2);
  assert.equal(r.rows[2].ym, '2027-03');
  assert.equal(r.shortDay, '2027-03-01');
  assert.equal(r.deadline, '2026-10-12'); // 2027-03-01 − 140일
  assert.ok(r.late && r.daysLeft === -74);
  r.rows.forEach((x) => assert.equal(x.capacity, CAP));
  const bn = r.peak.find((p) => p.name === r.rows[3].bottleneck);
  assert.ok(bn.extra >= 1); // 1.2배 수요면 병목 설비가 더 있어야 함
  for (const p of r.peak) {
    const row = lineCapacity(ST, HOURS, 1).rows.find((x) => x.name === p.name);
    const per = row.capacity / row.machines;
    assert.ok((row.machines + p.extra) * per >= CAP * 1.2 - 1e-6 && (row.machines + p.extra - 1) * per < CAP * 1.2);
  }
});

test('부족한 달이 없으면 마감 없음 · 예측 기간이 리드타임보다 짧으면 경고', () => {
  const plan = { start: '2027-01', months: [1, 1, 1].map(() => ({ demand: CAP * 0.5, shares: null })), leadWeeks: 30, installWeeks: 4 };
  const r = planTimeline(ST, null, HOURS, plan, '2026-12-25');
  assert.equal(r.first, null); assert.equal(r.deadline, undefined);
  assert.ok(r.horizonShort);
  assert.equal(planTimeline(ST, null, HOURS, { ...plan, leadWeeks: 4, installWeeks: 2 }, '2026-12-25').horizonShort, false);
});

test('혼류: 달마다 모델 비율을 바꾸면 그 달 CAPA·병목이 applyMix 결과와 같다', () => {
  const mix = sampleMix(ST.map((s) => s.name));
  const plan = { start: '2027-01', months: [[60, 30, 10], [40, 50, 10], [70, 10, 20]].map((sh) => ({ demand: 80000, shares: sh })), leadWeeks: 8, installWeeks: 2 };
  const r = planTimeline(ST, mix, HOURS, plan, '2026-12-25');
  r.rows.forEach((x, i) => {
    const mx = { ...mix, models: mix.models.map((m, k) => ({ ...m, share: plan.months[i].shares[k] })) };
    const ref = lineCapacity(applyMix(ST, mx, HOURS), HOURS, 80000);
    assert.equal(x.capacity, ref.capacity); assert.equal(x.bottleneck, ref.bottleneck);
  });
  assert.ok(new Set(r.rows.map((x) => x.bottleneck)).size >= 2); // 구성이 바뀌면 달마다 병목이 다를 수 있다
  const keep = planTimeline(ST, mix, HOURS, { ...plan, months: plan.months.map((m) => ({ ...m, shares: null })) }, '2026-12-25');
  assert.equal(keep.rows[0].capacity, lineCapacity(applyMix(ST, mix, HOURS), HOURS, 80000).capacity); // 비율 비우면 혼류 기본 비율
});

test('validatePlan: 최소 3개월·비율 합·리드타임 범위', () => {
  const ok = defaultPlan('2026-12-25', 85000);
  assert.equal(ok.start, '2027-01'); assert.equal(ok.months.length, 6);
  assert.deepEqual(validatePlan(ok, null), []);
  assert.ok(validatePlan({ ...ok, months: ok.months.slice(0, 2) }, null).some((e) => e.includes('3~')));
  const mix = sampleMix(ST.map((s) => s.name));
  assert.ok(validatePlan({ ...ok, months: ok.months.map((m) => ({ ...m, shares: [50, 30, 10] })) }, mix).some((e) => e.includes('100 %')));
  assert.ok(validatePlan({ ...ok, months: ok.months.map((m) => ({ ...m, shares: [50, 50] })) }, mix).some((e) => e.includes('칸 수')));
  assert.ok(validatePlan({ ...ok, leadWeeks: -1 }, null).some((e) => e.includes('리드타임')));
  assert.throws(() => planTimeline(ST, null, HOURS, { ...ok, start: '2027-1' }, '2026-12-25'));
});

test('회의 안건: 발주 마감을 목표 기한으로 담는다(형식이 틀리면 비움)', async () => {
  const { makeItem } = await import('../src/report.js');
  assert.equal(makeItem({ src: '② 월별 수요', title: 't', type: 'part', due: '2027-01-15' }, '2026-12-25').due, '2027-01-15');
  assert.equal(makeItem({ src: '② 월별 수요', title: 't', due: '2027/01/15' }, '2026-12-25').due, '');
  assert.equal(makeItem({ src: 'x', title: 't' }).due, '');
});

test('혼류를 끈 동안 남겨 둔 달별 비율은 단일 제품 계획을 막지 않는다', () => {
  const plan = { start: '2027-01', months: [1, 2, 3].map(() => ({ demand: 80000, shares: [50, 40, 10] })), leadWeeks: 8, installWeeks: 2 };
  assert.deepEqual(validatePlan(plan, null), []);
  const r = planTimeline(ST, null, HOURS, plan, '2026-12-25');
  assert.equal(r.rows[0].capacity, CAP);
});

test('설비 0대 단계도 필요 대수를 낸다', () => {
  const st = [{ ...ST[0], machines: 0 }];
  const r = planTimeline(st, null, HOURS, { start: '2027-01', months: [100, 100, 100].map((d) => ({ demand: d, shares: null })), leadWeeks: 1, installWeeks: 1 }, '2026-12-25');
  assert.equal(r.first, 0);
  assert.deepEqual(r.peak, [{ name: ST[0].name, extra: 1 }]);
});
