import test from 'node:test';
import assert from 'node:assert/strict';
import { rerank, econSensitivity, perturbSteps, physSensitivity } from '../src/sensitivity.js';
import { evaluateOptions } from '../src/invest.js';
import { withSimDefaults } from '../src/linesim.js';
import { LEGACY_STEPS } from './fixtures.mjs';

const OPTS = [
  { type: 'machine', step: LEGACY_STEPS[1].name, amount: 1, costM: 80 },
  { type: 'ct', step: LEGACY_STEPS[1].name, amount: 10, costM: 30 },
  { type: 'machine', step: LEGACY_STEPS[2].name, amount: 1, costM: 60 },
];
const EV = { hours: 300, demand: 1e9, marginWon: 2000, reps: 3, warmupHours: 24 };
const inv = evaluateOptions(LEGACY_STEPS, OPTS, EV);

test('rerank: 같은 가정이면 투자안 평가와 같은 순서·같은 회수 기간', () => {
  const r = rerank(inv, { demand: EV.demand, marginWon: EV.marginWon });
  assert.deepEqual(r.map((x) => inv.rows[x.idx].label), inv.rows.map((x) => x.label));
  r.forEach((x, k) => assert.ok(Math.abs(x.paybackMonths - inv.rows[k].paybackMonths) < 1e-9 || x.paybackMonths === inv.rows[k].paybackMonths));
});

test('rerank: 수요가 기준 처리량 이하면 판매 가능 증가 0 → 회수 불가', () => {
  const r = rerank(inv, { demand: inv.base.throughput.mean * 0.9, marginWon: 2000 });
  assert.ok(r.every((x) => x.sellGain === 0 && x.paybackMonths === Infinity));
});

test('econSensitivity: 모든 안에 똑같이 곱하는 가정(공헌이익·전체 투자비)은 1순위를 바꾸지 않는다', () => {
  const s = econSensitivity(inv, { demand: EV.demand, marginWon: EV.marginWon }, 0.3);
  for (const id of ['margin', 'costAll']) {
    const p = s.params.find((x) => x.id === id);
    assert.ok(p.lo.keep && p.hi.keep && p.flip === null, id);
  }
  const m = s.params.find((x) => x.id === 'margin');
  assert.ok(Math.abs(m.lo.payback - s.top.payback / 0.7) < 1e-6); // 회수 기간 ∝ 1/공헌이익
});

test('econSensitivity: 1순위 투자비를 올리면 어느 지점에서 2순위로 바뀌고, 그 지점이 정확하다', () => {
  const s = econSensitivity(inv, { demand: EV.demand, marginWon: EV.marginWon }, 0.2);
  const p = s.params.find((x) => x.id === 'costTop');
  const r = rerank(inv, { demand: EV.demand, marginWon: EV.marginWon });
  const ratio = r[1].paybackMonths / r[0].paybackMonths; // 1순위 투자비가 이 배수를 넘으면 2순위가 앞선다
  if (Number.isFinite(ratio) && ratio < 1.5) {
    assert.ok(p.flip && p.flip.pct > 0);
    assert.ok(1 + p.flip.pct / 100 >= ratio - 1e-9 && 1 + (p.flip.pct - 1) / 100 <= ratio + 1e-9);
    assert.equal(p.flip.to, r[1].label);
  } else assert.equal(p.flip, null);
});

test('econSensitivity: 입력 검사', () => {
  assert.equal(econSensitivity(null, { demand: 1, marginWon: 1 }), null);
  assert.throws(() => econSensitivity(inv, { demand: 1, marginWon: 1 }, 0));
});

test('perturbSteps: 원본 불변, 가동률은 계획 정지 몫 안으로 자르고 CT는 이상 CT와 같이', () => {
  const raw = structuredClone(LEGACY_STEPS);
  const a = perturbSteps(raw, { avail: 0.5 }, 300);
  assert.deepEqual(raw, LEGACY_STEPS);
  assert.ok(a.clipped);
  a.steps.forEach((s, i) => { const o = withSimDefaults(LEGACY_STEPS[i]); assert.ok(s.availability <= 1 - (o.plannedH || 0) / 300 + 1e-12); });
  const c = perturbSteps(raw, { ct: 0.05 }, 300);
  c.steps.forEach((s, i) => { const o = withSimDefaults(LEGACY_STEPS[i]); assert.ok(Math.abs(s.ctMin - o.ctMin * 1.05) < 1e-12); assert.ok(s.idealCtMin <= s.ctMin + 1e-12); });
  assert.equal(perturbSteps(raw, { avail: 0.01 }, 300).clipped, false);
});

test('physSensitivity: 경우 4개 · 가정을 안 바꾸면 투자안 평가와 같은 순위(공통 난수)', () => {
  const r = physSensitivity(LEGACY_STEPS, OPTS, EV, { availPp: 0.02, ctPct: 0.05 });
  assert.equal(r.length, 4);
  for (const c of r) { assert.ok(c.topIdx >= 0 && c.topIdx < OPTS.length); assert.equal(c.rows.length, OPTS.length); }
  const zero = evaluateOptions(perturbSteps(LEGACY_STEPS, {}, EV.hours).steps, OPTS, EV);
  assert.deepEqual(zero.rows.map((x) => x.label), inv.rows.map((x) => x.label));
});

test('econSensitivity: 수요가 지금 처리량 아래로 내려가면 "다른 안이 1순위"가 아니라 "투자 불필요"로 알린다', () => {
  const near = inv.base.throughput.mean * 1.05; // 수요를 지금 처리량 바로 위로
  const s = econSensitivity(inv, { demand: near, marginWon: 2000 }, 0.2);
  const p = s.params.find((x) => x.id === 'demand');
  assert.ok(p.lo.noGain && !p.lo.keep);
  assert.ok(p.flip && p.flip.pct < 0);
  if (p.flip.noGain) { assert.equal(p.flip.to, null); assert.ok(near * (1 + p.flip.pct / 100) <= inv.base.throughput.mean + 1e-9); }
  // 수요 한도에 걸려 판매 가능 증가가 같아지면 더 싼 안이 먼저 1순위가 될 수 있다(투자 불필요보다 앞설 수 있음)
  else assert.notEqual(p.flip.to, s.top.label);
});

test('perturbSteps: 가동률이 아주 낮아도 나쁜 쪽(−)은 지금보다 낮게, 좋은 쪽(+)은 높게(뒤집히지 않음)', () => {
  const raw = LEGACY_STEPS.map((s) => ({ ...s, availability: 0.02 }));
  const lo = perturbSteps(raw, { avail: -0.02 }, 300);
  const hi = perturbSteps(raw, { avail: 0.02 }, 300);
  lo.steps.forEach((s) => { if (s.mttrMin > 0) assert.ok(s.availability < 0.02 && s.availability > 0); });
  hi.steps.forEach((s) => { if (s.mttrMin > 0) assert.ok(s.availability > 0.02); });
  assert.ok(lo.clipped);
});

test('physSensitivity: 어떤 안도 이익이 없으면(수요 0) 1순위 없이 noGain', () => {
  const r = physSensitivity(LEGACY_STEPS, OPTS.slice(0, 1), { ...EV, demand: 0 }, { availPp: 0.02, ctPct: 0.05 });
  assert.ok(r.every((c) => c.noGain && c.topIdx === -1));
});

test('tornado: 화면 읽기용 role=img와 이름, 이름은 이스케이프', async () => {
  const { tornado } = await import('../src/charts.js');
  const svg = tornado([{ label: 'a', lo: { v: 1, text: '−', keep: true }, hi: { v: Infinity, text: '+', keep: false, to: '<b>' } }], 2, { title: '민감도 <x>' });
  assert.match(svg, /role="img" aria-label="민감도 &lt;x&gt;"/);
  assert.ok(!svg.includes('<b>'));
});

test('perturbSteps: 고장 없음 한도에 있으면 +는 그대로(나빠지지 않음), 한도가 지금 값보다 낮아도 오류 없이 방향 유지', () => {
  const atCeil = [{ ...LEGACY_STEPS[0], availability: 0.99, plannedH: 3 }];
  const up = perturbSteps(atCeil, { avail: 0.02 }, 300).steps[0];
  assert.ok(up.availability >= 0.99 - 1e-12 && up.availability <= 0.99 + 1e-12);
  const odd = [{ ...LEGACY_STEPS[0], availability: 0.0005, plannedH: 299.85 }];
  const u2 = perturbSteps(odd, { avail: 0.02 }, 300).steps[0];
  const d2 = perturbSteps(odd, { avail: -0.02 }, 300).steps[0];
  assert.ok(u2.availability >= 0.0005 && d2.availability > 0 && d2.availability <= 0.0005);
});

test('tornado: 두 끝이 서로 다른 안으로 바뀌면 각자 표시, 같으면 묶음', async () => {
  const { tornado } = await import('../src/charts.js');
  const diff = tornado([{ label: '수요', lo: { v: 1, text: '−30 %', keep: false, to: '안A' }, hi: { v: 3, text: '+30 %', keep: false, to: '안C' } }], 2);
  assert.ok(diff.includes('−30 %: → 안A / +30 %: → 안C'));
  const same = tornado([{ label: '수요', lo: { v: 1, text: '−30 %', keep: false, to: '안A' }, hi: { v: 3, text: '+30 %', keep: false, to: '안A' } }], 2);
  assert.ok(same.includes('−30 % · +30 %: → 안A'));
});
