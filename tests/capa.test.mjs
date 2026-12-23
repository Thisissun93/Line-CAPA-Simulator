import test from 'node:test';
import assert from 'node:assert/strict';
import { stepCapacity, lineCapacity, scenario, validateStep } from '../src/capa.js';
import { LEGACY_STEPS as DEFAULT_STEPS, LEGACY_HOURS as DEFAULT_HOURS, LEGACY_DEMAND as DEFAULT_DEMAND } from './fixtures.mjs';

test('CAPA: 산식과 단위', () => {
  const s = { name: 'x', ctMin: 2, machines: 3, availability: 0.9, reworkRate: 0.05 };
  // 3대 × 600 h/월 × 60 min/h × 0.9 ÷ (2 min/개·대 × 1.05) = 46,285.7 개/월
  assert.ok(Math.abs(stepCapacity(s, 600) - 3 * 600 * 60 * 0.9 / (2 * 1.05)) < 1e-9);
  assert.throws(() => stepCapacity({ ...s, ctMin: 0 }, 600));
  assert.throws(() => stepCapacity(s, 0));
  assert.equal(validateStep({ ...s, machines: 1.5 }).length, 1);
  assert.equal(validateStep({ ...s, availability: 1.2, reworkRate: 1 }).length, 2);
});

test('CAPA: 기준 예시에서 병목은 ⑦, 설비 추가 시 병목이 ⑤⑥로 이동', () => {
  const base = lineCapacity(DEFAULT_STEPS, DEFAULT_HOURS, DEFAULT_DEMAND);
  assert.equal(base.bottleneck, '⑦ 탈형·후가공');
  const a = scenario(DEFAULT_STEPS, DEFAULT_HOURS, DEFAULT_DEMAND, '⑦ 탈형·후가공', { reworkRate: 0.04 });
  const b = scenario(DEFAULT_STEPS, DEFAULT_HOURS, DEFAULT_DEMAND, '⑦ 탈형·후가공', { machines: 8 });
  assert.ok(a.delta > 0 && b.delta > 0);
  assert.equal(b.next.bottleneck, '⑤⑥ 정렬·경화 프레스');
  assert.throws(() => scenario(DEFAULT_STEPS, DEFAULT_HOURS, DEFAULT_DEMAND, '없는 단계', {}));
});

test('CAPA: 기준 처리능력이 0이면 증감률은 null', () => {
  const steps = DEFAULT_STEPS.map((s, i) => (i === 0 ? { ...s, machines: 0 } : s));
  const a = scenario(steps, DEFAULT_HOURS, DEFAULT_DEMAND, steps[0].name, { reworkRate: 0 });
  const b = scenario(steps, DEFAULT_HOURS, DEFAULT_DEMAND, steps[0].name, { machines: 1 });
  assert.equal(a.base.capacity, 0);
  assert.equal(a.deltaPct, null);
  assert.equal(b.deltaPct, null);
  assert.ok(b.delta > 0 && Number.isFinite(b.delta));
});
