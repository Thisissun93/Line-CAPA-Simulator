// 시나리오 파일: 화면 입력값을 JSON 파일로 내보내고 불러온다(자동 저장 없음 · 사용자가 파일을 직접 고름).
// 불러올 때는 모든 칸을 검사해 '알려진 칸만' 새로 만든 객체에 옮긴다(모르는 칸은 버리고 알림, __proto__ 같은 칸은 무시).
// 결과값(시뮬레이션·분석 결과)은 저장하지 않는다: 같은 입력이면 같은 결과가 다시 나온다(공통 난수·고정 seed).
import { validateSimStep } from './linesim.js';
import { validateOption } from './invest.js';
import { lineCapacity } from './capa.js';
import { parseSequenceCsv } from './sequence.js';
import { MIX_DEFAULT, MIX_MAX_MODELS, validateMix, applyMix } from './mix.js';
import { validatePlan, PLAN_MAX_MONTHS } from './plan.js';

export const SCENARIO_APP = 'line-capa-simulator';
export const SCENARIO_VERSION = 1;
export const SCENARIO_MAX_BYTES = 8 * 1024 * 1024;
const BAD = new Set(['__proto__', 'constructor', 'prototype']);
const STEP_NUM = ['ctMin', 'idealCtMin', 'machines', 'availability', 'reworkRate', 'cv', 'mttrMin', 'buffer', 'batch', 'plannedH', 'plannedPerMonth', 'machineCostM'];
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const entries = (o) => Object.entries(o).filter(([k]) => !BAD.has(k));
const num = (x, lo, hi) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
const str = (x, max) => typeof x === 'string' && x.length <= max;

// ctx: { cells: [{ id, name, slots }], slots: { [slot]: {...} }, models: [{ id, slot }], defaultSteps: { [cellId]: steps }, equipIds, ownerKeys, owners, sampleLossName }
export function makeScenario(data, { name = '', savedAt = new Date().toISOString() } = {}) {
  return JSON.stringify({ app: SCENARIO_APP, kind: 'scenario', version: SCENARIO_VERSION, name: String(name).slice(0, 120), savedAt, note: '합성 데이터 기반 시뮬레이터 입력값(실제 라인 값이 아님)', data }, null, 1);
}

// 입력값 검사 + 정리. 돌려주는 data는 새로 만든 객체(원본 참조 없음).
export function cleanScenarioData(d, ctx) {
  const errors = []; const warnings = [];
  if (!isObj(d)) return { errors: ['data 칸이 없습니다.'], warnings, data: null };
  const known = new Set(['cellPlan', 'cellMix', 'customEquips', 'hours', 'cellSel', 'cellSteps', 'cellDemand', 'cellMargin', 'selection', 'budgetM', 'sim', 'invOpts', 'pfOnlyFit', 'dt', 'dtApplied', 'loss', 'logAvail', 'logAvailAuto', 'seqEdits', 'equipSel', 'seqPipeline']);
  for (const [k] of entries(d)) if (!known.has(k)) warnings.push(`모르는 칸 '${k}'는 건너뜀`);
  const out = {};
  out.hours = num(d.hours, 1, 744) ? d.hours : (errors.push('월 가동 시간[h/월]은 1~744여야 합니다.'), null);
  const cellIds = ctx.cells.map((c) => c.id);
  out.cellSel = cellIds.includes(d.cellSel) ? d.cellSel : (errors.push(`고른 셀 '${String(d.cellSel).slice(0, 20)}'이 없습니다.`), cellIds[0]);
  // 설치 설비
  out.selection = {};
  if (!isObj(d.selection)) errors.push('설치 설비(selection) 칸이 없습니다.');
  else for (const slot of Object.keys(ctx.slots)) {
    const m = ctx.models.find((x) => x.id === d.selection[slot]);
    if (!m || m.slot !== slot) errors.push(`자리 ${slot}의 설비 '${String(d.selection[slot]).slice(0, 30)}'를 찾을 수 없습니다.`);
    else out.selection[slot] = m.id;
  }
  // 셀 단계: 구조(단계 수·이름)는 고정, 값만 바꿀 수 있다
  out.cellSteps = {}; out.cellDemand = {}; out.cellMargin = {};
  for (const c of ctx.cells) {
    const def = ctx.defaultSteps[c.id]; const arr = d.cellSteps?.[c.id];
    if (!Array.isArray(arr) || arr.length !== def.length) { errors.push(`${c.name}: 단계 수가 ${def.length}개여야 합니다.`); continue; }
    out.cellSteps[c.id] = arr.map((s, i) => {
      if (!isObj(s) || s.name !== def[i].name) { errors.push(`${c.name}: ${i + 1}번째 단계 이름은 '${def[i].name}'여야 합니다.`); return { ...def[i] }; }
      const x = { name: def[i].name, model: str(s.model, 60) ? s.model : def[i].model };
      for (const k of STEP_NUM) {
        if (!(typeof s[k] === 'number' && Number.isFinite(s[k]))) { errors.push(`${c.name} ${def[i].name}: '${k}' 값이 숫자가 아닙니다.`); x[k] = def[i][k]; } else x[k] = s[k];
      }
      if (!(x.machineCostM >= 0 && x.machineCostM <= 1e6)) errors.push(`${c.name} ${def[i].name}: 설비 투자비[백만원]는 0~1,000,000이어야 합니다.`);
      if (out.hours) for (const e of validateSimStep(x, i === 0, out.hours)) errors.push(`${c.name} ${e}`);
      return x;
    });
    if (num(d.cellDemand?.[c.id], 0, 1e9)) out.cellDemand[c.id] = d.cellDemand[c.id]; else errors.push(`${c.name}: 월 수요[개/월]는 0~1,000,000,000이어야 합니다.`);
    if (num(d.cellMargin?.[c.id], 1e-9, 1e7) ) out.cellMargin[c.id] = d.cellMargin[c.id]; else errors.push(`${c.name}: 개당 공헌이익[원/개]은 0 초과 10,000,000 이하여야 합니다.`);
  }
  // 혼류(없으면 단일 제품 · 이전 파일 호환)
  out.cellMix = {};
  for (const c of ctx.cells) {
    const m = d.cellMix?.[c.id];
    const names = (ctx.defaultSteps[c.id] || []).map((s) => s.name);
    if (m === undefined) { out.cellMix[c.id] = MIX_DEFAULT(); continue; }
    // 알려진 단계 칸에 숫자가 아닌 값이 있으면 오류(조용히 기본값으로 바꾸지 않음), 모르는 단계 칸은 경고 후 버림
    const nums = (o, what) => {
      if (o !== undefined && !isObj(o)) { errors.push(`${c.name} 혼류: ${what} 형식이 맞지 않습니다.`); return {}; }
      const r = {};
      for (const [k, v] of entries(o || {})) {
        if (!names.includes(k)) { warnings.push(`${c.name} 혼류: 모르는 단계 '${String(k).slice(0, 30)}'의 ${what}는 건너뜀`); continue; }
        if (typeof v !== 'number' || !Number.isFinite(v)) { errors.push(`${c.name} 혼류: ${k} ${what}가 숫자가 아닙니다.`); continue; }
        r[k] = v;
      }
      return r;
    };
    if (!isObj(m) || typeof m.on !== 'boolean' || !Array.isArray(m.models) || m.models.length < 1 || m.models.length > MIX_MAX_MODELS || !m.models.every(isObj)) { errors.push(`${c.name}: 제품 구성(혼류) 형식이 맞지 않습니다.`); out.cellMix[c.id] = MIX_DEFAULT(); continue; }
    const x = { on: m.on, models: m.models.map((md) => ({ name: str(md.name, 30) ? md.name : '', share: md.share, f: nums(md.f, 'CT 배수') })), setupMin: nums(m.setupMin, '전환 시간'), changes: m.changes };
    for (const e of validateMix({ ...x, on: true }, names, out.hours, out.cellSteps[c.id])) errors.push(`${c.name} 혼류: ${e}`);
    out.cellMix[c.id] = x;
  }
  // 월별 수요 계획(null = 예시 계획 · 없으면 예시)
  out.cellPlan = {};
  for (const c of ctx.cells) {
    const p = d.cellPlan?.[c.id];
    if (p === undefined || p === null) { out.cellPlan[c.id] = null; continue; }
    if (!isObj(p) || !Array.isArray(p.months) || p.months.length > PLAN_MAX_MONTHS || !p.months.every(isObj)) { errors.push(`${c.name}: 월별 수요 계획 형식이 맞지 않습니다.`); out.cellPlan[c.id] = null; continue; }
    const x = { start: str(p.start, 7) ? p.start : '', months: p.months.map((m) => ({ demand: m.demand, shares: Array.isArray(m.shares) ? m.shares.slice(0, MIX_MAX_MODELS) : null })), leadWeeks: p.leadWeeks, installWeeks: p.installWeeks };
    const mx = out.cellMix[c.id];
    const mixOk = mx?.on && !validateMix(mx, (ctx.defaultSteps[c.id] || []).map((s) => s.name), out.hours, out.cellSteps[c.id]).length;
    if (!mixOk && x.months.some((m) => m.shares)) { warnings.push(`${c.name}: 혼류가 꺼져 있어 달별 모델 비율은 건너뜀`); x.months.forEach((m) => { m.shares = null; }); }
    for (const e of validatePlan(x, mixOk ? mx : null)) errors.push(`${c.name} 수요 계획: ${e}`);
    out.cellPlan[c.id] = x;
  }
  out.budgetM = num(d.budgetM, 0, 1e6) ? d.budgetM : (errors.push('예산[백만원]은 0~1,000,000이어야 합니다.'), 0);
  const sm = d.sim;
  if (!isObj(sm) || !num(sm.warmupHours, 0, 5000) || !Number.isInteger(sm.reps) || sm.reps < 2 || sm.reps > 30 || ![10, 20, 30].includes(sm.sensPct) || !num(sm.marginWon, 1e-9, 1e7)) errors.push('시뮬레이션 설정(예열 0~5,000 h · 반복 2~30회 · 민감도 폭 10/20/30 %)이 맞지 않습니다.');
  else out.sim = { warmupHours: sm.warmupHours, reps: sm.reps, marginWon: sm.marginWon, sensPct: sm.sensPct };
  // 투자안: 고른 셀의 단계 이름으로 검사
  if (d.invOpts === null || d.invOpts === undefined) out.invOpts = null;
  else if (!Array.isArray(d.invOpts) || d.invOpts.length > 30) errors.push('개선안 목록은 30개 이하 배열이어야 합니다.');
  else {
    const names = (out.cellSteps[out.cellSel] || []).map((s) => s.name);
    out.invOpts = d.invOpts.map((o) => (isObj(o) ? { type: o.type, step: o.step, amount: o.amount, costM: o.costM } : {}));
    out.invOpts.forEach((o) => { for (const e of validateOption(o, names)) errors.push(`개선안: ${e}`); });
  }
  for (const k of ['pfOnlyFit', 'logAvailAuto', 'seqPipeline']) out[k] = d[k] === true;
  // ⑤ 비가동 입력
  const dt = d.dt;
  if (!isObj(dt) || !str(dt.csv, 1024 * 1024) || !str(dt.name, 200) || !num(dt.autoRemainPct, 0, 100) || !num(dt.lossWonPerHour, 0, 1e10) || !num(dt.kitInvestM, 0, 1e6) || !str(dt.lineStep, 100)) errors.push('⑤ 비가동 입력(작업 지침·남는 비율 0~100 %·손실 원/h·키트 투자비)이 맞지 않습니다.');
  else out.dt = { csv: dt.csv, name: dt.name, autoRemainPct: dt.autoRemainPct, lossWonPerHour: dt.lossWonPerHour, kitInvestM: dt.kitInvestM, lineStep: dt.lineStep };
  const stepNames = new Set(Object.values(ctx.defaultSteps).flat().map((s) => s.name));
  const plan = (p) => isObj(p) && num(p.h, 0, 744) && Number.isInteger(p.n) && p.n >= 0 && p.n <= 1000;
  out.dtApplied = {};
  if (isObj(d.dtApplied)) for (const [k, v] of entries(d.dtApplied)) {
    if (!stepNames.has(k) || !isObj(v) || !num(v.base, 1e-9, 1) || !num(v.result, 1e-9, 1) || !(typeof v.gain === 'number' && Number.isFinite(v.gain)) || (v.basePlan !== undefined && !plan(v.basePlan)) || (v.resultPlan !== undefined && !plan(v.resultPlan))) { warnings.push(`⑤→② 반영 기록 '${String(k).slice(0, 30)}'는 형식이 맞지 않아 건너뜀`); continue; }
    out.dtApplied[k] = { base: v.base, gain: v.gain, result: v.result, ...(v.basePlan ? { basePlan: { h: v.basePlan.h, n: v.basePlan.n } } : {}), ...(v.resultPlan ? { resultPlan: { h: v.resultPlan.h, n: v.resultPlan.n } } : {}) };
  }
  out.logAvail = {};
  if (isObj(d.logAvail)) for (const [k, v] of entries(d.logAvail)) {
    if (!ctx.slots[k] || !isObj(v) || !num(v.base, 1e-9, 1) || !num(v.result, 0, 1)) { warnings.push(`④→② 반영 기록 '${String(k).slice(0, 30)}'는 형식이 맞지 않아 건너뜀`); continue; }
    out.logAvail[k] = { base: v.base, result: v.result };
  }
  // ④ 손실 발굴 입력: 예시 로그면 로그 본문은 저장하지 않는다(같은 seed로 다시 만듦)
  const L = d.loss;
  if (!isObj(L) || !str(L.name, 200) || !(L.thresholdS === null || num(L.thresholdS, 1e-9, 1e6)) || !isObj(L.ownerOf) || !str(L.csv ?? '', 5 * 1024 * 1024) || !str(L.timerCsv ?? '', 1024 * 1024)) errors.push('④ 손실 발굴 입력(로그 이름·짧은 정지 기준·담당 조직)이 맞지 않습니다.');
  else {
    const ownerOf = {};
    for (const [k, v] of entries(L.ownerOf)) { if (ctx.ownerKeys.includes(k) && ctx.owners.includes(v)) ownerOf[k] = v; else warnings.push(`손실 담당 '${String(k).slice(0, 20)}'는 건너뜀`); }
    out.loss = { name: L.name, thresholdS: L.thresholdS, ownerOf, csv: L.csv || '', timerCsv: L.timerCsv || '', timerCustom: L.timerCustom === true };
    if (out.loss.timerCustom && !out.loss.timerCsv) errors.push('④ 직접 넣은 타이머 로그인데 본문이 없습니다.');
    if (L.name !== ctx.sampleLossName && !out.loss.csv) errors.push('④ 직접 넣은 로그인데 로그 본문(csv)이 없습니다.');
  }
  // ③ 직접 등록한 설비(Sequence CSV 원문으로 저장하고 같은 파서로 다시 검사)
  out.customEquips = [];
  if (d.customEquips !== undefined) {
    if (!Array.isArray(d.customEquips) || d.customEquips.length > 20) errors.push('직접 등록한 설비는 20개 이하 배열이어야 합니다.');
    else for (const e of d.customEquips) {
      if (!isObj(e) || typeof e.id !== 'string' || !/^U\d{1,3}$/.test(e.id) || ctx.equipIds.includes(e.id) || out.customEquips.some((x) => x.id === e.id) || !str(e.name, 60) || !str(e.csv, 1024 * 1024)) { errors.push(`직접 등록한 설비 '${String(e?.name ?? '').slice(0, 30)}'의 형식이 맞지 않습니다.`); continue; }
      const p = parseSequenceCsv(e.csv);
      if (p.errors.length) { errors.push(`직접 등록한 설비 '${e.name}': ${p.errors[0]}`); continue; }
      out.customEquips.push({ id: e.id, name: e.name, csv: e.csv });
    }
  }
  const eqIds = [...ctx.equipIds, ...out.customEquips.map((e) => e.id)];
  // ③ 설비 동작 개선 후 시간·메모
  out.seqEdits = {};
  if (isObj(d.seqEdits)) for (const [eq, steps] of entries(d.seqEdits)) {
    if (!eqIds.includes(eq) || !isObj(steps)) { warnings.push(`설비 동작 수정 '${String(eq).slice(0, 30)}'는 건너뜀`); continue; }
    const o = {};
    for (const [st, e] of entries(steps)) {
      if (!str(st, 40) || !isObj(e)) continue;
      const x = {};
      if (num(e.afterS, 1e-9, 1e6)) x.afterS = e.afterS;
      if (str(e.note, 500)) x.note = e.note;
      if (Object.keys(x).length) o[st] = x;
    }
    out.seqEdits[eq] = o;
  }
  out.equipSel = eqIds.includes(d.equipSel) ? d.equipSel : (warnings.push('보던 설비를 찾지 못해 처음 설비로 엽니다'), ctx.equipIds[0]);
  return { errors, warnings, data: errors.length ? null : out };
}

export function parseScenario(text, ctx) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('빈 파일입니다.');
  if (text.length > SCENARIO_MAX_BYTES) throw new Error(`파일이 너무 큽니다(최대 ${SCENARIO_MAX_BYTES / 1024 / 1024} MB).`);
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('JSON 형식이 아닙니다.'); }
  if (!isObj(j) || j.app !== SCENARIO_APP || j.kind !== 'scenario') throw new Error('이 앱의 시나리오 파일이 아닙니다.');
  if (j.version !== SCENARIO_VERSION) throw new Error(`지원하지 않는 시나리오 버전입니다(파일 ${String(j.version).slice(0, 10)}, 앱 ${SCENARIO_VERSION}).`);
  const r = cleanScenarioData(j.data, ctx);
  if (r.errors.length) throw new Error(r.errors.slice(0, 8).join('\n') + (r.errors.length > 8 ? `\n… 외 ${r.errors.length - 8}건` : ''));
  return { data: r.data, warnings: r.warnings, name: str(j.name, 120) ? j.name : '', savedAt: str(j.savedAt, 40) ? j.savedAt : '' };
}

// 두 시나리오의 셀별 정적 CAPA 비교(지금 화면 vs 파일)
export function compareScenarios(a, b, cells) {
  return cells.map((c) => {
    const eff = (s) => applyMix(s.cellSteps[c.id], s.cellMix?.[c.id], s.hours); // 혼류를 반영한 등가 단계로 비교
    const ra = lineCapacity(eff(a), a.hours, a.cellDemand[c.id]);
    const rb = lineCapacity(eff(b), b.hours, b.cellDemand[c.id]);
    return { id: c.id, name: c.name, capA: ra.capacity, capB: rb.capacity, bnA: ra.bottleneck, bnB: rb.bottleneck, demandA: a.cellDemand[c.id], demandB: b.cellDemand[c.id], shortA: ra.shortfall, shortB: rb.shortfall };
  });
}
