// 화면 그리기. 계산은 capa.js · linesim.js · invest.js · sequence.js · downtime.js · layout.js에 두고 여기서는 표시만 한다.
import { lineCapacity, scenario, validateStep } from './capa.js';
import { withSimDefaults, validateSim, lossWaterfall } from './linesim.js';
import { parseDowntimeCsv, analyzeDowntime, autoKitPayback, DT_CATEGORIES } from './downtime.js';
import { OPTION_TYPES, machineCost, defaultOptions, validateOption } from './invest.js';
import { econSensitivity } from './sensitivity.js';
import { defaultPlan, validatePlan, planTimeline, addMonths, PLAN_MIN_MONTHS, PLAN_MAX_MONTHS } from './plan.js';
import { MIX_DEFAULT, MIX_MAX_MODELS, validateMix, applyMix, mixDetail, shareSweep, sampleMix, factorOf, mixSimModels } from './mix.js';
import { makeScenario, parseScenario, cleanScenarioData, compareScenarios, SCENARIO_MAX_BYTES } from './scenario.js';
import { parseSequenceCsv, analyzeSequence, improvementEffect, resOf, validateRecord, parseKnowledge, recordId, MAX_RECORDS, designChecks, filterRecords, STEP_TYPES, recommend, buildPrompt } from './sequence.js';
import { HOURS, CELLS, SLOTS, MODELS, DEFAULT_SELECTION, SAMPLE_RECORDS, SAMPLE_DT, SEQ_AOI_A, LOG_MACHINES, LOG_LINE, PROC_ALARMS } from './presets.js';
import { suggestAutomation, searchLinks, automationPrompt } from './automate.js';
import { etaS } from './progress.js';
import { compareEffect, AGENDA_KEY, AGENDA_OWNERS, PROCESS, makeItem, addItem, parseAgenda, agendaText, agendaCsv, stagesOf, progressOf, isDone, moveStage, changeType, daysLeft, whyShort } from './report.js';
import { innerImprovedCt, cellSteps, compareSwap, modelCt, modelSteps, findModel, flowCt, timerCtEffect, timerItemEffects } from './layout.js';
import { runShare, stopSummary, effectMetrics, LOSS_BUCKETS, OWNERS, MTTR_SEGMENTS, LOG_HEAD, EVENTS, groupOwners } from './statelog.js';
import { tornado, mixSweep, planChart, hbars, beforeAfter, histogram, heatmap, hourStrip, legend, stateTimeline, timerBars, columns, scatter, TL_COLOR, TL_LABEL } from './charts.js';
import { rankCombos, bestWithin } from './portfolio.js';
import { RAW_HEAD, CONVERT_DEFAULTS } from './convert.js';
const RAW_NAMES_UI = Object.fromEntries(LOG_MACHINES.map((m, i) => [m.eq, `${m.slot}-0${i + 1}`])); // lossjobs.RAW_NAMES와 같은 규칙(시연 원본 자동 연결)

const KB_KEY = 'lcs.kb.v1'; // state 초기화(loadKb)보다 먼저 선언해야 한다
const DT_LINE_STEP = '① 솔더 인쇄'; // 비가동 예시(인쇄기 작업 지침)를 연결하는 라인 단계

// 월 수행 횟수를 시뮬레이션 횟수[회/월, 정수]로: 분기 1회(1/3 회/월)처럼 1 미만이어도 정지 시간이 있으면 최소 1회(월 평균 시간은 그대로).
const pmCount = (events, h) => (h > 0 ? Math.max(1, Math.round(events)) : 0);
const cellOf = (id) => CELLS.find((c) => c.id === id);
const slotCell = (sid) => SLOTS[sid]?.cell;

// 셀 기본 단계: 설비 후보의 CT로 만들고, 라인 3의 ① 솔더 인쇄 계획 정지는 비가동 분석 예시(인쇄기 작업 지침)에서 연결한다.
function defaultCellSteps(cellId, selection = DEFAULT_SELECTION) {
  const steps = cellSteps(cellOf(cellId), SLOTS, MODELS, selection);
  try {
    const st = steps.find((x) => x.name === DT_LINE_STEP);
    if (st) {
      const a = analyzeDowntime(parseDowntimeCsv(SAMPLE_DT).tasks, { planHours: HOURS });
      st.plannedH = Math.round(a.monthlyH * 10) / 10; st.plannedPerMonth = pmCount(a.eventsPerMonth, st.plannedH);
    }
  } catch { /* 예시가 깨져도 라인은 계획 정지 없이 동작 */ }
  return steps;
}
// 사이클타임을 바꿀 때 이상 사이클타임도 맞춘다: 같게 두었으면 같이 바꾸고, 새 CT보다 크면 CT로 낮춘다.
function setCt(step, v) {
  const same = Math.abs((step.idealCtMin ?? step.ctMin) - step.ctMin) < 1e-12;
  step.ctMin = v;
  if (same || !(step.idealCtMin <= v)) step.idealCtMin = v;
}
const $main = document.getElementById('main');
const $tip = document.getElementById('tip');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '–');
const int = (x) => Math.round(x).toLocaleString('ko-KR');
const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const signed = (x) => `${x >= 0 ? '+' : '−'}${int(Math.abs(x))}`;
const months = (m) => (Number.isFinite(m) ? (m < 1 ? `${f1(m * 30)}일` : `${f1(m)}개월`) : '불가');

function kpi(label, value, sub, warn = false) {
  return `<div class="kpi"><span class="muted">${label}</span><span class="v ${warn ? 'bad' : ''}">${value}</span><span class="muted">${sub}</span></div>`;
}
function alertBox(msg) {
  const box = document.createElement('ul');
  box.className = 'errors';
  box.setAttribute('role', 'alert');
  const li = document.createElement('li');
  li.textContent = msg;
  box.append(li);
  $main.querySelector('.head')?.after(box);
}
function header(title, extra = '') {
  return `<header class="head"><h1>${title}</h1><span class="badge">합성 데이터 · DEMO</span><button type="button" class="btn ghost sm" id="glossBtn" aria-haspopup="dialog">용어 풀이</button><button type="button" class="btn ghost sm" id="tourBtn">처음 안내</button>${extra}</header>`;
}
// 처음 보는 사람용 용어 풀이(쉬운 말 + 비유)
const GLOSSARY = [
  ['CAPA(생산능력)', '한 달에 만들 수 있는 최대 개수[개/월]. 이 앱에서는 품질의 시정·예방 조치(CAPA)가 아니라 capacity를 뜻함', '수도꼭지에서 1시간에 나올 수 있는 물의 양'],
  ['병목', '라인에서 처리능력이 가장 작은 단계. 라인 전체 생산량은 여기서 정해짐', '병의 가장 좁은 목'],
  ['CT(사이클타임)', '설비가 1개를 만드는 데 걸리는 시간[s/개]', '계산대 직원이 손님 1명을 처리하는 시간'],
  ['Takt', '수요를 맞추려면 몇 초에 1개씩 나와야 하는지[s/개] = 가동 시간 ÷ 수요', '버스 배차 간격 목표'],
  ['가동률', '계획한 시간 중 설비가 실제로 생산한 시간 비율[%]. 고장·계획 정지(PM·모델 교체)로 줄어듦', '영업시간 중 실제로 문을 연 시간'],
  ['짧은 정지', '몇 초~몇 분 멈췄다 바로 다시 도는 정지. 하나는 짧아도 쌓이면 큼', '신호등에 자주 걸리는 출근길'],
  ['MTTR / MTBF', 'MTTR = 고장 1건 평균 수리 시간[min/건], MTBF = 고장과 고장 사이 평균 가동 시간[min]', '응급실 대기+치료 시간 / 아프지 않고 지낸 기간'],
  ['자재 대기 · 배출 대기', '앞 설비가 늦어 일감이 없는 대기 / 뒤 설비가 막혀 내보내지 못하는 대기', '앞차가 안 와서 노는 택시 / 주차장이 꽉 차서 못 나가는 차'],
  ['SMED', '설비를 세우고 하던 준비 작업을 설비가 도는 동안 미리 하게 바꿔 정지 시간을 줄이는 방법', 'F1 피트스톱: 타이어를 미리 준비해 두고 차가 들어오면 바로 교체'],
  ['Auto kit', '사람이 손으로 하던 교체·조정을 자동으로 하게 해 주는 장치 묶음', '수동 변속을 자동 변속으로'],
  ['간트 · 동작 Sequence', '설비 안 동작(이동·흡착·촬영 등)을 시간 막대로 늘어놓은 그림. 겹치는 동작과 기다리는 동작이 보임', '요리 순서표: 물 끓이는 동안 채소 썰기'],
  ['효율 경계', '같은 돈으로 가장 많이 버는 투자 조합들을 이은 선. 선 아래 조합은 같은 돈으로 더 나은 조합이 있음', '같은 가격대에서 가장 성능 좋은 차들'],
  ['95 % 신뢰구간', '우연까지 감안했을 때 진짜 값이 있을 법한 범위. 범위가 1(변화 없음)을 넘나들면 아직 판단 어려움', '동전 10번 중 7번 앞면만으로는 조작된 동전이라 단정 못 함'],
  ['Post-Mortem', '일이 끝난 뒤 원인과 결과를 되짚는 회고', '경기 끝나고 보는 경기 분석 영상'],
];
function glossaryHtml() {
  return `<dialog id="gloss" aria-labelledby="glossT"><div class="head"><h2 id="glossT">용어 풀이</h2><button type="button" class="btn ghost sm" id="glossClose">닫기</button></div>
    <dl class="gloss">${GLOSSARY.map(([t, d, a]) => `<dt>${esc(t)}</dt><dd>${esc(d)}<span class="muted"> · 비유: ${esc(a)}</span></dd>`).join('')}</dl></dialog>`;
}

// 동작 분석 화면의 설비 목록: 동작 Sequence가 있는 후보 모두(현행 먼저). 유닛 교체 후보는 패치가 적용된 동작 목록.
function equipList() {
  const seqModels = MODELS.filter((m) => m.kind === 'sequence');
  return [...seqModels.filter((m) => m.current), ...seqModels.filter((m) => !m.current)].map((m) => ({ id: m.id, slot: m.slot, name: m.current ? m.name : `${m.name} · 후보`, steps: modelSteps(MODELS, m.id), drawing: null }));
}

// 화면별 처음값(리셋에 같은 값을 쓰도록 한곳에서 만든다)
const LOSS_DEFAULT = () => ({ res: null, busy: false, err: '', csv: '', timerCsv: '', name: '예시 로그 7일(합성)', thresholdS: null, day: 0, range: 'day', sumFrom: 0, sumTo: 6, sumShift: 'all', sumKind: 'B', eq: 'AOI 검사기', ownerOf: Object.fromEntries(Object.entries(LOSS_BUCKETS).map(([k, v]) => [k, v.owner])) });
const DT_DEFAULT = () => ({ csv: SAMPLE_DT, name: '솔더 페이스트 인쇄기 작업 지침(합성 예시)', autoRemainPct: 20, lossWonPerHour: 1500000, kitInvestM: 80, lineStep: DT_LINE_STEP, msg: null, open: '' });
const SIM_DEFAULT = () => ({ warmupHours: 72, reps: 5, marginWon: 2000, sensPct: 20 }); // sensPct: 민감도 변화 폭[%]
const state = {
  capaView: 'layout', // layout | line | seq | down | loss
  loss: LOSS_DEFAULT(),
  hours: HOURS,
  cellSel: 'L3',
  cellSteps: Object.fromEntries(CELLS.map((c) => [c.id, defaultCellSteps(c.id)])),
  cellDemand: Object.fromEntries(CELLS.map((c) => [c.id, c.demand])),
  cellMargin: Object.fromEntries(CELLS.map((c) => [c.id, c.marginWon])),
  cellMix: Object.fromEntries(CELLS.map((c) => [c.id, MIX_DEFAULT()])), // 혼류(여러 모델) 입력 · 끄면 단일 제품
  mixView: 'all', // 혼류 카드: 'all' = 종합, 숫자 = 모델 위치
  cellPlan: Object.fromEntries(CELLS.map((c) => [c.id, null])), // 월별 수요 계획(null = 예시: 다음 달부터 6개월 매달 +5 %)
  selection: { ...DEFAULT_SELECTION }, // 지금 설치된(적용한) 설비
  swapSlot: 'AOI', // 교체를 검토할 자리
  draft: {}, // 변경안 { [자리]: 후보 id } · 적용 전
  history: [], // 변경 적용 이력(변경 취소용)
  flash: '', // 적용 직후 안내
  repCell: '', // 회의 자료에서 원인을 볼 셀
  budgetM: 800, // 공장 전체 투자 예산[백만원]
  conv: { raw: '', name: '', opts: { ...CONVERT_DEFAULTS }, map: {}, res: null, busy: false, err: '', applied: false },
  logAvail: {}, // ④ 측정 가동률을 ②에 반영한 기록 { [자리]: { base, result } }
  logAvailAuto: false, // 반영 후 ④ 결과가 바뀌면 다시 반영
  pfOnlyFit: false, // 설치 점검 통과 조합만
  agenda: loadAgenda(), // 회의 안건
  swapSim: null, // { key, res }
  sim: SIM_DEFAULT(),
  simRes: null, // { key, res }
  sweepRes: null, // { key, rows }
  invOpts: null, // 개선안 목록
  invOptsEdited: false, // 손으로 고쳤거나 시나리오로 불러온 개선안(시뮬레이션을 다시 돌려도 추천안으로 덮지 않음)
  invRes: null, // { key, res }
  sensRes: null, // { key, res } 물리 가정 민감도(가동률·CT, 상위 3안)
  scenMsg: null, // { ok, lines, undo } 시나리오 저장·불러오기 결과
  scenUndo: null, // 불러오기 직전 입력값(불러오기 취소용 · 이 화면에서만 유지)
  scenCmp: null, // { name, savedAt, data } ⑥에서 비교할 파일
  simBusy: '', // 'line' | 'sweep' | 'invest' | 'scen' | 'swap'
  simErr: '',
  seqPipeline: false, seqOpen: false, simInOpen: false, autoText: '', autoTargets: [],
  scenRes: null,
  wfStep: '',
  reflectCheck: null,
  reflectStep: '',
  equips: equipList(),
  equipSel: 'AOI-A', // 처음 보는 설비(1개씩 처리하는 방식이라 seqPipeline = false)
  audit: { owner: '', actionDate: '', vendor: '', workHours: '' },
  kbFilter: { q: '', from: '', to: '' },
  dtApplied: {},
  dt: DT_DEFAULT(),
  seqEdits: Object.create(null),
  kb: loadKb(),
  kbVersion: 0,
  placeStep: '',
  seqMsg: null,
  drawView: 'auto',
};
// 라인 CAPA·시뮬레이션·투자 비교·비가동 화면은 '지금 고른 셀'의 단계·수요를 쓴다.
Object.defineProperty(state, 'steps', { get() { return state.cellSteps[state.cellSel]; }, set(v) { state.cellSteps[state.cellSel] = v; } });
Object.defineProperty(state, 'demand', { get() { return state.cellDemand[state.cellSel]; }, set(v) { state.cellDemand[state.cellSel] = v; } });
const curCell = () => cellOf(state.cellSel);
// 계산에 쓰는 단계 = 화면 입력 단계에 혼류(가중 평균 CT + 모델 전환 정지)를 반영한 등가 단계. 혼류를 끄면 입력 단계 그대로.
const effSteps = (cellId) => applyMix(state.cellSteps[cellId], state.cellMix[cellId], state.hours);
const calcSteps = () => effSteps(state.cellSel);
const mixTf = (cellId) => (st) => applyMix(st, state.cellMix[cellId], state.hours);
// 혼류 시뮬레이션: 모델별 CT 배수·투입 순서(혼류 끔이면 null → 단일 제품)
const simModels = (cellId = state.cellSel) => mixSimModels(state.cellSteps[cellId], state.cellMix[cellId], state.hours);
// 셀 수요·이익은 화면 입력값을 쓴다
const cellLive = (c) => ({ ...c, demand: state.cellDemand[c.id], marginWon: state.cellMargin[c.id] });

// 적용한 설비를 셀 단계에 반영(사이클타임·설비 투자비만 바꾸고, 가동률 등 운영 조건은 그대로 둔다)
// onlySlot을 주면 그 자리만 바꾼다(다른 단계에서 직접 고친 사이클타임·동작 분석 반영값을 지키기 위해). 없으면 셀 전체를 맞춘다(되돌리기).
function applySelection(cellId, onlySlot = null) {
  const c = cellOf(cellId);
  const fresh = cellSteps(c, SLOTS, MODELS, state.selection);
  state.cellSteps[cellId].forEach((s, i) => {
    if (onlySlot && c.slots[i] !== onlySlot) return;
    setCt(s, fresh[i].ctMin); s.machineCostM = fresh[i].machineCostM; s.model = fresh[i].model;
  });
}

// 바뀐 자리에 속한 설비를 ③에서 보고 있으면 지금 설치된 설비로 맞춘다(되돌린 설비를 계속 분석하지 않게)
function syncEquip(diff) {
  const m = MODELS.find((x) => x.id === state.equipSel);
  if (m && m.slot && diff.includes(m.slot)) selectEquip(state.selection[m.slot]);
}
function selectEquip(id) {
  if (!state.equips.some((e) => e.id === id)) return;
  state.equipSel = id; state.placeStep = ''; state.reflectStep = ''; state.reflectCheck = null;
  const m = MODELS.find((x) => x.id === id);
  if (m) state.seqPipeline = (m.base ? findModel(MODELS, m.base).pipeline : m.pipeline) !== false;
}
// ---------- 0. 공장 배치 · 설비 교체 ----------
function overridesFor(cellId) {
  // 화면에서 고친 운영 조건(가동률·재작업률·시뮬레이션 값)을 교체 비교에도 그대로 쓴다
  const c = cellOf(cellId);
  return Object.fromEntries(c.slots.map((sid, i) => { const s = state.cellSteps[cellId][i]; return [sid, { machines: s.machines, availability: s.availability, reworkRate: s.reworkRate, cv: s.cv, mttrMin: s.mttrMin, buffer: s.buffer, batch: s.batch, plannedH: s.plannedH, plannedPerMonth: s.plannedPerMonth }]; }));
}
// 화면에서 사이클타임을 직접 고쳤으면 교체 비교의 '교체 전'이 현재 입력과 달라진다 → 안내
function ctEdited(cellId) {
  const fresh = cellSteps(cellOf(cellId), SLOTS, MODELS, state.selection);
  return state.cellSteps[cellId].some((s, i) => Math.abs(s.ctMin - fresh[i].ctMin) > 1e-9);
}

const clip = (t, n) => (t.length > n ? `${t.slice(0, Math.max(1, n - 1))}…` : t);
function layoutSvg(sums) {
  const W = 980; const rowH = 120; const H = CELLS.length * rowH + 20;
  const parts = [];
  const ratio = (c) => (sums[c.id] ? sums[c.id].capacity / Math.max(1, state.cellDemand[c.id]) : Infinity);
  const worstId = CELLS.reduce((a, c) => (ratio(c) < ratio(a) ? c : a), CELLS[0]).id; // 결론 띠 '가장 빠듯한 곳'과 같은 기준(처음 안내가 가리킴)
  CELLS.forEach((c, ci) => {
    const y = 20 + ci * rowH;
    parts.push(`<text x="10" y="${y + 14}" font-size="13" font-weight="700" fill="#0f172a">${esc(c.name)}</text>`);
    const sum = sums[c.id];
    parts.push(`<text x="${W - 10}" y="${y + 14}" font-size="12" text-anchor="end" fill="${sum && sum.capacity < state.cellDemand[c.id] ? '#b91c1c' : '#15803d'}">${sum ? `CAPA ${int(sum.capacity)} ${esc(c.unit)}/월 · 수요 ${int(state.cellDemand[c.id])}` : '입력 오류'}</text>`);
    // 상자 배치: 부속(회색)과 설비(파랑) 순서
    const items = [];
    for (const sid of c.slots) {
      for (const a of c.accessories || []) if (a.before === sid) items.push({ acc: a.name });
      items.push({ sid });
      for (const a of c.accessories || []) if (a.after === sid) items.push({ acc: a.name });
    }
    const gap = 14; const accW = 110; const eqW = Math.min(240, (W - 20 - items.filter((x) => x.acc).length * (accW + gap)) / Math.max(1, items.filter((x) => x.sid).length) - gap);
    let x = 10;
    items.forEach((it, k) => {
      const w = it.acc ? accW : eqW;
      if (k) parts.push(`<line x1="${x - gap}" y1="${y + 62}" x2="${x}" y2="${y + 62}" stroke="#94a3b8" stroke-width="2" marker-end="url(#arr)"/>`);
      if (it.acc) {
        const ls = it.acc.split(' · ');
        parts.push(`<rect x="${x}" y="${y + 36}" width="${w}" height="52" rx="6" fill="#e2e8f0" stroke="#cbd5e1"/>${ls.map((t, li) => `<text x="${x + w / 2}" y="${y + 62 - (ls.length - 1) * 7 + li * 14}" font-size="11" text-anchor="middle" fill="#475569">${esc(t)}</text>`).join('')}`);
      } else {
        const m = findModel(MODELS, state.selection[it.sid]);
        const row = sum?.rows.find((r) => r.name === SLOTS[it.sid].stepName);
        const bn = sum && sum.bottleneck === SLOTS[it.sid].stepName;
        const sel = state.swapSlot === it.sid;
        parts.push(`<g data-slot="${it.sid}"${bn && c.id === worstId ? ' data-tour="bn"' : ''} role="button" tabindex="0" aria-label="${esc(SLOTS[it.sid].stepName)} 교체 검토" style="cursor:pointer">
          <rect x="${x}" y="${y + 26}" width="${w}" height="72" rx="8" fill="${bn ? '#fee2e2' : '#dbeafe'}" stroke="${sel ? '#0f172a' : bn ? '#dc2626' : '#3b82f6'}" stroke-width="${sel ? 3 : 1.5}"/>
          <text x="${x + 10}" y="${y + 44}" font-size="12" font-weight="700" fill="#0f172a">${esc(SLOTS[it.sid].stepName)}${bn ? ' · 병목' : ''}</text>
          <text x="${x + 10}" y="${y + 61}" font-size="11" fill="#334155">${esc(clip(m.name, Math.floor((w - 20) / 11)))}</text>
          <text x="${x + 10}" y="${y + 78}" font-size="11" fill="#334155">CT ${row ? f1(row.ctS) : '–'} s/${esc(c.unit)} · ${row ? int(row.capacity) : '–'} ${esc(c.unit)}/월</text>
          <text x="${x + 10}" y="${y + 92}" font-size="10" fill="#64748b">Takt 여유 ${row ? pct(row.taktMargin) : '–'} · 클릭해 교체 검토</text></g>`);
      }
      x += w + gap;
    });
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="공장 배치도"><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#94a3b8"/></marker></defs>${parts.join('')}</svg>`;
}

// ---------- 0. 공장 배치 · 설비 교체(변경안) ----------
// 흐름: 배치도에서 설비 클릭 → 후보 고르기(변경안에 담김, 여러 자리 가능) → 변경 적용 → 필요하면 변경 취소
const draftSel = () => ({ ...state.selection, ...state.draft });
const draftChanged = () => Object.keys(state.draft).filter((k) => state.draft[k] !== state.selection[k]);
function applyChangeSet(newSel, label) {
  const prev = { ...state.selection };
  const diff = Object.keys(SLOTS).filter((k) => prev[k] !== newSel[k]);
  if (!diff.length) return;
  state.history.push({ selection: prev, label });
  state.selection = { ...newSel };
  for (const k of diff) applySelection(SLOTS[k].cell, k);
  state.swapSim = null;
}
function nextHint(cid, R) {
  // R = 변경안(없으면 지금) 기준 셀 요약 → 아직 부족하면 다음 병목으로 가는 버튼
  const c = cellOf(cid); const cell = cellLive(c);
  const idx = R.rows.findIndex((r) => r.name === R.bottleneck);
  const nsid = c.slots[idx]; const nmodel = draftSel()[nsid];
  const short = R.capacity < cell.demand;
  return `<div class="${short ? 'errors' : 'okbox'} nexthint" role="status" style="list-style:none">
    ${short ? `병목 <strong>${esc(R.bottleneck)}</strong> · 수요 대비 <strong>${int(cell.demand - R.capacity)} ${esc(cell.unit)}/월 부족</strong> → 다음으로 볼 곳` : `수요 충족 · 병목 ${esc(R.bottleneck)} · 여유 ${int(R.capacity - cell.demand)} ${esc(cell.unit)}/월`}
    <div class="head" style="gap:8px;margin-top:6px">
      ${short && nsid !== state.swapSlot ? `<button type="button" class="btn" data-goslot="${esc(nsid)}">${esc(R.bottleneck)} 후보도 변경안에 담기 →</button>` : ''}
      ${state.equips.some((e) => e.id === nmodel) ? `<button type="button" class="btn ghost" data-goseq="${esc(nmodel)}">${esc(R.bottleneck)} 설비 동작(병목 유닛) 보기 →</button>` : ''}
      <button type="button" class="btn ghost" data-goline="${esc(cid)}">라인 CAPA·부하율 보기 →</button>
      ${agendaBtn({ src: '설비 교체', title: `${cell.name.split('·')[0].trim()} 병목 ${R.bottleneck}`, detail: short ? `수요 대비 ${int(cell.demand - R.capacity)} ${cell.unit}/월 부족` : '수요 충족', owner: '생산기술' })}
    </div></div>`;
}
function cmpBlock(cmp, cell) {
    const inner = cmp.inner[0];
    const A = cmp.before; const B = cmp.after;
    const simKeyS = JSON.stringify([cmp.stepsBefore, cmp.stepsAfter, state.hours, state.sim.reps, state.sim.warmupHours, simModels(cell.id)]);
    const sr = state.swapSim && state.swapSim.key === simKeyS ? state.swapSim.res : null;
    const flowNote = cmp.changed.map((cs) => { const m = findModel(MODELS, cmp.afterSel[cs]); if (m.kind !== 'flow') return ''; const f = flowCt(m.flow); return `<p class="muted mono" style="margin:0">연속 설비 CT[s/장] = (보드 길이 ${int(m.flow.boardLengthMm)} mm + 간격 ${int(m.flow.gapMm)} mm) ÷ 속도 ${f1(f.speedMmS)} mm/s · 속도 상한 = min(장비 최대 ${f1(m.flow.maxSpeedMmS)} mm/s, 가열 구간 ${int(m.flow.heatedLengthMm)} mm ÷ 프로파일 ${int(m.flow.profileTimeS)} s) · 오븐 안 보드 약 ${f1(f.boardsInOven)}장 · 정한 쪽: ${esc(f.limitedBy)}</p>`; }).join('');
    return `
    <div class="kpis">
      ${kpi(`${esc(cell.name.split('·')[0].trim())} CAPA [${esc(cell.unit)}/월]`, `${int(A.capacity)} → ${int(B.capacity)}`, `증가 ${signed(B.capacity - A.capacity)} · 수요 ${int(cell.demand)}`, B.capacity < cell.demand)}
      ${cell.kind === 'integrated' && inner
    ? kpi('설비 안 병목(유닛)', `${esc(inner.beforeInner)} → ${esc(inner.afterInner)}`, inner.beforeInner !== inner.afterInner ? '병목 유닛 이동' : `그대로${inner.afterNext ? ` · 다음 후보 ${esc(inner.afterNext.name)} ${f1(inner.afterNext.s)} s` : ''}`, inner.beforeInner !== inner.afterInner)
    : kpi('병목', `${esc(A.bottleneck)} → ${esc(B.bottleneck)}`, A.bottleneck !== B.bottleneck ? '병목 이동' : '병목 그대로', A.bottleneck !== B.bottleneck)}
      ${kpi(`판매 가능 증가 [${esc(cell.unit)}/월]`, signed(cmp.sellGain), `수요 한도 안 · 개당 이익 ${int(cell.marginWon)} 원`)}
      ${kpi('투자비 · 회수', `${int(cmp.costM)} 백만원`, `월 이익 +${f1(cmp.gainWon / 1e6)} 백만원 · 회수 ${months(cmp.paybackMonths)}`, !Number.isFinite(cmp.paybackMonths) || cmp.paybackMonths > 36)}
    </div>
    ${cmp.warnings.length ? `<ul class="errors" role="status">${cmp.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '<div class="okbox" role="status">병목 이동·과대평가 경고 없음</div>'}
    <strong class="sub">단계별 처리능력 [${esc(cell.unit)}/월] · 빨간 점선 = 월 수요</strong>
    ${beforeAfter(A.rows.map((a, i) => ({ label: a.name, a: a.capacity, b: B.rows[i].capacity, hi: B.rows[i].name === B.bottleneck })), { unit: `${cell.unit}/월`, ref: { v: cell.demand, label: `수요 ${int(cell.demand)}` }, labelW: 150, width: 1000 })}
    <details class="more"><summary>단계별 CT·Takt 여유 표 보기</summary>
    <div class="scroll"><table><thead><tr><th>단계</th><th>설비</th><th>CT [s/${esc(cell.unit)}]</th><th>실효 CT [s/${esc(cell.unit)}]</th><th>Takt 여유 [%]</th><th>처리능력 [${esc(cell.unit)}/월]</th></tr></thead><tbody>
      ${A.rows.map((a, i) => { const b = B.rows[i]; const ch = a.model !== b.model; const cell2 = (x, y, fmt) => (ch ? `${fmt(x)} → <strong>${fmt(y)}</strong>` : fmt(x)); return `<tr class="${b.name === B.bottleneck ? 'warn' : ''}"><td><strong>${esc(a.name)}</strong>${b.name === B.bottleneck ? ' <span class="bad">교체 후 병목</span>' : ''}</td><td>${ch ? `${esc(findModel(MODELS, a.model).name)} → <strong>${esc(findModel(MODELS, b.model).name)}</strong>` : esc(findModel(MODELS, a.model).name)}</td><td>${cell2(a.ctS, b.ctS, f1)}</td><td>${cell2(a.effCtS, b.effCtS, f1)}</td><td class="${b.taktMargin < 0 ? 'bad' : ''}">${cell2(a.taktMargin, b.taktMargin, (v) => pct(v))}</td><td>${cell2(a.capacity, b.capacity, int)}</td></tr>`; }).join('')}
    </tbody></table></div></details>
    <details class="more"><summary>계산식 보기</summary><p class="muted mono" style="margin:0">Takt[s/${esc(cell.unit)}] = 월 가동 시간 ${int(state.hours)} h × 3600 ÷ 월 수요 ${int(cell.demand)} = ${f1(A.takt)} s · 실효 CT = CT × (1 + 재작업률) ÷ (가동률 × 설비 대수) · Takt 여유 = 1 − 실효 CT ÷ Takt (음수면 수요를 못 맞춤)</p></details>
    ${flowNote}
    ${cmp.inner.map((inner) => `<p style="margin:0;font-size:13px">${esc(SLOTS[inner.slot].stepName)} 설비 안: CT ${f1(inner.beforeCtS)} → <strong>${f1(inner.afterCtS)} s</strong> · 설비 안 병목 ${esc(inner.beforeInner)} → <strong>${esc(inner.afterInner)}</strong>${inner.afterNext ? ` · 다음 병목 후보 ${esc(inner.afterNext.name)} ${f1(inner.afterNext.s)} s` : ''}</p>`).join('')}
    <div><strong style="font-size:13px">설치·연결 점검</strong><ul class="checks">${cmp.checks.map((c) => `<li class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✗'} ${esc(c.item)}: ${esc(c.msg)}</li>`).join('')}</ul></div>
    <div class="head"><button type="button" class="btn" id="swapSim" ${state.simBusy ? 'disabled' : ''}>${state.simBusy === 'swap' ? '계산 중…' : '동적 시뮬레이션으로 확인'}</button>
      <span class="muted">시뮬레이션은 교체 전·후를 같은 난수열로 ${int(state.sim.reps)}회 돌려 차이의 95% 신뢰구간을 냅니다.</span></div>
    ${sr ? `<div class="okbox" role="status">시뮬레이션: ${int(sr.a.mean)} ± ${int(sr.a.half)} → <strong>${int(sr.b.mean)} ± ${int(sr.b.half)}</strong> ${esc(cell.unit)}/월 · 증가 <strong>${signed(sr.diff.mean)} ± ${int(sr.diff.half)}</strong> (정적 ${signed(B.capacity - A.capacity)}) · 동적 병목 ${esc(sr.aBn)} → ${esc(sr.bBn)}</div>` : ''}
    ${state.simErr && state.simBusy === '' && state.capaView === 'layout' ? `<ul class="errors" role="alert"><li>${esc(state.simErr)}</li></ul>` : ''}`;

}

// 공장 전체 투자 우선순위: 예산 안에서 월 이익 증가가 큰 조합(지금 설치 기준, 화면 수요·이익·운영 조건 반영)
function portfolioHtml() {
  let combos;
  try { combos = rankCombos({ cells: CELLS.map((c) => cellLive(c)), slots: SLOTS, models: MODELS, selection: state.selection, hours: state.hours, overridesOf: overridesFor, transformOf: mixTf }); } catch (e) { return `<section class="card"><ul class="errors"><li>${esc(e.message)}</li></ul></section>`; }
  state._combos = combos;
  const top = bestWithin(combos, state.budgetM, { limit: 5, requireFit: state.pfOnlyFit });
  const name = (x) => x.changed.map((k) => `${SLOTS[k].stepName} → ${findModel(MODELS, x.pick[k]).name.split('(')[0].trim()}`).join(' + ');
  const fmtM = (w) => `${w >= 0 ? '+' : '−'}${f1(Math.abs(w) / 1e6)}`;
  const pts = combos.map((x, i) => ({ x: x.costM, y: x.gainWon / 1e6, key: i, frontier: x.frontier, hi: top[0] === x, label: top[0] === x ? '추천' : '', title: `${x.changed.length ? name(x) : '그대로'}\n투자비 ${int(x.costM)} 백만원 · 월 이익 ${fmtM(x.gainWon)} 백만원/월 · 회수 ${months(x.paybackMonths)}${x.fitOk ? '' : '\n✗ 설치 점검 불통과 포함'}` }));
  const card = (x, i) => `<div class="pfcard ${i === 0 ? 'best' : ''}"><div class="head" style="gap:8px"><span class="rank ${i === 0 ? 'hot' : ''}">${i + 1}</span><strong style="flex:1">${esc(name(x))}</strong>
      <span>투자비 <strong>${int(x.costM)}</strong> 백만원</span><span>월 이익 <strong class="ok">${fmtM(x.gainWon)}</strong> 백만원/월</span><span>회수 <strong>${months(x.paybackMonths)}</strong></span></div>
    <div class="pfcells">${x.cells.map((c) => `<span class="${c.capAfter < c.demand ? 'bad' : 'ok'}">${esc(c.name.split('·')[0].trim())} ${int(c.capBefore)} → <strong>${int(c.capAfter)}</strong> ${esc(c.unit)}/월${c.capAfter < c.demand ? ` (부족 ${int(c.demand - c.capAfter)})` : ' (충족)'}</span>`).join('')}${x.fitOk ? '' : '<span class="bad">✗ 설치 길이·신호 점검 불통과 포함</span>'}</div>
    <div class="head" style="gap:6px"><button type="button" class="btn sm" data-pfpick="${combos.indexOf(x)}">변경안에 담기 →</button>${agendaBtn({ src: '설비 교체', title: `투자안: ${name(x)}`, detail: `투자비 ${int(x.costM)} 백만원 · 월 이익 ${fmtM(x.gainWon)} 백만원/월 · 회수 ${months(x.paybackMonths)}`, owner: '생산기술', type: 'part' })}</div></div>`;
  return `<section class="card" aria-label="공장 전체 투자 우선순위">
    <div class="head"><h2>공장 전체 투자 우선순위 · 같은 예산으로 가장 많이 버는 조합</h2>
      <span class="muted">자리 5곳의 모든 조합 ${combos.length}가지 · 지금 설치 기준 · 셀 수요·개당 이익·운영 조건은 화면 값 · 정적 계산</span></div>
    <div class="head" style="gap:10px"><label class="f">예산 [백만원] <input type="range" id="pfBudget" min="0" max="${Math.ceil(Math.max(...combos.map((x) => x.costM)) / 50) * 50}" step="50" value="${state.budgetM}"> <strong>${int(state.budgetM)}</strong></label>
      <label class="f"><input type="checkbox" id="pfFit" ${state.pfOnlyFit ? 'checked' : ''}> 설치 점검 통과 조합만</label></div>
    ${scatter(pts, { xUnit: '교체 투자비 [백만원]', yUnit: '월 이익 증가 [백만원/월]', vline: { v: state.budgetM, label: `예산 ${int(state.budgetM)}` } })}
    ${legend([['초록 선·점 = 효율 경계(같은 돈으로 가장 많이 버는 조합)', '#16a34a'], ['회색 = 같은 돈이면 더 나은 조합이 있음', '#cbd5e1'], ['파랑 = 예산 안 추천', '#1d4ed8']])}
    ${top.length ? `<div class="pflist">${top.map(card).join('')}</div>` : `<p class="muted" style="margin:0">예산 ${int(state.budgetM)} 백만원 안에서 이익이 늘어나는 조합이 없습니다. 예산을 늘리거나 셀 수요·개당 이익을 확인하세요.</p>`}
    <p class="muted" style="margin:0">월 이익 = Σ 셀(판매 가능 증가[개/월] × 개당 공헌이익[원/개]) · 판매 가능 증가는 수요 한도 안 · 개당 이익은 아래 '셀 수요·이익' 가정값이라 순위가 크게 바뀔 수 있음 · 투자 없는 개선(타이머·SMED)은 ④·⑤에서 따로 봄</p>
  </section>`;
}
function renderLayout() {
  const sums = {};
  for (const c of CELLS) {
    try { sums[c.id] = compareSwap({ cell: cellLive(c), slots: SLOTS, models: MODELS, before: state.selection, after: state.selection, hours: state.hours, overrides: overridesFor(c.id), transform: mixTf(c.id) }).before; } catch { sums[c.id] = null; }
  }
  const after = draftSel();
  const changed = draftChanged();
  const sid = state.swapSlot;
  const slot = SLOTS[sid];
  const cid = slot.cell;
  const cell = cellLive(cellOf(cid));
  const cur = findModel(MODELS, state.selection[sid]);
  const opts = MODELS.filter((m) => m.slot === sid);
  const ctOf = (id) => { try { return modelCt(MODELS, id); } catch { return null; } };
  const candCard = (m) => {
    const c = ctOf(m.id); const on = after[sid] === m.id; const installed = state.selection[sid] === m.id;
    return `<label class="cand ${on ? 'on' : ''}"><input type="radio" name="swapTo" value="${esc(m.id)}" ${on ? 'checked' : ''}>
      <strong>${esc(m.name)}</strong> ${installed ? '<span class="tag">지금 설치됨</span>' : on ? '<span class="tag hot">변경안</span>' : ''}
      <span class="muted">설비 CT ${c ? f1(c.ctS) : '–'} s/${esc(cell.unit)} · 교체 투자비 ${int(m.costM)} 백만원 · 길이 ${int(m.lengthMm)} mm · ${esc(m.iface)}</span>
      ${installed ? '' : m.base ? '<span class="tag">유닛 교체</span>' : '<span class="tag">설비 교체</span>'}${m.note ? `<span class="muted">${esc(m.note)}</span>` : ''}</label>`;
  };
  // 변경안이 걸린 셀마다 비교(지금 설치 → 변경안 전부 적용)
  const hit = [...new Set(changed.map((k) => SLOTS[k].cell))];
  const cmps = {};
  const errs = [];
  for (const h of hit) {
    try { cmps[h] = compareSwap({ cell: cellLive(cellOf(h)), slots: SLOTS, models: MODELS, before: state.selection, after, hours: state.hours, overrides: overridesFor(h), transform: mixTf(h) }); } catch (e) { errs.push(e.message); }
  }
  const cmp = cmps[cid] || null;
  if (cmp) { const sm = simModels(cid); state._swapArgs = { key: JSON.stringify([cmp.stepsBefore, cmp.stepsAfter, state.hours, state.sim.reps, state.sim.warmupHours, sm]), a: cmp.stepsBefore, b: cmp.stepsAfter, models: sm }; }
  else state._swapArgs = null;
  const totalCost = Object.values(cmps).reduce((a, x) => a + x.costM, 0);
  const totalGain = Object.values(cmps).reduce((a, x) => a + x.gainWon, 0);
  const last = state.history[state.history.length - 1];
  const draftBar = `<section class="card draftbar" aria-label="변경안">
    <div class="head"><h2>변경안 ${changed.length ? `${changed.length}건` : ''}</h2>
      <span class="muted">① 배치도에서 설비 클릭 → ② 후보 고르기(여러 자리 담기 가능) → ③ 변경 적용 · 적용 전에는 다른 화면이 바뀌지 않습니다</span></div>
    ${changed.length ? `<div class="chips">${changed.map((k) => `<span class="chip">${esc(SLOTS[k].stepName)}: ${esc(findModel(MODELS, state.selection[k]).name)} → <strong>${esc(findModel(MODELS, after[k]).name)}</strong> <button type="button" class="x" data-undraft="${esc(k)}" aria-label="${esc(SLOTS[k].stepName)} 변경안 빼기">✕</button></span>`).join('')}</div>
      <p style="margin:0;font-size:13px">합계: 교체 투자비 <strong>${int(totalCost)} 백만원</strong> · 월 이익 ${totalGain >= 0 ? '+' : '−'}${f1(Math.abs(totalGain) / 1e6)} 백만원 · 회수 ${months(totalCost <= 0 ? (totalGain > 0 ? 0 : Infinity) : totalGain > 0 ? (totalCost * 1e6) / totalGain : Infinity)}${hit.map((h) => ` · ${esc(cellOf(h).name.split('·')[0].trim())} CAPA ${int(cmps[h]?.before.capacity)} → <strong>${int(cmps[h]?.after.capacity)}</strong>`).join('')}</p>` : '<p class="muted" style="margin:0">아직 담은 변경이 없습니다. 아래 배치도에서 설비를 눌러 후보를 고르세요.</p>'}
    ${errs.length ? `<ul class="errors">${errs.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    <div class="head" style="gap:8px">
      <button type="button" class="btn" id="draftApply" ${changed.length ? '' : 'disabled'}>변경 적용${changed.length ? ` (${changed.length}건)` : ''}</button>
      <button type="button" class="btn ghost" id="draftClear" ${changed.length ? '' : 'disabled'}>변경안 비우기</button>
      <button type="button" class="btn ghost" id="undoApply" ${last ? '' : 'disabled'}>변경 취소${last ? `(${esc(last.label)})` : ''}</button>
      ${changed.length ? agendaBtn({ src: '설비 교체', title: `변경안: ${changed.map((k) => `${SLOTS[k].stepName} → ${findModel(MODELS, after[k]).name}`).join(', ')}`, detail: `투자비 ${int(totalCost)} 백만원 · 월 이익 ${f1(totalGain / 1e6)} 백만원`, owner: '생산기술' }) : ''}
    </div></section>`;
  const curSum = sums[cid];
  const body = cmp ? `${cmpBlock(cmp, cell)}${nextHint(cid, cmp.after)}`
    : curSum ? `<strong class="sub">지금 단계별 처리능력 [${esc(cell.unit)}/월] · 빨간 점선 = 월 수요</strong>
      ${hbars(curSum.rows.map((r) => ({ label: r.name, segs: [{ v: r.capacity, color: r.name === curSum.bottleneck ? '#dc2626' : '#3b82f6', name: '처리능력' }] })), { unit: `${cell.unit}/월`, labelW: 150, width: 1000, refLine: { v: cell.demand, label: `수요 ${int(cell.demand)}` } })}
      ${nextHint(cid, curSum)}` : '';
  const changedAny = Object.keys(state.selection).some((k) => state.selection[k] !== DEFAULT_SELECTION[k]);
  $main.innerHTML = `
  ${header('① 공장 · 설비 교체', capaSeg())}
  ${conclusionBar()}
  ${storyBar('layout')}
  ${draftBar}
  ${portfolioHtml()}
  <section class="card" aria-label="공장 배치도">
    <div class="head"><h2>공장 배치도 · 설비 5대</h2><span class="muted">설비를 누르면 아래에 후보가 나옵니다 · 빨강 = 셀 병목 · 회색 = 부속(대수에서 제외) · 값은 지금 설치 기준</span>
      ${changedAny ? '<button type="button" class="btn ghost" id="selReset">처음 설비로 되돌리기</button>' : ''}</div>
    ${layoutSvg(sums)}
    ${CELLS.some((c) => ctEdited(c.id)) ? '<p class="muted" style="margin:0">라인 CAPA 화면에서 사이클타임을 직접 고친 셀이 있습니다. 교체 비교는 설비 후보의 동작 분석 CT로 계산합니다(운영 조건만 화면 입력값을 씁니다).</p>' : ''}
  </section>
  <section class="card" aria-label="설비 교체 비교">
    <div class="head"><h2>${esc(slot.stepName)} · 후보 고르기</h2><span class="muted">지금: ${esc(cur.name)} · 자리 ${int(slot.slotLengthMm)} mm · ${esc(slot.iface)} · ${esc(cell.name)}${cmp ? ' · 아래 비교 = 이 셀의 변경안 전부 적용 시' : ''}</span></div>
    <div class="cands">${opts.map(candCard).join('')}</div>
    ${body}
  </section>
  <section class="card" aria-label="셀 입력">
    <div class="head"><h2>셀 수요·이익 (가정값)</h2><span class="muted">수요가 바뀌면 Takt와 판매 가능 증가가 함께 바뀝니다</span></div>
    <div class="scroll"><table><thead><tr><th>셀</th><th>월 수요 [개/월]</th><th>개당 공헌이익 [원/개]</th><th>Takt [s/개]</th><th>병목</th></tr></thead><tbody>
    ${CELLS.map((c) => `<tr><td><strong>${esc(c.name)}</strong> <span class="muted">1개 = ${esc(c.unitNote || '1개')}</span></td>
      <td><input type="number" class="cap-in" data-cd="${c.id}" min="0" step="100" value="${state.cellDemand[c.id]}" aria-label="${esc(c.name)} 월 수요 [개/월]"></td>
      <td><input type="number" class="cap-in" data-cm="${c.id}" min="0" step="10" value="${state.cellMargin[c.id]}" aria-label="${esc(c.name)} 개당 공헌이익 [원/개]"></td>
      <td>${sums[c.id] ? f1(sums[c.id].takt) : '–'}</td><td>${sums[c.id] ? esc(sums[c.id].bottleneck) : '–'}</td></tr>`).join('')}
    </tbody></table></div>
  </section>
  ${nextStep('layout')}`;
  $main.querySelectorAll('[data-slot]').forEach((g) => {
    const go = () => { state.swapSlot = g.dataset.slot; render(); };
    g.addEventListener('click', go);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
  $main.querySelectorAll('input[name="swapTo"]').forEach((el) => el.addEventListener('change', () => {
    if (el.value === state.selection[sid]) delete state.draft[sid]; else state.draft[sid] = el.value;
    state.swapSim = null; render();
  }));
  $main.querySelectorAll('[data-undraft]').forEach((b) => b.addEventListener('click', () => { delete state.draft[b.dataset.undraft]; render(); }));
  $main.querySelector('#draftApply')?.addEventListener('click', () => {
    const ks = draftChanged();
    applyChangeSet(draftSel(), ks.map((k) => SLOTS[k].stepName).join('·'));
    state.draft = {};
    if (ks.includes(sid)) selectEquip(state.selection[sid]); // 설비 동작 분석도 새 설비로
    syncEquip(ks);
    state.cellSel = cid; state.flash = `적용했습니다: ${ks.map((k) => `${SLOTS[k].stepName} → ${findModel(MODELS, state.selection[k]).name}`).join(', ')} · 라인 CAPA·설비 동작·결론 띠에 반영`;
    render();
  });
  $main.querySelector('#draftClear')?.addEventListener('click', () => { state.draft = {}; render(); });
  $main.querySelector('#pfBudget')?.addEventListener('change', (e) => { state.budgetM = Number(e.target.value); render(); });
  $main.querySelector('#pfBudget')?.addEventListener('input', (e) => { e.target.nextElementSibling.textContent = int(Number(e.target.value)); });
  $main.querySelector('#pfFit')?.addEventListener('change', (e) => { state.pfOnlyFit = e.target.checked; render(); });
  const pickCombo = (i) => { const x = state._combos?.[i]; if (!x) return; state.draft = Object.fromEntries(x.changed.map((k) => [k, x.pick[k]])); state.swapSim = null; if (x.changed.length) state.swapSlot = x.changed[0]; state.flash = `변경안에 담았습니다: ${x.changed.length}건 · 아래에서 비교 후 '변경 적용'`; render(); window.scrollTo({ top: 0 }); };
  $main.querySelectorAll('[data-pfpick]').forEach((b) => b.addEventListener('click', () => pickCombo(Number(b.dataset.pfpick))));
  $main.querySelectorAll('[data-combo]').forEach((c) => c.addEventListener('click', () => pickCombo(Number(c.dataset.combo))));
  $main.querySelector('#undoApply')?.addEventListener('click', () => {
    const h = state.history.pop(); if (!h) return;
    const diff = Object.keys(SLOTS).filter((k) => state.selection[k] !== h.selection[k]);
    state.selection = { ...h.selection };
    for (const k of diff) applySelection(SLOTS[k].cell, k);
    syncEquip(diff);
    state.draft = {}; state.swapSim = null; state.flash = `변경 취소: ${h.label} 이전 설비로 되돌렸습니다`;
    render();
  });
  $main.querySelectorAll('input[data-cd]').forEach((el) => el.addEventListener('change', () => { const v = Number(el.value); if (Number.isFinite(v) && v >= 0) state.cellDemand[el.dataset.cd] = v; render(); }));
  $main.querySelectorAll('input[data-cm]').forEach((el) => el.addEventListener('change', () => { const v = Number(el.value); if (Number.isFinite(v) && v >= 0) state.cellMargin[el.dataset.cm] = v; render(); }));
  $main.querySelector('#selReset')?.addEventListener('click', () => { const diff = Object.keys(SLOTS).filter((k) => state.selection[k] !== DEFAULT_SELECTION[k]); applyChangeSet({ ...DEFAULT_SELECTION }, '처음 설비로'); state.draft = {}; syncEquip(diff); render(); });
  $main.querySelectorAll('[data-goslot]').forEach((b) => b.addEventListener('click', () => { state.swapSlot = b.dataset.goslot; render(); $main.querySelector('[aria-label="설비 교체 비교"]')?.scrollIntoView({ block: 'start' }); }));
  $main.querySelector('#swapSim')?.addEventListener('click', () => {
    const args = state._swapArgs;
    if (!args) return;
    state.simBusy = 'swap'; state.simErr = ''; render();
    runJob('swap', [args.a, args.b, { hours: state.hours, warmupHours: state.sim.warmupHours, reps: state.sim.reps, models: args.models }])
      .then((res) => { state.swapSim = { key: args.key, res }; state.simBusy = ''; render(); })
      .catch((err) => { state.simBusy = ''; state.simErr = err.message; render(); });
  });
  bindCapaSeg();
}

function renderCapa() {
  if (state.capaView === 'layout') { renderLayout(); return; }
  if (state.capaView === 'loss') { renderLoss(); return; }
  if (state.capaView === 'seq') { renderSeq(); return; }
  if (state.capaView === 'down') { renderDown(); return; }
  if (state.capaView === 'report') { renderReport(); return; }
  const errs = state.steps.flatMap(validateStep);
  if (!(state.hours > 0)) errs.push('월 가동 시간[h/월]은 0보다 커야 합니다.');
  if (!(state.demand >= 0)) errs.push('월 수요[개/월]는 0 이상이어야 합니다.');
  let body = '';
  if (errs.length) {
    body = `<ul class="errors" role="alert">${errs.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
  } else {
    const CS = calcSteps();
    const res = lineCapacity(CS, state.hours, state.demand);
    const bnName = res.bottleneck;
    const bnStep = CS.find((s) => s.name === bnName);
    const sA = scenario(CS, state.hours, state.demand, bnName, { reworkRate: Math.max(0, bnStep.reworkRate - 0.028) });
    const sB = scenario(CS, state.hours, state.demand, bnName, { machines: bnStep.machines + 1 });
    const scen = scenarioSim();
    const dyn = (k) => {
      if (!scen) return '<span class="muted">시뮬레이션: 아래 \'시뮬레이션 실행\' 후 표시</span>';
      if (scen.busy) return '<span class="muted">시뮬레이션 계산 중…</span>';
      if (k === 0) return `<span class="muted">시뮬레이션 ${int(scen.base)} ± ${int(scen.baseHalf)} 개/월</span>`;
      const r = scen.rows[k - 1];
      return r ? `<span class="${r.simDelta.mean - r.simDelta.half > 0 ? 'ok' : 'muted'}">시뮬레이션 ${r.simDelta.mean >= 0 ? '+' : ''}${int(r.simDelta.mean)} ± ${int(r.simDelta.half)} 개/월</span>` : '<span class="muted">시뮬레이션 해당 없음</span>';
    };
    const card = (name, desc, r, delta, dp, k) => `<div><strong>${name}</strong><span class="muted">${desc}</span><span style="font-size:22px;font-weight:700">${int(r.capacity)} 개/월</span>${delta === null ? '<span class="muted">정적 계산 기준</span>' : `<span class="ok">정적 ${delta >= 0 ? '+' : ''}${int(delta)} 개/월 (${dp === null ? '기준 0 · 증감률 계산 불가' : `${dp.toFixed(1)}%`})</span>`}${dyn(k)}<span class="muted">정적 병목: ${esc(r.bottleneck)}</span></div>`;
    body = `
    <section class="card" aria-label="결과">
      <div class="head"><h2>단계별 부하율</h2><span class="muted">부하율[%] = 월 수요[개/월] ÷ 월 처리능력[개/월] · 95% 이상 주황</span></div>
      <div class="scroll"><table><thead><tr><th>단계</th><th>월 처리능력 [개/월]</th><th style="min-width:260px">부하율 [%]</th></tr></thead><tbody>
      ${res.rows.map((r) => { const hot = r.load >= 0.95; return `<tr class="${hot ? 'warn' : ''}"><td><strong>${esc(r.name)}</strong></td><td>${int(r.capacity)}</td><td><div style="display:flex;align-items:center;gap:8px"><div class="bar"><div style="width:${Math.min(100, r.load * 100)}%;background:${hot ? '#c2410c' : '#1d4ed8'}"></div></div><span class="${hot ? 'bad' : ''}" style="flex:0 0 60px">${pct(r.load)}</span></div></td></tr>`; }).join('')}
      </tbody></table></div>
      <div style="font-size:13px">현재 병목: <strong class="bad">${esc(bnName)}</strong> · 라인 월 CAPA ${int(res.capacity)} 개/월 (가장 작은 단계 처리능력) · 수요 대비 부족 ${int(res.shortfall)} 개/월 ${agendaBtn({ src: '라인 CAPA', title: `${curCell().name.split('·')[0].trim()} 병목 ${bnName} CAPA 부족`, detail: `월 CAPA ${int(res.capacity)} 개/월 · 수요 대비 −${int(res.shortfall)} 개/월`, owner: '생산기술' })}</div>
    </section>
    <section class="card" aria-label="시나리오 비교"><h2>시나리오 비교 · 병목 단계 한 곳만 바꿀 때</h2>
      <div class="scen">
        ${card('기준', '현재 입력값', res, null, 0, 0)}
        ${card(`A. 재작업률 ${pct(bnStep.reworkRate)} → ${pct(Math.max(0, bnStep.reworkRate - 0.028))}`, '원인 분석으로 재작업을 2.8%p 줄인 경우', sA.next, sA.delta, sA.deltaPct, 1)}
        ${card(`B. 설비 ${bnStep.machines}대 → ${bnStep.machines + 1}대`, '병목 단계에 설비 1대 추가', sB.next, sB.delta, sB.deltaPct, 2)}
      </div>
      <p class="muted" style="margin:0">설비를 늘려 병목이 다른 단계로 넘어가면, 그 단계의 부하율이 다음 투자 판단 기준이 됩니다. 시뮬레이션 값은 기준안과 같은 난수열로 비교한 증가분(95% 신뢰구간)입니다.</p>
    </section>
    ${simSection(res)}`;
  }
  $main.innerHTML = `
  ${header(`② 라인 CAPA · ${esc(curCell().name)}`, capaSeg())}
  ${conclusionBar()}
  ${storyBar('line')}
  <section class="card" aria-label="입력">
    <div class="head"><h2>입력값</h2><span class="muted">모든 값은 사용자가 넣는 가정값입니다. 실제 라인 값이 아닙니다.</span></div>
    <details class="more"><summary>계산식 보기</summary><p class="muted mono" style="margin:0">월 처리능력[개/월] = 설비 대수[대] × 월 가동 시간[h/월] × 60[min/h] × 가동률[%] ÷ ( 사이클타임[min/개·대] × (1 + 재작업률[%]) )</p></details>
    <div class="head">
      <label class="f">셀 <select id="cellSel">${CELLS.map((c) => `<option value="${c.id}" ${c.id === state.cellSel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <label class="f">월 가동 시간 [h/월] <input type="number" id="hours" class="cap-in" min="1" step="1" value="${state.hours}"></label>
      <label class="f">월 수요 [개/월] <input type="number" id="demand" class="cap-in" min="0" step="100" value="${state.demand}"></label>
      <button type="button" class="btn ghost" id="reset">기본값으로</button>
    </div>
    <div class="scroll"><table><thead><tr><th>단계</th><th>사이클타임 [min/개·대]</th><th>설비 대수 [대]</th><th>가동률 [%]</th><th>재작업률 [%]</th></tr></thead><tbody>
    ${state.steps.map((s, i) => `<tr><td><strong>${esc(s.name)}</strong></td>
      <td><input type="number" class="cap-in" data-i="${i}" data-k="ctMin" min="0.0001" step="any" value="${+s.ctMin.toFixed(4)}" aria-label="${esc(s.name)} 사이클타임 [min/개·대]"></td>
      <td><input type="number" class="cap-in" data-i="${i}" data-k="machines" min="0" step="1" value="${s.machines}" aria-label="${esc(s.name)} 설비 대수 [대]"></td>
      <td><input type="number" class="cap-in" data-i="${i}" data-k="availability" min="1" max="100" step="0.5" value="${+(s.availability * 100).toFixed(2)}" aria-label="${esc(s.name)} 가동률 [%]"></td>
      <td><input type="number" class="cap-in" data-i="${i}" data-k="reworkRate" min="0" max="99" step="0.1" value="${+(s.reworkRate * 100).toFixed(2)}" aria-label="${esc(s.name)} 재작업률 [%]"></td></tr>`).join('')}
    </tbody></table></div>
    <span class="muted">가동률 = 실가동 시간 ÷ 계획 가동 시간 · 재작업률 = 재작업 수 ÷ 투입 수 · 입력을 바꾸면 바로 다시 계산합니다.</span>
  </section>
  ${mixSection()}
  ${planSection()}
  ${body}
  ${nextStep('line')}`;
  $main.querySelectorAll('input[data-k]').forEach((el) => el.addEventListener('change', () => {
    const s = state.steps[Number(el.dataset.i)];
    const v = Number(el.value);
    const k = el.dataset.k;
    if (k === 'ctMin') setCt(s, v);
    else s[k] = k === 'availability' || k === 'reworkRate' ? v / 100 : v;
    render();
  }));
  bindSim();
  $main.querySelector('#cellSel').addEventListener('change', (e) => { state.cellSel = e.target.value; state.invOpts = null; state.invOptsEdited = false; state.wfStep = ''; render(); });
  $main.querySelector('#hours').addEventListener('change', (e) => { state.hours = Number(e.target.value); render(); });
  $main.querySelector('#demand').addEventListener('change', (e) => { state.demand = Number(e.target.value); render(); });
  $main.querySelector('#reset').addEventListener('click', () => { for (const x of state.steps) delete state.dtApplied[x.name]; state.steps = defaultCellSteps(state.cellSel, state.selection); state.hours = HOURS; state.demand = curCell().demand; render(); });
  bindCapaSeg();
  $main.querySelector('#simIn')?.addEventListener('toggle', (e) => { state.simInOpen = e.target.open; });
}

// ---------- C-①+. 라인 동적 시뮬레이션 · 투자 비교 ----------
let worker = null;
let jobId = 0;
const pending = new Map();
// 시나리오 불러오기·전체 처음으로 뒤에는 그 전에 시작한 계산 결과를 버린다(끝나도 콜백이 새 입력값을 건드리지 않게).
let jobGen = 0;
function runJob(kind, args) {
  const g = jobGen;
  const never = () => new Promise(() => {}); // 버린 결과: then·catch 어느 쪽도 부르지 않음
  return runJobRaw(kind, args).then((r) => (g === jobGen ? r : never()), (e) => (g === jobGen ? Promise.reject(e) : never()));
}
function runJobRaw(kind, args) {
  if (!worker && typeof Worker !== 'undefined') {
    try {
      worker = new Worker(new URL('./simworker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => {
        const p = pending.get(e.data.id); if (!p) return;
        if (e.data.progress !== undefined) { jobProgress(e.data.id, e.data.progress, e.data.label); return; } // 진행률(결과 아님)
        pending.delete(e.data.id); jobEnd(e.data.id, e.data.ok);
        if (e.data.ok) p.resolve(e.data.result); else p.reject(new Error(e.data.error));
      };
      worker.onerror = (e) => { for (const id of pending.keys()) jobEnd(id, false); for (const p of pending.values()) p.reject(new Error(e.message || 'Worker 오류')); pending.clear(); worker = null; };
    } catch { worker = null; }
  }
  if (!worker) {
    // Worker를 못 쓰는 환경: 같은 계산을 화면 스레드에서 실행
    return Promise.all([import('./linesim.js'), import('./invest.js'), import('./layout.js'), import('./lossjobs.js'), import('./sensitivity.js')]).then(([L, I, Y, J, Z]) => ({ sens: Z.physSensitivity, line: L.simulateLine, sweep: L.bufferSweep, invest: I.evaluateOptions, swap: Y.simCompare, lossSample: J.lossSample, lossAnalyze: J.lossAnalyze, convertJob: J.convertJob, rawSample: J.rawSample, afterSample: J.afterSample })[kind](...args));
  }
  return new Promise((resolve, reject) => { const id = ++jobId; pending.set(id, { resolve, reject }); jobStart(id, kind); worker.postMessage({ id, kind, args }); });
}

// ---------- 계산 진행률(화면 아래 알림) ----------
// 0.4 s 넘게 걸리는 계산만 보여 준다(짧은 계산은 깜빡이지 않게). 진행률은 Worker가 단계·반복마다 보낸다.
const JOB_NAME = { line: '라인 시뮬레이션', sweep: '버퍼 1~50개 비교', invest: '투자안 평가', swap: '교체 전·후 시뮬레이션', lossSample: '예시 로그 만들기·손실 분석', lossAnalyze: '상태 로그 손실 분석', convertJob: '경광등 신호 변환', rawSample: '원본 예시 만들기', afterSample: '개선 후 예시 로그 분석', sens: '투자 결정 민감도(가동률·사이클타임)' };
const jobs = new Map(); // id → { kind, v, label, t0 }
const $prog = document.createElement('div');
$prog.className = 'progtoast no-print'; $prog.hidden = true;
$prog.innerHTML = '<div class="pt-h"><strong class="pt-name"></strong><span class="pt-pct"></span></div><div class="pt-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="계산 진행률"><i></i></div><div class="pt-s"></div>';
const $live = document.createElement('div'); $live.className = 'sr-only'; $live.setAttribute('role', 'status'); // 시작·끝만 읽어 준다(퍼센트마다 읽지 않게)
document.body.append($prog, $live);
let progTimer = null;
function jobStart(id, kind) {
  jobs.set(id, { kind, v: 0, label: '', t0: performance.now(), shown: false });
  if (!progTimer) progTimer = setInterval(drawProg, 250);
}
function jobProgress(id, v, label) { const j = jobs.get(id); if (j) { j.v = v; if (label) j.label = label; j.seen = performance.now(); } }
function jobEnd(id, ok) {
  const j = jobs.get(id); jobs.delete(id);
  if (j?.shown) $live.textContent = `${JOB_NAME[j.kind] || '계산'} ${ok ? '완료' : '실패'} · ${f1((performance.now() - j.t0) / 1000)} s`;
  drawProg();
}
function drawProg() {
  if (!jobs.size) { $prog.hidden = true; clearInterval(progTimer); progTimer = null; return; }
  const now = performance.now();
  const list = [...jobs.values()];
  const j = list.reduce((a, x) => ((x.seen || 0) > (a.seen || 0) ? x : a), list[0]); // 지금 Worker가 돌리는 것 = 최근에 진행률을 보낸 것
  const el = (now - j.t0) / 1000;
  if (el < 0.4 && !j.shown) return;
  if (!j.shown) { j.shown = true; $live.textContent = `${JOB_NAME[j.kind] || '계산'} 계산 중`; }
  const eta = etaS(j.v, el);
  const P = Math.round(j.v * 100);
  $prog.hidden = false;
  $prog.querySelector('.pt-name').textContent = `${JOB_NAME[j.kind] || '계산'} 계산 중`;
  $prog.querySelector('.pt-pct').textContent = `${P} %`;
  const bar = $prog.querySelector('.pt-bar'); bar.setAttribute('aria-valuenow', String(P)); bar.firstChild.style.width = `${P}%`;
  const wait = list.length - 1;
  $prog.querySelector('.pt-s').textContent = [j.label, `${f1(el)} s 지남`, eta !== null ? `약 ${Math.max(1, Math.round(eta))} s 남음` : '남은 시간 계산 중', wait ? `뒤에 ${wait}건 대기` : ''].filter(Boolean).join(' · ');
}
const simKey = () => JSON.stringify([calcSteps(), state.hours, state.sim.warmupHours, state.sim.reps, simModels()]); // 혼류를 바꾸면 결과도 다시
const SIM_COLS = [['cv', 'CT 변동계수 CV [-]', 0.05], ['mttrMin', 'MTTR [min]', 5], ['plannedH', '계획 정지 [h/월·대]', 1], ['plannedPerMonth', '계획 정지 횟수 [회/월]', 1], ['idealCtMin', '이상 CT [min/개·대]', 0.1], ['buffer', '앞 버퍼 [개]', 1], ['batch', '배치 크기 [개]', 1]];
const STACK = [['busy', '가공', '#1d4ed8'], ['down', '고장', '#c2410c'], ['blocked', '배출 대기(뒤 공정 꽉 참)', '#7c3aed'], ['starved', '자재 대기(앞 공정 지연)', '#cbd5e1']]; // 흰 글자 대비 4.5:1 이상

function lineChart(rows, demand) {
  const W = 640, H = 240, L = 64, R = 64, T = 28, B = 40;
  const xs = rows.map((_, i) => L + (i * (W - L - R)) / Math.max(1, rows.length - 1));
  const thMax = Math.max(demand, ...rows.map((r) => r.throughput.mean + r.throughput.half)) * 1.05;
  const thMin = Math.min(...rows.map((r) => r.throughput.mean - r.throughput.half)) * 0.95;
  const ltMax = Math.max(...rows.map((r) => r.avgLeadH)) * 1.15;
  const y1 = (v) => T + (1 - (v - thMin) / (thMax - thMin)) * (H - T - B);
  const y2 = (v) => T + (1 - v / ltMax) * (H - T - B);
  const path = (f) => rows.map((r, i) => `${i ? 'L' : 'M'}${xs[i].toFixed(1)},${f(r).toFixed(1)}`).join('');
  const dy = y1(demand);
  const ticks = Array.from({ length: 5 }, (_, k) => thMin + ((thMax - thMin) * k) / 4);
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W}px;height:auto" role="img" aria-label="버퍼 크기별 처리량과 리드타임">
    ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y1(v)}" y2="${y1(v)}" stroke="#e2e8f0"/><text x="${L - 8}" y="${y1(v) + 4}" text-anchor="end" font-size="11" fill="#1d4ed8">${int(v)}</text>`).join('')}
    ${[0.25, 0.5, 0.75, 1].map((f) => `<text x="${W - R + 8}" y="${y2(ltMax * f) + 4}" font-size="11" fill="#c2410c">${f1(ltMax * f)}</text>`).join('')}
    <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="#94a3b8"/>
    ${demand >= thMin && demand <= thMax ? `<line x1="${L}" x2="${W - R}" y1="${dy}" y2="${dy}" stroke="#16a34a" stroke-dasharray="5 4"/><text x="${W - R - 4}" y="${dy - 5}" text-anchor="end" font-size="11" fill="#16a34a">수요 ${int(demand)} 개/월</text>` : ''}
    ${rows.map((r, i) => `<line x1="${xs[i]}" x2="${xs[i]}" y1="${y1(r.throughput.mean - r.throughput.half)}" y2="${y1(r.throughput.mean + r.throughput.half)}" stroke="#1d4ed8" stroke-width="2"/>`).join('')}
    <path d="${path((r) => y1(r.throughput.mean))}" fill="none" stroke="#1d4ed8" stroke-width="2.5"/>
    <path d="${path((r) => y2(r.avgLeadH))}" fill="none" stroke="#c2410c" stroke-width="2" stroke-dasharray="6 3"/>
    ${rows.map((r, i) => `<circle cx="${xs[i]}" cy="${y1(r.throughput.mean)}" r="4" fill="#1d4ed8"/><circle cx="${xs[i]}" cy="${y2(r.avgLeadH)}" r="3" fill="#c2410c"/><text x="${xs[i]}" y="${H - B + 16}" text-anchor="middle" font-size="11" fill="#475569">${r.buffer}</text>`).join('')}
    <text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#475569">모든 단계 앞 버퍼 [개] (배치 단계는 배치 크기 이상)</text>

    <text x="4" y="12" font-size="11" fill="#1d4ed8">처리량 [개/월]</text>
    <text x="${W - 4}" y="12" text-anchor="end" font-size="11" fill="#c2410c">리드타임 [h]</text>
  </svg>`;
}

// ---------- 월별 수요 → 부족 달 → 발주 마감 ----------
const planOf = (cid) => state.cellPlan[cid] || defaultPlan(today(), state.cellDemand[cid]);
const planEdit = () => (state.cellPlan[state.cellSel] ||= JSON.parse(JSON.stringify(planOf(state.cellSel)))); // 고치는 순간 예시를 내 계획으로
function planSection() {
  const P = planOf(state.cellSel); const mx = state.cellMix[state.cellSel];
  const mixOn = mx.on && !validateMix(mx, state.steps.map((x) => x.name), state.hours, state.steps).length;
  const errs = validatePlan(P, mixOn ? mx : null);
  const baseErrs = state.steps.flatMap(validateStep);
  const head = `<div class="head"><h2>월별 수요 → 부족한 달 → 설비 발주 마감</h2><span class="muted">${state.cellPlan[state.cellSel] ? '내 계획' : '예시: 다음 달부터 6개월 · 지금 수요에서 매달 +5 %'} · 리드타임·설치 기간은 가정값(실제 견적·일정으로 바꾸세요) · 지금 설치 기준 정적 CAPA</span></div>`;
  const ctl = `<div class="head">
    <label class="f">시작 달 <input type="month" id="plStart" value="${esc(P.start)}"></label>
    <label class="f">기간 [개월] <select id="plLen">${[3, 6, 9, 12, 18, 24].map((n) => `<option ${P.months.length === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <label class="f">발주 → 입고 [주] <input type="number" class="cap-in" id="plLead" min="0" max="156" step="1" value="${P.leadWeeks}"></label>
    <label class="f">설치·검증 [주] <input type="number" class="cap-in" id="plInst" min="0" max="156" step="1" value="${P.installWeeks}"></label>
    <label class="f">매달 증가 [%] <input type="number" class="cap-in" id="plGrow" step="1" value="5"></label><button type="button" class="btn ghost" id="plFill">지금 수요에서 채우기</button>
  </div>`;
  const table = `<div class="scroll"><table><thead><tr><th>달</th><th>수요 [개/월]</th>${mixOn ? mx.models.map((m) => `<th>${esc(m.name)} 비율 [%]</th>`).join('') : ''}</tr></thead><tbody>
    ${P.months.map((mo, i) => `<tr><td>${esc(addMonths(P.start, i))}</td><td><input type="number" class="cap-in" data-pd="${i}" min="0" step="500" value="${mo.demand}" aria-label="${esc(addMonths(P.start, i))} 수요 [개/월]"></td>
      ${mixOn ? mx.models.map((m, k) => `<td><input type="number" class="cap-in" data-ps="${i}" data-pk="${k}" min="0" max="100" step="5" value="${mo.shares ? mo.shares[k] : ''}" placeholder="${m.share}" aria-label="${esc(addMonths(P.start, i))} ${esc(m.name)} 비율 [%]"></td>`).join('') : ''}</tr>`).join('')}
  </tbody></table></div>${mixOn ? '<p class="muted" style="margin:0">비율 칸을 비우면 위 제품 구성 비율을 씁니다.</p>' : ''}`;
  if (errs.length || baseErrs.length) return `<section class="card" aria-label="월별 수요 계획">${head}${ctl}${table}<ul class="errors" role="alert">${(errs.length ? errs : ['위 입력값 오류를 먼저 고쳐 주세요.']).map((e) => `<li>${esc(e)}</li>`).join('')}</ul></section>`;
  let T;
  try { T = planTimeline(state.steps, mixOn ? mx : null, state.hours, P, today()); } catch (e) { return `<section class="card" aria-label="월별 수요 계획">${head}${ctl}${table}<ul class="errors" role="alert"><li>${esc(e.message)}</li></ul></section>`; }
  const endYm = addMonths(P.start, P.months.length - 1);
  let verdict;
  if (T.first === null) verdict = `<div class="verdict ok" role="status"><strong>✓ ${esc(P.start)} ~ ${esc(endYm)} 동안 CAPA가 수요를 맞춥니다</strong> · 가장 빠듯한 달 ${esc(T.rows.reduce((a, r) => (r.capacity - r.demand < a.capacity - a.demand ? r : a)).ym)}</div>`;
  else {
    const r = T.rows[T.first];
    const need = T.peak.map((x) => `${esc(x.name)} +${int(x.extra)}대`).join(' · ');
    const nowShort = T.first === 0 && state.demand > lineCapacity(calcSteps(), state.hours, state.demand).capacity;
    verdict = `<div class="verdict warn" role="status"><strong>⚠ ${esc(r.ym)}부터 ${int(r.gap)} 개/월 부족</strong>${nowShort ? ' <span class="muted">(지금 수요도 이미 CAPA보다 큼)</span>' : ''}(병목 ${esc(r.bottleneck)}) → <strong>발주 마감 ${esc(T.deadline)}</strong> ${T.late ? `<strong class="bad">(이미 ${int(-T.daysLeft)}일 지남 · 일정 앞당기기나 다른 대책 필요)</strong>` : `(${int(T.daysLeft)}일 남음)`}<br>계획 기간 안 가장 모자란 달 기준 같은 설비 추가 시 필요: ${need || '–'} <span class="muted">· 교체 후보는 ①, 설비를 늘리지 않는 대책은 ②·④·⑤에서</span>
      <span class="no-print" style="margin-left:6px">${agendaBtn({ src: '② 월별 수요', title: `${curCell().name.split('·')[0].trim()} ${r.ym} CAPA 부족 대비 설비 발주(${T.peak.map((x) => x.name).join(', ')})`, detail: `${r.ym}부터 ${int(r.gap)} 개/월 부족 · 필요 ${T.peak.map((x) => `${x.name} +${x.extra}대`).join(', ')} · 리드타임 ${P.leadWeeks}주 + 설치 ${P.installWeeks}주`, type: 'part', due: T.deadline })}</span></div>`;
  }
  const warn = T.horizonShort ? `<p class="verdict warn" role="note">⚠ 계획 기간(오늘부터 ${esc(endYm)} 말)이 발주 → 입고 + 설치 ${T.weeks}주보다 짧습니다. 부족을 늦게 발견할 수 있으니 기간을 늘려 보세요.</p>` : '';
  const chart = planChart(T.rows, T.first === null ? {} : { today: T.today, deadline: T.deadline, shortDay: T.shortDay, leadWeeks: P.leadWeeks, installWeeks: P.installWeeks, endDay: `${addMonths(P.start, P.months.length)}-01` });
  return `<section class="card" aria-label="월별 수요 계획">${head}${ctl}${verdict}${warn}<div class="scroll">${chart}</div>${legend([['수요(맞춤)', '#cbd5e1'], ['수요(부족)', '#fca5a5'], ['라인 CAPA', '#1d4ed8'], ['발주 → 입고', '#93c5fd'], ['설치·검증', '#c4b5fd']])}
    <details class="more"><summary>달별 수요·비율 고치기</summary>${table}</details></section>`;
}

// ---------- 혼류(여러 모델) ----------
function mixTag() { const m = state.cellMix[state.cellSel]; return m?.on && !validateMix(m, state.steps.map((x) => x.name), state.hours, state.steps).length ? `<span class="muted">혼류 ${m.models.length}모델 · </span>` : ''; }
const MIX_COL = ['#1d4ed8', '#c2410c', '#15803d', '#7c3aed'];
// 혼류 시뮬레이션 결과(아래 '시뮬레이션 실행' 뒤): 모델별 완성·WIP·리드타임
function mixSimHtml(mx, D) {
  const sr = state.simRes && state.simRes.key === simKey() ? state.simRes.res : null;
  const sm = simModels();
  const how = sm ? `투입: ${sm.lot === 1 && !mx.changes ? '1개씩 고르게 섞음(전환 0회)' : `모델별 ${int(sm.lot)}개씩 묶어 차례로(시뮬레이션 월 약 ${int(sm.effChanges)}회 전환${sm.clipped || Math.abs(sm.effChanges - mx.changes) > Math.max(1, mx.changes * 0.1) ? ` · 입력 ${int(mx.changes)}회와 다름: 한 달 안에 비율이 다 나오도록 묶음을 줄임` : ''})`}` : '';
  if (!sr?.byModel) return `<h3 class="sub">혼류 시뮬레이션 · 모델별 WIP·리드타임</h3><p class="muted" style="margin:0">아래 '시뮬레이션 실행'을 누르면 모델마다 다른 CT로 부품을 흘려 모델별 완성 수·WIP·리드타임을 봅니다. ${esc(how)}</p>`;
  const B = sr.byModel.map((x, k) => ({ ...x, name: mx.models[k].name }));
  return `<h3 class="sub">혼류 시뮬레이션 · 모델별 완성 vs 수요 [개/월]</h3>
    <div class="scroll">${beforeAfter(B.map((x, k) => ({ label: x.name, a: D.models[k].demand, b: x.throughput.mean, hi: x.throughput.mean < D.models[k].demand })), { unit: '개/월', aText: '수요', bText: '시뮬레이션', labelW: 100, title: '혼류 시뮬레이션 모델별 완성 대 수요' })}</div>
    <h3 class="sub">모델별 평균 WIP [개]</h3>
    <div class="scroll">${hbars(B.map((x, k) => ({ label: x.name, segs: [{ v: x.avgWip, color: MIX_COL[k], name: 'WIP' }] })), { unit: '개', labelW: 100, title: '모델별 평균 WIP' })}</div>
    <h3 class="sub">모델별 리드타임 평균·P90 [min] (투입 → 완성)</h3>
    ${(() => { const ok = B.filter((x) => Number.isFinite(x.avgLeadH) && Number.isFinite(x.p90LeadH)); const none = B.filter((x) => !ok.includes(x)); // 완성이 없는 모델은 리드타임을 낼 수 없음
      return `${ok.length ? `<div class="scroll">${beforeAfter(ok.map((x) => ({ label: x.name, a: x.avgLeadH * 60, b: x.p90LeadH * 60 })), { unit: 'min', aText: '평균', bText: 'P90', labelW: 100, lowerIsBetter: true, title: '모델별 리드타임 평균과 P90 [min]' })}</div>` : ''}${none.length ? `<p class="muted" style="margin:0">${none.map((x) => esc(x.name)).join(' · ')}: 측정 시간 동안 완성 없음(비율 0 % 등) · 리드타임 계산 불가</p>` : ''}`; })()}
    <p class="muted" style="margin:0">${esc(how)} · 모델 전환 정지는 계획 정지로 들어감 · 같은 난수열(공통 난수) · 반복 ${int(state.sim.reps)}회 평균 · WIP 합 ${f1(B.reduce((a, x) => a + x.avgWip, 0))} 개 = 전체 평균 WIP ${f1(sr.avgWip)} 개</p>`;
}
function mixSection() {
  const mx = state.cellMix[state.cellSel];
  const base = state.steps; const names = base.map((x) => x.name);
  const errs = validateMix(mx, names, state.hours, base);
  const baseErrs = [...base.flatMap(validateStep), ...(state.hours > 0 ? [] : ['월 가동 시간 오류']), ...(state.demand >= 0 ? [] : ['월 수요 오류'])];
  const head = `<div class="head"><h2>제품 구성(혼류) · 여러 모델을 섞어 만들면</h2><span class="muted">모델별 CT 배수(기준 = 위 입력 1.0) · 월 수요 비율 · 모델 전환 정지를 넣으면 ①~⑥ 모든 계산이 '등가 단일 제품'으로 바뀜</span>
    <div class="controls"><label class="f"><input type="checkbox" id="mixOn" ${mx.on ? 'checked' : ''}> 혼류 계산</label><button type="button" class="btn ghost" id="mixSample">예시 3모델 채우기</button></div></div>`;
  if (!mx.on) return `<section class="card" aria-label="제품 구성 혼류">${head}<p class="muted" style="margin:0">지금은 단일 제품으로 계산합니다. '예시 3모델 채우기'로 모델 구성에 따라 병목이 어떻게 바뀌는지 볼 수 있습니다.</p></section>`;
  const inputs = `<div class="scroll"><table><thead><tr><th>모델</th><th>수요 비율 [%]</th>${names.map((n) => `<th>${esc(n)} CT 배수</th>`).join('')}<th><span class="sr-only">삭제</span></th></tr></thead><tbody>
    ${mx.models.map((m, i) => `<tr><td><span class="dot" style="background:${MIX_COL[i]}"></span><input type="text" class="cap-in" data-mn="${i}" maxlength="30" value="${esc(m.name)}" aria-label="모델 ${i + 1} 이름"></td>
      <td><input type="number" class="cap-in" data-ms="${i}" min="0" max="100" step="5" value="${m.share}" aria-label="${esc(m.name)} 수요 비율 [%]"></td>
      ${names.map((n, j) => `<td><input type="number" class="cap-in" data-mf="${i}" data-sj="${j}" min="0.1" max="10" step="0.05" value="${factorOf(m, n)}" aria-label="${esc(m.name)} ${esc(n)} CT 배수"></td>`).join('')}
      <td>${mx.models.length > 1 ? `<button type="button" class="btn ghost" data-mdel="${i}" aria-label="${esc(m.name)} 삭제">삭제</button>` : ''}</td></tr>`).join('')}
    <tr><td><strong>모델 전환</strong></td><td><label class="f">횟수 [회/월] <input type="number" class="cap-in" id="mixChg" min="0" max="1000" step="1" value="${mx.changes}"></label></td>
      ${names.map((n, j) => `<td><label class="f">전환 시간 [min/회] <input type="number" class="cap-in" data-mset="${j}" min="0" max="1440" step="5" value="${mx.setupMin?.[n] ?? 0}" aria-label="${esc(n)} 전환 시간 [min/회]"></label></td>`).join('')}<td></td></tr>
    </tbody></table></div>
    <div class="head"><button type="button" class="btn ghost" id="mixAdd" ${mx.models.length >= MIX_MAX_MODELS ? 'disabled' : ''}>모델 추가</button><span class="muted">등가 CT = 기준 CT × Σ 비율 × 배수 · 전환 정지[h/월·대] = 전환 시간 × 횟수 ÷ 60(계획 정지로 더함 · 설비마다 전환한다고 봄) · 가동률에 이미 모델 교체 시간이 들어 있으면 전환 시간을 0으로</span></div>`;
  if (errs.length) return `<section class="card" aria-label="제품 구성 혼류">${head}${inputs}<ul class="errors" role="alert">${errs.map((e) => `<li>${esc(e)}</li>`).join('')}<li>입력이 맞을 때까지 혼류를 반영하지 않고 단일 제품으로 계산합니다.</li></ul></section>`;
  if (baseErrs.length) return `<section class="card" aria-label="제품 구성 혼류">${head}${inputs}<p class="muted" role="status">위 입력값 오류를 먼저 고치면 혼류 결과를 보여 줍니다.</p></section>`;
  const D = mixDetail(base, mx, state.hours, state.demand);
  const single = lineCapacity(base, state.hours, state.demand);
  const v = state.mixView === 'all' || !mx.models[state.mixView] ? 'all' : Number(state.mixView);
  const tabs = `<div class="seg" role="group" aria-label="혼류 보기">${['all', ...mx.models.map((_, i) => i)].map((k) => `<button type="button" class="${k === v ? 'on' : ''}" data-mixv="${k}" aria-pressed="${k === v}">${k === 'all' ? '종합' : esc(mx.models[k].name)}</button>`).join('')}</div>`;
  let view;
  if (v === 'all') {
    view = `<div class="kpis">${kpi('혼류 CAPA [개/월]', int(D.capacity), `단일 제품(배수 1.0) ${int(single.capacity)} 개/월 대비 ${D.capacity >= single.capacity ? '+' : '−'}${int(Math.abs(D.capacity - single.capacity))}`, D.capacity < state.demand)}
      ${kpi('혼류 병목', esc(D.bottleneck), D.bottleneck !== single.bottleneck ? `<strong class="bad">단일 제품일 때는 ${esc(single.bottleneck)}</strong>` : '단일 제품과 같음', D.bottleneck !== single.bottleneck)}
      ${kpi('수요 대비 [개/월]', `${D.capacity >= state.demand ? '+' : '−'}${int(Math.abs(D.capacity - state.demand))}`, `수요 ${int(state.demand)} 개/월`, D.capacity < state.demand)}</div>
      ${D.bnChange ? `<p class="verdict warn" role="status"><strong>⚠ 모델 구성에 따라 병목이 바뀝니다</strong> · ${D.models.filter((m) => m.share > 0).map((m) => `${esc(m.name)}만 만들면 ${esc(m.soloBottleneck)}`).join(' · ')} → 지금 구성에서는 ${esc(D.bottleneck)}. 설비 투자 전에 앞으로의 구성 비율부터 확인하세요.</p>` : ''}
      <h3 class="sub">모델별 수요 vs 혼류 생산 [개/월]</h3>
      <div class="scroll">${beforeAfter(D.models.map((m) => ({ label: m.name, a: m.demand, b: m.output, hi: m.output < m.demand })), { unit: '개/월', aText: '수요', bText: '생산', labelW: 100, title: '모델별 수요 대 혼류 생산' })}</div>
      <h3 class="sub">단계별 실효 시간 중 모델 몫 [s/개] · 가장 긴 단계 = 혼류 병목 · Takt보다 길면 수요 미달</h3>
      <div class="scroll">${hbars(D.load.map((r) => ({ label: `${r.name}${r.name === D.bottleneck ? ' · 병목' : ''}`, segs: r.parts.map((x, i) => ({ v: x.v, color: MIX_COL[i], name: x.name })) })), { unit: 's/개', labelW: 170, refLine: D.taktS ? { v: D.taktS, label: `Takt ${f1(D.taktS)} s/개` } : null, title: `단계별 실효 시간 중 모델 몫과 Takt ${D.taktS ? f1(D.taktS) : ''} s/개, 병목 ${D.bottleneck}` })}</div>
      ${legend(mx.models.map((m, i) => [m.name, MIX_COL[i]]))}
      <p class="muted" style="margin:0">실효 시간 = CT × (1 + 재작업률) ÷ (가동률 × 설비 대수) · 가동률은 모델 전환 정지를 뺀 값</p>
      ${mixSimHtml(mx, D)}`;
  } else {
    const m = D.models[v];
    const pts = shareSweep(base, mx, state.hours, state.demand, v, 21);
    const best = pts.reduce((a, p) => (p.capacity > a.capacity ? p : a), pts[0]);
    view = `<div class="kpis">${kpi(`${esc(m.name)}만 만들면 CAPA [개/월]`, int(m.soloCapacity), `병목 ${esc(m.soloBottleneck)}`, m.soloCapacity < state.demand)}
      ${kpi('혼류 중 생산 [개/월]', int(m.output), `수요 ${int(m.demand)} 개/월(${f1(m.share)} %)`, m.output < m.demand)}
      ${kpi('CAPA가 가장 큰 비율', `${f1(best.x)} %`, `${int(best.capacity)} 개/월 · 병목 ${esc(best.bottleneck)}`)}</div>
      <h3 class="sub">${esc(m.name)} 비율을 바꾸면 라인 CAPA와 병목이 어떻게 바뀌나</h3>
      <div class="scroll">${mixSweep(pts, { current: m.share, demand: state.demand, model: m.name })}</div>
      <p class="muted" style="margin:0">색이 바뀌는 지점 = 병목 단계가 바뀌는 구성 · 영업·생산관리와 앞으로의 구성 비율을 맞출 때 씁니다.</p>`;
  }
  return `<section class="card" aria-label="제품 구성 혼류">${head}${inputs}${tabs}${view}</section>`;
}

function simSection(staticRes) {
  const steps = calcSteps();
  const simErrs = validateSim(steps, { hours: state.hours, warmupHours: state.sim.warmupHours, reps: state.sim.reps });
  const key = simKey();
  const sr = state.simRes && state.simRes.key === key ? state.simRes.res : null;
  const stale = state.simRes && !sr;
  const busy = state.simBusy;
  const names = steps.map((s) => s.name);
  const inputs = `<div class="scroll"><table class="simtbl"><thead><tr><th>단계</th>${SIM_COLS.map(([, l]) => `<th>${l}</th>`).join('')}<th>MTBF [min] · 고장 몫 가동률에서 계산</th></tr></thead><tbody>
    ${state.steps.map((s, i) => `<tr><td><strong>${esc(s.name)}</strong></td>${SIM_COLS.map(([k, l, st]) /* 입력 칸은 화면 입력 단계(혼류 반영 전) 값 */ => (k === 'buffer' && i === 0 ? '<td class="muted">자재 무한 공급</td>' : `<td><input type="number" class="cap-in" data-si="${i}" data-sk="${k}" step="${st}" value="${s[k]}" aria-label="${esc(s.name)} ${l}"></td>`)).join('')}<td>${(() => { const au = (s.plannedH || 0) < state.hours ? Math.min(1, s.availability / (1 - (s.plannedH || 0) / state.hours)) : 1; return au >= 1 ? '고장 없음' : int((s.mttrMin * au) / (1 - au)); })()}</td></tr>`).join('')}
    </tbody></table></div>`;
  let out = '';
  if (sr) {
    const short = state.demand - sr.throughput.mean;
    const blockedMost = [...sr.steps].sort((a, b) => b.blocked - a.blocked)[0];
    const bi = names.indexOf(blockedMost.name);
    out = `
    <section class="kpis" aria-label="시뮬레이션 지표">
      ${kpi('정적 CAPA [개/월]', int(sr.staticCapacity), `병목 ${esc(sr.staticBottleneck)} · 수요 ${int(state.demand)}`)}
      ${kpi('시뮬레이션 처리량 [개/월]', `${int(sr.throughput.mean)} ± ${int(sr.throughput.half)}`, `정적 대비 ${sr.gapPct === null ? '계산 불가(정적 CAPA 0)' : `${sr.gapPct.toFixed(1)}%`} · 95% 신뢰구간 · ${state.sim.reps}회`, sr.throughput.mean < state.demand)}
      ${kpi('수요 대비 [개/월]', short > 0 ? `−${int(short)}` : `+${int(-short)}`, short > 0 ? '부족' : '여유', short > 0)}
      ${kpi('평균 WIP [개]', f1(sr.avgWip), `리드타임 평균 ${f1(sr.avgLeadH)} h · P90 ${f1(sr.p90LeadH)} h`)}
    </section>
    ${waterfallSection(sr)}
    <section class="card" aria-label="단계별 시간 구성">
      <div class="head"><h2>단계별 시간 구성 · 설비 시간 대비 [%]</h2><span class="muted">동적 병목 = 자재 대기도 배출 대기도 없는 시간(가공 + 고장)이 가장 큰 단계 · 첫 단계는 자재 무한 공급이라 자재 대기 없음</span></div>
      <div class="legend">${STACK.map(([, l, c]) => `<span><span class="swatch" style="background:${c};box-shadow:none"></span> ${l}</span>`).join('')}</div>
      <div class="scroll"><table><thead><tr><th>단계</th><th style="min-width:320px">가공 · 고장 · 배출 대기 · 자재 대기 [%]</th><th>평균 대기 [개]</th><th>최대 대기 [개] / 버퍼 [개]</th><th>판정</th></tr></thead><tbody>
      ${sr.steps.map((st, i) => `<tr class="${st.name === sr.bottleneck ? 'warn' : ''}"><td><strong>${esc(st.name)}</strong></td>
        <td><div class="stack">${STACK.map(([k, l, c]) => `<span style="width:${(st[k] * 100).toFixed(2)}%;background:${c}" title="${l} ${pct(st[k])}">${st[k] >= 0.09 ? Math.round(st[k] * 100) : ''}</span>`).join('')}</div></td>
        <td>${f1(st.avgQueue)}</td><td>${i === 0 ? '–' : `${int(st.maxQueue)} / ${int(steps[i].buffer)}`}</td>
        <td>${[st.name === sr.bottleneck ? '<span class="bad">동적 병목</span>' : '', st.name === sr.staticBottleneck ? '<span class="muted">정적 병목</span>' : ''].filter(Boolean).join(' · ') || ''}</td></tr>`).join('')}
      </tbody></table></div>
      <div style="font-size:13px;line-height:1.7">
        정적 계산은 ${sr.staticCapacity >= state.demand ? `<strong>수요 충족</strong>(${int(sr.staticCapacity)} ≥ ${int(state.demand)} 개/월)` : `수요 부족(${int(sr.staticCapacity)} 개/월)`}이지만, 산포·고장·버퍼를 넣은 시뮬레이션은 <strong>${int(sr.throughput.mean)} ± ${int(sr.throughput.half)} 개/월</strong>${short > 0 ? `로 <strong class="bad">${int(short)} 개/월 부족</strong>` : '로 수요를 맞춥니다'}.
        ${blockedMost.blocked > 0.05 && bi < names.length - 1 ? `배출 대기가 가장 긴 단계는 <strong>${esc(blockedMost.name)}</strong>(배출 대기 ${pct(blockedMost.blocked)})로, 뒤 단계 <strong>${esc(names[bi + 1])}</strong> 앞 버퍼(${int(steps[bi + 1].buffer)}개)가 ${steps[bi].batch > 1 ? `배치 ${int(steps[bi].batch)}개를 한 번에 받기에 작을 수 있습니다` : '작을 수 있습니다'}.` : ''}
        <span class="muted">Little 법칙 확인: 처리율 ${f1(sr.perHour)} 개/h × 리드타임 ${f1(sr.avgLeadH)} h = ${f1(sr.perHour * sr.avgLeadH)} 개 ≈ 평균 WIP ${f1(sr.avgWip)} 개</span>
      </div>
    </section>
    <section class="card" aria-label="버퍼 크기 영향">
      <div class="head"><h2>버퍼 크기 영향 · 처리량 vs 리드타임</h2><span class="muted">버퍼를 키우면 배출 대기가 줄어 처리량은 늘지만, 재공(WIP)과 리드타임도 늘어남</span>
        <div class="controls"><button type="button" class="btn ghost" id="runSweep" ${busy ? 'disabled' : ''}>${busy === 'sweep' ? '계산 중…' : '버퍼 1~50개 비교 실행'}</button></div></div>
      ${state.sweepRes && state.sweepRes.key === key ? `${lineChart(state.sweepRes.rows, state.demand)}
        <div class="scroll"><table><thead><tr><th>앞 버퍼 [개]</th><th>처리량 [개/월]</th><th>평균 WIP [개]</th><th>평균 리드타임 [h]</th><th>동적 병목</th></tr></thead><tbody>${state.sweepRes.rows.map((r) => `<tr><td>${r.buffer}</td><td>${int(r.throughput.mean)} ± ${int(r.throughput.half)}</td><td>${f1(r.avgWip)}</td><td>${f1(r.avgLeadH)}</td><td>${esc(r.bottleneck)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted" style="margin:0">실행하면 버퍼 1·2·5·10·20·50개에서 각각 반복 3회 시뮬레이션합니다(약 3~5초).</p>'}
    </section>
    ${investSection(sr, names)}`;
  }
  return `
  <section class="card" aria-label="동적 시뮬레이션 입력">
    <div class="head"><h2>동적 시뮬레이션 · 정적 CAPA가 놓치는 것</h2><span class="muted">위 입력(설비 대수·사이클타임·가동률·재작업률)에 아래 4가지를 더해 이산사건 시뮬레이션 · 합성 가정값</span></div>
    <details class="more" id="simIn" ${state.simInOpen ? 'open' : ''}><summary>시뮬레이션 입력 펼치기 · 변동·고장·계획 정지·버퍼·배치 (기본값 그대로 실행해도 됩니다)</summary>
    <p class="muted" style="margin:0;line-height:1.6">가동률(위 입력) = 계획 정지(PM·교체, 정해진 간격으로 설비끼리 엇갈려 멈춤) + 계획 외 정지(고장) · ① 솔더 인쇄의 계획 정지는 '비가동 분석' 예시(인쇄기 작업 지침)에서 연결 · 이상 CT = 설계상 가능한 사이클타임(성능 손실 계산용, 기본 = 사이클타임) · 사이클타임은 감마 분포(평균 = 사이클타임 × 배치 크기, 변동계수 CV) · 고장은 MTBF·MTTR 지수 분포(MTBF = MTTR × 가동률 ÷ (1 − 가동률)) · 다음 단계 버퍼가 차면 부품을 든 채 배출 대기 · 배치 크기만큼 모여야 가공 · 재작업은 같은 단계에서 한 번 더 · 측정 시간 = 월 가동 시간 ${int(state.hours)} h</p>
    ${inputs}</details>
    <div class="head">
      <label class="f">예열 [h] <input type="number" class="cap-in" id="simWarm" min="0" step="12" value="${state.sim.warmupHours}"></label>
      <label class="f">반복 [회] <input type="number" class="cap-in" id="simReps" min="2" max="30" step="1" value="${state.sim.reps}"></label>
      <button type="button" class="btn" id="runSim" ${simErrs.length || busy ? 'disabled' : ''}>${busy === 'line' ? '계산 중…' : '시뮬레이션 실행'}</button>
      ${stale ? '<span class="bad">입력이 바뀌었습니다. 다시 실행하세요.</span>' : ''}
      ${state.simErr ? `<span class="bad">${esc(state.simErr)}</span>` : ''}
    </div>
    ${simErrs.length ? `<ul class="errors" role="alert">${simErrs.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
  </section>
  ${out}`;
}

function investSection(sr, names) {
  if (!state.invOpts) { state.invOpts = defaultOptions(calcSteps(), sr); state.invOptsEdited = false; } // 추천안(시뮬레이션마다 다시 만듦)
  const opts = state.invOpts;
  const errs = opts.flatMap((o) => validateOption(o, names));
  if (!(state.cellMargin[state.cellSel] > 0)) errs.push('개당 공헌이익[원/개]은 0보다 커야 합니다.');
  const key = JSON.stringify([simKey(), state.demand, state.cellMargin[state.cellSel], opts]);
  const ir = state.invRes && state.invRes.key === key ? state.invRes.res : null;
  const busy = state.simBusy;
  const payback = (m) => (Number.isFinite(m) ? (m < 1 ? `${f1(m * 30)} 일` : `${f1(m)} 개월`) : '회수 불가');
  return `
  <section class="card" aria-label="개선안 투자 비교">
    <div class="head"><h2>개선안 투자 비교 · 정적 vs 시뮬레이션</h2><span class="muted">같은 난수열(공통 난수)로 기준안과 비교 · 판매 가능 증가 = 수요 한도 안의 증가 · 투자비·공헌이익은 가정값</span>
      <div class="controls"><button type="button" class="btn ghost" id="invAdd">개선안 추가</button><button type="button" class="btn ghost" id="invReset">추천안으로 다시 채우기</button></div></div>
    <div class="scroll"><table><thead><tr><th>종류</th><th>단계</th><th>값</th><th>투자비 [백만원]</th><th><span class="sr-only">삭제</span></th></tr></thead><tbody>
    ${opts.map((o, k) => `<tr><td><select data-ok="${k}" data-of="type" aria-label="개선안 ${k + 1} 종류">${Object.entries(OPTION_TYPES).map(([t, v]) => `<option value="${t}" ${o.type === t ? 'selected' : ''}>${v.label}</option>`).join('')}</select></td>
      <td><select data-ok="${k}" data-of="step" aria-label="개선안 ${k + 1} 단계">${names.map((n) => `<option ${o.step === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></td>
      <td><input type="number" class="cap-in" data-ok="${k}" data-of="amount" aria-label="개선안 ${k + 1} 값 [${OPTION_TYPES[o.type].unit}]" step="${o.type === 'machine' || o.type === 'buffer' ? 1 : 5}" value="${o.amount}"> <span class="muted">${OPTION_TYPES[o.type].unit}</span></td>
      <td><input type="number" class="cap-in" data-ok="${k}" data-of="costM" aria-label="개선안 ${k + 1} 투자비 [백만원]" step="5" value="${o.costM}"></td>
      <td><button type="button" class="btn ghost" data-odel="${k}" aria-label="개선안 ${k + 1} 삭제">삭제</button></td></tr>`).join('')}
    </tbody></table></div>
    <div class="head">
      <label class="f">개당 공헌이익 [원/개] <input type="number" class="cap-in" id="margin" min="1" step="1000" value="${state.cellMargin[state.cellSel]}"></label>
      <button type="button" class="btn" id="runInv" ${errs.length || busy || !opts.length ? 'disabled' : ''}>${busy === 'invest' ? '계산 중…' : '투자안 평가 실행'}</button>
      <span class="muted">개선안 ${opts.length}개 × 반복 ${state.sim.reps}회 시뮬레이션</span>
    </div>
    ${errs.length ? `<ul class="errors" role="alert">${errs.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    ${ir ? `<div class="scroll"><table><thead><tr><th>순위</th><th>개선안</th><th>투자비 [백만원]</th><th>정적 증가 [개/월]</th><th>시뮬레이션 증가 [개/월]</th><th>판매 가능 증가 [개/월]</th><th>월 이익 증가 [백만원/월]</th><th>회수 기간</th><th>개선 후 병목</th><th>해석</th></tr></thead><tbody>
      ${ir.rows.map((r, k) => `<tr class="${r.note.startsWith('정적 계산이') ? 'warn' : ''}"><td>${k + 1}</td><td><strong>${esc(r.label)}</strong></td><td>${int(r.option.costM)}</td><td>${r.staticDelta >= 0 ? '+' : ''}${int(r.staticDelta)}</td>
        <td>${r.simDelta.mean >= 0 ? '+' : ''}${int(r.simDelta.mean)} ± ${int(r.simDelta.half)}</td><td>${int(r.sellGain)}</td><td>${f1(r.gainWon / 1e6)}</td><td>${payback(r.paybackMonths)}</td><td>${esc(r.newBottleneck)}</td><td class="${r.note.startsWith('정적 계산에는') ? 'ok' : r.note ? 'bad' : ''}">${esc(r.note)}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="muted" style="margin:0">기준 처리량 ${int(ir.base.throughput.mean)} 개/월 · 정적 CAPA ${int(ir.baseStatic)} 개/월 · 회수 기간[월] = 투자비 ÷ 월 이익 증가 · '정적 계산이 효과를 과대평가' = 시뮬레이션 증가가 정적 증가의 절반 미만이거나 유의하지 않음</p>` : ''}
  </section>
  ${ir ? sensSection(ir) : ''}`;
}

// ---------- 투자 결정 민감도: 가정이 틀려도 1순위가 그대로인가 ----------
const sgnPct = (v) => `${v > 0 ? '+' : '−'}${Math.abs(v)} %`;
const PHYS = { availPp: 0.02, ctPct: 0.05 }; // 물리 가정 변화 폭(가동률 %p, CT %)
const paybackTxt = (m) => (Number.isFinite(m) ? (m < 1 ? `${f1(m * 30)} 일` : `${f1(m)} 개월`) : '회수 불가');
function sensNow(ir) {
  const d = state.sim.sensPct / 100;
  const econ = econSensitivity(ir, { demand: state.demand, marginWon: state.cellMargin[state.cellSel] }, d);
  if (!econ) return null; // 투자안이 없으면 민감도도 없음
  const key = JSON.stringify([simKey(), state.demand, state.cellMargin[state.cellSel], state.invOpts]);
  const phys = state.sensRes && state.sensRes.key === key ? state.sensRes.res : null;
  const top3 = ir.rows.slice(0, 3);
  // 물리 가정: 상위 3안 중 지금 1순위(0번)가 그대로인지, 그 안의 회수 기간
  const physRows = phys ? ['가동률', '사이클타임'].map((name) => {
    const cs = phys.filter((c) => c.name === name);
    const e = (side) => { const c = cs.find((x) => x.side === side); const me = c.rows.find((x) => x.idx === 0); return { v: me.paybackMonths, text: c.text, keep: !c.noGain && c.topIdx === 0, to: c.noGain ? '투자 불필요' : top3[c.topIdx]?.label, noGain: c.noGain, clipped: c.clipped }; };
    return { label: `${name} ${name === '가동률' ? `±${PHYS.availPp * 100} %p` : `±${PHYS.ctPct * 100} %`}`, lo: e('lo'), hi: e('hi'), phys: true };
  }) : [];
  const econRows = econ.params.map((p) => ({ label: `${p.name} ±${state.sim.sensPct} %`, lo: { v: p.lo.payback, text: `−${state.sim.sensPct} %`, keep: p.lo.keep, noGain: p.lo.noGain, to: p.lo.noGain ? '투자 불필요' : p.lo.top.label }, hi: { v: p.hi.payback, text: `+${state.sim.sensPct} %`, keep: p.hi.keep, noGain: p.hi.noGain, to: p.hi.noGain ? '투자 불필요' : p.hi.top.label }, p }));
  const rows = [...econRows, ...physRows].sort((a, b) => { const sw = (r) => (Number.isFinite(r.lo.v) && Number.isFinite(r.hi.v) ? Math.abs(r.hi.v - r.lo.v) : Infinity); return sw(b) - sw(a); });
  const flipRows = rows.filter((r) => !r.lo.keep || !r.hi.keep);
  return { econ, phys, rows, flipRows, key, top3, keep: !flipRows.length };
}
function sensSection(ir) {
  const S = sensNow(ir);
  if (!S) return '';
  const busy = state.simBusy === 'sens';
  const flipText = (p) => (p.scaleAll ? '모든 안에 똑같이 곱해져 순위는 안 바뀜' : p.flip?.noGain ? `<strong class="bad">${sgnPct(p.flip.pct)}</strong>부터 어떤 안도 더 팔 수 없음(수요 ≤ 지금 처리량) → 투자 불필요` : p.flip ? `<strong class="bad">${sgnPct(p.flip.pct)}</strong>부터 '${esc(p.flip.to)}'가 1순위` : '±50 % 안에서는 안 바뀜');
  return `
  <section class="card" aria-label="투자 결정 민감도">
    <div class="head"><h2>투자 결정 민감도 · 가정이 틀려도 1순위가 그대로인가</h2><span class="muted">지표 = 지금 1순위 '${esc(S.econ.top.label)}'의 회수 기간 · 순위 기준은 위 표와 같음(회수 기간 짧은 순)</span></div>
    <div class="verdict ${S.keep ? 'ok' : 'warn'}" role="status"><strong>${S.keep ? '✓ 1순위 유지' : '⚠ 1순위가 바뀔 수 있음'}</strong> · ${S.keep ? `아래 가정이 모두 ±${state.sim.sensPct} %${S.phys ? `, 가동률 ±${PHYS.availPp * 100} %p, 사이클타임 ±${PHYS.ctPct * 100} %` : ''} 틀려도 '${esc(S.econ.top.label)}'가 1순위입니다.${S.phys ? '' : ' 가동률·사이클타임은 아래 단추로 확인하세요.'}` : `${S.flipRows.map((r) => { const nm = esc(r.label.replace(/ ±.*$/, '')); const first = r.p?.flip ? ` (처음 바뀌는 지점 ${sgnPct(r.p.flip.pct)})` : ''; return [r.lo, r.hi].filter((x) => !x.keep).map((e) => (e.noGain ? `${nm} ${esc(e.text)}에서는 어떤 안도 더 팔 수 없어 투자 불필요` : `${nm} ${esc(e.text)}에서 '${esc(e.to)}'가 1순위`)).join(' · ') + first; }).join(' · ')}. 이 가정부터 현장 값으로 확인하세요.`}</div>
    <div class="head">
      <label class="f">경제 가정 변화 폭 <select id="sensPct">${[10, 20, 30].map((v) => `<option value="${v}" ${state.sim.sensPct === v ? 'selected' : ''}>±${v} %</option>`).join('')}</select></label>
      <button type="button" class="btn ghost" id="runSens" ${busy || state.simBusy ? 'disabled' : ''}>${busy ? '계산 중…' : S.phys ? '가동률·사이클타임 다시 확인' : `가동률·사이클타임까지 확인 (상위 ${S.top3.length}안 · 시뮬레이션 ${4 * (S.top3.length + 1)}회)`}</button>
      <span class="muted">수요·공헌이익·투자비는 이미 돌린 시뮬레이션 결과로 바로 계산 · 가동률·사이클타임은 처리량이 바뀌어 같은 난수열로 다시 시뮬레이션</span>
    </div>
    <div class="scroll">${tornado(S.rows, S.econ.top.payback, { unit: '개월', title: `투자 결정 민감도 토네이도: 1순위 ${S.econ.top.label}의 회수 기간이 가정마다 바뀌는 폭. ${S.keep ? '모든 가정에서 1순위 유지' : '일부 가정에서 1순위가 바뀜'}` })}</div>
    ${legend([['짧아짐(좋아짐)', '#86efac'], ['길어짐(나빠짐)', '#fdba74'], ['빨강 점 = 이 끝에서 1순위가 바뀜', '#dc2626']])}
    <ul class="flipl">${S.econ.params.map((p) => `<li><strong>${esc(p.name)}</strong>${p.base !== null ? ` <span class="muted">(지금 ${int(p.base)} ${esc(p.unit)})</span>` : ''}: ${flipText(p)}</li>`).join('')}
      ${S.phys ? S.rows.filter((r) => r.phys).map((r) => `<li><strong>${esc(r.label)}</strong>: ${[r.lo, r.hi].map((e) => `${esc(e.text)} → ${e.keep ? '유지' : e.noGain ? '<strong class="bad">투자 불필요(어떤 안도 더 팔 수 없음)</strong>' : `<strong class="bad">'${esc(e.to)}'</strong>`}${e.clipped ? ' <span class="muted">(일부 단계는 계획 정지 몫 한도에서 자름)</span>' : ''}`).join(' · ')}</li>`).join('') : ''}</ul>
  </section>`;
}

function bindSim() {
  const go = (kind, args, done) => {
    state.simBusy = kind;
    state.simErr = '';
    render();
    runJob(kind, args).then((r) => { state.simBusy = ''; done(r); render(); }).catch((err) => { state.simBusy = ''; state.simErr = err.message; render(); });
  };
  $main.querySelector('#plStart')?.addEventListener('change', (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { planEdit().start = e.target.value; render(); } });
  $main.querySelector('#plLen')?.addEventListener('change', (e) => { const P = planEdit(); const n = Number(e.target.value); const last = P.months[P.months.length - 1]; while (P.months.length < n) P.months.push({ demand: last.demand, shares: last.shares ? [...last.shares] : null }); P.months.length = n; render(); });
  $main.querySelector('#plLead')?.addEventListener('change', (e) => { planEdit().leadWeeks = Number(e.target.value); render(); });
  $main.querySelector('#plInst')?.addEventListener('change', (e) => { planEdit().installWeeks = Number(e.target.value); render(); });
  $main.querySelector('#plFill')?.addEventListener('click', () => { const g = Number($main.querySelector('#plGrow').value) || 0; const P = planEdit(); P.months.forEach((m, i) => { m.demand = Math.max(0, Math.round(state.demand * (1 + (g / 100) * (i + 1)))); }); render(); });
  $main.querySelectorAll('[data-pd]').forEach((el) => el.addEventListener('change', () => { planEdit().months[Number(el.dataset.pd)].demand = Number(el.value); render(); }));
  $main.querySelectorAll('[data-ps]').forEach((el) => el.addEventListener('change', () => {
    const mo = planEdit().months[Number(el.dataset.ps)]; const mx = state.cellMix[state.cellSel];
    if (el.value === '' && mo.shares) { mo.shares = null; render(); return; } // 비우면 기본 비율
    mo.shares ||= mx.models.map((m) => m.share); mo.shares[Number(el.dataset.pk)] = Number(el.value); render();
  }));
  const MX = () => state.cellMix[state.cellSel];
  const nm = () => state.steps.map((x) => x.name);
  $main.querySelector('#mixOn')?.addEventListener('change', (e) => { MX().on = e.target.checked; render(); });
  $main.querySelector('#mixSample')?.addEventListener('click', () => { state.cellMix[state.cellSel] = sampleMix(nm()); state.mixView = 'all'; render(); });
  $main.querySelector('#mixAdd')?.addEventListener('click', () => { const m = MX(); if (m.models.length >= MIX_MAX_MODELS) return; let k = m.models.length; while (m.models.some((x) => x.name === `모델 ${String.fromCharCode(65 + k)}`)) k++; m.models.push({ name: `모델 ${String.fromCharCode(65 + k)}`, share: 0, f: {} }); render(); });
  $main.querySelectorAll('[data-mdel]').forEach((b) => b.addEventListener('click', () => { MX().models.splice(Number(b.dataset.mdel), 1); state.mixView = 'all'; render(); }));
  $main.querySelectorAll('[data-mn]').forEach((el) => el.addEventListener('change', () => { MX().models[Number(el.dataset.mn)].name = el.value.trim(); render(); }));
  $main.querySelectorAll('[data-ms]').forEach((el) => el.addEventListener('change', () => { MX().models[Number(el.dataset.ms)].share = Number(el.value); render(); }));
  $main.querySelectorAll('[data-mf]').forEach((el) => el.addEventListener('change', () => { const m = MX().models[Number(el.dataset.mf)]; m.f = { ...m.f, [nm()[Number(el.dataset.sj)]]: Number(el.value) }; render(); }));
  $main.querySelectorAll('[data-mset]').forEach((el) => el.addEventListener('change', () => { const m = MX(); m.setupMin = { ...m.setupMin, [nm()[Number(el.dataset.mset)]]: Number(el.value) }; render(); }));
  $main.querySelector('#mixChg')?.addEventListener('change', (e) => { MX().changes = Number(e.target.value); render(); });
  $main.querySelectorAll('[data-mixv]').forEach((b) => b.addEventListener('click', () => { state.mixView = b.dataset.mixv === 'all' ? 'all' : Number(b.dataset.mixv); render(); }));
  const simArgs = () => [calcSteps(), { hours: state.hours, warmupHours: state.sim.warmupHours, reps: state.sim.reps, models: simModels() }];
  $main.querySelectorAll('input[data-sk]').forEach((el) => el.addEventListener('change', () => { state.steps[Number(el.dataset.si)][el.dataset.sk] = Number(el.value); render(); }));
  $main.querySelector('#simWarm')?.addEventListener('change', (e) => { state.sim.warmupHours = Number(e.target.value); render(); });
  $main.querySelector('#simReps')?.addEventListener('change', (e) => { state.sim.reps = Number(e.target.value); render(); });
  $main.querySelector('#runSim')?.addEventListener('click', () => {
    const key = simKey();
    state.simBusy = 'line';
    state.simErr = '';
    render();
    runJob('line', simArgs()).then((res) => { state.simRes = { key, res }; if (!state.invOptsEdited) state.invOpts = null; /* 손으로 고친(또는 시나리오로 불러온) 개선안은 지키고, 추천안만 새 결과로 */ state.simBusy = ''; runScenarios(); }).catch((err) => { state.simBusy = ''; state.simErr = err.message; render(); });
  });
  $main.querySelector('#wfStep')?.addEventListener('change', (e) => { state.wfStep = e.target.value.replace(/ \(동적 병목\)$/, ''); render(); });
  $main.querySelector('#runSweep')?.addEventListener('click', () => { const key = simKey(); go('sweep', [calcSteps(), [1, 2, 5, 10, 20, 50], { hours: state.hours, warmupHours: state.sim.warmupHours, reps: 3, models: simModels() }], (rows) => { state.sweepRes = { key, rows }; }); });
  $main.querySelector('#margin')?.addEventListener('change', (e) => { state.cellMargin[state.cellSel] = Number(e.target.value); render(); });
  $main.querySelectorAll('[data-ok]').forEach((el) => el.addEventListener('change', () => {
    const o = state.invOpts[Number(el.dataset.ok)]; state.invOptsEdited = true;
    const f = el.dataset.of;
    o[f] = f === 'type' || f === 'step' ? el.value : Number(el.value);
    if (f === 'type') { o.amount = { machine: 1, buffer: 20, ct: 10, mttr: 50, rework: 40 }[o.type]; if (o.type === 'machine') o.costM = machineCost(state.steps, o.step); }
    render();
  }));
  $main.querySelectorAll('[data-odel]').forEach((el) => el.addEventListener('click', () => { state.invOpts.splice(Number(el.dataset.odel), 1); state.invOptsEdited = true; render(); }));
  $main.querySelector('#invAdd')?.addEventListener('click', () => { state.invOptsEdited = true; const st = state.simRes?.res.bottleneck || state.steps[0].name; state.invOpts.push({ type: 'machine', step: st, amount: 1, costM: machineCost(state.steps, st) }); render(); });
  $main.querySelector('#invReset')?.addEventListener('click', () => { state.invOpts = null; state.invOptsEdited = false; render(); });
  $main.querySelector('#sensPct')?.addEventListener('change', (e) => { state.sim.sensPct = Number(e.target.value); render(); });
  $main.querySelector('#runSens')?.addEventListener('click', () => {
    const key = JSON.stringify([simKey(), state.demand, state.cellMargin[state.cellSel], state.invOpts]);
    const ir = state.invRes?.key === key ? state.invRes.res : null; if (!ir) return;
    const top = ir.rows.slice(0, 3).map((r) => r.option);
    go('sens', [calcSteps(), top, { hours: state.hours, demand: state.demand, marginWon: state.cellMargin[state.cellSel], reps: state.sim.reps, warmupHours: state.sim.warmupHours, models: simModels() }, PHYS], (res) => { state.sensRes = { key, res }; });
  });
  $main.querySelector('#runInv')?.addEventListener('click', () => {
    const key = JSON.stringify([simKey(), state.demand, state.cellMargin[state.cellSel], state.invOpts]);
    go('invest', [calcSteps(), state.invOpts, { hours: state.hours, demand: state.demand, marginWon: state.cellMargin[state.cellSel], reps: state.sim.reps, warmupHours: state.sim.warmupHours, models: simModels() }], (res) => { state.invRes = { key, res }; });
  });
}

// 시나리오 A·B를 기준안과 같은 난수열로 시뮬레이션(정적 카드 옆에 동적 결과를 붙이기 위해)
function scenarioOptions() {
  const CS = calcSteps();
  const res = lineCapacity(CS, state.hours, state.demand);
  const bn = CS.find((x) => x.name === res.bottleneck);
  const opts = [];
  if (bn.reworkRate > 0) opts.push({ type: 'rework', step: bn.name, amount: Math.min(99.9, (Math.min(0.028, bn.reworkRate) / bn.reworkRate) * 100), costM: 0 });
  else opts.push(null);
  opts.push({ type: 'machine', step: bn.name, amount: 1, costM: 0 });
  return opts;
}
function scenarioSim() {
  const key = JSON.stringify([simKey(), state.demand]);
  if (state.scenRes && state.scenRes.key === key) return state.scenRes;
  return state.simBusy === 'scen' ? { busy: true } : null;
}
function runScenarios() {
  const key = JSON.stringify([simKey(), state.demand]);
  const opts = scenarioOptions();
  const valid = opts.filter(Boolean);
  state.simBusy = 'scen';
  render();
  runJob('invest', [calcSteps(), valid, { hours: state.hours, demand: state.demand, marginWon: 1, reps: state.sim.reps, warmupHours: state.sim.warmupHours, models: simModels() }])
    .then((r) => {
      const byLabel = (o) => (o ? r.rows.find((x) => x.option.type === o.type && x.option.step === o.step) : null);
      state.scenRes = { key, base: r.base.throughput.mean, baseHalf: r.base.throughput.half, rows: opts.map(byLabel) };
      state.simBusy = '';
      render();
    })
    .catch((err) => { state.simBusy = ''; state.simErr = err.message; render(); });
}

// 손실 폭포(가로 막대): 계획 시간에서 손실을 차례로 빼 양품 생산 시간까지
const WF_COLOR = { planned: '#7c3aed', unplanned: '#c2410c', starved: '#94a3b8', blocked: '#a78bfa', speed: '#b45309', rework: '#dc2626' };
function waterfallSection(sr) {
  const names = state.steps.map((x) => x.name);
  const pick = names.includes(state.wfStep) ? state.wfStep : sr.bottleneck;
  const i = names.indexOf(pick);
  const w = lossWaterfall(calcSteps()[i], sr.steps[i], state.hours);
  const W = 760, L = 170, R = 150, RH = 30;
  const rows = [{ label: '계획 시간', h: w.totalH, kind: 'total' }, ...w.bars.map((b) => ({ ...b, kind: 'loss' })), { label: '양품 생산 시간', h: w.goodH, kind: 'good' }];
  const H = rows.length * RH + 34;
  const x = (v) => L + (v / w.totalH) * (W - L - R);
  let left = w.totalH;
  const bars = rows.map((r, k) => {
    const y = 8 + k * RH;
    let x0; let x1; let color;
    if (r.kind === 'total') { x0 = 0; x1 = w.totalH; color = '#1e3a5f'; } else if (r.kind === 'good') { x0 = 0; x1 = w.goodH; color = '#15803d'; } else { x1 = left; x0 = left - r.h; left = x0; color = WF_COLOR[r.key]; }
    const valTxt = `${f1(r.h)} h (${pct(r.h / w.totalH)})`;
    return `<text x="${L - 8}" y="${y + 17}" text-anchor="end" font-size="12" fill="#334155" font-weight="${r.kind === 'loss' ? 400 : 700}">${esc(r.label)}</text>
      <rect x="${x(x0)}" y="${y + 4}" width="${Math.max(1, x(x1) - x(x0))}" height="${RH - 10}" rx="2" fill="${color}"/>
      ${r.kind === 'loss' ? `<line x1="${x(x0)}" x2="${x(x0)}" y1="${y + RH - 6}" y2="${y + RH + 4}" stroke="#94a3b8" stroke-dasharray="2 2"/>` : ''}
      <text x="${x(x1) + 6}" y="${y + 17}" font-size="11" fill="#334155">${valTxt}</text>`;
  }).join('');
  const isBn = pick === sr.bottleneck;
  const top = [...w.bars].sort((a, b) => b.h - a.h)[0];
  return `
  <section class="card" aria-label="손실 폭포">
    <div class="head"><h2>손실 폭포 · 어디서 시간을 잃나</h2>
      <label class="f">단계 <select id="wfStep">${names.map((n) => `<option ${n === pick ? 'selected' : ''}>${esc(n)}${n === sr.bottleneck ? ' (동적 병목)' : ''}</option>`).join('')}</select></label>
      <span class="muted">계획 시간 = 설비 ${int(calcSteps()[i].machines)}대 × ${int(state.hours)} h/월 · 손실을 차례로 빼면 양품 생산 시간 · 시뮬레이션 측정값</span></div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W}px;height:auto" role="img" aria-label="${esc(pick)} 손실 폭포">${bars}</svg>
    <div class="scroll"><table><thead><tr><th>손실</th><th>시간 [h/월]</th><th>계획 시간 대비 [%]</th><th>이상 속도 환산 [개/월]</th><th>줄이는 곳</th></tr></thead><tbody>
      ${w.bars.map((b) => `<tr class="${b === top ? 'warn' : ''}"><td><span class="swatch" style="background:${WF_COLOR[b.key]};box-shadow:none"></span> ${esc(b.label)}</td><td>${f1(b.h)}</td><td>${pct(b.share)}</td><td>${int(b.units)}</td><td class="muted">${{ planned: '비가동 분석 화면(외부 작업 전환·Auto kit·지침 현실화)', unplanned: 'MTTR 단축·예방 보전(투자 비교의 MTTR 안)', starved: '앞 단계 병목 해소·버퍼', blocked: '뒤 단계 앞 버퍼 증설(투자 비교의 버퍼 안)', speed: '설비 동작 분석 화면(고정 대기·유닛 점유)', rework: '재작업 원인 분석(불량 유형·LOT 이력)' }[b.key]}</td></tr>`).join('')}
      <tr><td><strong>양품 생산 시간</strong></td><td><strong>${f1(w.goodH)}</strong></td><td><strong>${pct(w.goodShare)}</strong></td><td><strong>${int(w.goodUnits)}</strong></td><td class="muted">≈ 이 단계 완성 수량</td></tr>
    </tbody></table></div>
    <p class="muted" style="margin:0">${isBn ? `동적 병목 단계라 손실 1 h는 라인 생산량 약 ${f1(60 / calcSteps()[i].idealCtMin * 1)} 개/월(이상 속도 × 설비 1대분)로 바로 이어집니다. 가장 큰 손실: <strong>${esc(top.label)} ${f1(top.h)} h/월</strong>.` : '병목이 아닌 단계는 시간을 줄여도 라인 생산량이 바로 늘지 않습니다(자재 대기가 늘어날 뿐).'} 이상 속도 환산[개/월] = 손실 시간 × 60 ÷ 이상 CT[min/개·대].</p>
  </section>`;
}

// ---------- 결론 띠: CAPA 세 화면 공통 ----------
function conclusionBar() {
  const chips = [];
  try {
    const short = CELLS.map((c) => { const r = lineCapacity(effSteps(c.id), state.hours, state.cellDemand[c.id]); return { c, r }; });
    const worst = short.reduce((a, b) => (b.r.capacity / Math.max(1, state.cellDemand[b.c.id]) < a.r.capacity / Math.max(1, state.cellDemand[a.c.id]) ? b : a));
    const lack = short.filter((x) => x.r.shortfall > 0).length;
    chips.push(['layout', '공장', `수요 미달 셀 <strong class="${lack ? 'bad' : 'ok'}">${lack}곳</strong> / ${CELLS.length}곳 · 가장 빠듯한 곳 ${esc(worst.c.name.split('·')[0].trim())}의 <strong>${esc(worst.r.bottleneck)}</strong>`]);
  } catch { /* 입력 오류는 해당 화면에서 */ }
  try {
    const errs = state.steps.flatMap(validateStep);
    if (!errs.length) {
      const res = lineCapacity(calcSteps(), state.hours, state.demand);
      const sr = state.simRes && state.simRes.key === simKey() ? state.simRes.res : null;
      if (sr) {
        const short = state.demand - sr.throughput.mean;
        chips.push(['line', '라인', `${mixTag()}동적 병목 <strong>${esc(sr.bottleneck)}</strong> · 시뮬레이션 ${int(sr.throughput.mean)} 개/월 · 수요 대비 <strong class="${short > 0 ? 'bad' : 'ok'}">${short > 0 ? `−${int(short)}` : `+${int(-short)}`}</strong>`]);
      } else chips.push(['line', '라인', `${mixTag()}정적 병목 <strong>${esc(res.bottleneck)}</strong> · ${int(res.capacity)} 개/월 · 수요 대비 ${res.shortfall > 0 ? `<strong class="bad">−${int(res.shortfall)}</strong>` : '충족'} <span class="muted">(시뮬레이션 전)</span>`]);
      const ir = state.invRes && state.invOpts && state.invRes.key === JSON.stringify([simKey(), state.demand, state.cellMargin[state.cellSel], state.invOpts]) ? state.invRes.res : null;
      if (ir && ir.rows[0]) chips.push(['line', '1순위 조치', `<strong>${esc(ir.rows[0].label)}</strong> · +${int(ir.rows[0].simDelta.mean)} 개/월 · 회수 ${Number.isFinite(ir.rows[0].paybackMonths) ? (ir.rows[0].paybackMonths < 1 ? `${f1(ir.rows[0].paybackMonths * 30)}일` : `${f1(ir.rows[0].paybackMonths)}개월`) : '불가'} · ${(() => { const S = sensNow(ir); if (!S) return ''; return S.keep ? `<span class="ok">가정 ±${state.sim.sensPct} %에도 유지${S.phys ? '' : '(경제 가정)'}</span>` : '<strong class="bad">가정에 따라 바뀜</strong>'; })()}`]);
      else chips.push(['line', '1순위 조치', '<span class="muted">투자안 평가 실행 시 표시</span>']);
    }
  } catch { /* 입력 오류 화면에서 따로 알림 */ }
  try {
    const eq = curEquip();
    const an = analyzeSequence(eq.steps, overridesOf(eq), { pipeline: state.seqPipeline });
    chips.push(['seq', '설비', `${esc(eq.name.replace(/\\(.*\\)$/, ''))} CT <strong>${sec(an.ctS)} s/개</strong> · ${an.ctBy.kind === 'unit' ? `${esc(an.ctBy.name)} 점유가 정함` : an.ctBy.kind === 'resource' ? `${esc(an.ctBy.name)} 부하가 정함` : '1개 처리 시간'}`]);
  } catch { /* Sequence 오류는 해당 화면에서 */ }
  try {
    const p = parseDowntimeCsv(state.dt.csv);
    if (!p.errors.length) {
      const a = analyzeDowntime(p.tasks, { planHours: state.hours, autoRemainPct: state.dt.autoRemainPct });
      chips.push(['down', '비가동', `월 <strong>${f1(a.monthlyH)} h</strong>(${pct(a.downRate)}) → 개선 후 ${f1(a.afterH)} h · 수행 강화 <strong>${a.flagCounts.enforce || 0}건</strong>`]);
    }
  } catch { /* 비가동 오류는 해당 화면에서 */ }
  if (state.loss.res) {
    const o = groupOwners(state.loss.res.owners.buckets, state.loss.ownerOf)[0];
    chips.push(['loss', '손실 발굴', `가장 큰 손실 담당 <strong>${esc(o.owner)}</strong> ${f1(o.h * state.hours / state.loss.res.logHours)} h/월`]);
  }
  return `<nav class="concl" aria-label="CAPA 결론 요약">${chips.map(([v, k, t]) => `<button type="button" data-cv="${v}" class="${state.capaView === v ? 'on' : ''}"><span class="k">${k}</span><span>${t}</span></button>`).join('')}</nav>`;
}

// 화면 순서 = 문제 찾기 이야기: 어디가 병목? → 얼마나 부족? → 설비 안 어디? → 왜 자주 멈추나? → 계획 정지는? → 회의·개선
const STORY = [
  ['layout', '① 공장·설비 교체', '어디가 병목이고, 무엇으로 바꾸면 되나?'],
  ['line', '② 라인 CAPA', '병목이 얼마나 부족하고, 변동·고장을 넣으면 어떤가?'],
  ['seq', '③ 설비 동작', '설비 안에서 어느 유닛·동작이 CT를 정하나?'],
  ['loss', '④ 손실 발굴', '왜 자주 멈추나? 누가 줄일 수 있나?'],
  ['down', '⑤ 비가동', 'PM·모델 교체 같은 계획 정지는 줄일 수 있나?'],
  ['report', '⑥ 회의 자료', '누가, 무엇을, 언제까지?'],
];
function capaSeg() {
  return `<div class="controls"><div class="seg story" role="group" aria-label="CAPA 보기">${STORY.map(([k, t]) => `<button type="button" data-cv="${k}" aria-pressed="${state.capaView === k}">${t}${k === 'report' && state.agenda.length ? ` <span class="cnt">${state.agenda.length}</span>` : ''}</button>`).join('')}</div></div>`;
}
// 화면 맨 위: 이 화면이 답할 질문 + 방금 한 일 안내
function storyBar(view) {
  const q = STORY.find((x) => x[0] === view);
  const f = state.flash; state.flash = '';
  const dirty = viewDirty(view);
  return `<div class="storybar"><span class="q">이 화면의 질문: <strong>${esc(q ? q[2] : '')}</strong></span>${f ? `<span class="flash" role="status">✓ ${esc(f)}</span>` : ''}
    <span class="resets no-print">${dirty ? `<span class="dirty">✎ 처음값에서 바뀜</span><button type="button" class="btn ghost sm" data-reset="${view}">이 화면 처음으로</button>` : ''}<button type="button" class="btn ghost sm" data-reset="all">전체 처음으로</button>
      <button type="button" class="btn ghost sm" id="scenSave">시나리오 저장</button><label class="btn ghost sm" for="scenFile">시나리오 불러오기</label><input type="file" id="scenFile" accept=".json,application/json" class="sr-only"></span></div>
    ${scenMsgHtml()}`;
}
function scenMsgHtml() {
  const m = state.scenMsg; if (!m) return '';
  return `<div class="scenmsg ${m.ok ? 'ok' : 'bad'} no-print" role="${m.ok ? 'status' : 'alert'}"><div>${m.lines.map((l) => esc(l)).join('<br>')}</div>
    <div class="controls">${m.undo && state.scenUndo ? '<button type="button" class="btn ghost sm" id="scenUndo">불러오기 전으로</button>' : ''}<button type="button" class="btn ghost sm" id="scenMsgX" aria-label="알림 닫기">닫기</button></div></div>`;
}
// 화면 맨 아래: 다음 화면으로 이어지는 한 줄 + 버튼
function nextStep(view) {
  const L3 = (() => { try { return lineCapacity(calcSteps(), state.hours, state.cellDemand[state.cellSel]); } catch { return null; } })();
  const bnSlot = (() => { if (!L3) return null; const c = curCell(); const i = state.cellSteps[state.cellSel].findIndex((x) => x.name === L3.bottleneck); return c.slots[i] || null; })();
  const bnModel = bnSlot ? state.selection[bnSlot] : null;
  const seqOk = bnModel && state.equips.some((e) => e.id === bnModel);
  const r = state.loss.res;
  const btn = (to, label, extra = '') => `<button type="button" class="btn" data-next="${to}" ${extra}>${label} →</button>`;
  let say = ''; let btns = '';
  if (view === 'layout') { say = L3 ? `${esc(curCell().name.split('·')[0].trim())} 병목은 <strong>${esc(L3.bottleneck)}</strong>입니다. 얼마나 부족한지, 변동·고장을 넣어도 그런지 봅니다.` : '라인 CAPA를 봅니다.'; btns = btn('line', '② 라인 CAPA에서 확인'); }
  if (view === 'line') {
    if (seqOk) { say = `병목 <strong>${esc(L3.bottleneck)}</strong> 설비 안에서 어느 동작이 시간을 잡아먹는지 봅니다.`; btns = btn('seq', `③ ${esc(L3.bottleneck)} 설비 동작 보기`, `data-equip="${esc(bnModel)}"`); }
    else if (L3 && bnSlot) { say = `병목 <strong>${esc(L3.bottleneck)}</strong>(연속 설비)는 동작 Sequence가 없고 속도·가열 길이로 CT가 정해집니다. 교체 후보로 비교합니다.`; btns = btn('layout', `① ${esc(L3.bottleneck)} 교체 후보 보기`, `data-swapslot="${esc(bnSlot)}"`); }
    else { say = '설비 안 동작을 봅니다.'; btns = btn('seq', '③ 설비 동작 보기'); }
  }
  if (view === 'seq') { say = '설계상 CT 말고, 실제로 얼마나 자주·오래 멈추는지 상태 로그로 봅니다.'; btns = btn('loss', '④ 손실 발굴로'); }
  if (view === 'loss') { say = r ? '고장·짧은 정지 말고 계획 정지(PM·모델 교체)도 줄일 수 있는지 보거나, 지금까지 담은 안건으로 회의 자료를 만듭니다.' : '예시 로그를 분석하면 고장이 많은 설비·시간대가 나옵니다.'; btns = `${btn('down', '⑤ 비가동 보기')} ${btn('report', `⑥ 회의 자료 만들기(안건 ${state.agenda.length}건)`)}`; }
  if (view === 'down') { say = '찾은 내용을 담당 조직별 안건으로 묶어 회의 자료를 만듭니다.'; btns = btn('report', `⑥ 회의 자료 만들기(안건 ${state.agenda.length}건)`); }
  if (view === 'report') { say = '회의에서 정한 설비 교체를 적용해 보고, 다음 병목을 다시 확인합니다.'; btns = btn('layout', '① 설비 교체로'); }
  return `<section class="card nextstep" aria-label="다음 단계"><div class="head" style="gap:10px"><span class="lbl">다음 단계</span><span style="flex:1">${say}</span>${btns}</div></section>`;
}
// 회의 안건 담기 버튼(어느 화면에서나). item은 data 속성에 JSON으로(이스케이프)
function agendaBtn(item) {
  let it; try { it = makeItem(item); } catch { return ''; }
  const inList = state.agenda.some((x) => x.id === it.id);
  return `<button type="button" class="btn ghost sm" data-agenda="${esc(JSON.stringify(item))}" ${inList ? 'disabled' : ''}>${inList ? '✓ 안건에 담김' : '＋ 회의 안건'}</button>`;
}
// 효과 확인 대상이 있는 안건은 담는 순간의 ④ 로그 지표를 기준으로 저장(나중에 같은 계산으로 비교)
function withBaseline(x) {
  if (!x.target || !state.loss.res) return x;
  try { return { ...x, baseline: { m: effectMetrics(state.loss.res, x.target), src: state.loss.name, date: today() } }; } catch { return x; }
}
function loadAgenda() { try { return parseAgenda(window.localStorage.getItem(AGENDA_KEY) || '[]'); } catch { return []; } }
function saveAgenda() { try { window.localStorage.setItem(AGENDA_KEY, JSON.stringify(state.agenda)); } catch { /* 저장 못 해도 이 화면에서는 유지 */ } }
function bindCapaSeg() {
  $main.querySelectorAll('[data-agenda]').forEach((b) => b.addEventListener('click', () => {
    try { const it = makeItem(withBaseline(JSON.parse(b.dataset.agenda)), today()); state.agenda = addItem(state.agenda, it); saveAgenda(); state.flash = `회의 안건에 담았습니다: ${it.title} (⑥ 회의 자료에서 정리)`; } catch { return; }
    const y = window.scrollY; render(); window.scrollTo({ top: y });
  }));
  $main.querySelectorAll('[data-cv]').forEach((b) => b.addEventListener('click', () => { state.capaView = b.dataset.cv; render(); window.scrollTo({ top: 0 }); }));
  $main.querySelector('#scenSave')?.addEventListener('click', saveScenario);
  $main.querySelector('#scenFile')?.addEventListener('change', (e) => { loadScenario(e.target.files?.[0]); e.target.value = ''; });
  $main.querySelector('#scenUndo')?.addEventListener('click', () => { const u = state.scenUndo; if (!u) return; state.scenUndo = null; applyScenario(u); state.scenMsg = { ok: true, lines: ['불러오기 전 입력값으로 되돌렸습니다.'] }; render(); });
  $main.querySelector('#scenMsgX')?.addEventListener('click', () => { state.scenMsg = null; render(); });
  $main.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.reset;
    if (v === 'all') resetAll(); else { resetView(v); state.flash = `${(STORY.find((x) => x[0] === v) || ['', '이 화면'])[1]} 값을 처음으로 되돌렸습니다`; }
    if ((v === 'all' || v === 'loss') && state.capaView === 'loss') { runLoss('lossSample'); return; }
    render();
  }));
  $main.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.equip) selectEquip(b.dataset.equip); if (b.dataset.swapslot && SLOTS[b.dataset.swapslot]) state.swapSlot = b.dataset.swapslot; if (b.dataset.cell && state.cellSteps[b.dataset.cell]) state.cellSel = b.dataset.cell; state.capaView = b.dataset.next; render(); window.scrollTo({ top: 0 }); }));
  $main.querySelectorAll('[data-goseq]').forEach((b) => b.addEventListener('click', () => { selectEquip(b.dataset.goseq); state.capaView = 'seq'; render(); window.scrollTo({ top: 0 }); }));
  $main.querySelectorAll('[data-goline]').forEach((b) => b.addEventListener('click', () => { state.cellSel = b.dataset.goline; state.capaView = 'line'; render(); window.scrollTo({ top: 0 }); }));
}

function loadKb() {
  try {
    const raw = window.localStorage.getItem(KB_KEY);
    if (raw) { const p = parseKnowledge(raw); if (p.records.length) return p.records; }
  } catch { /* 저장소를 못 쓰는 환경이면 예시로 시작 */ }
  return SAMPLE_RECORDS.map((r) => ({ ...r }));
}
function saveKb() {
  try { window.localStorage.setItem(KB_KEY, JSON.stringify({ records: state.kb })); return true; } catch { return false; }
}
const sec = (x) => (Math.round(x * 10) / 10).toLocaleString('ko-KR');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const LEVEL = { need: ['개선 필요', 'bad'], watch: ['병목 후보 · 기록 없음', 'bad'], info: ['참고', 'muted'] };
const STATUS = { bottleneck: '병목', near: '병목 후보', ok: '여유' };

let recCache = null;
function curEquip() { return state.equips.find((e) => e.id === state.equipSel) || state.equips[0]; }
// 업로드한 step 이름이 __proto__ 같은 값이어도 일반 키로 다루도록 프로토타입 없는 사전을 쓴다.
function editsOf(eq) { return (state.seqEdits[eq.id] ||= Object.create(null)); }
function overridesOf(eq) {
  const ov = Object.create(null);
  for (const [k, v] of Object.entries(editsOf(eq))) if (Number.isFinite(v.afterS) && v.afterS > 0) ov[k] = v.afterS;
  return ov;
}

// 블록 그림: 유닛(스테이션)별 기둥, 그 안에 동작. 유닛 테두리 = 유닛 점유 상태, 동작 테두리 = 병목 자원의 동작.
function blockSvg(an) {
  const W = 196, G = 18, CH = 26, GAP = 6, TOP = 46, PER_ROW = 6;
  const all = an.units.flatMap((u) => u.steps);
  const stations = [];
  for (const st of all) if (!stations.includes(st.unit)) stations.push(st.unit);
  const order = new Map(an.schedule.map((x, i) => [x.step, i]));
  const spanOf = new Map(an.unitSpans.map((x) => [x.unit, x]));
  const resStatus = new Map(an.units.map((u) => [u.unit, u.status]));
  const cols = stations.map((name) => ({ name, steps: all.filter((x) => x.unit === name).sort((p, q) => order.get(p.step) - order.get(q.step)), sp: spanOf.get(name) }));
  const rowsOfCols = [];
  for (let i = 0; i < cols.length; i += PER_ROW) rowsOfCols.push(cols.slice(i, i + PER_ROW));
  let y0 = 0;
  const parts = [];
  for (const row of rowsOfCols) {
    const maxN = Math.max(...row.map((c) => c.steps.length));
    const boxH = maxN * (CH + GAP) + 12;
    row.forEach((c, i) => {
      const x = G + i * (W + G);
      const st = c.sp?.status || 'ok';
      const color = st === 'bottleneck' ? '#c2410c' : st === 'near' ? '#b45309' : '#94a3b8';
      if (st !== 'ok') parts.push(`<text x="${x + W / 2}" y="${y0 + TOP - 28}" text-anchor="middle" font-size="13" font-weight="700" fill="${color}">${st === 'bottleneck' ? '병목 예상(점유)' : '병목 후보(점유)'}</text>`);
      parts.push(`<text x="${x + W / 2}" y="${y0 + TOP - 11}" text-anchor="middle" font-size="12" fill="#334155" font-weight="600">${esc(c.name)}</text>`);
      parts.push(`<rect x="${x}" y="${y0 + TOP - 4}" width="${W}" height="${boxH}" rx="6" fill="none" stroke="${color}" stroke-width="${st === 'ok' ? 1 : 2}" stroke-dasharray="${st === 'ok' ? '0' : '5 4'}"/>`);
      c.steps.forEach((s, j) => {
        const y = y0 + TOP + 4 + j * (CH + GAP);
        const fill = s.mode === '수작업' ? '#b45309' : s.type === '고정 대기' ? '#64748b' : '#1e5a7a';
        const hot = resStatus.get(resOf(s)) === 'bottleneck';
        const changed = s.timeS !== s.designS;
        const label = `${s.mode === '수작업' ? '✋ ' : ''}${s.action}`;
        const maxChars = 15;
        parts.push(`<rect x="${x + 8}" y="${y}" width="${W - 16}" height="${CH}" rx="3" fill="${fill}" stroke="${hot ? '#ea580c' : '#0f3a52'}" stroke-width="${hot ? 2.5 : 1}"><title>${esc(s.step)} ${esc(s.action)} · ${esc(resOf(s))} · ${changed ? `${sec(s.designS)} → ` : ''}${s.timeS} s</title></rect>
          <text x="${x + 14}" y="${y + CH / 2 + 4}" font-size="11" fill="#fff">${esc(label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label)}</text>
          <text x="${x + W - 14}" y="${y + CH / 2 + 4}" text-anchor="end" font-size="11" fill="#e2e8f0">${changed ? `${sec(s.designS)}→` : ''}${s.timeS} s</text>`);
      });
      if (c.sp) parts.push(`<text x="${x + W / 2}" y="${y0 + TOP + boxH + 14}" text-anchor="middle" font-size="12" font-weight="600" fill="${color === '#94a3b8' ? '#475569' : color}">점유 ${sec(c.sp.spanS)} s${c.sp.cap > 1 ? ` ÷ ${c.sp.cap}` : ''} · CT 대비 ${Math.round(c.sp.load * 100)}%</text>`);
    });
    y0 += TOP + boxH + 30;
  }
  const width = Math.min(cols.length, PER_ROW) * (W + G) + G;
  const bn = an.units.find((u) => u.status === 'bottleneck');
  return `<svg viewBox="0 0 ${width} ${y0 + 4}" role="img" aria-label="유닛별 동작 블록 그림" style="width:100%;max-width:${width}px;height:auto">${parts.join('')}</svg>
    <div class="legend"><span><span class="swatch" style="background:#1e5a7a;box-shadow:none"></span> 자동</span><span><span class="swatch" style="background:#64748b;box-shadow:none"></span> 고정 대기</span><span><span class="swatch" style="background:#b45309;box-shadow:none"></span> ✋ 수작업</span>${bn ? `<span>주황 테두리 동작 = 병목 자원 '${esc(bn.unit)}'(부하 ${sec(bn.loadS)} s/개)</span>` : ''}<span>유닛 아래 = 부품이 그 유닛에 머무는 시간</span></div>`;
}

function ganttSvg(an) {
  const rows = an.units.map((u) => u.unit);
  const W = 960, L = 150, R = 20, RH = 30, UH = 16;
  const T = 30 + an.unitSpans.length * UH + 10;
  const H = T + rows.length * RH + 30;
  const span = Math.max(an.makespanS, 1);
  const x = (v) => L + (v / span) * (W - L - R);
  const tick = span <= 20 ? 2 : span <= 60 ? 5 : span <= 200 ? 20 : 50;
  const ticks = [];
  for (let v = 0; v <= span + 1e-9; v += tick) ticks.push(v);
  const yOf = (res) => T + rows.indexOf(res) * RH;
  const status = new Map(an.units.map((u) => [u.unit, u.status]));
  return `<svg class="gantt" viewBox="0 0 ${W} ${H}" style="width:100%;min-width:640px;height:auto" role="img" aria-label="간트 차트">
    ${ticks.map((v) => `<line x1="${x(v)}" x2="${x(v)}" y1="${T - 6}" y2="${H - 26}" stroke="#e2e8f0"/><text x="${x(v)}" y="${H - 12}" text-anchor="middle" font-size="11" fill="#64748b">${v}</text>`).join('')}
    <text x="${W - R}" y="${H - 12}" text-anchor="end" font-size="11" fill="#64748b">[s]</text>
    ${rows.map((r) => { const st = status.get(r); return `<text x="${L - 8}" y="${yOf(r) + RH / 2 + 4}" text-anchor="end" font-size="12" fill="${st === 'bottleneck' ? '#c2410c' : '#334155'}" font-weight="${st === 'ok' ? 400 : 700}">${esc(r)}</text>`; }).join('')}
    ${an.schedule.map((it) => { const y = yOf(it.resource) + 5; const w = Math.max(2, x(it.end) - x(it.start)); return `${it.waitS > 0 ? `<line x1="${x(it.start - it.waitS)}" x2="${x(it.start)}" y1="${y + 12}" y2="${y + 12}" stroke="#94a3b8" stroke-width="2" stroke-dasharray="3 3"/>` : ''}
      <rect x="${x(it.start)}" y="${y}" width="${w}" height="${RH - 10}" rx="3" fill="${it.mode === '수작업' ? '#b45309' : it.type === '고정 대기' ? '#64748b' : '#1e5a7a'}" stroke="${it.critical ? '#ea580c' : '#0f3a52'}" stroke-width="${it.critical ? 2.5 : 1}"><title>${esc(it.step)} ${esc(it.action)} ${sec(it.start)}~${sec(it.end)} s</title></rect>
      ${w > 46 ? `<text x="${x(it.start) + w / 2}" y="${y + (RH - 10) / 2 + 4}" text-anchor="middle" font-size="11" fill="#fff">${esc(it.action.length > Math.floor(w / 7) ? `${it.action.slice(0, Math.max(2, Math.floor(w / 7) - 1))}…` : it.action)}</text>` : ''}`; }).join('')}
    <text x="${L}" y="14" font-size="11" fill="#64748b">1개 처리 시간 ${sec(an.makespanS)} s · 설비 CT ${sec(an.ctS)} s/개 · 위 줄 = 유닛 점유(부품이 머무는 시간)</text>
    ${an.unitSpans.map((sp, k) => { const y = 24 + k * UH; const c = sp.status === 'bottleneck' ? '#ea580c' : sp.status === 'near' ? '#b45309' : '#94a3b8'; return `<text x="${L - 8}" y="${y + 10}" text-anchor="end" font-size="11" fill="${c}" font-weight="${sp.status === 'ok' ? 400 : 700}">${esc(sp.unit)} 점유${sp.cap > 1 ? ` ÷ ${sp.cap}` : ''}</text><rect x="${x(sp.start)}" y="${y + 2}" width="${Math.max(2, x(sp.end) - x(sp.start))}" height="${UH - 6}" rx="2" fill="${c}" opacity="0.55"><title>${esc(sp.unit)} ${sec(sp.start)}~${sec(sp.end)} s = ${sec(sp.spanS)} s</title></rect><text x="${x(sp.end) + 4}" y="${y + 10}" font-size="10" fill="${c}">${sec(sp.spanS)} s</text>`; }).join('')}
  </svg>`;
}

function designSection(eq) {
  let dc;
  try { dc = designChecks(eq.steps, { pipeline: state.seqPipeline }); } catch (err) { return `<section class="card"><ul class="errors"><li>${esc(err.message)}</li></ul></section>`; }
  const an = dc.base;
  const types = Object.entries(an.byType).sort((a, b) => b[1].totalS - a[1].totalS);
  const st = dc.station;
  return `
  <section class="card" aria-label="설계 점검">
    <div class="head"><h2>설계 점검 · Sequence 구조로 찾는 개선 후보</h2><span class="muted">과거 기록이 없어도 적용 · 효과는 해당 시간을 0으로 두고 다시 계산한 값 · 설계값 기준</span></div>
    ${st ? `<div class="cause"><span class="rank hot">!</span><div style="flex:1"><strong style="font-size:14px">CT는 '${esc(st.unit)}' 점유 시간 ${sec(st.spanS)} s가 정합니다${st.cap > 1 ? ` (수용 ${st.cap}개)` : ''}</strong> ${agendaBtn({ src: '설비 동작', title: `${eq.name.split('·')[0].trim()} 병목 유닛 ${st.unit} 점유 ${sec(st.spanS)} s`, detail: `유닛 이중화 시 CT ${sec(an.ctS)} → ${sec(st.doubledCt)} s/개`, owner: '공정기술' })}
      <div class="muted">점유 시간 중 측정·연산(본 작업) ${sec(st.coreS)} s(${pct(st.coreShare, 0)}) · 나머지 ${sec(st.spanS - st.coreS)} s는 이송·접촉·대기. 같은 유닛을 하나 더 두면(셔틀·nest 이중화) CT ${sec(an.ctS)} → <strong>${sec(st.doubledCt)} s/개</strong> (다음 제약: ${esc(st.nextLimit)})</div></div></div>` : ''}
    ${dc.items.length ? `<div class="scroll"><table><thead><tr><th>동작</th><th>유닛 / 자원</th><th>분류</th><th>시간 [s]</th><th>없앴을 때 CT 감소 [s/개]</th><th>없앴을 때 1개 처리 시간 감소 [s]</th><th>검토</th></tr></thead><tbody>
      ${dc.items.map((it) => `<tr class="${it.ctGainS > 1e-6 ? 'warn' : ''}"><td><strong>${esc(it.step)} ${esc(it.action)}</strong></td><td>${esc(it.station)} / ${esc(it.resource)}</td><td>${it.kind === 'manual' ? '<span class="tag manual">✋ 수작업</span>' : '<span class="tag dwell">고정 대기</span>'}</td><td>${sec(it.timeS)}</td><td class="${it.ctGainS > 1e-6 ? 'bad' : 'muted'}">${it.ctGainS > 1e-6 ? sec(it.ctGainS) : '0 (CT 영향 없음)'}</td><td>${sec(it.leadGainS)}</td><td>${esc(it.advice)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted" style="margin:0">고정 대기·수작업으로 분류된 동작이 없습니다(type·mode 열을 채우면 점검합니다).</p>'}
    <h3 class="sub">동작 분류별 시간 [s] · 진한 색 = 임계 경로(1개 처리 시간을 정함)</h3>
    ${hbars(types.map(([k, v]) => ({ label: k, segs: [{ v: v.criticalS, color: k === '수작업' ? '#b45309' : k === '고정 대기' ? '#64748b' : '#1e5a7a', name: '임계 경로' }, { v: Math.max(0, v.totalS - v.criticalS), color: '#cbd5e1', name: '임계 경로 밖' }] })), { unit: 's', labelW: 90, width: 1000 })}
    <details class="more"><summary>표로 보기</summary><div class="scroll"><table><thead><tr><th>동작 분류</th><th>동작 수 [개]</th><th>시간 합 [s]</th><th>그중 임계 경로 [s]</th><th>1개 처리 시간 대비 [%]</th></tr></thead><tbody>
      ${types.map(([k, v]) => `<tr><td>${k === '수작업' ? '<span class="tag manual">✋ 수작업</span>' : k === '고정 대기' ? '<span class="tag dwell">고정 대기</span>' : esc(k)}</td><td>${v.count}</td><td>${sec(v.totalS)}</td><td>${sec(v.criticalS)}</td><td>${pct(v.criticalS / an.makespanS, 0)}</td></tr>`).join('')}
    </tbody></table></div></details>
  </section>`;
}

// ---------- 수작업 → 자동화 제안 ----------
function automateSection(eq) {
  const manual = eq.steps.filter((st) => st.mode === '수작업');
  const free = state.autoText || '';
  const targets = [...(free.trim() ? [{ action: free.trim(), timeS: null, src: '직접 입력' }] : []), ...manual.map((st) => ({ action: st.action, timeS: st.timeS, src: `${st.unit} · 이 설비 수작업` }))];
  const card = (t, i) => {
    const list = suggestAutomation(t.action);
    return `<div class="cause"><span class="rank ${list.length ? 'hot' : ''}">✋</span><div style="flex:1">
      <div class="head" style="gap:8px"><strong style="font-size:14px">${esc(t.action)}${t.timeS !== null ? ` · ${sec(t.timeS)} s` : ''}</strong><span class="muted">${esc(t.src)}</span>
        <button type="button" class="btn ghost" data-aprompt="${i}">AI 질문 복사</button></div>
      ${list.length ? list.map((p, k) => `<div style="margin-top:6px"><strong>${k ? '' : '가장 비슷: '}${esc(p.title)}</strong> <span class="tag">${esc(p.group)}</span> <span class="muted">비슷한 정도 ${Math.round(Math.min(1, p.score) * 100)}점 · 비용 ${esc(p.cost)} · 효과: ${esc(p.effect)}</span>
        <ul style="margin:4px 0 2px 18px;padding:0">${p.ideas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <div style="font-size:12px">효과 확인: ${esc(p.check)}</div>
        <div class="bad" style="font-size:12px">주의: ${esc(p.caution)}</div>
        <div>${agendaBtn({ src: '설비 동작', title: `${t.action}: ${p.title}`, detail: p.ideas[0], owner: p.group === '설비 문제' ? '설비팀' : '공정기술', effect: p.check })}</div>
        <div class="muted" style="font-size:12px">찾아보기: ${searchLinks(p, t.action).map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(n)}</a>`).join(' · ')}</div></div>`).join('')
      : '<div class="muted">비슷한 카드가 없습니다. 문제를 한 문장으로 바꿔 적거나(예: "흡착이 자주 실패") AI 질문 복사를 쓰세요.</div>'}
    </div></div>`;
  };
  state.autoTargets = targets;
  return `<section class="card" aria-label="개선 아이디어 찾기">
    <div class="head"><h2>개선 아이디어 찾기 · 수작업·설비 문제</h2><span class="muted">문장을 개선 카드 16종의 예문과 비교해 비슷한 순서로 최대 3개 · 낱말이 달라도 비슷한 문장이면 찾음 · 비용 등급 하 &lt; 100만원 · 중 &lt; 1,000만원(대략) · 링크는 누를 때만 새 탭으로 열림 · 외부 AI 호출 없음</span></div>
    <div class="head"><label class="f" style="flex:1">하고 싶은 개선이나 문제 <input type="text" id="autoText" maxlength="120" style="width:100%" value="${esc(free)}" placeholder="예: 비전 속도를 높이고 싶어 / 데이터 저장이 너무 오래 걸려 / 커버 볼트 8개 체결"></label></div>
    ${targets.length ? targets.map(card).join('') : '<p class="muted" style="margin:0">이 설비에는 ✋ 수작업 동작이 없습니다. 위 칸에 현장 수작업을 적어 보세요.</p>'}
    <textarea id="autoPromptBox" class="mono" rows="5" readonly hidden aria-label="자동화 AI 질문"></textarea>
  </section>`;
}
function bindAutomate() {
  const box = $main.querySelector('#autoText');
  if (box) box.addEventListener('change', (e) => { state.autoText = e.target.value; render(); });
  $main.querySelectorAll('[data-aprompt]').forEach((b) => b.addEventListener('click', async () => {
    const t = state.autoTargets[Number(b.dataset.aprompt)];
    const txt = automationPrompt(t.action, t.timeS === null ? '?' : sec(t.timeS), suggestAutomation(t.action));
    const ta = $main.querySelector('#autoPromptBox'); ta.value = txt; ta.hidden = false;
    try { await navigator.clipboard.writeText(txt); b.textContent = '복사됨'; } catch { ta.select(); b.textContent = '아래 글을 복사하세요'; }
  }));
}

// ---------- C-③. 비가동 분석 ----------
const FLAG_STYLE = { enforce: ['수행 강화', '#b91c1c'], shorten: ['지침 시간 축소 검토', '#15803d'], improve: ['방법 개선', '#b45309'], check: ['확인 필요', '#6b7280'], few: ['실측 부족', '#6b7280'], smed: ['외부 작업 전환', '#7c3aed'], auto: ['Auto kit 후보', '#1d4ed8'] };
const DT_TEMPLATE = 'instruction,category,task,std_min,actual_min,samples,mode,internal,externalizable,auto_kit,freq_per_month,issues,note\n';

function renderDown() {
  const d = state.dt;
  // 셀을 바꾸면 반영 대상 단계도 그 셀의 단계로 맞춘다(옛 셀 단계 이름이 남아 반영이 안 되는 것 방지)
  if (!state.steps.some((x) => x.name === d.lineStep)) d.lineStep = state.steps.some((x) => x.name === DT_LINE_STEP) ? DT_LINE_STEP : state.steps[0].name;
  const { tasks, errors } = parseDowntimeCsv(d.csv);
  const msg = d.msg;
  d.msg = null;
  let body = '';
  if (errors.length) body = `<ul class="errors" role="alert">${errors.slice(0, 12).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
  else {
    let a;
    try { a = analyzeDowntime(tasks, { planHours: state.hours, autoRemainPct: d.autoRemainPct }); } catch (err) { a = null; body = `<ul class="errors"><li>${esc(err.message)}</li></ul>`; }
    if (a) {
      let pb = null;
      try { pb = autoKitPayback({ saveHoursPerMonth: a.autoSaveH, lossWonPerHour: d.lossWonPerHour, investM: d.kitInvestM }); } catch (err) { pb = { error: err.message }; }
      const maxCat = Math.max(...a.byCategory.map((c) => c.monthlyH), 1e-9);
      const fc = a.flagCounts;
      const flagBadges = (flags) => flags.map((f) => `<span class="tag" style="background:${FLAG_STYLE[f.code][1]}1a;color:${FLAG_STYLE[f.code][1]};border-color:${FLAG_STYLE[f.code][1]}55" title="${esc(f.detail)}">${FLAG_STYLE[f.code][0]}</span>`).join(' ');
      const barColor = (t) => (t.flags[0] ? FLAG_STYLE[t.flags[0].code][1] : '#94a3b8');
      body = `
  <section class="kpis" aria-label="비가동 지표">
    ${kpi('월 비가동 [h/월]', f1(a.monthlyH), `실측 기준(실측 없으면 지침) · 지침 기준 ${f1(a.monthlyStdH)} h/월`)}
    ${kpi('비가동률 [%]', pct(a.downRate), `월 계획 가동 ${int(state.hours)} h/월 대비`, a.downRate > 0.05)}
    ${kpi('개선 후 [h/월]', f1(a.afterH), `외부 작업 전환 −${f1(a.smedSaveH)} · Auto kit −${f1(a.autoSaveH)} · 수행 강화 +${f1(a.enforceAddH)} h/월`)}
    ${kpi('가동률 개선 [%p]', `+${(a.availabilityGain * 100).toFixed(2)}`, `수행 강화 ${fc.enforce || 0}건 · 축소 검토 ${fc.shorten || 0}건 · 방법 개선 ${fc.improve || 0}건`)}
  </section>
  <section class="card" aria-label="분류별 비가동">
    <div class="head"><h2>분류별 월 비가동 [h/월]</h2><span class="muted">지침별 (설비 정지 중 작업 시간 × 수행 횟수) 합</span></div>
    ${a.byCategory.map((c) => `<div style="display:flex;align-items:center;gap:10px;font-size:13px"><span style="flex:0 0 110px">${esc(c.category)}</span><div class="bar"><div style="width:${(c.monthlyH / maxCat) * 100}%;background:#1d4ed8"></div></div><span style="flex:0 0 120px">${f1(c.monthlyH)} h/월 (${pct(c.monthlyH / a.monthlyH, 0)})</span></div>`).join('')}
  </section>
  ${a.groups.map((g, gi) => `
  <section class="card" aria-label="${esc(g.instruction)}">
    <div class="head"><h2>${esc(g.instruction)}</h2><span class="muted">${esc(g.category)} · ${f1(g.freq)} 회/월 · 지침 ${int(g.stdMin)} min · 실측 ${int(g.effMin)} min · 설비 정지 ${int(g.internalEffMin)} min/회 → 월 ${f1(g.monthlyH)} h</span>
      <button type="button" class="btn ghost" data-dtopen="${gi}">${d.open === String(gi) ? '작업 표 접기' : '작업 표 펼치기'}</button></div>
    <div class="alloc" aria-label="지침 시간 배분">${g.tasks.map((t) => `<span style="flex:${t.stdMin};background:${barColor(t)}" class="${t.mode === '수작업' ? 'hand' : ''}" title="${esc(t.task)} · 지침 ${f1(t.stdMin)} min${t.actualMin !== null ? ` · 실측 ${f1(t.actualMin)} min` : ''}">${t.stdMin / g.stdMin >= 0.06 ? esc(t.task.length > 10 ? `${t.task.slice(0, 9)}…` : t.task) : ''}</span>`).join('')}</div>
    <div class="alloc thin" aria-label="실측 시간 배분">${g.tasks.map((t) => `<span style="flex:${t.effMin};background:${barColor(t)}" class="${t.mode === '수작업' ? 'hand' : ''}" title="${esc(t.task)} · 실측 ${f1(t.effMin)} min"></span>`).join('')}<span style="flex:${Math.max(0, g.stdMin - g.effMin)};background:transparent"></span></div>
    <div class="legend"><span>위: 지침 ${int(g.stdMin)} min · 아래: 실측 ${int(g.effMin)} min(같은 축척)</span>${Object.entries(FLAG_STYLE).filter(([k]) => g.tasks.some((t) => t.flags.some((f) => f.code === k))).map(([, [l, c]]) => `<span><span class="swatch" style="background:${c};box-shadow:none"></span> ${l}</span>`).join('')}<span><span class="swatch hand" style="background:#94a3b8;box-shadow:none"></span> 빗금 = 수작업</span></div>
    ${d.open === String(gi) ? `<div class="scroll"><table><thead><tr><th>작업</th><th>방식</th><th>설비 상태</th><th>지침 [min]</th><th>실측 [min]</th><th>실측 ÷ 지침 [%]</th><th>관련 고장·불량 [건]</th><th>판정</th><th>근거</th></tr></thead><tbody>
      ${g.tasks.map((t) => `<tr class="${t.flags.some((f) => f.code === 'enforce') ? 'warn' : ''}"><td><strong>${esc(t.task)}</strong>${t.note ? `<div class="muted">${esc(t.note)}</div>` : ''}</td><td>${t.mode === '수작업' ? '<span class="tag manual">✋ 수작업</span>' : '⚙ 자동'}</td><td>${t.internal ? (t.externalizable ? '정지 중 → <strong>미리 가능</strong>' : '정지 중') : '가동 중 가능'}</td><td>${f1(t.stdMin)}</td><td>${t.actualMin !== null ? `${f1(t.actualMin)} <span class="muted">(${t.samples}회)</span>` : '–'}</td><td>${t.ratio !== null ? pct(t.ratio, 0) : '–'}</td><td>${t.issues ?? '–'}</td><td>${flagBadges(t.flags) || '–'}</td><td class="muted">${t.flags.map((f) => esc(f.detail)).join('<br>')}</td></tr>`).join('')}
    </tbody></table></div>` : ''}
  </section>`).join('')}
  <section class="card" aria-label="정지 시간 단축 요약">
    <div class="head"><h2>정지 시간 단축 · 외부 작업 전환(SMED)과 Auto kit</h2><span class="muted">Auto kit 적용 후 남는 비율·투자비·손실 단가는 가정값</span></div>
    ${hbars(a.groups.map((g) => ({ label: g.instruction.length > 12 ? `${g.instruction.slice(0, 11)}…` : g.instruction, g, segs: [{ v: Math.max(0, g.afterAutoMin - g.enforceAddMin), color: '#1d4ed8', name: '개선 후 남는 정지' }, { v: Math.max(0, g.enforceAddMin), color: '#dc2626', name: '수행 강화로 늘어나는 시간' }, { v: Math.max(0, g.internalEffMin - g.afterSmedMin), color: '#c4b5fd', name: '외부 작업 전환으로 절감' }, { v: Math.max(0, g.autoSaveMin), color: '#86efac', name: 'Auto kit으로 절감' }] })), { unit: 'min/회', labelW: 150, width: 1000, max: 1.5 * Math.max(1e-9, ...a.groups.map((g) => g.internalEffMin + g.enforceAddMin)), valueText: (r) => `지금 ${f1(r.g.internalEffMin)} → 개선 후 ${f1(r.g.afterAutoMin)} min/회` })}
    ${legend([['개선 후 남는 정지', '#1d4ed8'], ['수행 강화로 늘어나는 시간(생략된 작업 복원)', '#dc2626'], ['외부 작업 전환(SMED)으로 절감', '#c4b5fd'], ['Auto kit으로 절감', '#86efac']])}
    <p class="muted" style="margin:0">진한 색(파랑+빨강) = 개선 후 정지 · 연한 색 = 줄어드는 시간 · 월 절감 합 ${f1(a.groups.reduce((x, g) => x + g.monthlyH - g.afterH, 0))} h/월 ${agendaBtn({ src: '비가동', title: `${d.name.split('(')[0].trim()} 계획 정지 단축(SMED·Auto kit·수행 강화)`, detail: `월 ${f1(a.groups.reduce((x, g) => x + g.monthlyH, 0))} → ${f1(a.groups.reduce((x, g) => x + g.afterH, 0))} h/월`, owner: '제조' })}</p>
    <details class="more"><summary>표로 보기</summary><div class="scroll"><table><thead><tr><th>지침</th><th>횟수 [회/월]</th><th>현재 정지 [min/회]</th><th>외부 작업 전환 후 [min/회]</th><th>Auto kit 후 [min/회]</th><th>수행 강화 증가 [min/회]</th><th>개선 후 [min/회]</th><th>월 절감 [h/월]</th></tr></thead><tbody>
      ${a.groups.map((g) => `<tr><td><strong>${esc(g.instruction)}</strong></td><td>${f1(g.freq)}</td><td>${f1(g.internalEffMin)}</td><td>${f1(g.afterSmedMin)}</td><td>${f1(g.afterSmedMin - g.autoSaveMin)}</td><td>${g.enforceAddMin > 0 ? `+${f1(g.enforceAddMin)}` : '0'}</td><td><strong>${f1(g.afterAutoMin)}</strong></td><td>${f1(g.monthlyH - g.afterH)}</td></tr>`).join('')}
    </tbody></table></div></details>
    <div class="head">
      <label class="f">Auto kit 후 남는 시간 [%] <input type="number" class="cap-in" data-dt="autoRemainPct" min="0" max="100" step="5" value="${d.autoRemainPct}"></label>
      <label class="f">시간당 정지 손실 [원/h] <input type="number" class="cap-in" data-dt="lossWonPerHour" min="1" step="100000" value="${d.lossWonPerHour}"></label>
      <label class="f">Auto kit 투자비 [백만원] <input type="number" class="cap-in" data-dt="kitInvestM" min="0" step="10" value="${d.kitInvestM}"></label>
      <span>${pb.error ? `<span class="bad">${esc(pb.error)}</span>` : `Auto kit 절감 ${f1(a.autoSaveH)} h/월 × ${int(d.lossWonPerHour)} 원/h = <strong>${f1(pb.gainWon / 1e6)} 백만원/월</strong> → 회수 기간 <strong>${Number.isFinite(pb.months) ? `${f1(pb.months)} 개월` : '회수 불가'}</strong>`}</span>
    </div>
    <div class="head">
      <label class="f">라인 CAPA 단계 <select id="dtStep">${state.steps.map((x) => `<option ${x.name === d.lineStep ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <button type="button" class="btn ghost" id="dtApply">계획 정지 ${f1(a.afterH)} h/월 · 가동률 +${(a.availabilityGain * 100).toFixed(2)}%p를 라인 CAPA에 반영 →</button>
      ${(() => { const ap = state.dtApplied[d.lineStep]; const cur = state.steps.find((x) => x.name === d.lineStep); return ap && cur && Math.abs(cur.availability - ap.result) < 1e-9 ? `<span class="muted">이미 반영됨: ${pct(ap.base)} → ${pct(ap.result)} · 다시 누르면 지금 개선분으로 바꿔 끼움(누적 안 함)</span>` : ''; })()}
      <span class="muted">라인 가동률(계획 정지 + 고장)에 개선분만 더하고(최대 99%), 그 단계의 계획 정지 시간·횟수를 개선 후 값으로 바꿉니다(시뮬레이션에서 정해진 간격으로 멈춤)</span>
    </div>
  </section>`;
      state.dtGain = a.availabilityGain;
      state.dtAfter = { h: a.afterH, events: a.eventsPerMonth };
    }
  }
  $main.innerHTML = `
  ${header('⑤ 비가동 · 계획 정지 줄이기', capaSeg())}
  ${conclusionBar()}
  ${storyBar('down')}
  <section class="card" aria-label="작업 지침 등록">
    <div class="head"><h2>작업 지침 · ${esc(d.name)}</h2><span class="muted">정기 PM·모델 교체·소모품 교체 지침을 작업 단위로 · 파일은 브라우저 안에서만 처리 · 예시는 합성</span>
      <div class="controls"><label class="btn" for="dtCsv">작업 지침 CSV 불러오기</label><input id="dtCsv" type="file" accept=".csv,text/csv" hidden><button type="button" class="btn ghost" id="dtSample">예시로</button><button type="button" class="btn ghost" id="dtTpl">빈 양식 받기</button></div></div>
    <details class="more"><summary>CSV 형식 보기</summary><p class="muted mono" style="margin:0;line-height:1.6">필수 열: instruction(지침), category(${DT_CATEGORIES.join('·')}), task(작업), std_min(지침 시간[min]), mode(자동/수작업), internal(설비 정지 중에만 가능 Y/N), freq_per_month(수행 횟수[회/월]) · 선택 열: actual_min(실측 평균[min]), samples(실측 횟수[회]), externalizable(미리 할 수 있음 Y/N), auto_kit(자동 교체로 대체 가능 Y/N), issues(관련 고장·불량[건]), note</p></details>
    <p class="muted" style="margin:0">판정: 실측 ÷ 지침 &lt; 50% → 관련 고장·불량 있으면 <strong>수행 강화</strong>(생략·약식 의심), 없으면 <strong>지침 시간 축소 검토</strong> · &gt; 130% → <strong>방법 개선</strong> · 실측 3회 미만은 보류. 시간만으로는 '지침이 과한지, 건너뛴 건지' 알 수 없어 관련 고장·불량 건수를 함께 봅니다.</p>
    ${msg ? `<ul class="${msg.ok ? 'okbox' : 'errors'}" role="status">${msg.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
  </section>
  ${body}
  ${nextStep('down')}`;
  bindCapaSeg();
  $main.querySelector('#dtSample').addEventListener('click', () => { state.dt.csv = SAMPLE_DT; state.dt.name = '솔더 페이스트 인쇄기 작업 지침(합성 예시)'; render(); });
  $main.querySelector('#dtTpl').addEventListener('click', () => download('downtime_template.csv', `${DT_TEMPLATE}${SAMPLE_DT.split('\n').slice(1, 4).join('\n')}\n`, 'text/csv'));
  $main.querySelector('#dtCsv').addEventListener('change', (e) => readText(e.target.files[0], (text, file) => {
    const p = parseDowntimeCsv(text);
    if (p.errors.length) { state.dt.msg = { ok: false, lines: [`${file.name}: 불러오지 않았습니다.`, ...p.errors.slice(0, 8), ...(p.errors.length > 8 ? [`외 ${p.errors.length - 8}건`] : [])] }; render(); return; }
    state.dt.csv = text;
    state.dt.name = file.name.slice(0, 80);
    state.dt.msg = { ok: true, lines: [`작업 ${p.tasks.length}개를 불러왔습니다.`] };
    render();
  }));
  $main.querySelectorAll('[data-dtopen]').forEach((b) => b.addEventListener('click', () => { state.dt.open = state.dt.open === b.dataset.dtopen ? '' : b.dataset.dtopen; render(); }));
  $main.querySelectorAll('[data-dt]').forEach((el) => el.addEventListener('change', () => { state.dt[el.dataset.dt] = Number(el.value); render(); }));
  $main.querySelector('#dtStep')?.addEventListener('change', (e) => { state.dt.lineStep = e.target.value; });
  $main.querySelector('#dtApply')?.addEventListener('click', () => {
    const st = state.steps.find((x) => x.name === ($main.querySelector('#dtStep')?.value || state.dt.lineStep));
    // 같은 단계에 다시 반영하면 이전 반영분을 바꿔 끼운다(누적 금지). 기준은 처음 반영 전 가동률.
    if (st) {
      const prev = state.dtApplied[st.name];
      const same = prev && Math.abs(st.availability - prev.result) < 1e-9;
      const base = same ? prev.base : st.availability;
      const basePlan = same && prev.basePlan ? prev.basePlan : { h: st.plannedH, n: st.plannedPerMonth };
      // 개선분은 부호 그대로(수행 강화로 정지가 늘면 가동률도 내려감). 상한 99%, 그리고 계획 정지 몫(계획 정지 ÷ 월 가동 시간)을 넘지 않게.
      if (state.dtAfter) { st.plannedH = Math.round(state.dtAfter.h * 10) / 10; st.plannedPerMonth = pmCount(state.dtAfter.events, st.plannedH); }
      const room = state.hours > 0 ? 1 - (st.plannedH || 0) / state.hours : 1;
      const result = Math.max(0.01, Math.min(0.99, room, base + (state.dtGain || 0)));
      st.availability = result;
      state.dtApplied[st.name] = { base, gain: state.dtGain || 0, result, basePlan, resultPlan: { h: st.plannedH, n: st.plannedPerMonth } };
    }
    state.capaView = 'line';
    render();
  });
}

// 동작 분석 → 라인 반영 대상: 그 설비 자리의 라인 단계(직접 올린 설비는 지금 셀의 첫 단계)
function defaultReflect(eq) { return SLOTS[eq.slot]?.stepName || state.steps[0].name; }
function renderSeq() {
  const eq = curEquip();
  // 설비가 속한 셀의 라인 단계로 반영하도록 셀을 맞춘다
  if (eq.slot && slotCell(eq.slot) && state.cellSel !== slotCell(eq.slot)) { state.cellSel = slotCell(eq.slot); state.reflectStep = ''; }
  const ov = overridesOf(eq);
  const ef = improvementEffect(eq.steps, ov, { pipeline: state.seqPipeline });
  const an = ef.after;
  const unitStatus = new Map(an.units.map((u) => [u.unit, u]));
  const edits = editsOf(eq);
  const sameEquip = new Set([eq.name, ...(eq.aliases || [])]);
  const kb = state.kb.filter((r) => !sameEquip.has(r.equipment));
  // 권고는 설계값과 기록에만 달려 있으므로, 개선값을 바꿀 때마다 다시 계산하지 않는다.
  const recKey = `${eq.id}|${state.kbVersion}|${eq.steps.length}|${state.seqPipeline}`;
  if (!recCache || recCache.key !== recKey) recCache = { key: recKey, rec: recommend(eq.steps, kb, { pipeline: state.seqPipeline }) };
  const rec = recCache.rec;
  const changed = Object.keys(ov).length > 0;
  const hasImg = !!eq.drawing;
  const view = hasImg && state.drawView === 'image' ? 'image' : 'auto';
  const lineSteps = state.steps.map((s) => s.name);
  const msg = state.seqMsg;
  state.seqMsg = null;
  const shown = filterRecords(state.kb, state.kbFilter).sort((a, b) => (b.actionDate || b.date).localeCompare(a.actionDate || a.date));

  $main.innerHTML = `
  ${header('③ 설비 동작 · 병목 유닛 찾기', capaSeg())}
  ${conclusionBar()}
  ${storyBar('seq')}
  <section class="card" aria-label="설비 등록">
    <div class="head"><h2>설비 선택 · 등록</h2><span class="muted">Sequence CSV 머리글: step,unit,action,time_s (필수) · qty,x_pct,y_pct,resource,after (선택 · resource = 실제 동작 자원, after = 선행 step ; 구분) · 파일은 브라우저 안에서만 처리</span></div>
    <div class="head">
      <label class="f">설비 <select id="eqSel">${state.equips.map((e) => `<option value="${esc(e.id)}" ${e.id === eq.id ? 'selected' : ''}>${esc(e.name)} · 동작 ${e.steps.length}개</option>`).join('')}</select></label>
      <label class="f">새 설비 이름 <input type="text" id="eqName" maxlength="60" placeholder="예: 신규 검사기 C 설계안"></label>
      <label class="btn" for="seqCsv">Sequence CSV 등록</label><input id="seqCsv" type="file" accept=".csv,text/csv" hidden>
      <label class="btn ghost" for="drwImg">도면 이미지 붙이기</label><input id="drwImg" type="file" accept="image/png,image/jpeg,image/webp" hidden>
      <button type="button" class="btn ghost" id="tplCsv">예시 CSV 받기</button>
    </div>
    ${msg ? `<ul class="${msg.ok ? 'okbox' : 'errors'}" role="status">${msg.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
  </section>
  <section class="kpis" aria-label="설비 지표">
    ${kpi('설비 CT [s/개]', `${changed ? `${sec(ef.before.ctS)} → ` : ''}${sec(an.ctS)}`, an.ctBy.kind === 'unit' ? `유닛 점유 시간이 정함: ${esc(an.ctBy.name)}` : an.ctBy.kind === 'resource' ? `자원 부하가 정함: ${esc(an.ctBy.name)}` : '한 번에 1개 → 1개 처리 시간', changed && ef.ctDeltaS < 0 ? false : an.units.some((u) => u.status === 'near'))}
    ${kpi('시간당 처리량 [개/h]', `${changed ? `${int(ef.before.uph)} → ` : ''}${int(an.uph)}`, changed ? `${ef.uphDeltaPct >= 0 ? '+' : ''}${ef.uphDeltaPct.toFixed(1)}%` : '3600 ÷ CT')}
    ${kpi(an.ctBy.kind === 'unit' ? '병목 유닛(점유)' : '병목 자원', esc(an.bottleneck), ef.bottleneckMoved ? `개선 후 ${esc(ef.before.bottleneck)} → ${esc(an.bottleneck)}로 이동` : `병목 후보(CT 대비 ≥ 85%, 자원·유닛) ${an.nearCount}개`, true)}
    ${kpi('1개 처리 시간 [s]', `${changed ? `${sec(ef.before.makespanS)} → ` : ''}${sec(an.makespanS)}`, `선후 관계·자원 점유 반영 · 자원 대기 합 ${sec(an.resourceWaitS)} s`)}
    ${kpi('유닛 밸런스 [%]', pct(an.unitBalance), 'Σ 유닛 점유 ÷ (유닛 수 × CT) · 스테이션 간 일 배분')}
  </section>
  <section class="card" aria-label="간트 차트">
    <div class="head"><h2>1개 처리 일정 · 간트 차트</h2>
      <div class="seg" role="group" aria-label="설비 방식"><button type="button" data-pipe="1" aria-pressed="${state.seqPipeline}">여러 개 동시 진행(인덱스)</button><button type="button" data-pipe="0" aria-pressed="${!state.seqPipeline}">한 번에 1개만</button></div>
      <span class="muted">주황 테두리 = 임계 경로(1개 처리 시간을 정하는 동작 사슬) · 회색 점선 = 자원 대기 · 막대 색: 파랑 자동 · 회색 고정 대기 · 갈색 수작업 · CT ${state.seqPipeline ? '= max(자원 부하, 유닛 점유 ÷ 수용 개수)' : '= 1개 처리 시간'}</span></div>
    <div class="scroll">${ganttSvg(an)}</div>
  </section>
  <section class="card" aria-label="동작 그림">
    <div class="head"><h2>동작 그림 · 병목 위치</h2>
      ${hasImg ? `<div class="seg" role="group" aria-label="그림 종류"><button type="button" data-dv="auto" aria-pressed="${view === 'auto'}">블록 그림</button><button type="button" data-dv="image" aria-pressed="${view === 'image'}">도면</button></div>` : '<span class="muted">도면 이미지를 붙이면 그 위에 병목 위치를 표시합니다</span>'}
      <span class="muted">유닛 테두리: 주황 점선 = 병목 예상 · 갈색 점선 = 병목 후보(CT 대비 ≥ 85%) · 개선값이 있으면 "설계값 → 개선값"</span></div>
    ${view === 'auto' ? `<div class="scroll">${blockSvg(an)}</div>` : `
      <div class="head"><label class="f">위치 지정할 동작 <select id="placeSel"><option value="">선택 안 함</option>${eq.steps.map((st) => `<option value="${esc(st.step)}" ${state.placeStep === st.step ? 'selected' : ''}>${esc(st.step)} · ${esc(st.unit)} / ${esc(st.action)}${st.x === null ? ' (미지정)' : ''}</option>`).join('')}</select></label><span class="muted">동작을 고른 뒤 도면을 누르면 그 자리에 표시합니다</span></div>
      <div class="drw" id="drw"><img id="drwShow" alt="${esc(eq.name)} 도면">${an.units.flatMap((u) => u.steps).filter((st) => st.x !== null).map((st) => { const u = unitStatus.get(resOf(st)); return `<span class="pin ${u.status}" style="left:${st.x}%;top:${st.y}%">${esc(st.action)} ${sec(st.timeS)} s${u.status === 'bottleneck' ? ' · 병목' : u.status === 'near' ? ' · 후보' : ''}</span>`; }).join('')}</div>`}
  </section>
  <section class="card" aria-label="동작별 시간과 개선 입력">
    <div class="head"><h2>동작별 시간 · 개선 입력</h2><span class="muted">개선 후 시간[s]을 넣으면 바로 다시 계산 · 조치 내용까지 적은 행만 기록으로 저장</span>
      <div class="controls"><button type="button" class="btn" id="saveRec">개선 기록 저장</button><button type="button" class="btn ghost" id="clearEd">입력 지우기</button></div></div>
    <div class="head audit" aria-label="조치 이력">
      <strong style="font-size:13px">조치 이력(저장 시 필수)</strong>
      <label class="f">조치 담당자 <input type="text" data-au="owner" maxlength="60" value="${esc(state.audit.owner)}" placeholder="예: 설비기술 홍길동"></label>
      <label class="f">조치 일자 <input type="date" data-au="actionDate" value="${esc(state.audit.actionDate || today())}" max="${today()}"></label>
      <label class="f">업체명(외부 조치 시) <input type="text" data-au="vendor" maxlength="60" value="${esc(state.audit.vendor)}" placeholder="사내 조치면 비움"></label>
      <label class="f">작업 시간 [h] <input type="number" class="cap-in" data-au="workHours" min="0.1" step="0.5" value="${esc(String(state.audit.workHours))}"></label>
    </div>
    <details class="more" id="seqTbl" ${state.seqOpen || Object.keys(edits).length ? 'open' : ''}><summary>동작별 표 펼치기 · 개선 후 시간·조치 내용 입력 (${eq.steps.length}개 동작)</summary>
    <div class="scroll"><table><thead><tr><th>유닛</th><th>자원</th><th>step</th><th>선행 동작</th><th>동작</th><th>분류</th><th>설계값 [s]</th><th>개선 후 [s]</th><th style="min-width:260px">조치 내용</th><th>시작 ~ 끝 [s]</th><th>자원 부하 [s/개]</th><th>자원 부하율 [%]</th><th>상태</th></tr></thead><tbody>
    ${eq.steps.map((st, si) => { const u = unitStatus.get(resOf(st)); const e = edits[st.step] || {}; const sc = an.schedule[si]; return `<tr class="${u.status === 'ok' ? '' : 'warn'}"><td>${esc(st.unit)}</td><td>${esc(resOf(st))}${u.qty > 1 ? ` × ${u.qty}` : ''}</td><td class="mono">${esc(st.step)}</td><td class="mono">${st.after ? esc(st.after.join(', ')) || '–' : si ? esc(eq.steps[si - 1].step) : '–'}</td><td><strong>${esc(st.action)}</strong></td><td>${st.mode === '수작업' ? '<span class="tag manual">✋ 수작업</span>' : st.type === '고정 대기' ? '<span class="tag dwell">고정 대기</span>' : esc(st.type || '–')}</td><td>${sec(st.timeS)}</td>
      <td><input type="number" class="cap-in" min="0.1" step="0.1" data-after="${esc(st.step)}" value="${Number.isFinite(e.afterS) ? e.afterS : ''}" aria-label="${esc(st.action)} 개선 후 시간 [s]"></td>
      <td><input type="text" style="width:100%" maxlength="500" data-note="${esc(st.step)}" value="${esc(e.note || '')}" placeholder="예: 대기 시간 센서 확인 방식으로 변경" aria-label="${esc(st.action)} 조치 내용"></td>
      <td class="${sc.critical ? 'bad' : ''}">${sc.start.toFixed(2)} ~ ${sc.end.toFixed(2)}${sc.waitS > 0 ? ` <span class="muted">(대기 ${sc.waitS.toFixed(2)})</span>` : ''}</td><td>${sec(u.loadS)}</td><td>${pct(u.load, 0)}</td><td class="${u.status === 'ok' ? '' : 'bad'}">${STATUS[u.status]}</td></tr>`; }).join('')}
    </tbody></table></div></details>
    <div class="head"><label class="f">라인 CAPA 단계 <select id="lineStep">${lineSteps.map((n) => `<option ${n === (state.reflectStep || defaultReflect(eq)) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <button type="button" class="btn ghost" id="toLine">이 설비 CT를 라인 사이클타임으로 반영 →</button>
      <span class="muted">${sec(an.ctS)} s/개 ÷ 60 [s/min] = ${(an.ctS / 60).toFixed(3)} min/개·대 (설비 1대 기준)</span></div>
    ${(() => { const target = state.steps.find((x) => x.name === (state.reflectStep || defaultReflect(eq))); if (!target) return ''; const ratio = an.ctS / 60 / target.ctMin; const far = ratio < 0.5 || ratio > 2; return `<div class="${far ? 'errors' : 'okbox'}" style="list-style:none" role="status">현재 ${esc(target.name)} ${target.ctMin.toFixed(3)} min/개·대 → 반영 시 ${(an.ctS / 60).toFixed(3)} min/개·대 (${ratio.toFixed(2)}배)${far ? ' · 차이가 2배를 넘습니다. 같은 설비·같은 제품 기준인지 확인하세요(직접 올린 Sequence는 라인 단계와 제품·단위가 다를 수 있습니다). 그래도 반영하려면 버튼을 한 번 더 누르세요.' : ''}</div>`; })()}
  </section>
  ${designSection(eq)}
  ${automateSection(eq)}
  <section class="card" aria-label="설계 단계 권고">
    <div class="head"><h2>설계 단계 권고 · 과거 개선 기록 ${int(kb.length)}건 검색 · ${state.seqPipeline ? '병목 자원 기준' : '임계 경로 기준'}</h2>
      <span class="muted">설계값 기준 · 같은 설비의 기록은 제외 · 동작 이름 유사도(동의어 포함)로 찾은 규칙 기반 권고이며 LLM 판단이 아님</span>
      <div class="controls"><button type="button" class="btn ghost" id="copyPrompt">LLM용 질문 복사</button></div></div>
    ${rec.items.length ? rec.items.map((it, ri) => `${ri === 3 ? `<details class="more"><summary>나머지 권고 ${rec.items.length - 3}건 펼치기</summary>` : ''}<div class="cause"><span class="rank ${it.level === 'info' ? '' : 'hot'}">${it.level === 'need' ? '!' : it.level === 'watch' ? '?' : 'i'}</span><div style="flex:1">
      <div class="head" style="gap:8px"><strong style="font-size:14px">${esc(it.unit)} / ${esc(it.action)} · ${sec(it.timeS)} s</strong><span class="${LEVEL[it.level][1]}">${LEVEL[it.level][0]}</span><span class="muted">유닛 부하율 ${pct(it.unitLoad, 0)} (${STATUS[it.unitStatus]})${it.estS ? ` · 과거 비율 적용 시 ${sec(it.timeS)} → ${sec(it.estS)} s` : ''}</span></div>
      ${it.level === 'watch' ? '<div class="muted">비슷한 과거 기록이 없습니다. 병목 유닛의 가장 긴 동작이므로 설계 검토 때 시간 근거(모터 속도·대기 시간·측정 시간)를 먼저 확인하세요.</div>' : ''}
      ${it.matches.map((m) => `<div class="muted" style="margin-top:4px">· 유사도 ${pct(m.score, 0)} — ${esc(m.r.equipment)} ${esc(m.r.unit)}/${esc(m.r.action)} ${sec(m.r.beforeS)} → ${sec(m.r.afterS)} s (조치 ${esc(m.r.actionDate || m.r.date)}${m.r.owner ? ` · ${esc(m.r.owner)}` : ''}${m.r.vendor ? ` · ${esc(m.r.vendor)}` : ''}): ${esc(m.r.note)}</div>`).join('')}
    </div></div>`).join('') + (rec.items.length > 3 ? '</details>' : '') : '<p class="muted" style="margin:0">권고할 동작이 없습니다.</p>'}
    ${rec.expected ? `<div style="font-size:13px">'개선 필요' 동작에 과거 개선 비율을 적용하면 설비 CT ${sec(rec.analysis.ctS)} → <strong>${sec(rec.expected.ctS)} s/개</strong>, 다음 병목 유닛 <strong>${esc(rec.expected.bottleneck)}</strong> (예상치 · 같은 조치가 이 설비에도 통한다는 가정)</div>` : ''}
    <textarea id="promptBox" class="mono" rows="6" readonly hidden aria-label="LLM용 질문"></textarea>
  </section>
  <section class="card" aria-label="개선 기록">
    <div class="head"><h2>개선 기록 · ${int(state.kb.length)}건</h2><span class="muted">이 브라우저에만 저장 · 팀 공유는 JSON 내보내기/불러오기 · (합성) = 예시 기록</span>
      <div class="controls"><button type="button" class="btn ghost" id="kbOut">JSON 내보내기</button><label class="btn ghost" for="kbIn">JSON 불러오기</label><input id="kbIn" type="file" accept=".json,application/json" hidden><button type="button" class="btn ghost" id="kbReset">예시로 초기화</button></div></div>
    <div class="head" aria-label="이력 검색">
      <label class="f">검색 <input type="search" id="kbQ" value="${esc(state.kbFilter.q)}" placeholder="설비·동작·조치·담당자·업체 (띄어쓰기 = 모두 포함)"></label>
      <label class="f">조치 일자 <input type="date" id="kbFrom" value="${esc(state.kbFilter.from)}"> ~ <input type="date" id="kbTo" value="${esc(state.kbFilter.to)}"></label>
      <span class="muted">${int(shown.length)}건 표시</span>
    </div>
    ${hbars(shown.slice(0, 8).map((r) => ({ label: `${r.action}`.slice(0, 14), r, segs: [{ v: r.afterS, color: '#1e5a7a', name: '개선 후' }, { v: Math.max(0, r.beforeS - r.afterS), color: '#86efac', name: '단축' }] })), { unit: 's', labelW: 150, width: 1000, max: 1.5 * Math.max(1e-9, ...shown.slice(0, 8).map((r) => r.beforeS)), valueText: (x) => `${sec(x.r.beforeS)} → ${sec(x.r.afterS)} s (−${pct(1 - x.r.afterS / x.r.beforeS, 0)})` })}
    ${legend([['개선 후 [s]', '#1e5a7a'], ['단축한 시간 [s]', '#86efac']])}
    <details class="more"><summary>기록 표 펼치기 (${int(shown.length)}건)</summary><div class="scroll"><table><thead><tr><th>조치 일자</th><th>설비</th><th>유닛 / 동작</th><th>개선 전 → 후 [s]</th><th>단축 [%]</th><th>조치 내용</th><th>조치 담당자</th><th>업체</th><th>작업 시간 [h]</th><th>기록일</th></tr></thead><tbody>
    ${shown.map((r) => `<tr><td>${esc(r.actionDate || r.date)}</td><td>${esc(r.equipment)}${r.synthetic ? ' <span class="muted">(합성)</span>' : ''}</td><td>${esc(r.unit)} / ${esc(r.action)}</td><td>${sec(r.beforeS)} → ${sec(r.afterS)}</td><td>${pct(1 - r.afterS / r.beforeS, 0)}</td><td>${esc(r.note)}</td><td>${r.owner ? esc(r.owner) : '<span class="bad">미기록</span>'}</td><td>${r.vendor ? esc(r.vendor) : '<span class="muted">사내</span>'}</td><td>${Number.isFinite(r.workHours) ? f1(r.workHours) : '–'}</td><td>${esc(r.date)}</td></tr>`).join('') || '<tr><td colspan="10" class="muted">조건에 맞는 기록이 없습니다.</td></tr>'}
    </tbody></table></div></details>
  </section>
  ${nextStep('seq')}`;

  bindCapaSeg();
  $main.querySelector('#seqTbl')?.addEventListener('toggle', (e) => { state.seqOpen = e.target.open; });
  bindAutomate();
  const img = $main.querySelector('#drwShow');
  if (img) img.src = eq.drawing;
  $main.querySelector('#eqSel').addEventListener('change', (e) => {
    state.equipSel = e.target.value; state.placeStep = ''; state.reflectStep = ''; state.reflectCheck = null;
    const m = MODELS.find((x) => x.id === state.equipSel);
    if (m) state.seqPipeline = (m.base ? findModel(MODELS, m.base).pipeline : m.pipeline) !== false; // 설비 방식 기본값
    render();
  });
  $main.querySelectorAll('[data-dv]').forEach((b) => b.addEventListener('click', () => { state.drawView = b.dataset.dv; render(); }));
  $main.querySelectorAll('[data-pipe]').forEach((b) => b.addEventListener('click', () => { state.seqPipeline = b.dataset.pipe === '1'; render(); }));
  $main.querySelector('#placeSel')?.addEventListener('change', (e) => { state.placeStep = e.target.value; });
  $main.querySelector('#drw')?.addEventListener('click', (ev) => {
    if (!state.placeStep) return;
    const r = $main.querySelector('#drwShow').getBoundingClientRect(); // 표시는 이미지 크기 기준 %이므로 클릭도 이미지 기준
    const st = eq.steps.find((x) => x.step === state.placeStep);
    if (!st) return;
    st.x = Math.round(((ev.clientX - r.left) / r.width) * 1000) / 10;
    st.y = Math.round(((ev.clientY - r.top) / r.height) * 1000) / 10;
    render();
  });
  $main.querySelectorAll('[data-after]').forEach((el) => el.addEventListener('change', () => {
    const e = (editsOf(eq)[el.dataset.after] ||= {});
    const v = el.value === '' ? NaN : Number(el.value);
    if (el.value !== '' && !(v > 0)) { state.seqMsg = { ok: false, lines: ['개선 후 시간[s]은 0보다 커야 합니다.'] }; e.afterS = NaN; } else e.afterS = v;
    render();
  }));
  $main.querySelectorAll('[data-note]').forEach((el) => el.addEventListener('change', () => { (editsOf(eq)[el.dataset.note] ||= {}).note = el.value; }));
  $main.querySelector('#clearEd').addEventListener('click', () => { state.seqEdits[eq.id] = Object.create(null); render(); });
  $main.querySelectorAll('[data-au]').forEach((el) => el.addEventListener('change', () => { state.audit[el.dataset.au] = el.value; }));
  $main.querySelector('#kbQ').addEventListener('change', (e) => { state.kbFilter.q = e.target.value; render(); });
  $main.querySelector('#kbFrom').addEventListener('change', (e) => { state.kbFilter.from = e.target.value; render(); });
  $main.querySelector('#kbTo').addEventListener('change', (e) => { state.kbFilter.to = e.target.value; render(); });
  $main.querySelector('#saveRec').addEventListener('click', () => {
    const lines = [];
    const add = [];
    for (const st of eq.steps) {
      const e = edits[st.step];
      if (!e || !Number.isFinite(e.afterS)) continue;
      const au = state.audit;
      const r = { id: '', equipment: eq.name, unit: st.unit, action: st.action, beforeS: st.timeS, afterS: e.afterS, note: (e.note || '').trim(), date: today(), owner: au.owner.trim(), actionDate: au.actionDate || today(), workHours: au.workHours === '' ? NaN : Number(au.workHours) };
      if (au.vendor.trim()) r.vendor = au.vendor.trim();
      if (st.type) r.type = st.type; // 같은 동작 분류끼리만 권고에 쓰기 위해
      const errs = validateRecord(r, { requireAudit: true });
      if (!r.note) errs.push('조치 내용을 적어 주세요.');
      if (errs.length) lines.push(`${st.step} ${st.action}: ${errs.join(' ')}`); else add.push({ ...r, id: recordId(r) });
    }
    if (!add.length && !lines.length) lines.push('개선 후 시간[s]과 조치 내용을 넣은 행이 없습니다.');
    // 같은 입력을 다시 저장하면 내용 기반 id가 같으므로, 이미 있는 기록은 건너뛴다.
    const have = new Set(state.kb.map((r) => r.id));
    const uniq = add.filter((r) => !have.has(r.id) && have.add(r.id));
    const dupNote = uniq.length < add.length ? [`이미 저장된 기록 ${add.length - uniq.length}건은 건너뛰었습니다.`] : [];
    add.splice(0, add.length, ...uniq);
    if (!uniq.length && !lines.length) lines.push('저장할 새 기록이 없습니다.');
    const room = MAX_RECORDS - state.kb.length;
    if (add.length > room) { lines.push(`기록은 ${int(MAX_RECORDS)}건까지 저장합니다. ${add.length - Math.max(0, room)}건은 저장하지 않았습니다. JSON으로 내보낸 뒤 정리해 주세요.`); add.length = Math.max(0, room); }
    state.kb.push(...add);
    if (add.length) state.kbVersion++;
    const saved = add.length ? saveKb() : true;
    state.seqMsg = { ok: !lines.length && saved, lines: [...(add.length ? [`${add.length}건을 개선 기록에 저장했습니다${saved ? '' : ' — 브라우저 저장소에 쓰지 못해 새로고침하면 사라집니다. JSON으로 내보내 두세요'}.`] : []), ...dupNote, ...lines] };
    render();
  });
  $main.querySelector('#lineStep').addEventListener('change', (e) => { state.reflectStep = e.target.value; state.reflectCheck = null; render(); });
  $main.querySelector('#toLine').addEventListener('click', () => {
    const name = $main.querySelector('#lineStep').value;
    const step = state.steps.find((x) => x.name === name);
    if (!step) return;
    const v = an.ctS / 60; // 반올림하지 않는다(짧은 CT가 0이 되지 않도록). 화면 표시만 반올림
    const ratio = v / step.ctMin;
    const key = `${eq.id}|${name}|${v}`;
    if ((ratio < 0.5 || ratio > 2) && state.reflectCheck !== key) { state.reflectCheck = key; state.seqMsg = { ok: false, lines: [`${name} 사이클타임이 ${ratio.toFixed(2)}배로 바뀝니다. 기준이 같은지 확인 후 한 번 더 누르면 반영합니다.`] }; render(); return; }
    state.reflectCheck = null;
    setCt(step, v);
    state.capaView = 'line';
    render();
  });
  $main.querySelector('#copyPrompt').addEventListener('click', async () => {
    const txt = buildPrompt(eq.name, eq.steps, rec);
    const box = $main.querySelector('#promptBox');
    box.value = txt;
    box.hidden = false;
    try { await navigator.clipboard.writeText(txt); $main.querySelector('#copyPrompt').textContent = '복사했습니다 ✓'; } catch { box.select(); }
  });
  $main.querySelector('#tplCsv').addEventListener('click', () => download('sequence_template.csv', `${SEQ_AOI_A}\n`, 'text/csv'));
  $main.querySelector('#kbOut').addEventListener('click', () => download(`improvement_records_${today()}.json`, JSON.stringify({ records: state.kb }, null, 2), 'application/json'));
  $main.querySelector('#kbReset').addEventListener('click', () => { state.kb = SAMPLE_RECORDS.map((r) => ({ ...r })); state.kbVersion++; saveKb(); state.seqMsg = { ok: true, lines: [`개선 기록을 예시 ${SAMPLE_RECORDS.length}건으로 되돌렸습니다.`] }; render(); });
  $main.querySelector('#kbIn').addEventListener('change', (e) => readText(e.target.files[0], (text) => {
    const p = parseKnowledge(text);
    const ids = new Set(state.kb.map((r) => r.id));
    const fresh = p.records.filter((r) => !ids.has(r.id));
    const room = Math.max(0, MAX_RECORDS - state.kb.length);
    const take = fresh.slice(0, room);
    state.kb.push(...take);
    let saved = true;
    if (take.length) { state.kbVersion++; saved = saveKb(); }
    const over = fresh.length - take.length;
    state.seqMsg = { ok: !p.errors.length && !over && saved, lines: [`${take.length}건 추가 (이미 있는 기록 ${p.records.length - fresh.length}건 건너뜀)`, ...(saved ? [] : ['브라우저 저장소에 쓰지 못해 새로고침하면 사라집니다. 필요하면 JSON으로 다시 내보내 두세요.']), ...(over ? [`기록은 ${int(MAX_RECORDS)}건까지라 ${over}건은 넣지 않았습니다.`] : []), ...p.errors.slice(0, 8)] };
    render();
  }, 16));
  $main.querySelector('#seqCsv').addEventListener('change', (e) => readText(e.target.files[0], (text, file) => {
    const p = parseSequenceCsv(text);
    if (p.errors.length) { state.seqMsg = { ok: false, lines: [`${file.name}: 등록하지 않았습니다.`, ...p.errors.slice(0, 8), ...(p.errors.length > 8 ? [`외 ${p.errors.length - 8}건`] : [])] }; render(); return; }
    const name = ($main.querySelector('#eqName').value.trim() || file.name.replace(/\.csv$/i, '')).slice(0, 60);
    let k = state.equips.length + 1; while (state.equips.some((x) => x.id === `U${k}`)) k++; // 불러온 설비 id와 겹치지 않게
    const id = `U${k}`;
    state.equips.push({ id, name, steps: p.steps, drawing: null, csv: text }); // csv: 시나리오 저장용 원문
    state.equipSel = id;
    state.seqMsg = { ok: true, lines: [`'${name}' 등록 · 동작 ${p.steps.length}개 · 아래 설계 단계 권고를 확인하세요.`] };
    render();
  }));
  $main.querySelector('#drwImg').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { state.seqMsg = { ok: false, lines: ['PNG·JPG·WEBP 이미지만 붙일 수 있습니다.'] }; render(); return; }
    if (file.size > 5 * 1024 * 1024) { state.seqMsg = { ok: false, lines: ['이미지가 5 MB를 넘습니다.'] }; render(); return; }
    const reader = new FileReader();
    reader.onload = () => { eq.drawing = reader.result; state.drawView = 'image'; render(); };
    reader.readAsDataURL(file);
  });
}

// 기록 JSON 최대 크기: 2,000건 × (500자 × 3 byte × 4개 문자열 + 들여쓰기) ≈ 13 MB를 넘지 않으므로 16 MB까지 받는다.
function readText(file, done, maxMb = 2) {
  if (!file) return;
  if (file.size > maxMb * 1024 * 1024) { state.seqMsg = { ok: false, lines: [`파일이 ${maxMb} MB를 넘습니다.`] }; render(); return; }
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result), file);
  reader.onerror = () => { state.seqMsg = { ok: false, lines: ['파일을 읽지 못했습니다.'] }; render(); };
  reader.readAsText(file);
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- E. 대형 패키지 휨 ----------
// ---------- 손실 발굴(설비 상태 로그) ----------
const EQ_COLOR = { '솔더 인쇄기': '#1d4ed8', '리플로우': '#7c3aed', 'AOI 검사기': '#dc2626', '싱귤레이션 쏘': '#0891b2', '테스트 핸들러': '#ea580c' };
const eqColor = (e) => EQ_COLOR[e] || '#475569';
const BUCKET_COLOR = { bm_people: '#f43f5e', bm_fix: '#b91c1c', bm_restart: '#fb7185', micro_eq: '#f97316', micro_proc: '#fdba74', pm: '#7c3aed', setup: '#a78bfa', starved: '#94a3b8', blocked: '#c4b5fd', idle_other: '#cbd5e1', idle_unknown: '#fde68a' };
const SEG_COLOR = { cog: '#fca5a5', travel: '#ef4444', diag: '#f59e0b', repair: '#b45309', restart: '#64748b' };
const TIME_PARTS = [['run', '가동', '#16a34a'], ['warn', '경고 중 가동', '#facc15'], ['micro', '짧은 정지', '#f97316'], ['bm', '고장', '#dc2626'], ['pm', 'PM', '#7c3aed'], ['setup', '모델 교체', '#a78bfa'], ['starved', '자재 대기', '#94a3b8'], ['blocked', '배출 대기', '#c4b5fd'], ['idle_other', '기타 대기', '#e2e8f0'], ['idle_unknown', '원인 미확인 대기', '#fde68a']];
const timerNames = Object.fromEntries(LOG_MACHINES.flatMap((m) => { try { return modelSteps(MODELS, m.model).map((s) => [`${m.eq}|${s.step}`, s.action]); } catch { return []; } }));

function runLoss(kind, csv) {
  const L = state.loss;
  L.busy = true; L.err = ''; render();
  const opts = { line: LOG_LINE, procAlarms: PROC_ALARMS, thresholdS: L.thresholdS, monthHours: state.hours, timerNames };
  const args = kind === 'lossSample' ? [opts] : [{ ...opts, csv, timerCsv: L.timerCsv }];
  const req = (L.req = (L.req || 0) + 1); // 나중 요청이 있으면 앞 요청 결과는 버린다
  runJob(kind, args).then((r) => {
    if (req !== L.req) return;
    L.busy = false;
    if (r.errors?.length && !r.equipment) { L.err = r.errors.join(' / '); render(); return; }
    if (r.csv) { L.csv = r.csv; L.timerCsv = r.timerCsv; delete r.csv; delete r.timerCsv; }
    L.res = r;
    if (kind === 'lossSample' && L.pendingTimer) { L.timerCsv = L.pendingTimer; L.pendingTimer = ''; runLoss('lossAnalyze', L.csv); return; } // 시나리오: 예시 로그 + 직접 넣은 타이머
    if (state.logAvailAuto) applyLogAvail(); // 연결: 로그 결과가 바뀌면 ② 가동률도 다시
    render();
  }).catch((e) => { if (req !== L.req) return; L.busy = false; L.err = e.message; render(); });
}

// 상태 타임라인 아래 기간 요약: 무엇이·언제 가장 많이 멈췄나
function stopSummaryHtml(r, days) {
  const L = state.loss;
  const from = Math.min(L.sumFrom, days - 1); const to = Math.min(Math.max(L.sumTo, from), days - 1);
  const kinds = [L.sumKind];
  const opt = { fromDay: from, toDay: to, offsetS: r.offsetS || 0, kinds };
  const S = stopSummary(r.stops, { ...opt, shift: L.sumShift });
  const dayN = stopSummary(r.stops, { ...opt, shift: 'day' }); const nightN = stopSummary(r.stops, { ...opt, shift: 'night' });
  const what = L.sumKind === 'B' ? '고장' : '짧은 정지';
  const dayOpts = (sel) => Array.from({ length: days }, (_, d) => `<option value="${d}" ${d === sel ? 'selected' : ''}>${d + 1}일차</option>`).join('');
  const top = S.byAlarm[0];
  const nDays = to - from + 1;
  const hours = Array.from({ length: 24 }, (_, h) => `${h}시`);
  const dayIdx = Array.from({ length: nDays }, (_, i) => from + i);
  return `<div class="sumbox">
    <div class="head" style="gap:8px"><h3 class="sub" style="margin:0">기간 요약</h3>
      <label class="f">기간 <select data-sum="sumFrom">${dayOpts(from)}</select> ~ <select data-sum="sumTo">${dayOpts(to)}</select></label>
      <label class="f">근무조 <select data-sum="sumShift"><option value="all" ${L.sumShift === 'all' ? 'selected' : ''}>전체</option><option value="day" ${L.sumShift === 'day' ? 'selected' : ''}>주간 8~20시</option><option value="night" ${L.sumShift === 'night' ? 'selected' : ''}>야간 20~익일 8시</option></select></label>
      <label class="f">대상 <select data-sum="sumKind"><option value="B" ${L.sumKind === 'B' ? 'selected' : ''}>고장(기준 ${int(r.threshold.thresholdS)} s 이상)</option><option value="M" ${L.sumKind === 'M' ? 'selected' : ''}>짧은 정지(기준 미만)</option></select></label></div>
    ${S.n || S.min > 0 ? `<p class="concl1">${nDays}일 동안 ${what} <strong>${int(S.n)}건 · ${f1(S.min / 60)} h</strong><span class="muted">(건수 = 시작 기준, 시간 = 기간과 겹치는 만큼)</span> (하루 ${f1(S.n / nDays)}건) · 가장 큰 것: <strong>${esc(top.eq)} ${esc(top.code)}</strong> ${int(top.n)}건 · ${int(top.min)} min · ${S.peakHour !== null ? `가장 많이 몰린 시간대: <strong>${S.peakHour}시대</strong> ${int(S.byHour[S.peakHour])}건` : '이 기간에 시작한 건 없음(앞 기간에서 이어진 정지만 있음)'} · 주간 ${int(dayN.n)}건 / 야간 ${int(nightN.n)}건${dayN.n + nightN.n ? ` (${dayN.n >= nightN.n ? '주간' : '야간'}이 ${f1(Math.max(dayN.n, nightN.n) / Math.max(1, Math.min(dayN.n, nightN.n)))}배)` : ''} ${top ? agendaBtn({ src: '손실 발굴', title: `${top.eq} ${top.code} ${what} 대책`, detail: `${from + 1}~${to + 1}일차 ${int(top.n)}건 · ${int(top.min)} min${S.peakHour !== null ? ` · ${S.peakHour}시대 집중` : ''}`, owner: L.sumKind === 'B' ? '설비팀' : '공정기술', target: { eq: top.eq, code: top.code } }) : ''}</p>
    <div class="two">
      <div><strong class="sub">설비별 ${what} 시간 [min]</strong>${hbars(S.byEq.map((e) => ({ label: e.eq, segs: [{ v: e.min, color: L.sumKind === 'B' ? '#dc2626' : '#f97316', name: what }] })), { unit: 'min', labelW: 110, width: 520, valueText: (row) => { const e = S.byEq.find((x) => x.eq === row.label); return `${int(e.min)} min · ${int(e.n)}건`; } })}</div>
      <div><strong class="sub">알람 코드 상위 5개 [min]</strong>${hbars(S.byAlarm.slice(0, 5).map((a) => ({ label: `${a.eq.slice(0, 6)} ${a.code}`, a, segs: [{ v: a.min, color: '#b91c1c', name: a.code }] })), { unit: 'min', labelW: 150, width: 520, valueText: (row) => `${int(row.a.min)} min · ${int(row.a.n)}건` })}</div>
    </div>
    <strong class="sub">시간대별 ${what} 건수 [건] · 빨강 = 가장 많은 시간대 · 연한 배경 = 야간</strong>
    ${columns(S.byHour, hours, { hi: S.peakHour, shade: (h) => (h < 8 || h >= 20 ? '#f1f5f9' : '#ffffff') })}
    ${nDays > 1 ? `<strong class="sub">일자별 ${what} 건수 [건]</strong>${columns(dayIdx.map((d) => S.byDay[d] || 0), dayIdx.map((d) => `${d + 1}일차`), { height: 120, hi: dayIdx.reduce((b, d) => ((S.byDay[d] || 0) > (S.byDay[b] || 0) ? d : b), from) - from })}` : ''}`
    : `<p class="muted" style="margin:0">고른 기간·근무조에 ${what}가 없습니다.</p>`}
  </div>`;
}

function renderLoss() {
  const L = state.loss;
  if (!L.res && !L.busy && !L.err) { if (L.csv && L.name !== LOSS_DEFAULT().name) runLoss('lossAnalyze', L.csv); else runLoss('lossSample'); return; } // 시나리오로 불러온 직접 로그는 그대로 분석
  const r = L.res;
  const mf = r ? state.hours / r.logHours : 1; // 월 환산은 지금 월 가동 시간으로(분석 후 바꿔도 맞게)
  let body = '';
  if (r && r.equipment?.length) {
    const owners = groupOwners(r.owners.buckets, L.ownerOf);
    const top = owners[0];
    const microH = r.equipment.reduce((a, e) => a + e.h.micro, 0);
    const people = r.mttr.peopleMin / 60;
    const effAll = timerCtEffect(r.timers, LOG_MACHINES, MODELS);
    const eff = effAll.filter((x) => x.before !== null);
    const mism = effAll.reduce((a, x) => a + (x.mismatch || 0), 0);
    const bestT = eff.reduce((a, x) => (!a || (x.before - x.all) / x.before > (a.before - a.all) / a.before ? x : a), null);
    const bn = r.bottleneck;
    const bnTop = bn ? [...bn.shares].sort((a, b) => b.total - a.total)[0] : null;
    const eqSel = r.equipment.find((e) => e.eq === L.eq) || r.equipment[0];
    const days = Math.max(1, Math.ceil((r.logHours * 3600 + (r.offsetS || 0)) / 86400)); // 로그 시작 시각 반영
    body = `
    <div class="kpis">
      ${kpi('가장 큰 손실 담당', esc(top.owner), `${f1(top.h * mf)} h/월 · 전체 손실의 ${pct(top.h / Math.max(1e-9, owners.reduce((a, o) => a + o.h, 0)))}`)}
      ${kpi('짧은 정지 [h/월]', f1(microH * mf), `${int(r.equipment.reduce((a, e) => a + e.microN, 0) / days)}회/일 · 기준 ${int(r.threshold.thresholdS)} s 미만 · 일지에 잘 안 남는 손실`, true)}
      ${kpi('사람 배치로 줄일 고장 시간 [h/월]', f1(people * mf), `고장 ${int(r.mttr.stopsN)}건의 인지+이동 시간 합`, true)}
      ${kpi('타이머만 줄여도', bestT ? `CT −${pct((bestT.before - bestT.all) / bestT.before)}` : '–', bestT ? `${esc(bestT.eq)} ${f1(bestT.before)} → ${f1(bestT.all)} s/개 · DOE 검증 후(검증 없이 바로 적용 가능한 항목만: ${bestT.before - bestT.safe > 1e-9 ? `−${pct((bestT.before - bestT.safe) / bestT.before)}` : "효과 없음"})` : '해당 없음')}
    </div>

    <section class="card" aria-label="손실 담당 지도">
      <div class="head"><h2>손실 담당 지도 · 누가 줄일 수 있나</h2><span class="muted">월 환산 h/월 · CAPA 손실은 공정기술만의 일이 아닙니다</span>${agendaBtn({ src: '손실 발굴', title: `가장 큰 손실 담당: ${top.owner}`, detail: `${f1(top.h * mf)} h/월 (${top.parts.slice(0, 2).map((p) => LOSS_BUCKETS[p.key].label).join(', ')})`, owner: AGENDA_OWNERS.includes(top.owner) ? top.owner : '생산기술' })}</div>
      ${hbars(owners.filter((o) => o.h > 0).map((o) => ({ label: o.owner, segs: o.parts.map((p) => ({ v: p.h * mf, color: BUCKET_COLOR[p.key], name: LOSS_BUCKETS[p.key].label })) })), { unit: 'h/월', labelW: 90 })}
      ${legend(Object.entries(LOSS_BUCKETS).map(([k, v]) => [v.label, BUCKET_COLOR[k]]))}
      <details class="more"><summary>담당 바꾸기</summary><div class="ownergrid">${Object.entries(LOSS_BUCKETS).map(([k, v]) => `<label class="f">${esc(v.label)} <select data-owner="${k}">${OWNERS.map((o) => `<option ${L.ownerOf[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`).join('')}</div>
        <p class="muted" style="margin:0">연결 라인의 자재·배출 대기는 라인 병목 설비(${esc(r.mainBn || '–')})만 셉니다. 병목이 아닌 설비의 대기는 여유 시간이라 손실이 아닙니다.</p></details>
    </section>

    <section class="card" aria-label="설비별 시간 구성">
      <div class="head"><h2>설비별 시간 구성</h2><span class="muted">로그 ${f1(r.logHours)} h 기준 [%] · 막대 끝 = 가동률(경고 중 가동 포함)</span></div>
      ${hbars(r.equipment.map((e) => ({ label: e.eq, segs: TIME_PARTS.map(([k, n, c]) => ({ v: (e.h[k] / e.total) * 100, color: c, name: n })), e })), { unit: '%', max: 100, labelW: 110, valueText: (row) => `가동 ${pct(row.e.availability)}` })}
      ${legend(TIME_PARTS.map(([, n, c]) => [n, c]))}
    </section>

    <section class="card" aria-label="상태 타임라인">
      <div class="head"><h2>상태 타임라인</h2>
        <div class="seg" role="group" aria-label="일차">${Array.from({ length: days }, (_, d) => `<button type="button" data-day="${d}" aria-pressed="${L.day === d}">${d + 1}일차</button>`).join('')}</div>
        <div class="seg" role="group" aria-label="구간">${[['day', '하루'], ['dayShift', '주간 8~20시'], ['night', '야간 20~익일 8시']].map(([k, t]) => `<button type="button" data-range="${k}" aria-pressed="${L.range === k}">${t}</button>`).join('')}</div></div>
      ${(() => { const d = Math.min(L.day, days - 1) * 1440; const [a, b] = L.range === 'dayShift' ? [d + 480, d + 1200] : L.range === 'night' ? [d + 1200, d + 1920] : [d, d + 1440]; const off = r.offsetS || 0; const avail = Object.fromEntries(Object.keys(r.bands).map((eq) => [eq, runShare(r.spans[eq], a * 60 - off, b * 60 - off)])); return stateTimeline(r.bands, r.stops, { fromMin: a, toMin: b, offsetS: off, avail }); })()}
      ${legend([...Object.entries(TL_LABEL).map(([k, v]) => [v, TL_COLOR[k]]), ['막대 위 노란 띠 = 황색(경고 중 가동)', '#eab308'], ['막대 아래 주황 눈금 = 짧은 정지 1회', '#f97316']])}
      ${stopSummaryHtml(r, days)}
    </section>

    ${bn ? `<section class="card" aria-label="순간 병목">
      <div class="head"><h2>순간 병목 · 병목은 시간마다 옮겨 다닙니다</h2><span class="muted">라인 3 · 1칸 = 1 h · 가장 오래 쉬지 않고 일한 설비 = 그 순간의 병목</span></div>
      ${hourStrip([...Array(Math.floor((r.offsetS || 0) / 3600)).fill(null), ...bn.hourly], eqColor)}
      ${hbars(bn.shares.map((s) => ({ label: s.eq, segs: [{ v: s.sole * 100, color: eqColor(s.eq), name: '단독 병목' }, { v: s.shifting * 100, color: '#cbd5e1', name: '병목 이동 중' }] })), { unit: '%', max: 100, labelW: 110, valueText: (row, t) => `병목 ${f1(t)}%` })}
      ${legend([...bn.shares.map((s) => [s.eq, eqColor(s.eq)]), ['병목 이동 중(두 설비가 겹침)', '#cbd5e1']])}
      <p class="concl1">개선 1순위: <strong>${esc(bnTop.eq)}</strong> (시간의 ${pct(bnTop.total)}가 병목) · 정적 계산 병목과 다르면 그 시간대를 타임라인에서 확인</p>
    </section>` : ''}

    <section class="card" aria-label="짧은 정지">
      <div class="head"><h2>짧은 정지 · 기준 시간 자동 산정</h2><span class="muted">${esc(r.threshold.reason)}</span></div>
      ${histogram(r.hist, r.threshold.thresholdS)}
      <div class="head"><label class="f">설비 <select id="lossEq">${r.equipment.map((e) => `<option ${e.eq === eqSel.eq ? 'selected' : ''}>${esc(e.eq)}</option>`).join('')}</select></label>
        <span class="muted">${esc(eqSel.eq)} 짧은 정지 ${int(eqSel.microN)}회 · ${f1(eqSel.h.micro * mf)} h/월</span></div>
      <div class="two">
        <div><strong class="sub">알람 코드별 [h/월]</strong>${hbars(eqSel.pareto.slice(0, 6).map((p) => ({ label: p.code, segs: [{ v: p.h * mf, color: PROC_ALARMS.includes(p.code) ? '#fdba74' : '#f97316', name: PROC_ALARMS.includes(p.code) ? '공정 알람' : '설비 알람' }] })), { unit: 'h/월', labelW: 170, width: 520 })}${legend([['설비 알람', '#f97316'], ['공정 알람', '#fdba74']])}</div>
        <div><strong class="sub">언제 많이 나나(일차 × 시각, 횟수)</strong>${heatmap(Array.from({ length: days }, (_, d) => eqSel.heat[d] || new Array(24).fill(0)), { width: 520 })}</div>
      </div>
    </section>

    <section class="card" aria-label="고장 수리 시간 쪼개기">
      <div class="head"><h2>고장 수리 시간 쪼개기 · 어디서 기다리나</h2><span class="muted">고장 ${int(r.mttr.stopsN)}건 평균 [min/건]${r.mttr.missing ? ` · 이벤트 기록이 빠진 ${int(r.mttr.missing)}건 제외` : ''}</span>${agendaBtn({ src: '손실 발굴', title: '고장 호출·이동 시간 줄이기(사람 배치·교육)', detail: `인지+이동 ${f1(people * mf)} h/월`, owner: '설비팀', target: { eq: '', code: '' } })}</div>
      <div class="two">
        <div><strong class="sub">작업자별</strong>${hbars(r.mttr.byOperator.map((o) => ({ label: `${o.key} (${o.n}건)`, segs: MTTR_SEGMENTS.map(([k, n]) => ({ v: o[k], color: SEG_COLOR[k], name: n })) })), { unit: 'min', labelW: 110, width: 520 })}</div>
        <div><strong class="sub">교대별</strong>${hbars(r.mttr.byShift.map((o) => ({ label: `${o.key} (${o.n}건)`, segs: MTTR_SEGMENTS.map(([k, n]) => ({ v: o[k], color: SEG_COLOR[k], name: n })) })), { unit: 'min', labelW: 110, width: 520 })}</div>
      </div>
      ${legend(MTTR_SEGMENTS.map(([k, n]) => [n, SEG_COLOR[k]]))}
      <div class="skills">${r.skills.map((s) => `<div class="skill ${s.flags.length ? 'need' : ''}"><strong>${esc(s.op)}</strong><span class="muted">${int(s.n)}건 · 수리 후 4 h 안 같은 알람 재발 ${pct(s.repeatRate, 0)}</span>${s.flags.length ? s.flags.map((f) => `<span class="bad">▲ ${esc(f.label)} ${f1(f.ratio)}배</span><span>→ ${esc(f.advice)}</span>`).join('') : '<span class="ok">전체 중앙값 수준</span>'}</div>`).join('')}</div>
      <p class="muted" style="margin:0">작업자 ID는 가상값입니다. 사람을 탓하는 표가 아니라 교육·배치를 정하는 표입니다. 실제 도입 시 개인별 기록은 노사 협의·개인정보 동의 확인이 필요할 수 있습니다(법률 판단 아님).</p>
    </section>

    <section class="card" aria-label="황색 경고">
      <div class="head"><h2>황색 → 적색 · 고장 전조</h2><span class="muted">고장 정지 직전 15 min 안에 황색(경고 중 가동)이 있었던 비율</span></div>
      ${hbars(r.yellow.filter((y) => y.bmN > 0).map((y) => ({ label: `${y.eq} (고장 ${y.bmN}건)`, segs: [{ v: (y.bmPreceded || 0) * 100, color: '#facc15', name: '황색 먼저' }] })), { unit: '%', max: 100, labelW: 160, valueText: (row, t) => `${f1(t)}%` })}
      <p class="concl1">황색이 먼저 켜지는 고장이 많은 설비는, 황색이 켜졌을 때 작업자를 미리 부르면 인지·이동 시간을 줄일 수 있습니다.</p>
    </section>

    <section class="card" aria-label="타이머 여유값">
      <div class="head"><h2>타이머 여유값 · 어느 대기 시간부터 줄일까</h2><span class="muted">막대 = 설정값[s] · 진회색 = 실제 최대 · 연회색 = 남길 여유(실제 최대 × 0.2) · 초록 = 줄일 수 있는 폭 · 오른쪽 = 그 타이머만 줄였을 때 설비 CT 변화</span></div>
      ${(() => {
        const items = timerItemEffects(r.timers, LOG_MACHINES, MODELS);
        if (!items.length) return '<p class="muted">타이머 로그가 없습니다.</p>';
        const effOf = (eq) => eff.find((x) => x.eq === eq);
        const groups = [...new Set(items.map((x) => x.eq))].map((eq) => {
          const rows = items.filter((x) => x.eq === eq).sort((a, b) => b.ctGainS - a.ctGainS || b.reduceS - a.reduceS);
          const e = effOf(eq);
          return { eq, best: rows[0].ctGainS, title: eq, sub: e ? `설비 CT ${f1(e.before)} → ${f1(e.all)} s/개 (모두 줄였을 때)` : rows[0].ctBefore == null ? '동작 Sequence 없음 · CT 계산 불가' : `설비 CT ${f1(rows[0].ctBefore)} s/개 · CT 줄일 항목 없음`,
            rows: rows.map((t) => ({ label: t.name || t.step, setpoint: t.setpointS, max: t.maxS, keep: t.keepS, reduce: t.reduceS,
              ctGain: t.ctGainS >= 0.005 ? t.ctGainS : 0, tag: t.safety ? '안전 항목 · 줄이지 않음' : !t.classified ? '분류 필요(name 열)' : (t.quality && t.reduceS > 0 ? 'DOE 검증 필요 · ' : '') + (!t.match ? '설정값 ≠ 동작 시간 · CT 계산 제외' : t.reduceS > 0 ? `${t.setpointS} → ${(t.setpointS - t.reduceS).toFixed(2)} s · ${t.ctGainS >= 0.005 ? `CT −${t.ctGainS.toFixed(2)} s` : 'CT 영향 없음(병목 밖)'}` : '여유 없음(실제 ≈ 설정값)') })) };
        }).sort((a, b) => b.best - a.best);
        return timerBars(groups);
      })()}
      ${mism ? `<p class="bad" style="margin:0">설정값이 동작 Sequence 시간과 다른 타이머 ${mism}건은 기준이 달라 CT 효과에서 뺐습니다.</p>` : ''}
      <p class="concl1">${bestT ? agendaBtn({ src: '손실 발굴', title: `${bestT.eq} 대기 타이머 단축 검토`, detail: `CT ${f1(bestT.before)} → ${f1(bestT.all)} s/개 (DOE 검증 후)`, owner: '공정기술' }) : ''} CT 영향이 있는 것(병목 유닛·임계 경로 안)부터 줄입니다. 'CT 영향 없음'은 줄여도 생산량이 늘지 않습니다. 품질 영향 항목(안정·판분리·건조 등)은 DOE 검증과 고객 변경 승인 확인 후 적용합니다.</p>
    </section>`;
  }
  $main.innerHTML = `
  ${header('④ 손실 발굴 · 왜 자주 멈추나', capaSeg())}
  ${conclusionBar()}
  ${storyBar('loss')}
  <section class="card" aria-label="로그">
    <div class="head"><h2>설비 상태 로그</h2><span class="muted">${r ? `${esc(L.name)} · ${int(r.rowsN)}행 · ${f1(r.logHours / 24)}일 · 설비 ${r.equipment.length}대` : '불러오는 중'}</span>
      <div class="controls">
        <button type="button" class="btn" id="lossSample" ${L.busy ? 'disabled' : ''}>${L.busy ? '분석 중…' : '예시 로그 7일'}</button>
        <label class="btn ghost">상태 로그 CSV<input type="file" id="lossCsv" accept=".csv,text/csv" hidden></label>
        <label class="btn ghost">타이머 CSV<input type="file" id="timerCsv" accept=".csv,text/csv" hidden></label>
        ${L.csv ? '<button type="button" class="btn ghost" id="lossDl">예시 로그 내려받기</button>' : ''}
        <label class="f">짧은 정지 기준 [s] <input type="number" id="lossTh" class="cap-in" min="10" step="10" placeholder="자동" value="${L.thresholdS ?? ''}"></label>
      </div></div>
    ${L.err ? `<ul class="errors" role="alert"><li>${esc(L.err)}</li></ul>` : ''}
    ${r?.errors?.length ? `<ul class="errors" role="status">${r.errors.slice(0, 5).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    <details class="more"><summary>로그 형식·계산 방법</summary>
      <p class="muted mono" style="margin:0">${esc(LOG_HEAD)}<br>state: RUN(녹색·황색) / STOP(적색) / IDLE(소등) · light: G/Y/R/O · reason: BM/PM/SETUP · count_out: 누적 배출 수[개] · event: ${esc(EVENTS.join('/'))} + operator</p>
      <p class="muted" style="margin:0">대기 원인: 앞 설비 누적 배출 − 내 누적 배출 ≤ 0 이면 자재 대기, 내 누적 배출 − 뒤 설비 누적 배출 ≥ 뒤 버퍼 크기면 배출 대기, 나머지는 기타 대기(작업자 부재·자재 없음). 짧은 정지 기준: 정지 시간을 로그 눈금으로 바꿔 두 그룹으로 가장 잘 나뉘는 지점(Otsu), 60~600 s로 제한, 30건 미만이면 300 s. 순간 병목: Active Period Method(Roser·Nakano·Tanaka, 2001·2002). 월 환산 = 로그 값 × 월 가동 시간 ${int(state.hours)} h ÷ 로그 ${r ? f1(r.logHours) : '–'} h.</p>
    </details>
  </section>
  ${convertHtml()}
  ${r && r.equipment?.length ? availLinkHtml(r) : ''}
  ${body}
  ${nextStep('loss')}`;
  bindConvert();
  $main.querySelector('#laApply')?.addEventListener('click', () => { applyLogAvail(); state.flash = '측정 가동률을 ② 라인 CAPA에 반영했습니다'; render(); });
  $main.querySelector('#laUndo')?.addEventListener('click', () => { undoLogAvail(); state.flash = '② 가동률을 반영 전 값으로 되돌렸습니다'; render(); });
  $main.querySelector('#lossSample')?.addEventListener('click', () => { L.name = '예시 로그 7일(합성)'; L.timerCustom = false; L.pendingTimer = ''; state.conv.applied = false; runLoss('lossSample'); });
  $main.querySelector('#lossCsv')?.addEventListener('change', (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 20 * 1024 * 1024) { L.err = '상태 로그는 20 MB까지 읽습니다.'; render(); return; } readText(f, (txt) => { L.name = f.name; L.csv = txt; state.conv.applied = false; runLoss('lossAnalyze', txt); }, 20); });
  $main.querySelector('#timerCsv')?.addEventListener('change', (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 5 * 1024 * 1024) { L.err = '타이머 로그는 5 MB까지 읽습니다.'; render(); return; } readText(f, (txt) => { L.timerCsv = txt; L.timerCustom = true; if (L.csv) runLoss('lossAnalyze', L.csv); }, 5); });
  $main.querySelector('#lossDl')?.addEventListener('click', () => download('state_log_sample.csv', L.csv, 'text/csv'));
  $main.querySelector('#lossTh')?.addEventListener('change', (e) => { const v = e.target.value === '' ? null : Number(e.target.value); L.thresholdS = v && v > 0 ? v : null; if (L.csv) runLoss('lossAnalyze', L.csv); });
  $main.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { L.day = Number(b.dataset.day); render(); }));
  $main.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { L.range = b.dataset.range; render(); }));
  $main.querySelectorAll('[data-sum]').forEach((el) => el.addEventListener('change', () => { const k = el.dataset.sum; L[k] = k === 'sumFrom' || k === 'sumTo' ? Number(el.value) : el.value; if (k === 'sumFrom' && L.sumTo < L.sumFrom) L.sumTo = L.sumFrom; if (k === 'sumTo' && L.sumTo < L.sumFrom) L.sumFrom = L.sumTo; render(); }));
  $main.querySelector('#lossEq')?.addEventListener('change', (e) => { L.eq = e.target.value; render(); });
  $main.querySelectorAll('[data-owner]').forEach((el) => el.addEventListener('change', () => { L.ownerOf = { ...L.ownerOf, [el.dataset.owner]: el.value }; render(); }));
  bindCapaSeg();
}

// ---------- ④ 실제 로그 변환(경광등 신호 → 상태 로그) ----------
const EQ_NAMES = LOG_MACHINES.map((m) => m.eq);
function convertFlowSvg() {
  const box = (x, y, w, t, sub, c) => `<rect x="${x}" y="${y}" width="${w}" height="46" rx="8" fill="${c}" stroke="#94a3b8"/><text x="${x + w / 2}" y="${y + 20}" text-anchor="middle" font-size="12" font-weight="700" fill="#0f172a">${t}</text><text x="${x + w / 2}" y="${y + 36}" text-anchor="middle" font-size="10" fill="#475569">${sub}</text>`;
  const arr = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#64748b" stroke-width="1.5" marker-end="url(#ca)"/>`;
  const src = [['경광등 신호 분기', '빨강·노랑·초록 켜짐/꺼짐', '#dcfce7'], ['배출 센서', '누적 배출 수[개]', '#dcfce7'], ['PLC·설비 통신', '알람 코드(있으면)', '#fef9c3'], ['작업자 입력', '호출·도착·사유', '#fef9c3']];
  return `<svg viewBox="0 0 1000 246" width="100%" role="img" aria-label="실제 로그가 들어오는 길"><defs><marker id="ca" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#64748b"/></marker></defs>
    ${src.map(([t, s, c], i) => box(10, 8 + i * 55, 190, t, s, c) + arr(200, 31 + i * 55, 270, 115)).join('')}
    ${box(275, 70, 200, '원본 CSV', 'time·equipment·r·y·g …', '#f1f5f9')}${box(275, 130, 200, '이 화면에서 변환', '깜빡임 정리·규칙·이름 연결·점검', '#dbeafe')}
    ${arr(475, 115, 540, 115)}${box(545, 92, 180, '상태 로그', 'RUN / STOP / IDLE', '#dbeafe')}${arr(725, 115, 790, 70)}${arr(725, 115, 790, 160)}
    ${box(795, 47, 195, '④ 손실 발굴', '고장·짧은 정지·대기·담당', '#e0e7ff')}${box(795, 137, 195, '② 가동률 · ⑥ 회의 자료', '측정 가동률·원인 TOP 3', '#e0e7ff')}
    <text x="10" y="240" font-size="11" fill="#64748b">초록 = 설비 제어기를 건드리지 않는 방법(먼저 시작) · 노랑 = 설비팀·보안 승인이 필요한 방법</text></svg>`;
}
function convertHtml() {
  const C = state.conv; const k = C.res?.checks;
  const issue = k ? [
    ['시각 형식 오류 [행]', k.badTime, '#dc2626'], ['신호 값 오류 [행]', k.badBits, '#dc2626'], ['순서 뒤바뀜 → 정렬 [행]', k.reordered, '#f59e0b'],
    ['깜빡임 제거 [회]', k.glitches, '#3b82f6'], ['같은 행 중복 제거 [행]', k.dupes, '#3b82f6'], ['배출 수 감소 [회]', k.countDown, '#dc2626'], [`${C.opts.gapH} h 넘게 기록 없음 [구간]`, k.gaps.length, '#f59e0b'],
  ] : [];
  const combLabel = { '○○●': '초록', '○●●': '초록+노랑', '●○○': '빨강', '◐○○': '빨강 점멸', '○○○': '모두 꺼짐', '○●○': '노랑만' };
  return `<section class="card" aria-label="실제 로그 변환">
    <div class="head"><h2>실제 로그 변환 · 경광등 신호 → 상태 로그</h2><span class="muted">현장 데이터가 이 앱에 들어오는 길 · 파일은 브라우저 안에서만 처리</span>
      <div class="controls"><button type="button" class="btn ghost" id="cvSample" ${C.busy ? 'disabled' : ''}>원본 예시 만들기(합성)</button><label class="btn ghost">원본 CSV 올리기<input type="file" id="cvFile" accept=".csv,text/csv" hidden></label><button type="button" class="btn ghost" id="cvTpl">빈 양식 받기</button></div></div>
    ${convertFlowSvg()}
    ${C.err ? `<ul class="errors" role="alert"><li>${esc(C.err)}</li></ul>` : ''}
    ${C.raw ? `<div class="head" style="gap:10px">
      <strong style="font-size:13px">${esc(C.name)}</strong>
      <label class="f">깜빡임 무시 [s 미만] <input type="number" class="cap-in" data-cv-opt="debounceS" min="0" max="10" step="0.5" value="${C.opts.debounceS}"></label>
      <label class="f">노랑만 켜짐 = <select data-cv-opt="yellowOnly">${[['IDLE', '대기'], ['STOP', '정지'], ['RUN', '가동(경고)']].map(([v, t]) => `<option value="${v}" ${C.opts.yellowOnly === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="f">점멸 = <select data-cv-opt="blink"><option value="on" ${C.opts.blink === 'on' ? 'selected' : ''}>켜짐으로</option><option value="off" ${C.opts.blink === 'off' ? 'selected' : ''}>꺼짐으로</option></select></label>
      <label class="f">기록 없음 점검 [h] <input type="number" class="cap-in" data-cv-opt="gapH" min="0.5" step="0.5" value="${C.opts.gapH}"></label>
      <button type="button" class="btn ghost sm" id="cvReset">변환 설정 처음으로</button></div>
    <div class="cvmap"><strong style="font-size:13px">설비 이름 연결</strong> <span class="muted">원본 이름 → 이 앱의 설비(자리). 연결해야 ② 가동률·⑥ 원인 TOP 3와 이어집니다</span>
      <div class="chips">${(k?.names || []).map((n) => `<label class="chip">${esc(n)} → <select data-cv-map="${esc(n)}"><option value="">연결 안 함(원본 이름)</option>${EQ_NAMES.map((e) => `<option ${C.map[n] === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select></label>`).join('')}</div></div>
    ${k ? `<div class="two">
      <div><strong class="sub">데이터 점검 · ${int(k.used)} / ${int(k.read)}행 사용 · ${f1(k.hours / 24)}일</strong>${hbars(issue.map(([l, v, c]) => ({ label: l, segs: [{ v, color: v ? c : '#e2e8f0', name: l }] })), { unit: '', labelW: 190, width: 520, valueText: (_, v) => int(v) })}</div>
      <div><strong class="sub">신호 조합별 행 수 [행] · 규칙: 빨강 > 초록+노랑 > 초록 > 노랑만 > 꺼짐</strong>${hbars(Object.entries(k.combos).sort((a, b) => b[1] - a[1]).map(([c, v]) => ({ label: combLabel[c] || c.replace(/◐/g, '점멸 '), segs: [{ v, color: c[0] !== '○' ? '#dc2626' : c[2] !== '○' ? (c[1] !== '○' ? '#eab308' : '#22c55e') : '#94a3b8', name: c }] })), { unit: '행', labelW: 150, width: 520, valueText: (_, v) => int(v) })}</div></div>
      ${k.badEx.length ? `<p class="muted" style="margin:0">오류 예: ${k.badEx.map(esc).join(' · ')}</p>` : ''}
      ${k.gaps.length ? `<p class="muted" style="margin:0">기록 없는 구간 상위: ${k.gaps.slice(0, 3).map((g) => `${esc(g.eq)} ${esc(g.from)}부터 ${f1(g.hours)} h`).join(' · ')} — 상태 변화가 없어서 정상일 수도 있고, 수집 장치가 멈췄을 수도 있음(확인 필요)</p>` : ''}
      ${k.unmapped.length ? `<p class="bad" style="margin:0">연결 안 된 설비 ${k.unmapped.length}대(${k.unmapped.map(esc).join(', ')}): ④ 분석은 되지만 ②·⑥과 이어지지 않고, 라인 순서가 없어 대기 원인은 '원인 미확인'이 됩니다</p>` : ''}
      ${k.noCount.length ? `<p class="bad" style="margin:0">배출 수가 없는 설비(${k.noCount.map(esc).join(', ')}): 자재·배출 대기를 나눌 수 없습니다(배출 센서 필요)</p>` : ''}
      <div class="head" style="gap:8px"><button type="button" class="btn" id="cvApply" ${state.loss.busy ? 'disabled' : ''}>${C.applied ? '✓ 이 변환 결과로 분석 중 · 설정을 바꾸면 자동으로 다시 분석' : '이 변환 결과로 ④ 분석하기 →'}</button><button type="button" class="btn ghost" id="cvDl">변환 결과 내려받기</button>
        <span class="muted">경광등만으로는 알람 코드·정지 사유를 알 수 없습니다(PLC·작업자 입력이 있어야 '고장 TOP 알람'이 나옴)</span></div>` : '<p class="muted">변환 중…</p>'}` : '<p class="muted" style="margin:0">원본 예시를 만들거나 원본 CSV를 올리면 변환·점검 결과가 여기에 나옵니다. 원본 머리글: <span class="mono">time,equipment,r,y,g</span> (+ count_out, alarm_code, reason, event, operator) · 신호 값 0/1/B(점멸)</p>'}
  </section>`;
}
function runConvert() {
  const C = state.conv; if (!C.raw) return;
  const req = (C.req = (C.req || 0) + 1);
  C.busy = true;
  runJob('convertJob', [C.raw, { ...C.opts, map: C.map }]).then((r) => {
    if (req !== C.req) return;
    C.busy = false;
    if (r.errors?.length) { C.err = r.errors.join(' / '); C.res = null; render(); return; }
    C.err = ''; C.res = r;
    if (C.applied) { state.loss.name = `변환한 로그 · ${C.name}`; state.loss.csv = r.csv; runLoss('lossAnalyze', r.csv); return; } // 연결: 설정이 바뀌면 분석도 다시
    render();
  }).catch((e) => { if (req !== C.req) return; C.busy = false; C.err = e.message; render(); });
}
function autoMap(names) {
  const rev = Object.fromEntries(Object.entries(RAW_NAMES_UI).map(([a, b]) => [b, a]));
  return Object.fromEntries(names.map((n) => [n, EQ_NAMES.includes(n) ? n : rev[n] || '']).filter(([, v]) => v));
}
function bindConvert() {
  const C = state.conv;
  const load = (text, name) => { C.raw = text; C.name = name; C.applied = false; C.res = null; C.err = ''; C.map = {};
    const head = text.slice(0, text.indexOf('\n')).toLowerCase().split(',').map((x) => x.trim()); const ei = head.indexOf('equipment');
    if (ei >= 0) { const names = new Set(); for (const l of text.split(/\r?\n/).slice(1, 20000)) { const v = l.split(',')[ei]; if (v) names.add(v.trim()); } C.map = autoMap([...names]); }
    runConvert(); render(); };
  $main.querySelector('#cvSample')?.addEventListener('click', () => { C.busy = true; render(); runJob('rawSample', []).then((t) => { C.busy = false; load(t, '경광등 원본 예시 7일(합성)'); }).catch((e) => { C.busy = false; C.err = e.message; render(); }); });
  $main.querySelector('#cvFile')?.addEventListener('change', (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 30 * 1024 * 1024) { C.err = '원본은 30 MB까지 읽습니다.'; render(); return; } f.text().then((t) => load(t, f.name)); });
  $main.querySelector('#cvTpl')?.addEventListener('click', () => download('경광등_원본_양식.csv', `${RAW_HEAD}\n2026-12-01 08:00:00.000,EQ-01,0,0,1,0,,,,\n2026-12-01 08:05:12.000,EQ-01,1,0,0,152,E-201,,,\n`, 'text/csv'));
  $main.querySelectorAll('[data-cv-opt]').forEach((el) => el.addEventListener('change', () => { const k = el.dataset.cvOpt; C.opts[k] = el.tagName === 'SELECT' ? el.value : Math.max(0, Number(el.value) || 0); runConvert(); }));
  $main.querySelectorAll('[data-cv-map]').forEach((el) => el.addEventListener('change', () => { if (el.value) C.map[el.dataset.cvMap] = el.value; else delete C.map[el.dataset.cvMap]; runConvert(); }));
  $main.querySelector('#cvReset')?.addEventListener('click', () => { C.opts = { ...CONVERT_DEFAULTS }; runConvert(); });
  $main.querySelector('#cvApply')?.addEventListener('click', () => { if (!C.res) return; C.applied = true; state.loss.name = `변환한 로그 · ${C.name}`; state.loss.csv = C.res.csv; state.loss.timerCsv = ''; state.loss.timerCustom = false; state.loss.pendingTimer = ''; runLoss('lossAnalyze', C.res.csv); });
  $main.querySelector('#cvDl')?.addEventListener('click', () => C.res && download('변환_상태로그.csv', C.res.csv, 'text/csv'));
}

// ---------- 공통: ④ 측정 가동률 → ② 라인 CAPA 연결 ----------
// 측정 가동률 = RUN ÷ (RUN + STOP) (대기 제외 · PM·모델 교체 정지 포함 = ②의 '가동률 = 계획 정지 + 고장'과 같은 정의)
function measuredAvail(res) {
  const out = [];
  for (const m of LOG_MACHINES) {
    if (!res?.stops?.[m.eq]) continue;
    let a = null; try { a = effectMetrics(res, { eq: m.eq }).avail; } catch { /* 없음 */ }
    const cid = SLOTS[m.slot]?.cell; if (!cid || a === null) continue;
    const i = cellOf(cid).slots.indexOf(m.slot); const st = state.cellSteps[cid][i];
    out.push({ slot: m.slot, eq: m.eq, cid, step: st, input: st.availability, measured: a });
  }
  return out;
}
function applyLogAvail() {
  const res = state.loss.res; const rows = measuredAvail(res);
  for (const r of rows) {
    if (!(r.measured > 0)) continue; // 내내 정지(0 %)는 CAPA 계산에 넣을 수 없어 반영하지 않고 화면에 알림
    const base = state.logAvail[r.slot]?.base ?? r.step.availability;
    r.step.availability = r.measured;
    state.logAvail[r.slot] = { base, result: r.measured };
  }
  state.logAvailAuto = true;
}
function undoLogAvail() {
  for (const [slot, v] of Object.entries(state.logAvail)) {
    const cid = SLOTS[slot]?.cell; if (!cid) continue;
    const st = state.cellSteps[cid][cellOf(cid).slots.indexOf(slot)];
    if (st && Math.abs(st.availability - v.result) < 1e-9) st.availability = v.base; // 그 사이 손으로 고쳤으면 건드리지 않음
  }
  state.logAvail = {}; state.logAvailAuto = false;
}
function availLinkHtml(res) {
  const rows = measuredAvail(res);
  if (!rows.length) return '<section class="card" aria-label="측정 가동률 연결"><p class="muted" style="margin:0">로그 설비 이름이 이 앱 설비와 연결되지 않아 ② 라인 CAPA로 넘길 측정 가동률이 없습니다(위 변환에서 이름 연결).</p></section>';
  const applied = state.logAvailAuto;
  const warn = rows.filter((r) => r.measured > 0 && r.step.plannedH > (1 - r.measured) * state.hours + 1e-9);
  const zero = rows.filter((r) => !(r.measured > 0));
  return `<section class="card" aria-label="측정 가동률 연결">
    <div class="head"><h2>② 라인 CAPA와 연결 · 가정 가동률 vs 로그로 잰 가동률 [%]</h2><span class="muted">측정 = RUN ÷ (RUN + STOP), 대기 제외 · 계획 정지 포함</span>
      <div class="controls"><button type="button" class="btn" id="laApply">${applied ? '✓ 반영 중 · 로그가 바뀌면 자동 갱신' : '측정 가동률을 ② 라인 CAPA에 반영 →'}</button>${Object.keys(state.logAvail).length ? '<button type="button" class="btn ghost" id="laUndo">반영 되돌리기</button>' : ''}</div></div>
    ${beforeAfter(rows.map((r) => ({ label: `${r.eq}`, a: (state.logAvail[r.slot]?.base ?? r.input) * 100, b: r.measured * 100, hi: Math.abs(r.measured - (state.logAvail[r.slot]?.base ?? r.input)) > 0.03 })), { unit: '%', labelW: 130, width: 1000 })}
    ${legend([['회색 = ② 가정값(반영 전)', '#94a3b8'], ['파랑 = 로그 측정값', '#1d4ed8'], ['주황 = 가정과 3 %p 넘게 차이', '#c2410c']])}
    ${zero.length ? `<p class="bad" style="margin:0">로그 기간 내내 정지(가동률 0 %)인 설비: ${zero.map((r) => esc(r.eq)).join(', ')} → CAPA 계산에 0 %를 넣을 수 없어 반영하지 않았습니다(설비 상태·로그 확인 필요).</p>` : ''}
    ${warn.length ? `<p class="bad" style="margin:0">측정 가동률이 높아 계획 정지[h/월]가 비가동 한도를 넘는 단계: ${warn.map((r) => esc(r.step.name)).join(', ')} → ② 시뮬레이션 입력의 계획 정지를 확인하세요.</p>` : ''}
    <p class="muted" style="margin:0">반영하면 ② 라인 CAPA·병목, ① 투자 우선순위, ⑥ 원인 TOP 3가 측정값으로 다시 계산됩니다 · ⑤ 비가동 반영값보다 나중에 누른 쪽이 남습니다</p>
  </section>`;
}

// ---------- 공통: 수정됨 표시 · 리셋(1차 대응: 값은 이 화면에만 있고, 언제든 처음값으로) ----------
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function viewDirty(view) {
  if (view === 'layout') return !sameJson(state.selection, DEFAULT_SELECTION) || Object.keys(state.draft).length > 0 || CELLS.some((c) => state.cellDemand[c.id] !== c.demand || state.cellMargin[c.id] !== c.marginWon) || state.budgetM !== 800 || state.pfOnlyFit;
  if (view === 'line') return state.hours !== HOURS || !sameJson(state.sim, SIM_DEFAULT()) || CELLS.some((c) => !sameJson(state.cellMix[c.id], MIX_DEFAULT()) || state.cellPlan[c.id] !== null) || CELLS.some((c) => !sameJson(state.cellSteps[c.id], defaultCellSteps(c.id, state.selection)));
  if (view === 'seq') return Object.values(state.seqEdits).some((e) => Object.keys(e).length > 0) || state.equipSel !== state.selection.AOI || state.equips.length !== equipList().length || !!state.autoText || Object.values(state.audit).some(Boolean);
  if (view === 'down') { const d = DT_DEFAULT(); return ['csv', 'autoRemainPct', 'lossWonPerHour', 'kitInvestM', 'lineStep'].some((k) => state.dt[k] !== d[k]) || Object.keys(state.dtApplied).length > 0; }
  if (view === 'loss') { const d = LOSS_DEFAULT(); return state.loss.name !== d.name || state.loss.thresholdS !== null || !sameJson(state.loss.ownerOf, d.ownerOf) || !!state.conv.raw || Object.keys(state.logAvail).length > 0; }
  return false;
}
function undoDtApplied() {
  for (const [name, v] of Object.entries(state.dtApplied)) for (const c of CELLS) for (const st of state.cellSteps[c.id]) {
    if (st.name !== name) continue;
    if (Math.abs(st.availability - v.result) < 1e-9) st.availability = v.base; // 그 뒤 손으로 고친 값은 그대로
    // ④ 측정 반영이 ⑤ 결과 위에 덮였으면, ④의 '원래 값'을 ⑤ 이전 값으로 바꿔 둔다(둘 다 되돌려도 ⑤ 개선이 살아나지 않게)
    for (const [slot, la] of Object.entries(state.logAvail)) if (SLOTS[slot]?.stepName === name && Math.abs(la.base - v.result) < 1e-9) la.base = v.base;
    if (v.basePlan && v.resultPlan && st.plannedH === v.resultPlan.h && st.plannedPerMonth === v.resultPlan.n) { st.plannedH = v.basePlan.h; st.plannedPerMonth = v.basePlan.n; }
  }
  state.dtApplied = {};
}
function resetView(view) {
  if (view === 'layout') {
    state.selection = { ...DEFAULT_SELECTION }; state.draft = {}; state.history = []; state.swapSim = null; state.budgetM = 800; state.pfOnlyFit = false;
    for (const c of CELLS) { state.cellDemand[c.id] = c.demand; state.cellMargin[c.id] = c.marginWon; state.cellSteps[c.id] = defaultCellSteps(c.id); }
    state.dtApplied = {}; state.logAvail = {}; state.logAvailAuto = false; syncEquip(Object.keys(SLOTS));
  }
  if (view === 'line') {
    state.hours = HOURS; state.sim = SIM_DEFAULT(); state.simRes = null; state.sweepRes = null; state.invRes = null; state.sensRes = null; state.scenRes = null; state.invOpts = null; state.invOptsEdited = false; state.cellMix = Object.fromEntries(CELLS.map((c) => [c.id, MIX_DEFAULT()])); state.mixView = 'all'; state.cellPlan = Object.fromEntries(CELLS.map((c) => [c.id, null]));
    for (const c of CELLS) state.cellSteps[c.id] = defaultCellSteps(c.id, state.selection);
    state.dtApplied = {}; state.logAvail = {}; state.logAvailAuto = false;
  }
  if (view === 'seq') { state.seqEdits = Object.create(null); state.equips = equipList(); selectEquip(state.selection.AOI); state.autoText = ''; state.audit = { owner: '', actionDate: '', vendor: '', workHours: '' }; state.kbFilter = { q: '', from: '', to: '' }; state.seqOpen = false; }
  if (view === 'down') { undoDtApplied(); state.dt = DT_DEFAULT(); }
  if (view === 'loss') { undoLogAvail(); state.loss = LOSS_DEFAULT(); state.conv = { raw: '', name: '', opts: { ...CONVERT_DEFAULTS }, map: {}, res: null, busy: false, err: '', applied: false }; }
}
// ---------- 시나리오 파일(입력값만 · 결과는 같은 입력이면 다시 계산됨) ----------
const localTime = (iso) => { const t = new Date(iso); return Number.isFinite(t.getTime()) ? t.toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; };
function scenarioCtx() {
  return { cells: CELLS, slots: SLOTS, models: MODELS, defaultSteps: Object.fromEntries(CELLS.map((c) => [c.id, defaultCellSteps(c.id)])), equipIds: equipList().map((e) => e.id) /* 기본 설비만(직접 등록한 설비는 customEquips로 따로 검사) */, ownerKeys: Object.keys(LOSS_BUCKETS), owners: OWNERS, sampleLossName: LOSS_DEFAULT().name };
}
function scenarioData() {
  const L = state.loss; const sample = L.name === LOSS_DEFAULT().name;
  const d = state.dt;
  return JSON.parse(JSON.stringify({
    hours: state.hours, cellSel: state.cellSel, cellSteps: state.cellSteps, cellMix: state.cellMix, cellPlan: state.cellPlan, cellDemand: state.cellDemand, cellMargin: state.cellMargin, selection: state.selection,
    budgetM: state.budgetM, sim: state.sim, invOpts: state.invOpts, pfOnlyFit: state.pfOnlyFit,
    dt: { csv: d.csv, name: d.name, autoRemainPct: d.autoRemainPct, lossWonPerHour: d.lossWonPerHour, kitInvestM: d.kitInvestM, lineStep: d.lineStep },
    dtApplied: state.dtApplied, logAvail: state.logAvail, logAvailAuto: state.logAvailAuto,
    loss: { name: L.name, thresholdS: L.thresholdS, ownerOf: L.ownerOf, csv: sample ? '' : L.csv, timerCsv: sample && !L.timerCustom ? '' : L.timerCsv, timerCustom: !!L.timerCustom }, // 예시 로그는 같은 seed로 다시 만든다(직접 넣은 타이머는 남김)
    customEquips: state.equips.filter((e) => e.csv).map((e) => ({ id: e.id, name: e.name, csv: e.csv })),
    seqEdits: state.seqEdits, equipSel: state.equipSel, seqPipeline: state.seqPipeline,
  }));
}
function applyScenario(data) {
  resetAll();
  state.hours = data.hours; state.cellSel = data.cellSel; state.selection = { ...data.selection };
  state.cellSteps = JSON.parse(JSON.stringify(data.cellSteps)); state.cellMix = JSON.parse(JSON.stringify(data.cellMix)); state.mixView = 'all'; state.cellPlan = JSON.parse(JSON.stringify(data.cellPlan)); state.cellDemand = { ...data.cellDemand }; state.cellMargin = { ...data.cellMargin };
  state.budgetM = data.budgetM; state.sim = { ...data.sim }; state.invOpts = data.invOpts ? data.invOpts.map((o) => ({ ...o })) : null; state.invOptsEdited = !!data.invOpts; state.pfOnlyFit = data.pfOnlyFit;
  state.dt = { ...DT_DEFAULT(), ...data.dt }; state.dtApplied = JSON.parse(JSON.stringify(data.dtApplied));
  state.logAvail = JSON.parse(JSON.stringify(data.logAvail)); state.logAvailAuto = data.logAvailAuto;
  const sampleLog = data.loss.name === LOSS_DEFAULT().name;
  state.loss = { ...LOSS_DEFAULT(), name: data.loss.name, thresholdS: data.loss.thresholdS, ownerOf: { ...LOSS_DEFAULT().ownerOf, ...data.loss.ownerOf }, csv: data.loss.csv, timerCsv: data.loss.timerCsv, timerCustom: !!data.loss.timerCustom,
    pendingTimer: sampleLog && data.loss.timerCustom ? data.loss.timerCsv : '' }; // 예시 로그를 다시 만든 뒤 직접 넣은 타이머로 다시 분석
  for (const e of data.customEquips || []) state.equips.push({ id: e.id, name: e.name, steps: parseSequenceCsv(e.csv).steps, drawing: null, csv: e.csv });
  state.seqEdits = Object.create(null);
  for (const [eq, steps] of Object.entries(data.seqEdits)) { const o = Object.create(null); for (const [k, v] of Object.entries(steps)) o[k] = { ...v }; state.seqEdits[eq] = o; }
  selectEquip(data.equipSel); state.seqPipeline = data.seqPipeline;
  state.flash = '';
}
function saveScenario() {
  const data = scenarioData();
  const r = cleanScenarioData(data, scenarioCtx());
  if (r.errors.length) { state.scenMsg = { ok: false, lines: ['지금 입력값에 오류가 있어 저장하지 않았습니다. 고친 뒤 다시 저장하세요.', ...r.errors.slice(0, 6)] }; render(); return; }
  const now = new Date(); const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}`;
  const changed = Object.entries(state.selection).filter(([k, v]) => DEFAULT_SELECTION[k] !== v).map(([, v]) => MODELS.find((m) => m.id === v)?.name || v);
  const dem = CELLS.filter((c) => state.cellDemand[c.id] !== c.demand).map((c) => `${c.name.split('·')[0].trim()} 수요 ${int(state.cellDemand[c.id])}`);
  const edited = CELLS.filter((c) => !sameJson(state.cellSteps[c.id], defaultCellSteps(c.id, state.selection))).map((c) => `${c.name.split('·')[0].trim()} 조건 수정`);
  const what = [...changed.map((x) => `${x} 적용`), ...dem, ...edited];
  const name = `${what.length ? what.slice(0, 3).join(' · ') + (what.length > 3 ? ` 외 ${what.length - 3}건` : '') : '처음값'} · ${stamp}`;
  const blob = new Blob([makeScenario(r.data, { name, savedAt: now.toISOString() })], { type: 'application/json' });
  if (blob.size > SCENARIO_MAX_BYTES) { state.scenMsg = { ok: false, lines: [`시나리오 파일이 ${f1(blob.size / 1024 / 1024)} MB로 불러오기 한도(${SCENARIO_MAX_BYTES / 1024 / 1024} MB)를 넘어 저장하지 않았습니다.`, '직접 등록한 설비나 직접 넣은 로그를 줄여 주세요.'] }; render(); return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `capa-scenario-${stamp}.json`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  state.scenMsg = { ok: true, lines: [`시나리오 파일을 내려받았습니다: capa-scenario-${stamp}.json`, `이름: ${name} · 결과(시뮬레이션·분석)는 저장하지 않고, 불러오면 같은 입력으로 다시 계산합니다.`] };
  render();
}
function readScenarioFile(file, done) {
  if (!file) return;
  if (file.size > SCENARIO_MAX_BYTES) { state.scenMsg = { ok: false, lines: [`파일이 너무 큽니다(최대 ${SCENARIO_MAX_BYTES / 1024 / 1024} MB).`] }; render(); return; }
  const fr = new FileReader();
  fr.onload = () => { try { done(parseScenario(String(fr.result), scenarioCtx()), file.name); } catch (e) { state.scenMsg = { ok: false, lines: [`불러오지 못했습니다(${file.name}): 바뀐 값은 없습니다.`, ...String(e.message).split('\n')] }; render(); } };
  fr.onerror = () => { state.scenMsg = { ok: false, lines: ['파일을 읽지 못했습니다.'] }; render(); };
  fr.readAsText(file);
}
function loadScenario(file) {
  readScenarioFile(file, (p, fname) => {
    state.scenUndo = scenarioData();
    applyScenario(p.data);
    state.scenMsg = { ok: true, undo: true, lines: [`불러왔습니다: ${p.name || fname}${p.savedAt && localTime(p.savedAt) ? ` (저장 ${localTime(p.savedAt)})` : ''}`, '모든 화면이 이 입력값으로 바뀌었고, 결과는 다시 계산합니다.', ...p.warnings.slice(0, 4).map((w) => `참고: ${w}`)] };
    render();
  });
}

// ⑥ 시나리오 비교: 지금 화면 vs 파일(셀별 정적 CAPA · 병목 · 수요 대비)
function scenCompareHtml() {
  const c = state.scenCmp;
  const head = `<div class="head"><h2>시나리오 비교 · 지금 화면 vs 저장한 파일</h2><span class="muted">정적 CAPA 기준 · 파일을 골라도 지금 값은 바뀌지 않음('이 파일 불러오기'를 눌러야 바뀜)</span>
    <div class="controls no-print"><label class="btn ghost" for="cmpFile">비교할 시나리오 파일 고르기</label><input type="file" id="cmpFile" accept=".json,application/json" class="sr-only">${c ? '<button type="button" class="btn ghost" id="cmpLoad">이 파일 불러오기</button><button type="button" class="btn ghost" id="cmpClear">비교 닫기</button>' : ''}</div></div>`;
  if (!c) return `<section class="card" aria-label="시나리오 비교">${head}<p class="muted" style="margin:0">위 '시나리오 저장'으로 A안·B안을 파일로 남긴 뒤, 여기서 하나를 골라 지금 화면과 나란히 봅니다.</p></section>`;
  let rows;
  try { rows = compareScenarios({ hours: state.hours, cellSteps: state.cellSteps, cellDemand: state.cellDemand, cellMix: state.cellMix }, c.data, CELLS); } catch (e) { return `<section class="card" aria-label="시나리오 비교">${head}<ul class="errors" role="alert"><li>${esc(e.message)}</li></ul></section>`; }
  return `<section class="card" aria-label="시나리오 비교">${head}
    <p style="margin:4px 0 8px"><strong>파일: ${esc(c.name)}</strong>${c.savedAt && localTime(c.savedAt) ? ` <span class="muted">(저장 ${esc(localTime(c.savedAt))})</span>` : ''}</p>
    <div class="kpis">${kpi('수요 미달 셀 [곳]', `${rows.filter((r) => r.shortA > 0).length} → <strong>${rows.filter((r) => r.shortB > 0).length}</strong>`, '지금 → 파일')}${kpi('병목이 바뀐 셀 [곳]', `${rows.filter((r) => r.bnA !== r.bnB).length}`, rows.filter((r) => r.bnA !== r.bnB).map((r) => esc(r.name.split('·')[0].trim())).join(' · ') || '없음')}</div>
    ${(() => { const rr = rows.filter((r) => r.demandA > 0 && r.demandB > 0); const skip = rows.length - rr.length; // 셀마다 규모가 달라 CAPA ÷ 수요[%]로 맞춰 본다(수요 0인 셀은 비율을 내지 않음)
      return `<p class="muted" style="margin:0 0 4px">CAPA ÷ 수요 [%] · 100 % 미만 = 수요 못 맞춤${skip ? ` · 수요 0인 셀 ${skip}곳은 아래 목록에만` : ''}</p><div class="scroll">${beforeAfter(rr.map((r) => ({ label: r.name.split('·')[0].trim(), a: (r.capA / r.demandA) * 100, b: (r.capB / r.demandB) * 100, hi: r.capB < r.demandB })), { unit: '%', aText: '지금', bText: '파일', labelW: 110, ref: { v: 100, label: '수요 100 %' }, title: `시나리오 비교: 셀별 CAPA 대 수요 비율, 지금 대 파일 ${c.name}` })}</div>`; })()}
    ${legend([['지금 화면', '#94a3b8'], ['파일(지금보다 크거나 같음)', '#1d4ed8'], ['파일(지금보다 작음)', '#c2410c']])}
    <ul class="flipl">${rows.map((r) => `<li><strong>${esc(r.name)}</strong>: CAPA ${int(r.capA)} → ${int(r.capB)} 개/월 · 수요 ${int(r.demandA)}${r.demandB !== r.demandA ? ` → ${int(r.demandB)}` : ''} 개/월 · 병목 ${esc(r.bnA)}${r.bnB !== r.bnA ? ` → <strong class="bad">${esc(r.bnB)}</strong>` : ''}</li>`).join('')}</ul>
  </section>`;
}

function resetAll() {
  jobGen++; state.simBusy = ''; state.simErr = ''; // 진행 중이던 계산 결과는 버림
  for (const v of ['loss', 'down', 'seq', 'line', 'layout']) resetView(v);
  state.repCell = ''; state.flash = '모든 화면을 처음값으로 되돌렸습니다(회의 안건은 기록이라 남김 · ⑥에서 따로 지울 수 있음)';
}

// ---------- ⑥ 회의 자료 ----------
// 한눈에(셀별 CAPA ÷ 수요 차트) → 셀을 누르거나 마우스를 올리면 '왜 부족한가 TOP 3' → 안건 진척 관리
const EQ_LOSS_LABEL = { bm: '고장', micro: '짧은 정지', pm: 'PM', setup: '모델 교체', starved: '자재 대기', blocked: '배출 대기', idle_other: '기타 대기', idle_unknown: '원인 미확인 대기' };
function cellWhy(c) {
  const lc = lineCapacity(effSteps(c.id), state.hours, state.cellDemand[c.id]);
  const bi = lc.rows.findIndex((x) => x.name === lc.bottleneck);
  const sid = c.slots[bi]; const model = state.selection[sid];
  let inner = null;
  // 설비 안 병목 유닛은 지금 단계 CT가 그 설비 동작 분석 CT와 같을 때만 원인으로 든다(화면에서 CT를 고쳤거나 다른 Sequence를 반영했으면 근거가 다름)
  try { const ic = innerImprovedCt(MODELS, model); const cur = lc.rows[bi].ctMin * 60; if (ic && Math.abs(cur - ic.ctS) <= 1e-6 * Math.max(1, ic.ctS)) inner = { unit: ic.unit, improvedCtS: ic.improvedCtS }; } catch { /* 계산 못 하면 생략 */ }
  let loss = []; let alarm = null;
  const r = state.loss.res;
  const lm = LOG_MACHINES.find((m) => m.slot === sid);
  if (r && lm) {
    const mf = state.hours / r.logHours;
    const e = r.equipment.find((x) => x.eq === lm.eq);
    if (e) loss = Object.entries(e.h).filter(([k]) => EQ_LOSS_LABEL[k]).map(([k, h]) => ({ label: EQ_LOSS_LABEL[k] || k, hPerMonth: h * mf })).filter((x) => x.hPerMonth > 0).sort((a, b) => b.hPerMonth - a.hPerMonth);
    const days = Math.max(1, Math.ceil((r.logHours * 3600 + (r.offsetS || 0)) / 86400));
    const S = stopSummary(r.stops, { fromDay: 0, toDay: days - 1, offsetS: r.offsetS || 0 });
    const a = S.byAlarm.find((x) => x.eq === lm.eq);
    if (a) alarm = { code: a.code, n: a.n, min: a.min, minPerMonth: a.min * mf };
  }
  const w = whyShort({ rows: lc.rows, demand: state.cellDemand[c.id], hours: state.hours, inner, loss, alarm });
  return { ...w, sid, model, cell: c, demand: state.cellDemand[c.id], eqName: lm?.eq || lc.bottleneck };
}
// 원인 → 효과 확인 대상(로그로 다시 잴 수 있는 것만): 고장 알람 = 그 설비·알람, 가동률 = 그 설비 고장 전체
function whyTarget(w, t) {
  if (!LOG_MACHINES.some((m) => m.eq === w.eqName)) return {};
  if (t.key === 'alarm') return { target: { eq: w.eqName, code: t.code || '' } };
  if (t.key === 'avail') return { target: { eq: w.eqName, code: '' } };
  return {};
}
function whyText(w) {
  return `${w.cell.name.split('·')[0].trim()}: CAPA ${int(w.capacity)} / 수요 ${int(w.demand)} 개/월 · 병목 ${w.bottleneck}\n${w.top.map((t, i) => `${i + 1}. ${t.title} — 풀면 +${int(t.lineGain)} 개/월`).join('\n')}`;
}
function cellBars(whys, selId) {
  const W = 1000; const L = 190; const R = 250; const rowH = 46; const plotW = W - L - R;
  const ratioOf = (w) => (w.demand > 0 ? w.capacity / w.demand : null); // 수요 0인 셀은 비율 없음(눈금에서 뺌)
  const M = Math.min(3, Math.max(1.2, ...whys.map(ratioOf).filter((v) => v !== null)));
  const x = (v) => L + (v / M) * plotW;
  const p = [`<line x1="${x(1)}" y1="4" x2="${x(1)}" y2="${whys.length * rowH + 6}" stroke="#dc2626" stroke-width="2" stroke-dasharray="5 3"/><text x="${x(1)}" y="${whys.length * rowH + 20}" text-anchor="middle" font-size="12" fill="#dc2626">수요 100 %</text>`];
  whys.forEach((w, i) => {
    const y = 8 + i * rowH; const ratio = ratioOf(w); const short = ratio !== null && ratio < 1;
    p.push(`<g data-repcell="${esc(w.cell.id)}" role="button" tabindex="0" style="cursor:pointer" aria-label="${esc(w.cell.name)} 왜 부족한가 보기">
      <title>${esc(whyText(w))}\n(누르면 자세히)</title>
      <rect x="0" y="${y - 4}" width="${W}" height="${rowH - 2}" rx="6" fill="${w.cell.id === selId ? '#eff6ff' : 'transparent'}"/>
      <text x="${L - 10}" y="${y + 12}" text-anchor="end" font-size="14" font-weight="700" fill="#0f172a">${esc(w.cell.name.split('·')[0].trim())}</text>
      <text x="${L - 10}" y="${y + 29}" text-anchor="end" font-size="11" fill="#64748b">병목 ${esc(w.bottleneck)}</text>
      <rect x="${L}" y="${y}" width="${plotW}" height="26" rx="4" fill="#f1f5f9"/>
      ${ratio === null ? `<text x="${L + 8}" y="${y + 18}" font-size="12" fill="#64748b">수요 0 · 비율 없음</text>` : `<rect x="${L}" y="${y}" width="${Math.max(2, x(Math.min(ratio, M)) - L)}" height="26" rx="4" fill="${short ? '#dc2626' : '#16a34a'}"/>
      <text x="${x(Math.min(ratio, M)) + 8}" y="${y + 18}" font-size="13" font-weight="700" fill="${short ? '#b91c1c' : '#15803d'}">${Math.round(ratio * 100)} %${ratio > M ? ' ›' : ''}</text>`}
      <text x="${W - R + 20}" y="${y + 12}" font-size="12" fill="#0f172a">${int(w.capacity)} / ${int(w.demand)} ${esc(w.cell.unit)}/월</text>
      <text x="${W - R + 20}" y="${y + 29}" font-size="12" font-weight="700" fill="${short ? '#b91c1c' : '#15803d'}">${short ? `부족 ${int(w.shortfall)} ${esc(w.cell.unit)}/월 · 원인 보기 ›` : '수요 충족'}</text></g>`);
  });
  return `<svg viewBox="0 0 ${W} ${whys.length * rowH + 26}" width="100%" role="img" aria-label="셀별 CAPA ÷ 수요">${p.join('')}</svg>`;
}
function whyPanel(w) {
  const c = w.cell; const label = c.name.split('·')[0].trim();
  const nextBtn = (t) => {
    if (t.view === 'seq') return state.equips.some((e) => e.id === w.model) ? `<button type="button" class="btn ghost sm" data-next="seq" data-equip="${esc(w.model)}">③ 설비 동작에서 보기 →</button>` : '';
    if (t.view === 'loss') return '<button type="button" class="btn ghost sm" data-next="loss">④ 손실 발굴에서 보기 →</button>';
    return `<button type="button" class="btn ghost sm" data-next="line" data-cell="${esc(c.id)}">② 라인 CAPA에서 보기 →</button>`;
  };
  const owner = (t) => (t.key === 'inner' ? '공정기술' : t.key === 'rework' ? '품질' : t.key === 'alarm' ? '설비팀' : '생산기술');
  return `<div class="whypanel" id="why">
    <div class="head"><h3 class="sub" style="margin:0">${esc(label)} · 왜 ${w.shortfall > 0 ? `부족한가 (부족 ${int(w.shortfall)} ${esc(c.unit)}/월)` : '여유가 적은가'}</h3>
      <span class="muted">병목 ${esc(w.bottleneck)}의 원인을 하나씩 풀면 라인이 늘어나는 양[${esc(c.unit)}/월] · 다음 병목·수요에서 막히는 만큼까지만 · 큰 순서 TOP 3</span>
      <button type="button" class="btn ghost sm" id="whyLink">이 요약 링크 복사</button></div>
    ${w.top.length ? hbars(w.top.map((t, i) => ({ label: `${i + 1}. ${t.title}`.slice(0, 22), t, segs: [{ v: t.lineGain, color: ['#b91c1c', '#ea580c', '#f59e0b'][i], name: t.title }] })), { unit: `${c.unit}/월`, labelW: 220, width: 1000, max: Math.max(w.shortfall, ...w.top.map((t) => t.lineGain)) * 1.35 || 1, refLine: w.shortfall > 0 ? { v: w.shortfall, label: `부족분 ${int(w.shortfall)}` } : null, valueText: (r) => `+${int(r.t.lineGain)}${r.t.coverShort !== null ? ` · 부족분의 ${Math.round(r.t.coverShort * 100)} %` : ''}` }) : '<p class="muted">계산할 원인이 없습니다.</p>'}
    <div class="reasons">${w.top.map((t, i) => `<div class="reason"><span class="rank hot">${i + 1}</span><div style="flex:1"><strong>${esc(t.title)}</strong> · 풀면 라인 <strong>+${int(t.lineGain)} ${esc(c.unit)}/월</strong>${t.limitedBy ? ` <span class="muted">(병목 단계만은 +${int(t.stepGain)} · ${esc(t.limitedBy)}에서 막힘)</span>` : ''}<div class="muted">${esc(t.detail)}</div>
      <div class="head" style="gap:6px;margin-top:4px">${nextBtn(t)}${agendaBtn({ src: '회의 자료', title: `${label} ${w.bottleneck}: ${t.title}`, detail: `풀면 라인 +${int(t.lineGain)} ${c.unit}/월 · ${t.detail}`, owner: owner(t), ...whyTarget(w, t) })}</div></div></div>`).join('')}</div>
    <ul class="facts">
      ${w.needCtS ? `<li>수요를 맞추려면 병목 CT ${f1(w.ctS)} → <strong>${f1(w.needCtS)} s/${esc(c.unit)}</strong>${w.needCtS < w.ctS ? ` (−${f1(w.ctS - w.needCtS)} s, 가동률·재작업 그대로일 때)` : ' (지금도 충분)'}</li>` : ''}
      ${w.next ? `<li>병목을 풀어도 다음 병목 <strong>${esc(w.next.name)}</strong>이 ${int(w.next.capacity)} ${esc(c.unit)}/월에서 막힘(지금보다 +${int(w.next.headroom)}${w.next.capacity < w.demand ? ` · 수요 대비 여전히 ${int(w.demand - w.next.capacity)} 부족 → 함께 개선 필요` : ''})</li>` : ''}
      ${state.loss.res ? '' : '<li class="muted">④ 손실 발굴에서 로그를 분석하면 고장 알람·손실 원인도 순위에 들어갑니다.</li>'}
    </ul></div>`;
}
// 적용 전/후 효과 확인(기준 = 담을 때 ④ 로그 · 적용 후 = 지금 ④ 로그 또는 합성 예시)
function effectPanel(it) {
  if (!it.target) return '';
  const tg = `${it.target.eq || '라인 전체'}${it.target.code ? ` ${it.target.code}` : ' 고장 전체'}`;
  if (!it.baseline) return `<div class="effbox muted">효과 확인 대상: ${esc(tg)} · 기준 지표가 없습니다(④에서 로그를 분석한 뒤 담으면 기준이 저장됨)</div>`;
  const B = it.baseline.m; const A = it.after?.m;
  const btns = `<span class="no-print"><button type="button" class="btn ghost sm" data-effnow="${esc(it.id)}" ${state.loss.res ? '' : 'disabled'}>④ 지금 로그를 적용 후로</button><button type="button" class="btn ghost sm" data-effsample="${esc(it.id)}">적용 후 예시(합성)</button>${A ? `<button type="button" class="btn ghost sm" data-effclear="${esc(it.id)}">적용 후 지우기</button>` : ''}</span>`;
  if (!A) return `<div class="effbox"><strong>효과 확인</strong> · ${esc(tg)} · 기준(${esc(it.baseline.date)}, ${esc(it.baseline.src)} ${f1(B.days)}일): ${f1(B.perDay.codeN)} 건/일 · ${f1(B.perDay.codeMin)} min/일 ${btns}</div>`;
  const c = compareEffect(B, A, 'codeN');
  const cls = c.verdict === '효과 있음' ? 'ok' : c.verdict === '나빠짐' ? 'bad' : 'warn';
  const row = (label, a, b, unit, lower = true) => ({ label, a, b, unit, lower });
  const rows = [row('건수 [건/일]', B.perDay.codeN, A.perDay.codeN), row('정지 시간 [min/일]', B.perDay.codeMin, A.perDay.codeMin)];
  if (B.avail !== null && A.avail !== null) rows.push(row('가동률 [%]', B.avail * 100, A.avail * 100, '%', false));
  return `<div class="effbox"><div class="head" style="gap:8px"><strong>효과 확인 · ${esc(tg)}</strong><span class="dd ${cls === 'ok' ? 'ok' : cls === 'bad' ? 'bad' : 'warn'}">${esc(c.verdict)}</span>
      <span class="muted">기준 ${esc(it.baseline.src)} ${f1(B.days)}일 → 적용 후 ${esc(it.after.src)} ${f1(A.days)}일 · 건수 비율 95 % 구간 ${c.lo !== null ? `${f1(c.lo * 100)} ~ ${f1(c.hi * 100)} %` : '–'}</span>${btns}</div>
    <div class="effrows">${rows.map((r) => `<div class="effrow"><span class="lbl">${esc(r.label)}</span>${beforeAfter([{ label: '', a: r.a, b: r.b }], { unit: '', labelW: 4, width: 420, lowerIsBetter: r.lower })}<span class="chg ${(r.lower ? r.b <= r.a : r.b >= r.a) ? 'ok' : 'bad'}">${f1(r.a)} → <strong>${f1(r.b)}</strong>${r.a ? ` (${r.b >= r.a ? '+' : '−'}${f1(Math.abs(r.b / r.a - 1) * 100)} %)` : ''}</span></div>`).join('')}</div>
    ${c.verdict === '아직 판단 어려움' && c.needDays ? `<div class="muted">절반으로 줄었는지 판단하려면 적용 후 약 ${int(c.needDays)}일 로그가 필요합니다(지금 ${f1(A.days)}일)${B.counts.codeN < 20 ? ` · 기준이 ${int(B.counts.codeN)}건뿐이라 기준 기간도 늘리면 필요 기간이 줄어듭니다` : ''}.</div>` : ''}
    ${c.side.length ? `<div class="bad">부작용 확인: ${c.side.map((x) => `${esc(x.key.replace('|', ' '))} ${f1(x.before)} → ${f1(x.after)} 건/일`).join(' · ')}</div>` : ''}
    ${c.verdict === '효과 있음' && !isDone(it) ? '<div class="ok">효과가 확인됐습니다 → ▶로 단계를 넘겨 종료할 수 있습니다.</div>' : ''}
    <div class="muted" style="font-size:11px">판정은 건수로만(정지 시간·가동률은 참고 변화) · 같은 설비·같은 계산으로 하루당 환산 · 전후 제품 구성·물량이 다르면 비교가 왜곡될 수 있음</div></div>`;
}
function stepper(it) {
  const st = stagesOf(it);
  const hist = (it.history || []).map((h) => `${h.date} ${h.label || st[h.stage] || ''}`).join('\n');
  return `<div class="stepper" title="${esc(hist || '이력 없음')}">${st.map((s, i) => `<span class="${i < it.stage ? 'done' : i === it.stage ? 'cur' : ''}">${esc(s)}</span>`).join('')}</div>`;
}
function renderReport() {
  const A = state.agenda;
  const td = today();
  const whys = []; const errs = [];
  for (const c of CELLS) { try { whys.push(cellWhy(c)); } catch (e) { errs.push(`${c.name}: ${e.message}`); } }
  const worst = whys.filter((w) => w.demand > 0).reduce((a, w) => (!a || w.capacity / w.demand < a.capacity / a.demand ? w : a), null);
  const selW = whys.find((w) => w.cell.id === state.repCell) || worst;
  const sorted = [...A].sort((x, y) => (isDone(x) - isDone(y)) || ((daysLeft(x, td) ?? 1e9) - (daysLeft(y, td) ?? 1e9)));
  const overdue = A.filter((x) => !isDone(x) && (daysLeft(x, td) ?? 1) < 0).length;
  const done = A.filter(isDone).length;
  const avg = A.length ? A.reduce((a, x) => a + progressOf(x), 0) / A.length : 0;
  const ownerRows = AGENDA_OWNERS.map((o) => { const its = A.filter((x) => x.owner === o); return its.length ? { label: `${o} (${its.length}건)`, segs: [{ v: (its.reduce((a, x) => a + progressOf(x), 0) / its.length) * 100, color: '#2563eb', name: '평균 진척' }] } : null; }).filter(Boolean);
  const ddays = (it) => { const d = daysLeft(it, td); if (isDone(it)) return '<span class="dd ok">종료</span>'; if (d === null) return '<span class="dd">기한 미정</span>'; return `<span class="dd ${d < 0 ? 'bad' : d <= 7 ? 'warn' : ''}">${d < 0 ? `${-d}일 지남` : d === 0 ? '오늘' : `D-${d}`}</span>`; };
  $main.innerHTML = `
  ${header('⑥ 회의 자료 · 누가 무엇을 언제까지', capaSeg())}
  ${conclusionBar()}
  ${storyBar('report')}
  <section class="card" aria-label="요약 자료">
    <div class="head"><h2>요약 자료 · ${esc(td)}</h2><span class="muted">합성 데이터 · 막대에 마우스를 올리면 원인 TOP 3, 누르면 아래에 자세히</span>
      <div class="controls no-print"><button type="button" class="btn" id="agPrint">인쇄 · PDF 저장</button><button type="button" class="btn ghost" id="agCopy">회의록 글 복사</button><button type="button" class="btn ghost" id="agCsv">CSV 내려받기</button></div></div>
    <div class="kpis">
      ${kpi('수요 못 맞추는 셀', `${whys.filter((w) => w.shortfall > 0).length} / ${whys.length}곳`, worst ? `가장 빠듯한 곳: ${esc(worst.cell.name.split('·')[0].trim())} ${Math.round((worst.capacity / Math.max(1, worst.demand)) * 100)} %` : '', whys.some((w) => w.shortfall > 0))}
      ${kpi('안건 진척 [%]', A.length ? `${Math.round(avg * 100)} %` : '–', `${A.length}건 중 종료 ${done}건`)}
      ${kpi('기한 지난 안건', `${overdue}건`, overdue ? '아래 목록 맨 위에 빨간색' : '없음', overdue > 0)}
    </div>
    <h3 class="sub">셀별 CAPA ÷ 수요 [%]</h3>
    ${whys.length ? cellBars(whys, selW?.cell.id) : ''}
    ${errs.length ? `<ul class="errors">${errs.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    ${selW ? whyPanel(selW) : ''}
  </section>
  <section class="card" aria-label="진척 관리">
    <div class="head"><h2>안건 진척 관리 · ${A.length}건</h2><span class="muted">대책 종류마다 단계가 다름 · ▶ 다음 단계 / ◀ 되돌리기 · 단계에 마우스를 올리면 이력</span>
      <div class="controls no-print"><button type="button" class="btn ghost" id="agAuto">주요 발견 자동으로 담기</button>${A.length ? '<button type="button" class="btn ghost" id="agClear">안건 전부 지우기</button>' : ''}</div></div>
    ${ownerRows.length ? `<strong class="sub">담당 조직별 평균 진척 [%]</strong>${hbars(ownerRows, { unit: '%', max: 100, labelW: 130, width: 1000, valueText: (_, v) => `${Math.round(v)} %` })}` : '<p class="muted" style="margin:0">아직 담은 안건이 없습니다. 위 원인의 <strong>＋ 회의 안건</strong>이나 <strong>주요 발견 자동으로 담기</strong>를 누르세요.</p>'}
    <div class="agitems">${sorted.map((it) => `<div class="agitem ${!isDone(it) && (daysLeft(it, td) ?? 1) < 0 ? 'late' : ''} ${it.status === '보류' ? 'hold' : ''}">
      <div class="head" style="gap:8px"><strong style="flex:1;min-width:240px">${esc(it.title)}</strong>${ddays(it)}<span class="pct">${Math.round(progressOf(it) * 100)} %</span></div>
      <div class="muted" style="font-size:12px">${esc(it.detail)}${it.effect ? ` · 확인 지표: ${esc(it.effect)}` : ''} · 출처: ${esc(it.src)}</div>
      ${stepper(it)}
      ${effectPanel(it)}
      <div class="print-only">담당: ${esc(it.owner)} · 대책 종류: ${esc((PROCESS[it.type] || PROCESS.review).label)} · 목표 기한: ${esc(it.due || '미정')}${it.status === '보류' ? ' · 보류' : ''}</div>
      <div class="head no-print" style="gap:8px">
        <button type="button" class="btn ghost sm" data-agmv="-1" data-id="${esc(it.id)}" ${it.stage ? '' : 'disabled'}>◀</button>
        <button type="button" class="btn sm" data-agmv="1" data-id="${esc(it.id)}" ${isDone(it) ? 'disabled' : ''}>▶ ${esc(stagesOf(it)[Math.min(it.stage + 1, stagesOf(it).length - 1)])}</button>
        <label class="f">대책 종류 <select data-ag="type" data-id="${esc(it.id)}">${Object.entries(PROCESS).map(([k, v]) => `<option value="${k}" ${k === it.type ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
        <label class="f">담당 <select data-ag="owner" data-id="${esc(it.id)}">${AGENDA_OWNERS.map((o) => `<option ${o === it.owner ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
        <label class="f">목표 기한 <input type="date" data-ag="due" data-id="${esc(it.id)}" value="${esc(it.due)}"></label>
        <label class="f"><input type="checkbox" data-ag="hold" data-id="${esc(it.id)}" ${it.status === '보류' ? 'checked' : ''}> 보류</label>
        <button type="button" class="btn ghost sm" data-agdel="${esc(it.id)}" aria-label="${esc(it.title)} 삭제">삭제</button>
      </div></div>`).join('')}</div>
    <textarea id="agText" class="mono no-print" rows="10" readonly hidden aria-label="회의록 글"></textarea>
    <p class="muted" style="margin:0">안건은 이 브라우저에만 저장됩니다 · 팀 공유는 CSV·회의록 글로 · 합성 데이터 기반 데모</p>
  </section>
  ${scenCompareHtml()}
  ${nextStep('report')}`;
  $main.querySelector('#cmpFile')?.addEventListener('change', (e) => { readScenarioFile(e.target.files?.[0], (p, fname) => { state.scenCmp = { name: p.name || fname, savedAt: p.savedAt, data: p.data }; state.scenMsg = null; render(); }); e.target.value = ''; });
  $main.querySelector('#cmpLoad')?.addEventListener('click', () => { const c = state.scenCmp; if (!c) return; state.scenUndo = scenarioData(); applyScenario(c.data); state.scenMsg = { ok: true, undo: true, lines: [`불러왔습니다: ${c.name}`, '모든 화면이 이 입력값으로 바뀌었습니다.'] }; state.scenCmp = null; render(); window.scrollTo({ top: 0 }); });
  $main.querySelector('#cmpClear')?.addEventListener('click', () => { state.scenCmp = null; render(); });
  const save = () => { saveAgenda(); render(); };
  const upd = (id, f) => { state.agenda = state.agenda.map((x) => (x.id === id ? f(x) : x)); save(); };
  $main.querySelectorAll('[data-repcell]').forEach((g) => {
    const go = () => { state.repCell = g.dataset.repcell; try { history.replaceState(null, '', `#report=${state.repCell}`); } catch { /* 주소 못 바꿔도 화면은 유지 */ } render(); $main.querySelector('#why')?.scrollIntoView({ block: 'nearest' }); };
    g.addEventListener('click', go);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
  $main.querySelector('#whyLink')?.addEventListener('click', async (e) => {
    const url = `${location.origin}${location.pathname}#report=${selW.cell.id}`;
    try { await navigator.clipboard.writeText(url); e.target.textContent = '링크 복사됨'; } catch { e.target.textContent = url; }
  });
  $main.querySelectorAll('[data-agmv]').forEach((b) => b.addEventListener('click', () => upd(b.dataset.id, (x) => moveStage(x, Number(b.dataset.agmv), td))));
  const setAfter = (id, res, src) => upd(id, (x) => { try { return { ...x, after: { m: effectMetrics(res, x.target), src, date: td } }; } catch (e) { state.flash = `적용 후 지표를 못 구했습니다: ${e.message}`; return x; } });
  $main.querySelectorAll('[data-effnow]').forEach((b) => b.addEventListener('click', () => { if (state.loss.res) setAfter(b.dataset.effnow, state.loss.res, state.loss.name); }));
  $main.querySelectorAll('[data-effclear]').forEach((b) => b.addEventListener('click', () => upd(b.dataset.effclear, (x) => ({ ...x, after: null }))));
  $main.querySelectorAll('[data-effsample]').forEach((b) => b.addEventListener('click', () => {
    const it = state.agenda.find((x) => x.id === b.dataset.effsample); if (!it) return;
    b.disabled = true; b.textContent = '만드는 중…';
    runJob('afterSample', [{ eq: it.target.eq, code: it.target.code, line: LOG_LINE, procAlarms: PROC_ALARMS, thresholdS: state.loss.thresholdS, monthHours: state.hours, timerNames }])
      .then((res) => { if (res.errors?.length && !res.stops) throw new Error(res.errors.join(' / ')); setAfter(it.id, res, '적용 후 예시 7일(합성, 대상 알람 30 %만 남김)'); })
      .catch((e) => { state.flash = e.message; render(); });
  }));
  $main.querySelectorAll('[data-ag]').forEach((el) => el.addEventListener('change', () => {
    const k = el.dataset.ag; const v = el.value;
    upd(el.dataset.id, (x) => {
      if (k === 'owner' && AGENDA_OWNERS.includes(v)) return { ...x, owner: v };
      if (k === 'type' && PROCESS[v]) return changeType(x, v, td);
      if (k === 'due') return { ...x, due: /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '' };
      if (k === 'hold') return { ...x, status: el.checked ? '보류' : '진행' };
      return x;
    });
  }));
  $main.querySelectorAll('[data-agdel]').forEach((b) => b.addEventListener('click', () => { state.agenda = state.agenda.filter((x) => x.id !== b.dataset.agdel); save(); }));
  $main.querySelector('#agClear')?.addEventListener('click', () => { state.agenda = []; save(); });
  $main.querySelector('#agPrint').addEventListener('click', () => window.print());
  const facts = whys.map((w) => whyText(w).replace(/\n/g, ' / '));
  $main.querySelector('#agCopy').addEventListener('click', async (e) => {
    const t = agendaText(state.agenda, { title: 'CAPA 개선 회의', date: td, facts }); const ta = $main.querySelector('#agText'); ta.value = t; ta.hidden = false;
    try { await navigator.clipboard.writeText(t); e.target.textContent = '복사됨'; } catch { ta.select(); e.target.textContent = '아래 글을 복사하세요'; }
  });
  $main.querySelector('#agCsv').addEventListener('click', () => {
    const blob = new Blob([`\ufeff${agendaCsv(state.agenda)}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `회의안건_${td}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $main.querySelector('#agAuto').addEventListener('click', () => {
    const add = (x) => { try { state.agenda = addItem(state.agenda, makeItem(withBaseline(x), td)); } catch { /* 빈 항목 무시 */ } };
    for (const w of whys) {
      if (w.shortfall <= 0) continue;
      const label = w.cell.name.split('·')[0].trim();
      for (const t of w.top) add({ ...whyTarget(w, t), src: '회의 자료', title: `${label} ${w.bottleneck}: ${t.title}`, detail: `풀면 라인 +${int(t.lineGain)} ${w.cell.unit}/월 · ${t.detail}`, owner: t.key === 'inner' ? '공정기술' : t.key === 'rework' ? '품질' : t.key === 'alarm' ? '설비팀' : '생산기술' });
    }
    saveAgenda(); state.flash = state.loss.res ? '수요 못 맞추는 셀의 원인 TOP 3를 담았습니다' : '원인 TOP 3를 담았습니다 · ④ 손실 발굴에서 로그를 분석하면 고장 원인도 들어갑니다';
    render();
  });
  bindCapaSeg();
}

function render() {
  $tip.hidden = true;
  renderCapa();
  enhance();
}
// 그린 뒤 공통 손보기: 접근성 이름, 휴대폰 차트 폭, 화면 안 바로 가기, 용어 풀이, 주소(#화면) 맞추기
let routeView = null; // 마지막으로 주소에 적은 화면
let fromPop = false; // 뒤로·앞으로 가기로 그린 중
const NARROW = () => window.matchMedia('(max-width: 760px)').matches;
function enhance() {
  for (const svg of $main.querySelectorAll('svg')) {
    if (svg.querySelector('[role="button"]')) svg.setAttribute('role', 'group'); // 버튼을 품은 그림은 묶음(그림 안 버튼 겹침 방지)
    else if (!svg.getAttribute('role')) svg.setAttribute('role', 'img');
    if (!svg.getAttribute('aria-label')) {
      const sec = svg.closest('section, .sumbox, .whypanel, .effbox, .two > div');
      const h = sec?.querySelector('h2, h3, .sub, strong');
      svg.setAttribute('aria-label', `${(h?.textContent || '차트').trim().slice(0, 60)} 차트`);
    }
    const vb = svg.viewBox?.baseVal;
    svg.style.minWidth = NARROW() && vb && vb.width > 400 && !svg.closest('header') ? `${Math.round(vb.width * 0.8)}px` : '';
  }
  for (const g of $main.querySelectorAll('svg [role="button"]')) { // 보이는 글자를 이름 앞에(음성 명령·화면 읽기 프로그램과 맞춤)
    const t = [...g.querySelectorAll('text')].map((x) => x.textContent.trim()).filter(Boolean).join(' ');
    if (t) g.setAttribute('aria-label', `${t} · 누르면 자세히`);
  }
  $main.querySelectorAll('nav.toc, .swipehint').forEach((x) => x.remove()); // 다시 부를 때 겹치지 않게
  // 긴 화면: 위에 '이 화면 바로 가기'
  const secs = [...$main.querySelectorAll('section.card')].filter((x) => x.querySelector(':scope > .head h2, :scope > h2'));
  const bar = $main.querySelector('.storybar');
  if (bar && secs.length >= 4) {
    secs.forEach((x, i) => { x.id = x.id || `sec-${state.capaView}-${i}`; x.tabIndex = -1; });
    const nav = document.createElement('nav'); nav.className = 'toc no-print'; nav.setAttribute('aria-label', '이 화면 바로 가기');
    nav.innerHTML = `<span class="muted">바로 가기</span>${secs.map((x) => `<a href="#${x.id}" data-toc="${x.id}">${esc((x.querySelector('h2').textContent || '').split('·')[0].trim().slice(0, 18))}</a>`).join('')}`;
    bar.after(nav);
    nav.querySelectorAll('[data-toc]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); const t = document.getElementById(a.dataset.toc); t.scrollIntoView({ block: 'start' }); t.focus({ preventScroll: true }); }));
  }
  if (NARROW() && $main.querySelector('svg')) {
    const firstWide = [...$main.querySelectorAll('section.card svg')].find((x) => x.style.minWidth);
    if (firstWide && !$main.querySelector('.swipehint')) { const h = document.createElement('p'); h.className = 'swipehint muted'; h.textContent = '휴대폰: 차트는 옆으로 밀어서 보세요 ↔'; $main.querySelector('.storybar')?.after(h); }
  }
  // 용어 풀이
  if (!document.getElementById('gloss')) document.body.insertAdjacentHTML('beforeend', glossaryHtml());
  const dlg = document.getElementById('gloss');
  const gb = $main.querySelector('#glossBtn');
  if (gb && !gb.dataset.bound) { gb.dataset.bound = '1'; gb.addEventListener('click', () => { if (dlg.open) return; if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); }); }
  const tb = $main.querySelector('#tourBtn');
  if (tb && !tb.dataset.bound) { tb.dataset.bound = '1'; tb.addEventListener('click', () => tourOpen(0)); }
  if (tour && state.capaView !== 'layout') tourClose(); // 안내 중 다른 화면으로 가면 안내를 닫는다
  if (tour) requestAnimationFrame(tourPlace); // 다시 그려도 안내 위치를 맞춘다
  dlg.querySelector('#glossClose').onclick = () => (dlg.close ? dlg.close() : dlg.removeAttribute('open'));
  // 주소에 화면 이름(#loss 등): 링크 공유·뒤로 가기
  // 화면이 바뀌었으면(탭·다음 단계·바로 가기 버튼 어느 쪽이든) 기록에 쌓고, 같은 화면 안 변화·처음 열기·뒤로 가기는 바꾸기만
  const want = state.capaView === 'report' && state.repCell ? `#report=${state.repCell}` : `#${state.capaView}`;
  if (location.hash !== want) {
    try { if (routeView && routeView !== state.capaView && !fromPop) history.pushState(null, '', want); else history.replaceState(null, '', want); } catch { /* 주소 못 바꿔도 화면은 유지 */ }
  }
  routeView = state.capaView; fromPop = false;
}
// 맨 위로(긴 화면)
const $top = document.createElement('button'); $top.type = 'button'; $top.className = 'totop no-print'; $top.textContent = '↑ 맨 위로'; $top.hidden = true;
document.body.appendChild($top);
$top.addEventListener('click', () => { window.scrollTo({ top: 0 }); $main.querySelector('h1')?.focus?.(); });
window.addEventListener('scroll', () => { $top.hidden = window.scrollY < 900; }, { passive: true });
window.addEventListener('resize', (() => { let t; return () => { clearTimeout(t); t = setTimeout(() => enhance(), 200); }; })());
// 공유 링크: #report=L3 → ⑥ 회의 자료의 그 셀 원인 요약을 바로 연다
function fromHash() {
  const h = location.hash || '';
  const m = /^#report=([A-Za-z0-9_-]+)$/.exec(h);
  if (m && CELLS.some((c) => c.id === m[1])) { state.capaView = 'report'; state.repCell = m[1]; return true; }
  const v = h.slice(1);
  if (STORY.some((x) => x[0] === v)) { state.capaView = v; return true; }
  return false;
}
// ---------- 처음 안내 3단계 ----------
// 처음 연 사람만 자동으로 띄운다('봤음' 표시만 이 브라우저에 남김 · 서버로 보내지 않음). 위의 '처음 안내'로 다시 본다.
// 화면을 어둡게 덮지 않고 고리만 그려, 안내 중에도 바로 눌러 볼 수 있다. 마지막 단계는 병목 설비를 직접 누르면 끝난다.
const TOUR_KEY = 'lcs-tour-v1';
const TOUR = [
  { sel: '.concl', h: '지금 결론부터', d: '공장 · 라인 · 1순위 조치 · 설비 · 비가동 결론을 한 줄로 모았습니다. 칸을 누르면 그 내용을 다루는 화면으로 갑니다.' },
  { sel: '.seg.story', h: '①→⑥ 순서로 따라가기', d: '① 공장 설비 교체 → ② 라인 CAPA → ③ 설비 동작 → ④ 손실 발굴 → ⑤ 비가동 → ⑥ 회의 자료. 앞에서 바꾼 값은 뒤 화면에 그대로 반영됩니다. 모르는 용어는 위의 \'용어 풀이\'.' },
  { sel: '[data-tour="bn"]', alt: '[data-slot]', h: '가장 빠듯한 병목을 눌러 보세요', d: '빨간 설비는 셀마다 생산을 막는 병목이고, 고리가 그중 수요 대비 가장 빠듯한 설비입니다. 눌러서 교체 후보를 고르면 라인 CAPA와 병목 이동을 바로 다시 계산합니다.', last: true },
];
let tour = null; // { i, back } | null
const seenTour = () => { try { return window.localStorage.getItem(TOUR_KEY) === '1'; } catch { return tourSeenMem; } };
let tourSeenMem = false;
function markTour() { tourSeenMem = true; try { window.localStorage.setItem(TOUR_KEY, '1'); } catch { /* 저장 못 해도 이번엔 다시 안 띄움 */ } }
const $ring = document.createElement('div'); $ring.className = 'tourring no-print'; $ring.hidden = true;
const $tc = document.createElement('div'); $tc.className = 'tourcard no-print'; $tc.hidden = true;
$tc.setAttribute('role', 'dialog'); $tc.setAttribute('aria-modal', 'false'); $tc.setAttribute('aria-labelledby', 'tourH'); $tc.tabIndex = -1;
document.body.append($ring, $tc);
function tourTarget(st) { return $main.querySelector(st.sel) || (st.alt ? $main.querySelector(st.alt) : null); }
function tourOpen(i) {
  const back = tour?.back || document.activeElement;
  if (state.capaView !== 'layout') { state.capaView = 'layout'; render(); window.scrollTo({ top: 0 }); } // 안내는 ① 화면 기준
  tour = { i, back };
  const st = TOUR[i];
  $tc.innerHTML = `<div class="tc-top"><span class="tc-n">${i + 1} / ${TOUR.length}</span><button type="button" class="tc-x" data-t="close" aria-label="안내 닫기">×</button></div>
    <h3 id="tourH">${esc(st.h)}</h3><p>${esc(st.d)}</p>
    <div class="tc-dots" aria-hidden="true">${TOUR.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
    <div class="tc-btns">${i ? '<button type="button" class="btn ghost" data-t="prev">← 이전</button>' : '<button type="button" class="btn ghost" data-t="close">건너뛰기</button>'}
    <button type="button" class="btn" data-t="${st.last ? 'close' : 'next'}">${st.last ? '알겠어요, 직접 눌러 볼게요' : '다음 →'}</button></div>`;
  $tc.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => { const t = b.dataset.t; if (t === 'next') tourOpen(i + 1); else if (t === 'prev') tourOpen(i - 1); else tourClose(); }));
  $tc.hidden = false; $ring.hidden = false;
  const el = tourTarget(st);
  el?.scrollIntoView({ block: NARROW() ? 'start' : 'center', inline: 'center' });
  if (el && NARROW()) window.scrollBy(0, -60); // 휴대폰: 고리가 화면 위에 잘리지 않게
  tourPlace();
  $tc.focus({ preventScroll: true });
}
function tourClose() {
  if (!tour) return;
  const back = tour.back; tour = null; markTour();
  $tc.hidden = true; $ring.hidden = true;
  const to = back && (document.contains(back) ? back : back.id ? document.getElementById(back.id) : null); // 화면을 다시 그렸으면 같은 id 단추로
  to?.focus({ preventScroll: true });
}
function tourPlace() {
  if (!tour) return;
  const el = tourTarget(TOUR[tour.i]);
  if (!el) { $ring.hidden = true; return; }
  const r = el.getBoundingClientRect(); const pad = 6;
  $ring.hidden = false;
  Object.assign($ring.style, { left: `${r.left + window.scrollX - pad}px`, top: `${r.top + window.scrollY - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
  if (NARROW()) { $tc.classList.add('dock'); $tc.style.left = ''; $tc.style.top = ''; return; } // 휴대폰: 아래에 붙인다
  $tc.classList.remove('dock');
  const cw = Math.min(360, window.innerWidth - 24); const ch = $tc.offsetHeight || 200;
  const below = r.bottom + pad + 12 + ch < window.innerHeight;
  const top = below ? r.bottom + pad + 12 : Math.max(12, r.top - pad - 12 - ch);
  const left = Math.min(Math.max(12, r.left), window.innerWidth - cw - 12);
  Object.assign($tc.style, { left: `${left + window.scrollX}px`, top: `${top + window.scrollY}px`, width: `${cw}px` });
}
document.addEventListener('keydown', (e) => { if (tour && e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.preventDefault(); tourClose(); } });
document.addEventListener('scroll', () => { if (tour) tourPlace(); }, { passive: true, capture: true }); // 차트 카드 안 옆으로 밀기 포함
// 마지막 단계: 병목 설비를 직접 누르면(마우스·Enter) 안내를 끝낸다
const tourHit = (e) => { if (tour && TOUR[tour.i].last && e.target.closest?.('[data-slot]')) { tour.back = null; tourClose(); } };
document.addEventListener('click', tourHit, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') tourHit(e); }, true);

fromHash();
window.addEventListener('popstate', () => { if (fromHash()) { fromPop = true; render(); window.scrollTo({ top: 0 }); } }); // 뒤로·앞으로 가기
render();
if (state.capaView === 'layout' && !seenTour()) setTimeout(() => { if (!tour && !seenTour()) tourOpen(0); }, 600); // 처음 온 사람만
