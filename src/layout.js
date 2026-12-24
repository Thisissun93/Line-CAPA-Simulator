// 설비 교체 시뮬레이터: 셀(라인)의 설비 자리마다 후보 설비를 골라 바꾸면
// 설비 CT[s/개] → 단계 처리능력[개/월] → 라인 CAPA·병목·Takt time이 어떻게 바뀌는지 계산한다.
// 화면(app.js)에는 계산을 두지 않고 여기서만 계산한다.
import { part } from './progress.js';
import { parseSequenceCsv, analyzeSequence, resOf } from './sequence.js';
import { lineCapacity } from './capa.js';
import { simulateLine, meanCi, withSimDefaults } from './linesim.js';

const PATCH_KEYS = ['scale', 'qty', 'time'];

// 연속 컨베이어 설비(리플로우 등): 프로파일 유지 시간 때문에 컨베이어 속도에 상한이 생긴다.
//  최대 속도[mm/s] = min(장비 최대 속도, 가열 구간 길이[mm] ÷ 프로파일 유지 시간[s])
//  CT[s/장] = (보드 길이[mm] + 보드 간격[mm]) ÷ 속도[mm/s]
export function flowCt(f) {
  for (const k of ['boardLengthMm', 'gapMm', 'heatedLengthMm', 'profileTimeS', 'maxSpeedMmS']) {
    if (!(Number.isFinite(f?.[k]) && f[k] >= 0)) throw new Error(`연속 설비 값 ${k}는 0 이상의 숫자여야 합니다.`);
  }
  if (!(f.profileTimeS > 0 && f.maxSpeedMmS > 0 && f.boardLengthMm + f.gapMm > 0)) throw new Error('프로파일 시간·최대 속도·보드 길이 + 간격은 0보다 커야 합니다.');
  const profileSpeed = f.heatedLengthMm / f.profileTimeS;
  const speedMmS = Math.min(f.maxSpeedMmS, profileSpeed);
  if (!(speedMmS > 0)) throw new Error('가열 구간 길이[mm]는 0보다 커야 합니다.');
  return {
    ctS: (f.boardLengthMm + f.gapMm) / speedMmS, speedMmS, profileSpeedMmS: profileSpeed,
    limitedBy: profileSpeed < f.maxSpeedMmS ? '프로파일 유지 시간(가열 구간 길이)' : '장비 최대 컨베이어 속도',
    boardsInOven: f.heatedLengthMm / (f.boardLengthMm + f.gapMm),
  };
}

// 유닛 교체: 기존 동작 목록에 패치를 적용한다(원본은 바꾸지 않음).
//  scale: { resources: [...], factor } → 그 자원 동작 시간 × factor
//  qty:   { resources: [...], qty }    → 그 자원 수량(동시에 쓸 수 있는 자리 수)
//  time:  { [step]: 시간[s] }          → 동작별 시간 지정
export function applyPatch(steps, patch = {}) {
  for (const k of Object.keys(patch)) if (!PATCH_KEYS.includes(k)) throw new Error(`알 수 없는 패치 항목: ${k}`);
  const ids = new Set(steps.map((s) => s.step));
  const res = new Set(steps.map(resOf));
  const need = (list, what) => { for (const r of list || []) if (!res.has(r)) throw new Error(`${what}: 없는 자원 '${r}'`); };
  if (patch.scale) { need(patch.scale.resources, '시간 배율'); if (!(patch.scale.factor > 0)) throw new Error('시간 배율은 0보다 커야 합니다.'); }
  if (patch.qty) { need(patch.qty.resources, '수량 변경'); if (!(Number.isInteger(patch.qty.qty) && patch.qty.qty >= 1)) throw new Error('수량은 1 이상 정수여야 합니다.'); }
  for (const [id, t] of Object.entries(patch.time || {})) {
    if (!ids.has(id)) throw new Error(`시간 지정: 없는 동작 '${id}'`);
    if (!(Number.isFinite(t) && t > 0)) throw new Error(`시간 지정: ${id}의 시간[s]은 0보다 커야 합니다.`);
  }
  return steps.map((s) => {
    const r = resOf(s);
    let x = s;
    if (patch.scale?.resources.includes(r)) x = { ...x, timeS: x.timeS * patch.scale.factor };
    if (patch.qty?.resources.includes(r)) x = { ...x, qty: patch.qty.qty };
    if (patch.time && Object.hasOwn(patch.time, s.step)) x = { ...x, timeS: patch.time[s.step] };
    return x;
  });
}

const parsedCache = new Map();
function parseOnce(csv) {
  let p = parsedCache.get(csv);
  if (!p) {
    p = parseSequenceCsv(csv);
    if (p.errors.length) throw new Error(`동작 Sequence 오류: ${p.errors[0]}`);
    parsedCache.set(csv, p);
  }
  return p.steps;
}

export function findModel(models, id) {
  const m = models.find((x) => x.id === id);
  if (!m) throw new Error(`설비 후보를 찾을 수 없습니다: ${id}`);
  return m;
}

// 후보 설비의 동작 목록(유닛 교체면 기준 설비 + 패치). flow 설비는 null.
export function modelSteps(models, id) {
  const m = findModel(models, id);
  if (m.kind === 'flow') return null;
  if (m.base) {
    const b = findModel(models, m.base);
    if (b.base) throw new Error(`${m.id}: 유닛 교체의 기준 설비는 원래 설비여야 합니다.`);
    return applyPatch(parseOnce(b.seq), m.patch);
  }
  return parseOnce(m.seq);
}
export const modelPipeline = (models, m) => (m.base ? findModel(models, m.base).pipeline : m.pipeline) !== false;

// 설비 CT[s/개]와 근거(동작 분석 또는 연속 흐름 계산)
export function modelCt(models, id) {
  const m = findModel(models, id);
  if (m.kind === 'flow') { const f = flowCt(m.flow); return { ctS: f.ctS, kind: 'flow', flow: f, innerBottleneck: f.limitedBy }; }
  const an = analyzeSequence(modelSteps(models, id), {}, { pipeline: modelPipeline(models, m) });
  // 설비 안 다음 병목: 병목 다음으로 오래 걸리는 유닛(파이프라인) 또는 자원(1개씩 처리)
  const cands = an.pipeline ? an.unitSpans.map((u) => ({ name: u.unit, s: u.perPartS })) : an.units.map((u) => ({ name: u.unit, s: u.loadS }));
  const next = cands.filter((c) => c.name !== an.bottleneck).sort((a, b) => b.s - a.s)[0] || null;
  return { ctS: an.ctS, kind: 'sequence', an, innerBottleneck: an.bottleneck, innerNext: next };
}

// 셀의 라인 계산 단계(capa.js·linesim.js 입력). ctMin = 설비 CT[s/개] ÷ 60
export function cellSteps(cell, slots, models, selection, overrides = {}) {
  return cell.slots.map((sid) => {
    const slot = slots[sid];
    if (!slot) throw new Error(`설비 자리를 찾을 수 없습니다: ${sid}`);
    const mid = selection[sid];
    const m = findModel(models, mid);
    if (m.slot !== sid) throw new Error(`${m.name}은 ${slot.stepName} 자리용 후보가 아닙니다.`);
    const ctMin = modelCt(models, mid).ctS / 60;
    const { id, cell: _c, stepName, slotLengthMm, iface, ...ops } = slot;
    // 설비 대수는 화면 입력값(overrides.machines)을 따르고 기본 1대. 교체는 그 단계 설비 전부를 같은 후보로 바꾼다고 본다.
    // machineCostM = 설비 1대 추가 구매가(투자 비교의 '설비 +1대' 안), costM(교체 투자비)과 다르다.
    const machines = overrides[sid]?.machines ?? 1;
    if (!(Number.isInteger(machines) && machines >= 1)) throw new Error(`${stepName}: 설비 대수[대]는 1 이상 정수여야 합니다.`);
    return withSimDefaults({ ...ops, ...(overrides[sid] || {}), name: stepName, machines, ctMin, idealCtMin: ctMin, machineCostM: m.priceM, model: m.id });
  });
}

// 물리·연결 점검: 자리 길이와 신호 방식
export function fitChecks(slot, model) {
  const out = [];
  const over = model.lengthMm - slot.slotLengthMm;
  out.push(over > 0
    ? { ok: false, item: '설치 길이', msg: `설비 길이 ${model.lengthMm.toLocaleString('ko-KR')} mm > 자리 ${slot.slotLengthMm.toLocaleString('ko-KR')} mm (${over.toLocaleString('ko-KR')} mm 부족) · 앞뒤 버퍼·통로 재배치 필요` }
    : { ok: true, item: '설치 길이', msg: `설비 ${model.lengthMm.toLocaleString('ko-KR')} mm ≤ 자리 ${slot.slotLengthMm.toLocaleString('ko-KR')} mm (여유 ${(-over).toLocaleString('ko-KR')} mm)` });
  out.push(model.iface === slot.iface
    ? { ok: true, item: '신호 방식', msg: `${model.iface} · 앞뒤 설비와 같음` }
    : { ok: false, item: '신호 방식', msg: `설비 ${model.iface} ≠ 라인 ${slot.iface} · 변환 장치·인터페이스 개조 필요` });
  return out;
}

// Takt time[s/개] = 월 가동 시간[h/월] × 3600 ÷ 월 수요[개/월]
export const taktS = (hours, demand) => (demand > 0 ? (hours * 3600) / demand : Infinity);

// 단계별 실효 CT[s/개] = CT × (1 + 재작업률) ÷ (가동률 × 설비 대수) (단계 전체가 1개를 내는 간격 · Takt와 같은 기준)
export const effectiveCtS = (s) => (s.ctMin * 60 * (1 + s.reworkRate)) / (s.availability * (s.machines ?? 1));

function summarize(cell, steps, hours) {
  const cap = lineCapacity(steps, hours, cell.demand);
  const takt = taktS(hours, cell.demand);
  return {
    capacity: cap.capacity, bottleneck: cap.bottleneck, shortfall: cap.shortfall, takt,
    rows: cap.rows.map((r) => ({ name: r.name, model: r.model, ctS: r.ctMin * 60, capacity: r.capacity, load: r.load, effCtS: effectiveCtS(r), taktMargin: 1 - effectiveCtS(r) / takt })),
  };
}

// 교체 전·후 비교(정적 계산). 판매 가능 증가는 수요 한도 안에서만 센다.
// transform: 셀 단계를 계산 직전에 바꾸는 함수(혼류 등가 단계 등). 기본은 그대로.
export function compareSwap({ cell, slots, models, before, after, hours, overrides = {}, transform = (x) => x }) {
  if (!(Number.isFinite(hours) && hours > 0)) throw new Error('월 가동 시간[h/월]은 0보다 커야 합니다.');
  if (!(Number.isFinite(cell.demand) && cell.demand >= 0)) throw new Error('월 수요[개/월]는 0 이상이어야 합니다.');
  if (!(Number.isFinite(cell.marginWon) && cell.marginWon >= 0)) throw new Error('개당 공헌이익[원/개]은 0 이상이어야 합니다.');
  const sa = transform(cellSteps(cell, slots, models, before, overrides));
  const sb = transform(cellSteps(cell, slots, models, after, overrides));
  const A = summarize(cell, sa, hours);
  const B = summarize(cell, sb, hours);
  const changed = cell.slots.filter((sid) => before[sid] !== after[sid]);
  // 교체 투자비 = (후보 교체 투자비 − 현재 설비 교체 투자비, 음수면 0) × 그 단계 설비 대수(전부 바꾼다고 봄)
  const costM = changed.reduce((a, sid) => { const k = sa.find((s) => s.name === slots[sid].stepName).machines; return a + Math.max(0, findModel(models, after[sid]).costM - findModel(models, before[sid]).costM) * k; }, 0);
  // 바꾼 설비 단독 증가: 그 단계 처리능력만 보면 얼마나 늘어 보이는가(라인 증가와 비교해 병목 이동을 보여 준다)
  const alone = changed.map((sid) => {
    const name = slots[sid].stepName;
    const a = A.rows.find((r) => r.name === name);
    const b = B.rows.find((r) => r.name === name);
    return { slot: sid, name, beforeCap: a.capacity, afterCap: b.capacity, delta: b.capacity - a.capacity };
  });
  const sell = (x) => Math.min(x, cell.demand);
  const sellGain = sell(B.capacity) - sell(A.capacity) || 0; // -0 방지
  const gainWon = sellGain * cell.marginWon;
  const paybackMonths = costM <= 0 ? (gainWon > 0 ? 0 : Infinity) : gainWon > 0 ? (costM * 1e6) / gainWon : Infinity;
  const inner = changed.map((sid) => {
    const a = modelCt(models, before[sid]);
    const b = modelCt(models, after[sid]);
    return { slot: sid, beforeCtS: a.ctS, afterCtS: b.ctS, beforeInner: a.innerBottleneck, afterInner: b.innerBottleneck, afterNext: b.innerNext || null };
  });
  const warnings = [];
  if (A.bottleneck !== B.bottleneck) warnings.push(`병목 이동: ${A.bottleneck} → ${B.bottleneck}. 바꾼 설비만큼 라인 CAPA가 늘지 않습니다.`);
  for (const x of alone) if (x.delta > 0 && B.capacity - A.capacity < x.delta * 0.5) warnings.push(`${x.name} 단독 증가 +${Math.round(x.delta).toLocaleString('ko-KR')} 개/월 중 라인 증가는 +${Math.round(B.capacity - A.capacity).toLocaleString('ko-KR')} 개/월뿐입니다.`);
  for (const x of inner) if (Math.abs(x.afterCtS - x.beforeCtS) < 1e-9 && findModel(models, after[x.slot]).costM > 0) warnings.push(`${findModel(models, after[x.slot]).name}: 설비 CT가 그대로입니다(바꾼 유닛이 설비 안 병목이 아님).`);
  if (B.capacity < cell.demand) warnings.push(`교체 후에도 수요 대비 ${Math.round(cell.demand - B.capacity).toLocaleString('ko-KR')} 개/월 부족합니다.`);
  const checks = changed.flatMap((sid) => fitChecks(slots[sid], findModel(models, after[sid])).map((c) => ({ ...c, slot: sid })));
  return { before: A, after: B, afterSel: after, changed, costM, alone, sellGain, gainWon, paybackMonths, inner, warnings, checks, stepsBefore: sa, stepsAfter: sb };
}

// 교체 전·후 동적 시뮬레이션(같은 seed = 공통 난수로 짝지어 차이의 신뢰구간을 낸다)
export function simCompare(stepsA, stepsB, { hours, warmupHours = 72, reps = 5, seed = 101, models = null }) {
  const a = part(0, 0.5, () => simulateLine(stepsA, { hours, warmupHours, reps, seed, models }), '교체 전');
  const b = part(0.5, 1, () => simulateLine(stepsB, { hours, warmupHours, reps, seed, models }), '교체 후');
  return { a: a.throughput, b: b.throughput, aBn: a.bottleneck, bBn: b.bottleneck, diff: meanCi(b.runs.map((v, k) => v - a.runs[k])), aLeadH: a.avgLeadH, bLeadH: b.avgLeadH };
}

// 타이머 여유값을 동작 시간에 넣었을 때 설비 CT[s/개] 변화. timers = statelog.timerMargins 결과,
// machines = [{ eq, model }]. safe = 품질 영향 표시가 없는 것만, all = 검증 필요 항목까지 포함.
export function timerCtEffect(timers, machines, models) {
  return machines.map(({ eq, model }) => {
    const m = models.find((x) => x.id === model);
    if (!m || m.kind !== 'sequence') return null;
    const steps = modelSteps(models, model);
    const ids = new Set(steps.map((s) => s.step));
    // 올린 타이머 설정값이 동작 Sequence 시간과 다르면 기준이 달라 CT 효과를 낼 수 없다 → 빼고 건수만 알린다
    const cand = timers.filter((t) => t.eq === eq && ids.has(t.step) && t.reduceS > 0);
    const same = (t) => Math.abs(t.setpointS - steps.find((s) => s.step === t.step).timeS) <= 1e-6 * Math.max(1, t.setpointS);
    const mine = cand.filter(same);
    const mismatch = cand.length - mine.length;
    if (!mine.length) return mismatch ? { eq, model, before: null, safe: null, all: null, items: 0, mismatch } : null;
    const opt = { pipeline: modelPipeline(models, m) };
    const timeOf = (id) => steps.find((s) => s.step === id).timeS;
    const ov = (list) => Object.fromEntries(list.map((t) => [t.step, Math.max(1e-6, timeOf(t.step) - t.reduceS)]));
    const before = analyzeSequence(steps, {}, opt).ctS;
    const safe = analyzeSequence(steps, ov(mine.filter((t) => !t.quality)), opt).ctS;
    const all = analyzeSequence(steps, ov(mine), opt).ctS;
    return { eq, model, before, safe, all, items: mine.length, mismatch };
  }).filter(Boolean);
}

// 타이머 하나씩만 줄였을 때의 설비 CT 감소[s/개] — 어느 타이머부터 줄일지 정하는 기준(병목 유닛·임계 경로 밖이면 0)
export function timerItemEffects(timers, machines, models) {
  const out = [];
  for (const { eq, model } of machines) {
    const m = models.find((x) => x.id === model);
    if (!m || m.kind !== 'sequence') continue;
    const steps = modelSteps(models, model);
    const opt = { pipeline: modelPipeline(models, m) };
    const before = analyzeSequence(steps, {}, opt).ctS;
    for (const t of timers.filter((x) => x.eq === eq)) {
      const st = steps.find((s) => s.step === t.step);
      const match = st && Math.abs(t.setpointS - st.timeS) <= 1e-6 * Math.max(1, t.setpointS);
      const gain = match && t.reduceS > 0 ? before - analyzeSequence(steps, { [t.step]: Math.max(1e-6, st.timeS - t.reduceS) }, opt).ctS : 0;
      out.push({ ...t, ctBefore: before, ctGainS: Math.max(0, gain), match: Boolean(match) });
    }
  }
  // 동작 Sequence가 없는 설비의 타이머도 빠뜨리지 않고 'CT 계산 불가'로 보여 준다
  const seen = new Set(out.map((t) => `${t.eq}|${t.step}`));
  for (const t of timers) if (!seen.has(`${t.eq}|${t.step}`)) out.push({ ...t, ctBefore: null, ctGainS: 0, match: false });
  return out;
}

// 설비 안 병목을 다음 병목 수준까지 줄였을 때의 설비 CT[s/개]를 다시 계산(근사 대신 Sequence 재분석).
// 동시 진행 = 병목 유닛의 동작 시간, 1개씩 처리 = 병목 자원의 동작 시간을 (다음 병목 ÷ 지금) 비율로 줄인다.
export function innerImprovedCt(models, id) {
  const mc = modelCt(models, id);
  if (mc.kind !== 'sequence' || !mc.innerNext) return null;
  const steps = modelSteps(models, id);
  const an = mc.an;
  const bnName = mc.innerBottleneck;
  const cur = an.pipeline ? an.unitSpans.find((u) => u.unit === bnName)?.perPartS : an.units.find((u) => u.unit === bnName)?.loadS;
  if (!(cur > 0) || !(mc.innerNext.s < cur)) return null;
  const k = mc.innerNext.s / cur;
  const mine = (s) => (an.pipeline ? s.unit === bnName : resOf(s) === bnName);
  const ov = Object.fromEntries(steps.filter(mine).map((s) => [s.step, Math.max(1e-6, s.timeS * k)]));
  const after = analyzeSequence(steps, ov, { pipeline: an.pipeline }).ctS;
  return { unit: bnName, ctS: mc.ctS, improvedCtS: Math.min(mc.ctS, after) };
}
