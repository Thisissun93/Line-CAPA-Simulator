import test from 'node:test';
import assert from 'node:assert/strict';
import { rankCombos, bestWithin } from '../src/portfolio.js';
import { compareSwap } from '../src/layout.js';
import { CELLS, SLOTS, MODELS, DEFAULT_SELECTION, HOURS } from '../src/presets.js';

const run = () => rankCombos({ cells: CELLS, slots: SLOTS, models: MODELS, selection: DEFAULT_SELECTION, hours: HOURS });

test('조합 수 = 자리별 후보 수의 곱, 조합 값 = 셀별 교체 비교의 합', () => {
  const combos = run();
  const n = Object.keys(SLOTS).reduce((a, sid) => a * MODELS.filter((m) => m.slot === sid).length, 1);
  assert.equal(combos.length, n);
  const x = combos.find((c) => c.changed.length === 2 && c.changed.includes('AOI') && c.changed.includes('PRT'));
  const L3 = CELLS.find((c) => c.slots.includes('AOI'));
  const r = compareSwap({ cell: L3, slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: { ...DEFAULT_SELECTION, AOI: x.pick.AOI, PRT: x.pick.PRT }, hours: HOURS });
  assert.ok(Math.abs(x.costM - r.costM) < 1e-9);
  assert.ok(Math.abs(x.gainWon - r.gainWon) < 1e-6);
  const none = combos.find((c) => !c.changed.length);
  assert.equal(none.costM, 0); assert.equal(none.gainWon, 0);
});

test('예산 안에서만 고르고, 효율 경계는 투자비가 늘 때 이익도 늘어남', () => {
  const combos = run();
  for (const b of [0, 100, 400, 800]) for (const x of bestWithin(combos, b)) assert.ok(x.costM <= b + 1e-9);
  assert.deepEqual(bestWithin(combos, 50), []); // 50 백만원으로는 이익 나는 조합 없음
  const top = bestWithin(combos, 1e9, { limit: 3 });
  for (const x of top) assert.ok(x.frontier && x.gainWon > 0);
  for (let i = 1; i < top.length; i++) assert.ok(top[i - 1].gainWon >= top[i].gainWon);
  const fr = combos.filter((c) => c.frontier).sort((a, b) => a.costM - b.costM);
  for (let i = 1; i < fr.length; i++) assert.ok(fr[i].gainWon > fr[i - 1].gainWon);
  // 경계 밖 조합은 같거나 적은 돈으로 더 버는 경계 조합이 있음
  for (const c of combos.filter((x) => !x.frontier)) assert.ok(fr.some((f) => f.costM <= c.costM + 1e-9 && f.gainWon >= c.gainWon - 1e-9));
});

test('판매 가능 증가는 수요 한도 안: 수요를 지금 CAPA 이하로 두면 어떤 조합도 이익 0', () => {
  const cells = CELLS.map((c) => ({ ...c, demand: 1000 }));
  for (const x of rankCombos({ cells, slots: SLOTS, models: MODELS, selection: DEFAULT_SELECTION, hours: HOURS })) assert.equal(x.gainWon, 0);
});

test('설치 점검 통과만 볼 때는 통과 조합끼리 효율 경계를 다시 구함', () => {
  const cells = CELLS.map((c) => (c.slots.includes('AOI') ? { ...c, marginWon: 20000 } : c));
  const combos = rankCombos({ cells, slots: SLOTS, models: MODELS, selection: DEFAULT_SELECTION, hours: HOURS });
  const top = bestWithin(combos, 800, { requireFit: true, limit: 1 })[0];
  const bestFit = combos.filter((x) => x.fitOk && x.costM <= 800 && x.changed.length).sort((a, b) => b.gainWon - a.gainWon)[0];
  assert.ok(top.fitOk);
  assert.ok(Math.abs(top.gainWon - bestFit.gainWon) < 1e-6);
});
