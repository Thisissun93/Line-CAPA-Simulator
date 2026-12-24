// 투자 결정 민감도: 가정이 틀려도 1순위 투자안이 그대로인가.
//
// 순위 기준은 투자안 평가(evaluateOptions)와 같다: 회수 기간[월] 짧은 순, 같으면 시뮬레이션 증가[개/월] 큰 순.
// - 경제 가정(월 수요 · 개당 공헌이익 · 투자비)은 이미 돌린 시뮬레이션 처리량으로 다시 계산한다(다시 돌리지 않음 · 정확).
// - 물리 가정(가동률 · 사이클타임)은 처리량 자체가 바뀌므로 같은 난수열(공통 난수)로 투자안 평가를 다시 돌린다(physSensitivity).
import { evaluateOptions } from './invest.js';
import { withSimDefaults } from './linesim.js';
import { part } from './progress.js';

const sellable = (x, demand) => Math.min(x, demand);
const byRank = (a, b) => a.paybackMonths - b.paybackMonths || b.simMean - a.simMean;

// 투자안 평가 결과를 다른 경제 가정으로 다시 줄 세운다. idx = inv.rows 안 위치(같은 안을 가리키는 열쇠).
export function rerank(inv, { demand, marginWon, costF = 1, costIdx = null }) {
  const base = inv.base.throughput.mean;
  return inv.rows.map((r, idx) => {
    const sellGain = sellable(r.newThroughput, demand) - sellable(base, demand);
    const gainWon = sellGain * marginWon;
    const costM = r.option.costM * (costIdx === null || costIdx === idx ? costF : 1);
    return { idx, label: r.label, costM, sellGain, gainWon, paybackMonths: gainWon > 0 ? (costM * 1e6) / gainWon : Infinity, simMean: r.simDelta.mean };
  }).sort(byRank);
}

// 경제 가정 민감도. d = 변화 폭(0.2 = ±20 %). 지표 = 지금 1순위 안의 회수 기간[월].
// 바뀌는 지점: 1 % 간격으로 ±50 %까지 훑어 1순위가 처음 바뀌는 변화율(없으면 null).
export function econSensitivity(inv, { demand, marginWon }, d = 0.2) {
  if (!inv?.rows?.length) return null;
  if (!(d > 0 && d < 1)) throw new Error('변화 폭은 0 초과 100 % 미만이어야 합니다.');
  const top = rerank(inv, { demand, marginWon })[0];
  const P = [
    { id: 'demand', name: '월 수요', unit: '개/월', base: demand, at: (f) => ({ demand: demand * f, marginWon }) },
    { id: 'margin', name: '개당 공헌이익', unit: '원/개', base: marginWon, at: (f) => ({ demand, marginWon: marginWon * f }), scaleAll: true },
    { id: 'costAll', name: '투자비(모든 안)', unit: '백만원', base: null, at: (f) => ({ demand, marginWon, costF: f }), scaleAll: true },
    { id: 'costTop', name: `1순위 안 투자비`, unit: '백만원', base: inv.rows[top.idx].option.costM, at: (f) => ({ demand, marginWon, costF: f, costIdx: top.idx }) },
  ];
  // noGain: 어떤 안도 이익이 없음(예: 수요가 지금 처리량 이하) → '투자 불필요'로 따로 알린다(회수 불가끼리의 순위는 의미 없음)
  const pick = (f, p) => { const r = rerank(inv, p.at(f)); const noGain = !Number.isFinite(r[0].paybackMonths); return { f, top: r[0], noGain, keep: !noGain && r[0].idx === top.idx, payback: r.find((x) => x.idx === top.idx).paybackMonths }; };
  const params = P.map((p) => {
    const lo = pick(1 - d, p);
    const hi = pick(1 + d, p);
    let flip = null;
    for (let k = 1; k <= 50 && !flip; k++) {
      for (const sgn of [-1, 1]) {
        const x = pick(1 + (sgn * k) / 100, p);
        if (!x.keep) { flip = { pct: sgn * k, to: x.noGain ? null : x.top.label, noGain: x.noGain }; break; }
      }
    }
    return { id: p.id, name: p.name, unit: p.unit, base: p.base, lo, hi, flip, scaleAll: !!p.scaleAll };
  });
  return { d, top: { idx: top.idx, label: top.label, payback: top.paybackMonths }, params, keepAll: params.every((p) => p.lo.keep && p.hi.keep) };
}

// 물리 가정을 바꾼 단계 배열(원본은 바꾸지 않음).
// avail: 가동률 ± 값(0.02 = 2 %p) · 고장이 있는 단계(가동률 < 1, MTTR > 0)만, 고장 없음 한도(1 − 계획 정지 몫)를 넘지 않게 자른다.
// ct: 사이클타임 × (1 + 값), 이상 CT도 같은 비율.
export function perturbSteps(rawSteps, { avail = 0, ct = 0 }, hours) {
  let clipped = false;
  const steps = rawSteps.map((raw) => {
    const s = withSimDefaults(raw);
    let out = { ...s };
    if (avail && s.availability < 1 && s.mttrMin > 0) {
      // 위쪽 한도 = 고장이 없을 때 가동률(1 − 계획 정지 몫). 그 값이면 시뮬레이션은 고장 없음으로 돈다.
      // 방향은 뒤집지 않는다: +는 지금 값 이상, −는 지금 값 이하이고 0보다 크게(지금 값의 절반까지).
      const ceil = Math.max(s.availability, 1 - (hours > 0 ? (s.plannedH || 0) / hours : 0));
      const want = s.availability + avail;
      const v = avail > 0 ? Math.min(ceil, want) : Math.max(s.availability * 0.5, want);
      if (Math.abs(v - want) > 1e-12) clipped = true;
      out.availability = v;
    }
    if (ct) { out.ctMin = s.ctMin * (1 + ct); out.idealCtMin = s.idealCtMin * (1 + ct); }
    return out;
  });
  return { steps, clipped };
}

export const PHYS_CASES = (availPp, ctPct) => [
  { id: 'availLo', name: '가동률', side: 'lo', text: `−${Math.round(availPp * 100)} %p`, cfg: { avail: -availPp } },
  { id: 'availHi', name: '가동률', side: 'hi', text: `+${Math.round(availPp * 100)} %p`, cfg: { avail: availPp } },
  { id: 'ctHi', name: '사이클타임', side: 'lo', text: `+${Math.round(ctPct * 100)} %`, cfg: { ct: ctPct } }, // CT가 늘면 나쁜 쪽
  { id: 'ctLo', name: '사이클타임', side: 'hi', text: `−${Math.round(ctPct * 100)} %`, cfg: { ct: -ctPct } },
];

// 물리 가정 민감도(Worker에서 실행). options = 지금 순위 상위 안들(보통 3개), opts = evaluateOptions 옵션.
// 결과: 경우마다 1순위 안(options 안 위치)과 각 안의 회수 기간.
export function physSensitivity(rawSteps, options, opts, { availPp = 0.02, ctPct = 0.05 } = {}) {
  if (!options?.length) throw new Error('비교할 투자안이 없습니다.');
  const cases = PHYS_CASES(availPp, ctPct);
  return cases.map((c, i) => part(i / cases.length, (i + 1) / cases.length, () => {
    const { steps, clipped } = perturbSteps(rawSteps, c.cfg, opts.hours);
    const r = evaluateOptions(steps, options, opts);
    const at = (o) => options.indexOf(o);
    const noGain = !Number.isFinite(r.rows[0].paybackMonths); // 어떤 안도 이익 없음 → 1순위 없음(투자 불필요)
    return { id: c.id, name: c.name, side: c.side, text: c.text, clipped, noGain, topIdx: noGain ? -1 : at(r.rows[0].option), rows: r.rows.map((x) => ({ idx: at(x.option), label: x.label, paybackMonths: x.paybackMonths, simMean: x.simDelta.mean })) };
  }, `${c.name} ${c.text} (${i + 1}/${cases.length})`));
}
