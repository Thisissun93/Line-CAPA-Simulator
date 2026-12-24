// 회의 안건·요약 자료: 각 화면에서 담은 발견을 담당 조직별로 묶어 회의록 글과 CSV로 만든다(계산·문자열만, 화면 없음).
export const AGENDA_KEY = 'line-capa-agenda-v1';
export const STATUS = ['진행', '보류'];
export const AGENDA_OWNERS = ['생산기술', '공정기술', '설비팀', '제조', '생산관리', '품질'];

const clean = (t, n) => String(t ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);

// 같은 화면·같은 제목이면 같은 안건(중복으로 쌓이지 않게)
export function agendaId(src, title) {
  let h = 2166136261;
  for (const ch of `${src}|${title}`) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return `a${h.toString(36)}`;
}

// due: 목표 기한(YYYY-MM-DD, 예: 발주 마감) · 형식이 틀리면 비움
export function makeItem({ src, title, detail = '', owner = '생산기술', effect = '', type = '', target = null, baseline = null, due = '' }, today = '') {
  const s = clean(src, 30); const t = clean(title, 160);
  if (!t) throw new Error('안건 제목이 비어 있습니다.');
  return { id: agendaId(s, t), src: s, title: t, detail: clean(detail, 300), owner: AGENDA_OWNERS.includes(owner) ? owner : '생산기술', effect: clean(effect, 120), due: /^\d{4}-\d{2}-\d{2}$/.test(String(due)) ? String(due) : '', status: '진행', added: today, type: PROCESS[type] ? type : guessType(t, s), stage: 0, history: [], ...effectFields(target, baseline, null) };
}

// 효과 확인 대상(설비·알람)과 기준(담을 때)·적용 후 지표
function effectFields(target, baseline, after) {
  if (!target || typeof target !== 'object') return {};
  const tg = { eq: clean(target.eq, 40), code: clean(target.code, 20) };
  const snap = (x) => (x && cleanMetrics(x.m) ? { m: cleanMetrics(x.m), src: clean(x.src, 80), date: clean(x.date, 10) } : null);
  return { target: tg, baseline: snap(baseline), after: snap(after) };
}
export function addItem(list, item) {
  return list.some((x) => x.id === item.id) ? list : [...list, item];
}

// 저장 값 복원: 형식이 틀린 항목은 버린다(다른 사람이 만든 파일·옛 형식 대비)
export function parseAgenda(raw) {
  let arr;
  try { arr = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const x of arr) {
    if (!x || typeof x !== 'object' || typeof x.title !== 'string') continue;
    try {
      const it = makeItem(x, typeof x.added === 'string' ? x.added : '');
      it.due = /^\d{4}-\d{2}-\d{2}$/.test(x.due || '') ? x.due : '';
      it.status = STATUS.includes(x.status) ? x.status : '진행';
      const n = (PROCESS[it.type] || PROCESS.review).stages.length;
      it.stage = Number.isInteger(x.stage) ? Math.min(n - 1, Math.max(0, x.stage)) : x.status === '완료' ? n - 1 : 0; // 옛 형식('완료') 이어받기
      it.history = Array.isArray(x.history) ? x.history.filter((h) => h && Number.isInteger(h.stage) && typeof h.date === 'string').map((h) => ({ stage: h.stage, date: h.date.slice(0, 10), label: typeof h.label === 'string' ? h.label.slice(0, 80) : '' })).slice(-30) : [];
      Object.assign(it, effectFields(x.target, x.baseline, x.after));
      if (!out.some((y) => y.id === it.id)) out.push(it);
    } catch { /* 빈 제목은 버림 */ }
  }
  return out;
}

export function groupByOwner(list) {
  const g = new Map();
  for (const it of list) { if (!g.has(it.owner)) g.set(it.owner, []); g.get(it.owner).push(it); }
  return [...g.entries()].map(([owner, items]) => ({ owner, items })).sort((a, b) => AGENDA_OWNERS.indexOf(a.owner) - AGENDA_OWNERS.indexOf(b.owner));
}

// 회의록 글(메일·메신저에 붙여 넣기용). facts = 현황 줄 목록
export function agendaText(list, { title = 'CAPA 개선 회의', date = '', facts = [] } = {}) {
  const L = [`[${title}] ${date}`.trim(), '', '■ 현황'];
  for (const f of facts) L.push(`- ${f}`);
  if (!facts.length) L.push('- (현황 없음)');
  L.push('', '■ 안건(담당 조직별)');
  if (!list.length) L.push('- (담은 안건 없음)');
  for (const g of groupByOwner(list)) {
    L.push(`[${g.owner}]`);
    for (const it of g.items) L.push(`- ${it.title}${it.detail ? ` — ${it.detail}` : ''} (${(PROCESS[it.type] || PROCESS.review).label}: ${stagesOf(it)[it.stage]} ${Math.round(progressOf(it) * 100)} % · 기한: ${it.due || '미정'}${it.status === '보류' ? ' · 보류' : ''} · 출처: ${it.src})`);
  }
  L.push('', '※ 합성 데이터 기반 데모 결과입니다.');
  return L.join('\n');
}

// CSV: 엑셀에서 수식으로 실행되지 않게 =,+,-,@ 로 시작하면 앞에 ' 를 붙인다
const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function agendaCsv(list) {
  const head = ['담당 조직', '안건', '내용', '대책 종류', '현재 단계', '진척[%]', '출처 화면', '확인 지표', '기한', '보류', '담은 날'];
  return [head, ...list.map((it) => [it.owner, it.title, it.detail, (PROCESS[it.type] || PROCESS.review).label, stagesOf(it)[it.stage], Math.round(progressOf(it) * 100), it.src, it.effect, it.due, it.status === '보류' ? 'Y' : '', it.added])].map((r) => r.map(cell).join(',')).join('\n');
}

// ---- 진척 관리: 대책 종류마다 단계 ----
export const PROCESS = {
  part: { label: '부품·설비 교체', stages: ['사양 검토', '부품 발주', '입고 대기', '입고 완료', '작업 대기', '작업 중', '교체 완료', '모니터링 중', '종료'] },
  setting: { label: '조건·설정 변경', stages: ['원인 분석', '조건안 작성', 'DOE·검증', '승인(고객·내부)', '적용', '모니터링 중', '종료'] },
  method: { label: '작업 방법·교육', stages: ['현황 파악', '표준안 작성', '교육', '현장 적용', '정착 확인', '종료'] },
  repair: { label: '고장 재발 방지', stages: ['원인 분석', '대책 수립', '자재·부품 준비', '조치', '재발 모니터링', '종료'] },
  review: { label: '검토·결정', stages: ['검토', '결정', '종료'] },
};
// 안건 제목·출처로 대책 종류를 처음에 고른다(사용자가 바꿀 수 있음)
export function guessType(title = '', src = '') {
  const t = `${title} ${src}`;
  if (/교체|변경안|후보|설비 추가|이중화|병목 유닛|스태커|디스펜서|센서·비전/.test(t)) return 'part';
  if (/타이머|조건|레시피|설정|DOE|프로파일/.test(t)) return 'setting';
  if (/교육|호출|이동|배치|SMED|수행 강화|작업 지침|표준/.test(t)) return 'method';
  if (/고장|알람|E-\d/.test(t)) return 'repair';
  return 'review';
}
export const stagesOf = (it) => (PROCESS[it.type] || PROCESS.review).stages;
export function progressOf(it) { const n = stagesOf(it).length; return n > 1 ? Math.min(1, Math.max(0, it.stage) / (n - 1)) : 1; }
export const isDone = (it) => it.stage >= stagesOf(it).length - 1;
// 단계 앞/뒤로 옮기고 이력을 남김(dir = +1 | −1)
export function moveStage(it, dir, date = '') {
  const n = stagesOf(it).length;
  const next = Math.min(n - 1, Math.max(0, it.stage + dir));
  if (next === it.stage) return it;
  return { ...it, stage: next, history: [...(it.history || []), { stage: next, date, label: stagesOf(it)[next] }].slice(-30) };
}
// 기한까지 남은 날(음수 = 지남). 기한 없으면 null
// 대책 종류를 바꾸면 단계는 새 종류의 처음으로, 이력에는 바꾼 날과 예전 단계 이름을 남긴다(옛 단계 번호를 새 종류로 다시 읽지 않게)
export function changeType(it, type, date = '') {
  if (!PROCESS[type] || type === it.type) return it;
  const from = `${(PROCESS[it.type] || PROCESS.review).label}·${stagesOf(it)[it.stage]}`;
  return { ...it, type, stage: 0, history: [...(it.history || []), { stage: 0, date, label: `종류 변경(${from} → ${PROCESS[type].label}·${PROCESS[type].stages[0]})` }].slice(-30) };
}
export function daysLeft(it, today) {
  if (!it.due || !today) return null;
  return Math.round((Date.parse(`${it.due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

// ---- 왜 CAPA가 부족한가: 원인을 풀면 라인이 얼마나 늘어나나[개/월]로 순위 ----
// 늘어나는 양 = min(그 원인만 풀었을 때 병목 단계 처리능력, 다음 병목 단계 처리능력, 수요) − 지금 CAPA (라인은 다음 병목·수요에서 막힘)
// rows = lineCapacity().rows(ctMin[min/개·대], machines, availability, reworkRate, capacity), inner = 설비 안 병목 {unit, improvedCtS}
// loss = 로그에서 본 병목 설비 손실 [{label, hPerMonth}] (월 환산), alarm = 가장 큰 고장 {code, n, min}
export function whyShort({ rows, demand, hours, inner = null, loss = [], alarm = null }) {
  if (!rows?.length) throw new Error('단계가 없습니다.');
  const b = rows.reduce((a, x) => (x.capacity < a.capacity ? x : a));
  const sorted = [...rows].sort((x, y) => x.capacity - y.capacity);
  const second = sorted[1] || null;
  const ctS = b.ctMin * 60;
  const out = [];
  // 1) 가동률: 설비가 서 있는 시간 때문에 못 만드는 양
  const availLoss = b.capacity / Math.max(1e-9, b.availability) - b.capacity;
  if (availLoss > 0) out.push({ key: 'avail', title: `가동률 ${Math.round(b.availability * 100)} %`, lossPerMonth: availLoss, detail: loss.length ? `로그상 가장 큰 손실: ${loss.slice(0, 2).map((l) => `${l.label} ${l.hPerMonth.toFixed(1)} h/월`).join(', ')}` : '서 있는 시간의 원인은 ④ 손실 발굴에서 확인', view: 'loss' });
  // 2) 설비 안 병목 유닛: 그 유닛만 다음 유닛 수준으로 줄였을 때 늘어나는 양
  // inner.improvedCtS = 그 유닛·자원을 다음 병목 수준까지 줄이고 Sequence를 다시 분석한 설비 CT[s/개]
  if (inner && inner.improvedCtS > 0 && inner.improvedCtS < ctS) out.push({ key: 'inner', title: `설비 안 병목 '${inner.unit}'`, lossPerMonth: b.capacity * (ctS / inner.improvedCtS) - b.capacity, detail: `다음 병목 수준까지 줄이면 설비 CT ${ctS.toFixed(1)} → ${inner.improvedCtS.toFixed(1)} s (Sequence 재계산)`, view: 'seq' });
  // 3) 재작업
  if (b.reworkRate > 0) out.push({ key: 'rework', title: `재작업 ${(b.reworkRate * 100).toFixed(1)} %`, lossPerMonth: b.capacity * b.reworkRate, detail: '같은 설비를 두 번 쓰는 양', view: 'line' });
  // 4) 가장 큰 고장 알람(로그)
  // 되찾을 수 있는 정지 시간은 지금 가동률로 남아 있는 비가동 시간[min/월]까지만(로그와 화면 가동률이 다를 수 있음)
  const alarmMin = alarm ? Math.min(alarm.minPerMonth ?? alarm.min, Math.max(0, 1 - b.availability) * hours * 60) : 0;
  if (alarm && alarmMin > 0) out.push({ key: 'alarm', title: `고장 ${alarm.code} (${alarm.n}건)`, lossPerMonth: ((alarmMin * 60) / ctS / (1 + b.reworkRate)) * b.machines, detail: `월 ${(alarm.minPerMonth ?? alarm.min).toFixed(0)} min 정지${alarmMin < (alarm.minPerMonth ?? alarm.min) ? ` (지금 가동률로 남은 비가동 ${alarmMin.toFixed(0)} min까지만 셈)` : ''}`, view: 'loss', code: alarm.code });
  const limit = Math.min(second ? second.capacity : Infinity, Number.isFinite(demand) && demand >= 0 ? demand : Infinity); // 수요 0도 한도
  for (const o of out) {
    o.stepGain = o.lossPerMonth; // 병목 단계만 보면 늘어나는 양
    o.lineGain = Math.max(0, Math.min(b.capacity + o.lossPerMonth, limit) - b.capacity); // 라인 기준
    o.limitedBy = b.capacity + o.lossPerMonth > limit ? (second && second.capacity <= demand ? second.name : '수요') : '';
    o.coverShort = demand > b.capacity ? Math.min(1, o.lineGain / (demand - b.capacity)) : null;
  }
  out.sort((x, y) => y.lineGain - x.lineGain || y.stepGain - x.stepGain);
  // 수요를 맞추려면 병목 CT가 얼마여야 하나(가동률·재작업 그대로)
  const needCtS = demand > 0 ? (b.machines * hours * 3600 * b.availability) / (demand * (1 + b.reworkRate)) : null;
  return { bottleneck: b.name, capacity: b.capacity, shortfall: Math.max(0, demand - b.capacity), ctS, needCtS, top: out.slice(0, 3), all: out,
    next: second ? { name: second.name, capacity: second.capacity, headroom: second.capacity - b.capacity } : null };
}

// ---- 개선 효과 다시 재기: 적용 전/후 건수 비교(건수 = 포아송으로 보고 비율의 95 % 신뢰구간) ----
// before·after = effectMetrics 결과. 판정: 구간 상한 < 1 → 효과 있음 · 하한 > 1 → 나빠짐 · 그 밖 → 아직 판단 어려움
export function compareEffect(before, after, key = 'codeN') {
  const n1 = before.counts[key]; const n2 = after.counts[key];
  const r1 = n1 / before.days; const r2 = n2 / after.days;
  const change = r1 > 0 ? r2 / r1 - 1 : null;
  let lo = null; let hi = null; let verdict = '해당 없음';
  if (n1 + n2 > 0) {
    const a = n1 || 0.5; const b = n2 || 0.5; // 0건 보정
    const lr = Math.log((b / after.days) / (a / before.days)); const se = Math.sqrt(1 / a + 1 / b);
    lo = Math.exp(lr - 1.96 * se); hi = Math.exp(lr + 1.96 * se);
    verdict = hi < 1 ? '효과 있음' : lo > 1 ? '나빠짐' : '아직 판단 어려움';
  }
  // 절반으로 줄었을 때 효과 있음으로 판정하려면 적용 후 며칠이 필요한가(기준 건수 그대로)
  let needDays = null;
  const room = (Math.log(2) / 1.96) ** 2 - 1 / Math.max(n1, 0.5);
  if (r1 > 0 && room > 0) needDays = Math.ceil((1 / room) / (r1 * 0.5));
  // 부작용: 다른 알람이 1.5배 넘게 늘고 적용 후 3건 이상
  const side = Object.entries(after.byCode || {}).map(([k, n]) => ({ key: k, after: n / after.days, before: (before.byCode?.[k] || 0) / before.days, n }))
    .filter((x) => x.n >= 3 && x.after > Math.max(x.before * 1.5, 1e-9)).sort((x, y) => y.after - x.after).slice(0, 3);
  return { key, before: r1, after: r2, change, lo, hi, verdict, needDays, side };
}
// 저장 값 검증용: 지표 객체에서 숫자만 남긴다
export function cleanMetrics(m) {
  if (!m || typeof m !== 'object' || !(m.days > 0)) return null;
  const num = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => Number.isFinite(v)).slice(0, 200));
  return { days: m.days, counts: num(m.counts), perDay: num(m.perDay), avail: Number.isFinite(m.avail) ? m.avail : null, mttrMin: Number.isFinite(m.mttrMin) ? m.mttrMin : null, byCode: num(m.byCode) };
}
