// 공장 전체 투자 우선순위: 자리마다 '그대로 / 후보'를 고르는 모든 조합을 셀별 교체 비교로 계산한다.
// 월 이익 증가[원/월] = Σ 셀(판매 가능 증가[개/월] × 개당 공헌이익[원/개]) · 투자비[백만원] = Σ 자리 교체 투자비
import { compareSwap } from './layout.js';

const MAX_COMBOS = 5000;

// cells = 화면 값이 반영된 셀(demand·marginWon), overridesOf(cellId) = 그 셀 운영 조건
export function rankCombos({ cells, slots, models, selection, hours, overridesOf = () => ({}), transformOf = () => (x) => x }) {
  const slotIds = cells.flatMap((c) => c.slots);
  const opts = slotIds.map((sid) => models.filter((m) => m.slot === sid).map((m) => m.id));
  const total = opts.reduce((a, o) => a * Math.max(1, o.length), 1);
  if (total > MAX_COMBOS) throw new Error(`조합이 ${total.toLocaleString('ko-KR')}가지라 너무 많습니다(최대 ${MAX_COMBOS.toLocaleString('ko-KR')}). 후보를 줄여 주세요.`);
  // 셀마다 그 셀 자리 조합만 따로 계산해 두고(셀끼리는 서로 영향 없음) 곱으로 묶는다
  const perCell = cells.map((c) => {
    const ids = c.slots.map((sid) => models.filter((m) => m.slot === sid).map((m) => m.id));
    const list = [];
    const walk = (i, pick) => {
      if (i === c.slots.length) {
        const after = { ...selection, ...pick };
        const r = compareSwap({ cell: c, slots, models, before: selection, after, hours, overrides: overridesOf(c.id), transform: transformOf(c.id) });
        list.push({ pick, costM: r.costM, gainWon: r.gainWon, sellGain: r.sellGain, capBefore: r.before.capacity, capAfter: r.after.capacity, bnBefore: r.before.bottleneck, bnAfter: r.after.bottleneck, fitOk: r.checks.every((x) => x.ok), changed: r.changed });
        return;
      }
      for (const id of ids[i]) walk(i + 1, { ...pick, [c.slots[i]]: id });
    };
    walk(0, {});
    return { cell: c, list };
  });
  let combos = [{ pick: {}, costM: 0, gainWon: 0, cells: [], fitOk: true }];
  for (const pc of perCell) {
    const next = [];
    for (const a of combos) for (const b of pc.list) next.push({ pick: { ...a.pick, ...b.pick }, costM: a.costM + b.costM, gainWon: a.gainWon + b.gainWon, fitOk: a.fitOk && b.fitOk, cells: [...a.cells, { id: pc.cell.id, name: pc.cell.name, unit: pc.cell.unit, demand: pc.cell.demand, ...b }] });
    combos = next;
  }
  for (const x of combos) {
    x.changed = Object.keys(x.pick).filter((k) => x.pick[k] !== selection[k]);
    x.paybackMonths = x.costM <= 0 ? (x.gainWon > 0 ? 0 : Infinity) : x.gainWon > 0 ? (x.costM * 1e6) / x.gainWon : Infinity;
  }
  // 효율 경계(같은 돈으로 가장 많이 버는 조합): 투자비 오름차순으로 월 이익이 그때까지 최고보다 큰 것
  const byCost = [...combos].sort((a, b) => a.costM - b.costM || b.gainWon - a.gainWon);
  let best = -Infinity;
  for (const x of byCost) { x.frontier = x.gainWon > best + 1e-9; if (x.frontier) best = x.gainWon; }
  return combos;
}

// 예산[백만원] 안의 효율 경계 조합(이익 > 0)만, 월 이익 큰 순. 같은 이익에 돈만 더 드는 조합(예: 병목 아닌 설비 추가 교체)은 빠진다
// requireFit이면 설치 점검 통과 조합끼리 효율 경계를 다시 구한다(통과 못 한 조합이 좋은 통과 조합을 가리지 않게)
export function bestWithin(combos, budgetM, { limit = 5, requireFit = false } = {}) {
  const pool = requireFit ? combos.filter((x) => x.fitOk) : combos;
  const byCost = [...pool].sort((a, b) => a.costM - b.costM || b.gainWon - a.gainWon);
  const front = new Set(); let best = -Infinity;
  for (const x of byCost) if (x.gainWon > best + 1e-9) { front.add(x); best = x.gainWon; }
  return pool.filter((x) => front.has(x) && x.gainWon > 0 && x.costM <= budgetM + 1e-9 && x.changed.length)
    .sort((a, b) => b.gainWon - a.gainWon || a.costM - b.costM || a.changed.length - b.changed.length).slice(0, limit);
}
