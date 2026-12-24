// 월별 수요 계획 → 처음 CAPA가 모자라는 달 → 설비 발주 마감일.
//
// 달마다 수요[개/월]와(혼류면) 모델 비율[%]로 등가 단계를 만들어 정적 CAPA를 구한다(같은 lineCapacity · applyMix).
// 발주 마감일 = 부족한 달 1일 − (발주~입고 리드타임 + 설치·검증 기간)[주] × 7일
// 리드타임·설치 기간은 사용자가 넣는 가정값이다(설비·업체마다 다름).
import { lineCapacity, stepCapacity } from './capa.js';
import { applyMix, validateMix } from './mix.js';

export const PLAN_MIN_MONTHS = 3;
export const PLAN_MAX_MONTHS = 24;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const YM = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function addMonths(ym, k) {
  const m = YM.exec(ym); if (!m) throw new Error(`시작 달은 YYYY-MM 형식이어야 합니다: ${ym}`);
  const t = Number(m[1]) * 12 + (Number(m[2]) - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
const dayMs = 86400000;
const toUtc = (ymd) => { const [y, mo, d] = ymd.split('-').map(Number); return Date.UTC(y, mo - 1, d); };
const fromUtc = (t) => new Date(t).toISOString().slice(0, 10);

// 기본 계획: 다음 달부터 6개월, 지금 수요에서 매달 5 %씩 증가(예시 가정값)
export function defaultPlan(today, demand) {
  const [y, m] = today.split('-').map(Number);
  const start = addMonths(`${y}-${String(m).padStart(2, '0')}`, 1);
  return { start, months: Array.from({ length: 6 }, (_, i) => ({ demand: Math.round(demand * (1 + 0.05 * (i + 1))), shares: null })), leadWeeks: 16, installWeeks: 4 };
}

export function validatePlan(plan, mix) {
  const e = [];
  if (!plan || !YM.test(plan.start)) return ['시작 달은 YYYY-MM 형식이어야 합니다.'];
  if (!Array.isArray(plan.months) || plan.months.length < PLAN_MIN_MONTHS || plan.months.length > PLAN_MAX_MONTHS) e.push(`계획은 ${PLAN_MIN_MONTHS}~${PLAN_MAX_MONTHS}개월이어야 합니다(발주 시점을 보려면 최소 3개월).`);
  else plan.months.forEach((mo, i) => {
    const ym = addMonths(plan.start, i);
    if (!(fin(mo.demand) && mo.demand >= 0 && mo.demand <= 1e9)) e.push(`${ym}: 수요[개/월]는 0~1,000,000,000이어야 합니다.`);
    if (mo.shares != null && mix?.on) { // 혼류를 끈 동안의 달별 비율은 검사·계산하지 않고 남겨 둔다
      if (!mix?.on || !Array.isArray(mo.shares) || mo.shares.length !== mix.models.length) e.push(`${ym}: 모델 비율 칸 수가 모델 수와 다릅니다.`);
      else if (!mo.shares.every((x) => fin(x) && x >= 0 && x <= 100) || Math.abs(mo.shares.reduce((a, b) => a + b, 0) - 100) > 1e-6) e.push(`${ym}: 모델 비율 합은 100 %여야 합니다.`);
    }
  });
  for (const [k, l] of [['leadWeeks', '발주~입고 리드타임'], ['installWeeks', '설치·검증 기간']]) if (!(fin(plan[k]) && plan[k] >= 0 && plan[k] <= 156)) e.push(`${l}[주]은 0~156이어야 합니다.`);
  return e;
}

// 달별 결과와 발주 마감. steps = 화면 입력 단계(혼류 반영 전), mix = 셀 혼류 입력.
export function planTimeline(steps, mix, hours, plan, today) {
  const errs = validatePlan(plan, mix);
  if (errs.length) throw new Error(errs.join(' '));
  const names = steps.map((s) => s.name);
  const mixOk = mix?.on && !validateMix(mix, names, hours, steps).length;
  const rows = plan.months.map((mo, i) => {
    const ym = addMonths(plan.start, i);
    const mx = mixOk && mo.shares ? { ...mix, models: mix.models.map((m, k) => ({ ...m, share: mo.shares[k] })) } : mix;
    const eff = applyMix(steps, mx, hours);
    const r = lineCapacity(eff, hours, mo.demand);
    // 모자라는 단계마다 설비가 몇 대 더 있어야 하나(같은 조건 · 1대당 처리능력 = 단계 처리능력 ÷ 설비 대수)
    // 1대당 처리능력은 그 단계 조건으로 설비 1대일 때(설비 0대 단계도 계산됨)
    const need = r.rows.filter((x) => x.capacity < mo.demand).map((x) => { const per = stepCapacity({ ...x, machines: 1 }, hours); return { name: x.name, extra: per > 0 ? Math.ceil(mo.demand / per - 1e-9) - x.machines : null }; });
    return { ym, demand: mo.demand, capacity: r.capacity, bottleneck: r.bottleneck, short: r.capacity < mo.demand, gap: mo.demand - r.capacity, need, mixShares: mixOk ? mx.models.map((m) => m.share) : null };
  });
  const first = rows.findIndex((r) => r.short);
  const weeks = plan.leadWeeks + plan.installWeeks;
  const horizonDays = toUtc(`${addMonths(plan.start, plan.months.length)}-01`) - toUtc(today);
  const out = { rows, first: first < 0 ? null : first, weeks, today, horizonShort: horizonDays / dayMs < weeks * 7 };
  if (first >= 0) {
    const shortDay = `${rows[first].ym}-01`;
    const deadline = fromUtc(toUtc(shortDay) - weeks * 7 * dayMs);
    const daysLeft = Math.round((toUtc(deadline) - toUtc(today)) / dayMs);
    const bnRows = rows.slice(first).filter((r) => r.short);
    const steps = [...new Set(bnRows.flatMap((r) => r.need.map((n) => n.name)))];
    // 계획 기간 안 가장 많이 모자란 달 기준으로 단계별 추가 대수
    const peak = steps.map((n) => ({ name: n, extra: Math.max(...bnRows.map((r) => r.need.find((x) => x.name === n)?.extra ?? 0)) }));
    Object.assign(out, { shortDay, deadline, daysLeft, late: daysLeft < 0, peak });
  }
  return out;
}
