// 설비 상태 로그로 '아무도 안 보던 손실'을 찾는다.
//  - 상태: 경광등 기준 RUN(녹색, 황색 = 경고 중 생산) / STOP(적색) / IDLE(소등). IDLE 원인(자재 대기·배출 대기·기타)은
//    로그에 없으므로 앞뒤 설비의 누적 배출 수[개]로 추정한다.
//  - 짧은 정지: 정지 시간 분포의 두 봉우리 사이 골짜기(로그 눈금 Otsu)로 기준 시간을 자동으로 정한다.
//  - 순간 병목: Active Period Method(Roser·Nakano·Tanaka, 2001·2002). 쉬지 않고 일한 구간이 가장 긴 설비가 그 순간의 병목.
//  - MTTR 쪼개기: 알람 → 호출 → 도착 → 수리 시작 → 수리 완료 → 재가동.
//  - 타이머 여유값: 설정 대기 시간 vs 실제 완료 시간.
//  - 손실 담당 지도: 손실마다 담당 조직을 붙여 h/월로 합친다.
// 시간: 로그 시각은 초 단위, 집계는 h·min, 월 환산 = 로그 값 × (월 가동 시간 ÷ 로그 시간).
import { rng } from './rng.js';
import { progress } from './progress.js';

export const STATES = ['RUN', 'STOP', 'IDLE'];
export const LIGHTS = ['G', 'Y', 'R', 'O'];
export const REASONS = ['BM', 'PM', 'SETUP', ''];
export const EVENTS = ['CALL', 'ARRIVE', 'REPAIR_START', 'REPAIR_END', 'RESTART'];
export const MAX_LOG_ROWS = 300000;
export const MTTR_SEGMENTS = [
  ['cog', '인지(알람 → 호출)', 'CALL'], ['travel', '이동(호출 → 도착)', 'ARRIVE'], ['diag', '진단(도착 → 수리 시작)', 'REPAIR_START'],
  ['repair', '수리', 'REPAIR_END'], ['restart', '재가동 확인', 'RESTART'],
];
export const OWNERS = ['설비팀', '제조', '공정기술', '생산관리', '품질'];
export const LOSS_BUCKETS = {
  bm_people: { label: '고장 · 인지+이동(사람 배치)', owner: '제조' },
  bm_fix: { label: '고장 · 진단+수리', owner: '설비팀' },
  bm_restart: { label: '고장 · 재가동 확인', owner: '공정기술' },
  micro_eq: { label: '짧은 정지 · 설비 알람', owner: '설비팀' },
  micro_proc: { label: '짧은 정지 · 공정 알람', owner: '공정기술' },
  pm: { label: '계획 정지 · PM', owner: '설비팀' },
  setup: { label: '계획 정지 · 모델 교체', owner: '제조' },
  starved: { label: '자재 대기(앞 공정)', owner: '생산관리' },
  blocked: { label: '배출 대기(뒤 공정)', owner: '생산관리' },
  idle_other: { label: '기타 대기(작업자 부재·자재 없음)', owner: '제조' },
  idle_unknown: { label: '대기 · 원인 미확인(앞뒤 설비 로그 없음)', owner: '생산관리' },
};

const pad = (n) => String(n).padStart(2, '0');
export function fmtTime(base, s) {
  const d = new Date(base + s * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
function parseTime(txt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})$/.exec(txt);
  if (!m) return NaN;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return NaN;
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

// ---------- CSV ----------
export const LOG_HEAD = 'time,equipment,state,light,alarm_code,reason,count_out,event,operator';
export function parseStateLog(text) {
  const errors = [];
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = (lines[0] || '').split(',').map((h) => h.trim().toLowerCase());
  const col = (n) => head.indexOf(n);
  for (const need of ['time', 'equipment']) if (col(need) < 0) errors.push(`머리글에 ${need} 열이 없습니다. (필수: time,equipment · 상태 행: state · 이벤트 행: event)`);
  if (errors.length) return { rows: [], errors, base: 0 };
  const rows = [];
  let base = null;
  let prevT = -Infinity;
  for (let i = 1; i < lines.length; i++) {
    const n = i + 1;
    if (rows.length >= MAX_LOG_ROWS) { errors.push(`로그는 ${MAX_LOG_ROWS.toLocaleString('ko-KR')}행까지만 읽습니다. ${n}행부터 무시했습니다.`); break; }
    const f = lines[i].split(',').map((x) => x.trim());
    const get = (k) => (col(k) >= 0 ? f[col(k)] ?? '' : '');
    const ms = parseTime(get('time'));
    if (!Number.isFinite(ms)) { errors.push(`${n}행: 시각은 YYYY-MM-DDTHH:MM:SS 형식이어야 합니다.`); continue; }
    if (base === null) base = ms;
    const t = (ms - base) / 1000;
    if (t < prevT) { errors.push(`${n}행: 시각이 앞 행보다 이릅니다(시간 순으로 정렬해 주세요).`); continue; }
    prevT = t;
    const eq = get('equipment');
    if (!eq) { errors.push(`${n}행: 설비 이름이 비어 있습니다.`); continue; }
    const state = get('state').toUpperCase();
    const event = get('event').toUpperCase();
    if (!state && !event) { errors.push(`${n}행: state와 event가 모두 비어 있습니다.`); continue; }
    if (state && !STATES.includes(state)) { errors.push(`${n}행: 상태는 ${STATES.join('/')} 중 하나여야 합니다.`); continue; }
    if (event && !EVENTS.includes(event)) { errors.push(`${n}행: 이벤트는 ${EVENTS.join('/')} 중 하나여야 합니다.`); continue; }
    const light = get('light').toUpperCase();
    if (light && !LIGHTS.includes(light)) { errors.push(`${n}행: 경광등은 ${LIGHTS.join('/')} 중 하나여야 합니다.`); continue; }
    const reason = get('reason').toUpperCase();
    if (!REASONS.includes(reason)) { errors.push(`${n}행: 정지 사유는 BM/PM/SETUP 또는 빈칸이어야 합니다.`); continue; }
    const cntTxt = get('count_out');
    const cnt = cntTxt === '' ? null : Number(cntTxt);
    if (cnt !== null && !(Number.isInteger(cnt) && cnt >= 0)) { errors.push(`${n}행: 누적 배출 수[개]는 0 이상 정수여야 합니다.`); continue; }
    rows.push({ t, eq, state, light, alarm: get('alarm_code'), reason, cnt, event, op: get('operator') });
  }
  return { rows, errors, base: base ?? 0 };
}

// 상태 행 → 설비별 구간. endT = 로그 끝 시각[s]
// 같은 상태(경광등·알람·사유까지 같음)가 이어진 행은 한 구간으로 합친다(누적 배출 수만 갱신하는 행 포함).
// 누적 배출 수는 설비별 시계열(iv.counts = [[t, cnt]])로 따로 둔다.
export function toIntervals(rows, endT) {
  const byEq = new Map();
  for (const r of rows) {
    if (!r.state) continue;
    let a = byEq.get(r.eq);
    if (!a) { a = []; a.counts = []; byEq.set(r.eq, a); }
    if (r.cnt !== null && r.cnt !== undefined) a.counts.push([r.t, r.cnt]);
    const light = r.light || (r.state === 'RUN' ? 'G' : r.state === 'STOP' ? 'R' : 'O');
    const last = a[a.length - 1];
    if (last && last.state === r.state && last.light === light && last.alarm === r.alarm && last.reason === r.reason) continue;
    if (last) last.end = r.t;
    a.push({ start: r.t, end: endT, state: r.state, light, alarm: r.alarm, reason: r.reason });
  }
  for (const a of byEq.values()) for (let i = a.length - 1; i >= 0; i--) if (!(a[i].end > a[i].start)) a.splice(i, 1);
  return byEq;
}

// 누적 배출 수[개]의 시각 t 값(t 이전 마지막 기록, 기록이 없으면 null = 모름)
function countAt(iv, t) {
  const c = iv.counts || [];
  let lo = 0; let hi = c.length - 1; let ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (c[mid][0] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans >= 0 ? c[ans][1] : null;
}

// IDLE 원인 추정. line = 연결 순서 [{ eq, bufferBefore }], 첫 설비 앞은 자재가 끊기지 않고 마지막 뒤는 막히지 않는다고 본다.
//  자재 대기: 앞 설비 누적 배출 − 내 누적 배출 ≤ 0 (앞 버퍼가 빔)
//  배출 대기: 내 누적 배출 − 뒤 설비 누적 배출 ≥ 뒤 버퍼 크기 (뒤 버퍼가 참)
// counts에서 시각 > t인 첫 위치(이진 탐색)
function firstAfter(c, t) { let lo = 0; let hi = c.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (c[mid][0] <= t) lo = mid + 1; else hi = mid; } return lo; }
export function inferIdle(byEq, line = []) {
  const idx = new Map(line.map((x, i) => [x.eq, i]));
  // 설정된 라인 순서를 그대로 쓴다. 바로 앞·뒤 설비 로그가 없으면 그쪽 판정을 할 수 없으므로 'unknown'(원인 미확인)으로 남긴다.
  const causeAt = (i, iv, t) => {
    const needPrev = i > 0; const needNext = i < line.length - 1;
    const prev = needPrev ? byEq.get(line[i - 1].eq) : null;
    const next = needNext ? byEq.get(line[i + 1].eq) : null;
    // 비교에 쓰는 누적 배출 수가 하나라도 없으면(기록 없음) 0으로 채우지 않고 그 판정을 '모름'으로 둔다
    const mine = countAt(iv, t);
    const pc = prev ? countAt(prev, t) : null;
    const nc = next ? countAt(next, t) : null;
    const canPrev = needPrev && mine !== null && pc !== null;
    const canNext = needNext && mine !== null && nc !== null;
    if (canPrev && pc - mine <= 0) return 'starved';
    if (canNext && mine - nc >= line[i + 1].bufferBefore) return 'blocked';
    if ((needPrev && !canPrev) || (needNext && !canNext)) return 'unknown';
    return 'other';
  };
  for (const [eq, iv] of byEq) {
    const i = idx.get(eq);
    const out = [];
    for (const it of iv) {
      if (it.state !== 'IDLE') { out.push(it); continue; }
      if (i === undefined) { out.push({ ...it, cause: 'other' }); continue; }
      // 대기 중에도 앞뒤 설비 배출 수가 바뀌면 원인이 바뀔 수 있다(예: 자재 대기 → 배출 대기) → 그 시각마다 나눠 다시 판정
      const cuts = [it.start];
      for (const nb of [i > 0 ? byEq.get(line[i - 1].eq) : null, i < line.length - 1 ? byEq.get(line[i + 1].eq) : null, iv]) {
        const c = nb?.counts || [];
        for (let k = firstAfter(c, it.start); k < c.length && c[k][0] < it.end; k++) cuts.push(c[k][0]);
      }
      cuts.sort((a, b) => a - b);
      let cur = null;
      for (let k = 0; k < cuts.length; k++) {
        const a = cuts[k]; const b = k + 1 < cuts.length ? cuts[k + 1] : it.end;
        if (!(b > a)) continue;
        const c = causeAt(i, iv, a);
        if (cur && cur.cause === c) cur.end = b; else { cur = { ...it, start: a, end: b, cause: c }; out.push(cur); }
      }
    }
    const counts = iv.counts;
    iv.length = 0;
    for (const x of out) iv.push(x); // 큰 배열을 펼쳐 넣지 않는다(인자 개수 한도)
    iv.counts = counts;
  }
  return byEq;
}

// Otsu(분산 최대 분할)로 짧은 정지 기준 시간을 정한다. 로그 눈금에서 두 그룹으로 가장 잘 나뉘는 지점.
export function otsuThreshold(durS, { minS = 60, maxS = 600, fallbackS = 300, minN = 30 } = {}) {
  const xs = durS.filter((d) => d > 0).map(Math.log10);
  if (xs.length < minN) return { thresholdS: fallbackS, auto: false, reason: `정지 ${xs.length}건 < ${minN}건이라 기본값 ${fallbackS / 60} min을 씀` };
  const sorted = [...xs].sort((a, b) => a - b);
  const n = sorted.length;
  const pre = [0]; for (const x of sorted) pre.push(pre[pre.length - 1] + x);
  let best = -1; let bestK = 1;
  for (let k = 1; k < n; k++) {
    if (sorted[k] === sorted[k - 1]) continue;
    const w0 = k / n; const w1 = 1 - w0;
    const m0 = pre[k] / k; const m1 = (pre[n] - pre[k]) / (n - k);
    const v = w0 * w1 * (m0 - m1) ** 2;
    if (v > best) { best = v; bestK = k; }
  }
  const raw = 10 ** ((sorted[bestK - 1] + sorted[bestK]) / 2);
  const thresholdS = Math.min(maxS, Math.max(minS, raw));
  return { thresholdS, rawS: raw, auto: true, reason: raw < minS || raw > maxS ? `계산값 ${Math.round(raw)} s를 ${minS}~${maxS} s 범위로 제한` : '정지 시간 분포의 두 봉우리 사이 골짜기' };
}

const unplanned = (it) => it.state === 'STOP' && it.reason !== 'PM' && it.reason !== 'SETUP';

// 설비별 시간 구성[h]과 짧은 정지 집계
export function analyzeStates(byEq, { thresholdS = null, procAlarms = [], offsetS = 0 } = {}) {
  const allStops = [];
  for (const iv of byEq.values()) for (const it of iv) if (unplanned(it)) allStops.push(it.end - it.start);
  const th = thresholdS ? { thresholdS, auto: false, reason: '사용자 지정' } : otsuThreshold(allStops);
  const procSet = new Set(procAlarms);
  const out = [];
  for (const [eq, iv] of byEq) {
    const h = { run: 0, warn: 0, micro: 0, bm: 0, pm: 0, setup: 0, starved: 0, blocked: 0, idle_other: 0, idle_unknown: 0 };
    const pareto = new Map();
    const heat = []; // [일차][시] 짧은 정지 횟수 — 로그 기간만큼 늘어남
    let microN = 0; let microProcH = 0;
    for (const it of iv) {
      const d = (it.end - it.start) / 3600;
      if (it.state === 'RUN') { if (it.light === 'Y') h.warn += d; else h.run += d; continue; }
      if (it.state === 'IDLE') { h[it.cause === 'starved' ? 'starved' : it.cause === 'blocked' ? 'blocked' : it.cause === 'unknown' ? 'idle_unknown' : 'idle_other'] += d; continue; }
      if (it.reason === 'PM') { h.pm += d; continue; }
      if (it.reason === 'SETUP') { h.setup += d; continue; }
      if (it.end - it.start < th.thresholdS) {
        h.micro += d; microN++;
        if (procSet.has(it.alarm)) microProcH += d;
        const p = pareto.get(it.alarm || '(코드 없음)') || { code: it.alarm || '(코드 없음)', n: 0, h: 0 };
        p.n++; p.h += d; pareto.set(p.code, p);
        const day = Math.floor((it.start + offsetS) / 86400); const hour = Math.floor(((it.start + offsetS) % 86400) / 3600); // 실제 시계 기준(로그 시작 시각 반영)
        while (heat.length <= day) heat.push(new Array(24).fill(0));
        heat[day][hour]++;
      } else h.bm += d;
    }
    const total = Object.values(h).reduce((a, b) => a + b, 0);
    out.push({ eq, h, total, microN, microProcH, pareto: [...pareto.values()].sort((a, b) => b.h - a.h), heat, availability: total > 0 ? (h.run + h.warn) / total : 0 });
  }
  return { threshold: th, equipment: out, stopDurS: allStops };
}

// 황색(경고 중 생산) → 적색(정지) 전환: 적색 고장 정지 직전 lookS 안에 황색이 있었던 비율, 황색 구간이 lookS 안에 적색으로 이어진 비율
export function yellowPrecursor(byEq, { lookS = 900, thresholdS = 300, gapS = 120 } = {}) {
  const res = [];
  for (const [eq, iv] of byEq) {
    // 황색 구간 사이가 gapS 이하로 끊긴 것(대기·정지로 잠깐 끊김)은 한 번의 경고로 본다
    const ys = [];
    for (const x of iv) {
      if (!(x.state === 'RUN' && x.light === 'Y')) continue;
      const l = ys[ys.length - 1];
      if (l && x.start - l.end <= gapS) l.end = x.end; else ys.push({ start: x.start, end: x.end });
    }
    const bms = iv.filter((x) => unplanned(x) && x.end - x.start >= thresholdS);
    const ysToRed = ys.filter((y) => bms.some((b) => b.start >= y.start && b.start - y.end <= lookS)).length;
    const bmWithY = bms.filter((b) => ys.some((y) => y.start <= b.start && b.start - y.end <= lookS)).length;
    res.push({ eq, yellowN: ys.length, bmN: bms.length, yellowToRed: ys.length ? ysToRed / ys.length : null, bmPreceded: bms.length ? bmWithY / bms.length : null });
  }
  return res;
}

// Active Period Method: IDLE이 아닌 연속 구간 = 활동 구간. 매 순간 활동 구간이 가장 긴 설비가 단독 병목,
// 병목이 바뀌는 지점에서 이전·다음 병목의 활동 구간이 겹치는 부분은 '병목 이동'으로 둘 다에 나눠 센다.
export function activeBottleneck(byEq, eqs, t0, t1) {
  const periods = new Map();
  for (const eq of eqs) {
    const iv = byEq.get(eq) || [];
    const ps = [];
    let cur = null;
    for (const it of iv) {
      if (it.end <= t0 || it.start >= t1) continue;
      const s = Math.max(t0, it.start); const e = Math.min(t1, it.end);
      if (it.state !== 'IDLE') { if (cur && cur.end === s) cur.end = e; else { cur = { start: s, end: e }; ps.push(cur); } } else cur = null;
    }
    periods.set(eq, ps);
  }
  const cuts = new Set([t0, t1]);
  for (const ps of periods.values()) for (const p of ps) { cuts.add(p.start); cuts.add(p.end); }
  const pts = [...cuts].sort((a, b) => a - b);
  const segs = [];
  const ptr = new Map(eqs.map((e) => [e, 0]));
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k]; const b = pts[k + 1];
    let best = null; let bestLen = -1; let bestP = null;
    for (const eq of eqs) {
      const ps = periods.get(eq);
      let j = ptr.get(eq);
      while (j < ps.length && ps[j].end <= a) j++;
      ptr.set(eq, j);
      const p = ps[j];
      if (p && p.start <= a && p.end >= b) { const len = p.end - p.start; if (len > bestLen) { bestLen = len; best = eq; bestP = p; } }
    }
    const last = segs[segs.length - 1];
    if (last && last.eq === best && last.period === bestP) last.end = b; else segs.push({ start: a, end: b, eq: best, period: bestP });
  }
  // 병목 이동 구간: 병목이 a → b로 바뀌는 지점에서 a·b 활동 구간이 겹치는 부분. 겹친 시간 조각마다 관련 설비가 똑같이 나눠 갖고,
  // 그 밖의 시간은 그 순간 병목이 단독으로 갖는다 → 설비별 합 ≤ 100 %(중복 차감·음수 보정 없음)
  const shiftIv = [];
  for (let k = 0; k < segs.length - 1; k++) {
    const x = segs[k]; const y = segs[k + 1];
    if (!x.eq || !y.eq || x.eq === y.eq || x.end !== y.start) continue;
    const a = Math.max(x.period.start, y.period.start, x.start); const b = Math.min(x.period.end, y.period.end, y.end);
    if (b > a) shiftIv.push({ a, b, eqs: [x.eq, y.eq] });
  }
  const cut2 = new Set();
  for (const sg of segs) { cut2.add(sg.start); cut2.add(sg.end); }
  for (const v of shiftIv) { cut2.add(v.a); cut2.add(v.b); }
  const pts2 = [...cut2].sort((p, q) => p - q);
  const sole = Object.fromEntries(eqs.map((e) => [e, 0]));
  const shift = Object.fromEntries(eqs.map((e) => [e, 0]));
  shiftIv.sort((p, q) => p.a - q.a);
  let si = 0; let vi = 0; let act = [];
  for (let k = 0; k < pts2.length - 1; k++) {
    const a = pts2[k]; const b = pts2[k + 1];
    while (si < segs.length && segs[si].end <= a) si++;
    const owner = si < segs.length && segs[si].start <= a ? segs[si].eq : null;
    // 끝점을 훑으며 지금 걸쳐 있는 이동 구간만 유지(전체를 매번 다시 보지 않음)
    while (vi < shiftIv.length && shiftIv[vi].a <= a) act.push(shiftIv[vi++]);
    if (act.length) act = act.filter((v) => v.b > a);
    const involved = new Set();
    for (const v of act) for (const e of v.eqs) involved.add(e);
    if (involved.size) { for (const e of involved) shift[e] += (b - a) / involved.size; } else if (owner) sole[owner] += b - a;
  }
  const span = t1 - t0;
  const shares = eqs.map((e) => ({ eq: e, sole: sole[e] / span, shifting: shift[e] / span })).map((x) => ({ ...x, total: x.sole + x.shifting }));
  // 시간대별(1 h) 주 병목 — 띠 차트용
  const hours = Math.ceil(span / 3600);
  const hourly = Array.from({ length: hours }, () => null);
  const acc = Array.from({ length: hours }, () => new Map());
  for (const s of segs) {
    if (!s.eq) continue;
    for (let h = Math.floor((s.start - t0) / 3600); h <= Math.floor((s.end - t0 - 1e-9) / 3600) && h < hours; h++) {
      const a = Math.max(s.start, t0 + h * 3600); const b = Math.min(s.end, t0 + (h + 1) * 3600);
      if (b > a) acc[h].set(s.eq, (acc[h].get(s.eq) || 0) + b - a);
    }
  }
  acc.forEach((m, h) => { let best = null; let v = 0; for (const [k, x] of m) if (x > v) { v = x; best = k; } hourly[h] = best; });
  return { shares, hourly, segments: segs.length };
}

// MTTR 쪼개기: 고장 정지 하나마다 이벤트 시각으로 구간[min]을 나눈다. shiftOf(t) = '주간' | '야간'
export function mttrBreakdown(rows, byEq, { thresholdS = 300, shiftOf = defaultShift } = {}) {
  const evByEq = new Map();
  for (const r of rows) if (r.event) { const a = evByEq.get(r.eq) || []; a.push(r); evByEq.set(r.eq, a); }
  const stops = [];
  let missing = 0;
  for (const [eq, iv] of byEq) {
    const evs = evByEq.get(eq) || [];
    for (const it of iv) {
      if (!unplanned(it) || it.end - it.start < thresholdS) continue;
      // 정지 시작 시각에 찍힌 이벤트는 바로 앞 정지의 RESTART일 수 있어 뺀다(시작 뒤 ~ 끝 + 1 s)
      const mine = evs.filter((e) => e.t > it.start && e.t <= it.end + 1);
      const at = {};
      let op = '';
      for (const e of mine) { if (at[e.event] === undefined) at[e.event] = e.t; if (e.op) op = op || e.op; }
      const seg = {};
      let prev = it.start; let ok = true;
      // 모든 이벤트가 있어야 하고, 마지막 구간(재가동 확인)은 정지가 끝날 때까지로 잡아 구간 합 = 정지 시간이 되게 한다.
      for (const [k, , ev] of MTTR_SEGMENTS) {
        const t0 = at[ev];
        if (t0 === undefined || t0 < prev || t0 > it.end + 1) { ok = false; break; }
        const t = ev === 'RESTART' ? it.end : t0;
        seg[k] = (t - prev) / 60; prev = t;
      }
      if (!ok) { missing++; stops.push({ eq, start: it.start, totalMin: (it.end - it.start) / 60, alarm: it.alarm, op, shift: shiftOf(it.start), seg: null }); continue; }
      stops.push({ eq, start: it.start, totalMin: (it.end - it.start) / 60, alarm: it.alarm, op, shift: shiftOf(it.start), seg });
    }
  }
  const group = (keyFn) => {
    const m = new Map();
    for (const s of stops) {
      if (!s.seg) continue;
      const k = keyFn(s);
      const g = m.get(k) || { key: k, n: 0, ...Object.fromEntries(MTTR_SEGMENTS.map(([x]) => [x, 0])) };
      g.n++; for (const [x] of MTTR_SEGMENTS) g[x] += s.seg[x];
      m.set(k, g);
    }
    return [...m.values()].map((g) => { const o = { key: g.key, n: g.n }; for (const [x] of MTTR_SEGMENTS) o[x] = g[x] / g.n; o.total = MTTR_SEGMENTS.reduce((a, [x]) => a + o[x], 0); return o; }).sort((a, b) => b.total - a.total);
  };
  return { stops, missing, byOperator: group((s) => s.op || '(미기록)'), byShift: group((s) => s.shift), byEq: group((s) => s.eq) };
}
export function defaultShift(t) { const h = Math.floor((t % 86400) / 3600); return h >= 8 && h < 20 ? '주간' : '야간'; }

// 작업자별 교육 필요 항목: 전체 중앙값 대비 1.5배를 넘는 구간, 같은 설비·같은 알람이 수리 후 4 h 안에 다시 난 비율(재발)
export function skillMatrix(mt, { factor = 1.5, repeatS = 4 * 3600 } = {}) {
  const ops = mt.byOperator.filter((o) => o.key !== '(미기록)' && o.n >= 3);
  // 기준 = 전체 고장 정지의 구간별 중앙값(작업자 수가 적어도 흔들리지 않게)
  const all = mt.stops.filter((s) => s.seg);
  const med = (k) => { const v = all.map((s) => s.seg[k]).sort((a, b) => a - b); return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2 : 0; };
  const meds = Object.fromEntries(MTTR_SEGMENTS.map(([k]) => [k, med(k)]));
  const advice = { cog: '알람 인지: 안돈 호출·알림 위치 점검', travel: '이동: 담당 설비 배치·호출 우선순위', diag: '진단: 알람 코드별 조치 매뉴얼 교육', repair: '수리: 부품·공구 준비, 수리 절차 교육', restart: '재가동: 재가동 점검표·초품 확인 표준' };
  return ops.map((o) => {
    // 개인 평균이 아니라 개인 중앙값으로 비교(긴 수리 1건에 끌려가지 않게)
    const mineSeg = (k) => { const v = mt.stops.filter((s) => s.op === o.key && s.seg).map((s) => s.seg[k]).sort((a, b) => a - b); return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2 : 0; };
    const mine = mt.stops.filter((s) => s.op === o.key && s.seg);
    const repeat = mine.filter((s) => { const end = s.start + s.totalMin * 60; return mt.stops.some((x) => x !== s && x.eq === s.eq && x.alarm && x.alarm === s.alarm && x.start >= end && x.start - end <= repeatS); }).length;
    const flags = MTTR_SEGMENTS.filter(([k]) => meds[k] > 0 && mineSeg(k) > meds[k] * factor).map(([k, label]) => ({ seg: k, label, ratio: mineSeg(k) / meds[k], advice: advice[k] }));
    return { op: o.key, n: o.n, mean: o, repeatRate: mine.length ? repeat / mine.length : 0, flags };
  });
}

// 타이머 여유값: setpoint_s(설정 대기) vs actual_s(실제 조건 도달 시간)
export const TIMER_HEAD = 'equipment,step,setpoint_s,actual_s'; // 선택 열: name(동작 이름 · 안전·품질 분류에 씀)
export function parseTimerLog(text) {
  const errors = [];
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = (lines[0] || '').split(',').map((h) => h.trim().toLowerCase());
  for (const need of TIMER_HEAD.split(',')) if (!head.includes(need)) errors.push(`머리글에 ${need} 열이 없습니다. (필수: ${TIMER_HEAD})`);
  if (errors.length) return { rows: [], errors };
  const c = (k) => head.indexOf(k);
  const rows = [];
  for (let i = 1; i < lines.length && rows.length < MAX_LOG_ROWS; i++) {
    const f = lines[i].split(',').map((x) => x.trim());
    const sp = Number(f[c('setpoint_s')]); const ac = Number(f[c('actual_s')]);
    if (!f[c('equipment')] || !f[c('step')]) { errors.push(`${i + 1}행: 설비·동작이 비어 있습니다.`); continue; }
    if (!(sp > 0) || !(ac >= 0)) { errors.push(`${i + 1}행: 설정값[s]은 0 초과, 실제값[s]은 0 이상 숫자여야 합니다.`); continue; }
    rows.push({ eq: f[c('equipment')], step: f[c('step')], setpointS: sp, actualS: ac, name: c('name') >= 0 ? f[c('name')] || '' : '' });
  }
  return { rows, errors };
}
const QUALITY_WORDS = ['안정', '판분리', '건조', '경화', '가열', '냉각', '진동'];
const SAFETY_WORDS = ['인터록', '안전', '도어', '비상'];
// safetyFactor: 줄인 뒤 남길 여유 = 실제 최대값 × (1 + safetyFactor)
export function timerMargins(rows, { safetyFactor = 0.2, names = {} } = {}) {
  const m = new Map();
  for (const r of rows) {
    const k = `${r.eq}|${r.step}`;
    const g = m.get(k) || { eq: r.eq, step: r.step, setpoints: new Set(), xs: [], name: '' };
    if (r.name && !g.name) g.name = r.name;
    g.setpoints.add(r.setpointS); g.xs.push(r.actualS); m.set(k, g);
  }
  return [...m.values()].map((g) => {
    const xs = g.xs.sort((a, b) => a - b);
    const setpointS = Math.max(...g.setpoints);
    const maxS = xs[xs.length - 1];
    const p999 = xs[Math.min(xs.length - 1, Math.floor(0.999 * xs.length))];
    const keepS = maxS * (1 + safetyFactor);
    const preset = names[`${g.eq}|${g.step}`] || '';
    const name = preset || g.name || '';
    // 동작 이름을 모르면(분류 불가) 안전·품질 여부를 알 수 없으므로 줄이자고 권하지 않는다.
    // 안전·품질 판정은 예시 이름·올린 이름·동작 칸 글자를 모두 보고, 하나라도 걸리면 보수적으로 그 제한을 따른다.
    const text = `${preset} ${g.name} ${g.step}`;
    const safety = SAFETY_WORDS.some((w) => text.includes(w));
    const quality = QUALITY_WORDS.some((w) => text.includes(w));
    const classified = Boolean(name) || safety || quality;
    const reduceS = safety || !classified ? 0 : Math.max(0, setpointS - keepS);
    return { eq: g.eq, step: g.step, name, n: xs.length, setpointS, maxS, p999S: p999, marginS: setpointS - p999, keepS, reduceS, newSetpointS: setpointS - reduceS, safety, quality, classified, mixedSetpoint: g.setpoints.size > 1 };
  }).sort((a, b) => b.reduceS - a.reduceS);
}

// 손실 담당 지도: 로그 기간 손실[h]을 담당 조직별로 합친다. mt.stops의 구간으로 고장 시간을 나누고, 이벤트가 없는 고장은 '진단+수리'로 둔다.
// 연결 라인에서 병목이 아닌 설비의 자재·배출 대기는 여유 시간이라 라인 손실로 세지 않는다(idleSkip = 그런 설비 이름들).
export function ownerMap(st, mt, ownerOf = Object.fromEntries(Object.entries(LOSS_BUCKETS).map(([k, v]) => [k, v.owner])), { idleSkip = [] } = {}) {
  const b = Object.fromEntries(Object.keys(LOSS_BUCKETS).map((k) => [k, 0]));
  const skip = new Set(idleSkip);
  for (const e of st.equipment) {
    b.micro_proc += e.microProcH; b.micro_eq += e.h.micro - e.microProcH;
    b.pm += e.h.pm; b.setup += e.h.setup;
    if (!skip.has(e.eq)) { b.starved += e.h.starved; b.blocked += e.h.blocked; b.idle_other += e.h.idle_other; b.idle_unknown += e.h.idle_unknown; }
  }
  let bmTotal = st.equipment.reduce((a, e) => a + e.h.bm, 0);
  for (const s of mt.stops) {
    if (!s.seg) continue;
    b.bm_people += (s.seg.cog + s.seg.travel) / 60; b.bm_fix += (s.seg.diag + s.seg.repair) / 60; b.bm_restart += s.seg.restart / 60;
    bmTotal -= s.totalMin / 60;
  }
  b.bm_fix += Math.max(0, bmTotal);
  const byOwner = Object.fromEntries(OWNERS.map((o) => [o, 0]));
  for (const [k, h] of Object.entries(b)) byOwner[ownerOf[k] || '설비팀'] += h;
  return { buckets: b, byOwner: OWNERS.map((o) => ({ owner: o, h: byOwner[o] })).sort((x, y) => y.h - x.h) };
}

// ---------- 합성 로그 생성기 ----------
// 1 s 단위로 설비를 돌려 상태 변화만 기록한다. truth(IDLE 실제 원인)를 함께 돌려줘 추정 정확도를 시험할 수 있다.
const expo = (u, mean) => -Math.log(1 - u()) * mean;
const logn = (u, median, sigma) => { const z = Math.sqrt(-2 * Math.log(Math.max(u(), 1e-12))) * Math.cos(2 * Math.PI * u()); return median * Math.exp(sigma * z); };
export function generateLog({ machines, line = [], operators, days = 7, seed = 7, startMs = Date.UTC(2026, 11, 1, 0, 0, 0), withTruth = false }) {
  const u = rng(seed);
  const T = days * 86400;
  const lineIdx = new Map(line.map((x, i) => [x.eq, i]));
  const buf = line.map((x) => x.bufferBefore); // 버퍼 크기
  const bufN = line.map(() => 0);
  const opFree = new Map(); // 작업자 → 비는 시각
  const M = machines.map((m) => ({
    ...m, proc: 0, hold: false, cnt: 0, stopEnd: -1, stopReason: '', stopAlarm: '', last: '', warnEnd: -1,
    nextMicro: expo(u, 3600 / m.microPerH), nextBm: expo(u, 3600 / m.bmPerH), nextYellow: expo(u, 3600 / (m.yellowPerH || 1e-9)), nextOut: m.outPerH ? expo(u, 3600 / m.outPerH) : Infinity, outEnd: -1,
    bmWarn: -1,
    planned: (m.planned || []).flatMap((p) => { const ts = []; for (let t = p.firstH * 3600; t < T; t += p.everyH * 3600) ts.push({ t, dur: p.durMin * 60, reason: p.reason }); return ts; }).sort((a, b) => a.t - b.t), pi: 0, // 여러 일정을 시각 순으로
  }));
  const rows = [];
  const truth = [];
  const mark = (m, t, cause) => { if (withTruth) truth.push([m.eq, t, cause]); };
  // 고장 전 황색 경고: 다음 고장 시각이 정해질 때 그 직전 2~10 min을 황색으로 예약(일부 고장만)
  const planWarn = (m) => { m.bmWarn = u() < (m.warnBeforeBm ?? 0) ? Math.max(0, m.nextBm - Math.round(120 + u() * 480)) : -1; };
  for (const m of M) planWarn(m);
  const emit = (t, m, state, light, alarm = '', reason = '') => {
    const key = `${state}|${light}|${alarm}|${reason}`;
    if (key === m.last) return;
    m.last = key; m.cur = { state, light, alarm, reason };
    rows.push({ t, line: `${fmtTime(startMs, t)},${m.eq},${state},${light},${alarm},${reason},${m.cnt},,` });
  };
  // 관측 기간(T) 밖의 이벤트는 남기지 않는다(로그 끝 시각이 늘어나 상태가 지어지지 않게)
  const ev = (t, m, e, op) => { if (t <= T) rows.push({ t, line: `${fmtTime(startMs, t)},${m.eq},,,,,,${e},${op}` }); };
  const opOf = (m, t) => operators[m.team][defaultShift(t) === '주간' ? 0 : 1];
  for (let t = 0; t < T; t++) {
    if (t % 3600 === 0) progress(t / T); // 1시간마다 진행률
    for (const m of M) {
      // 정지 시작(앞 정지가 끝난 바로 그 초에는 새 정지를 시작하지 않는다 → 정지가 붙어 한 구간으로 합쳐지지 않게)
      if (m.stopEnd < t) {
        if (m.pi < m.planned.length && m.planned[m.pi].t <= t) { const p = m.planned[m.pi++]; m.stopEnd = t + p.dur; m.stopReason = p.reason; m.stopAlarm = ''; }
        else if (m.nextBm <= t) {
          const op = opOf(m, t); const prof = op.profile;
          const night = defaultShift(t) === '야간';
          const call = t + Math.round(expo(u, (night ? 1.5 : 0.8) * 60 * (prof.cog || 1)));
          const arrive = Math.max(call + Math.round(expo(u, 2 * 60 * (prof.travel || 1))), opFree.get(op.id) || 0);
          const rs = arrive + Math.round(expo(u, 5 * 60 * (prof.diag || 1)));
          const code = m.bmCodes[Math.floor(u() * m.bmCodes.length)];
          const re = rs + Math.round(logn(u, code.repairMin * 60, 0.5));
          const rst = re + Math.round(60 + expo(u, 2 * 60 * (prof.restart || 1)));
          ev(call, m, 'CALL', op.id); ev(arrive, m, 'ARRIVE', op.id); ev(rs, m, 'REPAIR_START', op.id); ev(re, m, 'REPAIR_END', op.id); ev(rst, m, 'RESTART', op.id);
          opFree.set(op.id, rst);
          m.stopEnd = rst; m.stopReason = 'BM'; m.stopAlarm = code.code;
          m.nextBm = t + expo(u, 3600 / m.bmPerH);
          planWarn(m);
        } else if (m.nextMicro <= t) {
          const code = m.microCodes[Math.floor(u() * m.microCodes.length)];
          m.stopEnd = t + Math.max(10, Math.round(logn(u, code.medianS, 0.45)));
          m.stopReason = ''; m.stopAlarm = code.code;
          m.nextMicro = t + expo(u, 3600 / m.microPerH);
        }
      }
      if (m.nextYellow <= t && m.warnEnd < t) { m.warnEnd = t + 180; m.nextYellow = t + expo(u, 3600 / m.yellowPerH); }
      if (m.nextOut <= t && m.outEnd < t && m.stopEnd <= t) { m.outEnd = t + Math.round(logn(u, m.outMin * 60, 0.4)); m.nextOut = t + expo(u, 3600 / m.outPerH); }
      if (m.stopEnd > t) { emit(t, m, 'STOP', 'R', m.stopAlarm, m.stopReason); continue; }
      const i = lineIdx.get(m.eq);
      if (m.hold) {
        if (i === undefined || i === line.length - 1 || bufN[i + 1] < buf[i + 1]) {
          m.hold = false; m.cnt++; if (i !== undefined && i < line.length - 1) bufN[i + 1]++;
          if (i !== undefined) { m.last = ''; } // 연결 라인 설비는 배출할 때마다 누적 배출 수 행을 남긴다(뒤에서 같은 상태면 합쳐짐)
        }
      }
      if (m.hold) { emit(t, m, 'IDLE', 'O'); mark(m, t, 'blocked'); continue; }
      if (m.proc <= 0) {
        if (m.outEnd > t) { emit(t, m, 'IDLE', 'O'); mark(m, t, 'other'); continue; }
        if (i === undefined || i === 0) m.proc = m.ctS;
        else if (bufN[i] > 0) { bufN[i]--; m.proc = m.ctS; }
        else { emit(t, m, 'IDLE', 'O'); mark(m, t, 'starved'); continue; }
        m.proc *= 1 + (u() - 0.5) * 2 * (m.ctJitter ?? 0.05);
      }
      const warn = m.warnEnd >= t || (m.bmWarn >= 0 && t >= m.bmWarn && t < m.nextBm);
      emit(t, m, 'RUN', warn ? 'Y' : 'G');
      m.proc -= 1;
      if (m.proc <= 0) m.hold = true;
    }
  }
  // 관측 끝(T)에 설비마다 마지막 상태 행을 남겨 기간이 정확히 T가 되게 한다
  for (const m of M) if (m.cur) rows.push({ t: T, line: `${fmtTime(startMs, T)},${m.eq},${m.cur.state},${m.cur.light},${m.cur.alarm},${m.cur.reason},${m.cnt},,` });
  rows.sort((a, b) => a.t - b.t);
  return { csv: `${LOG_HEAD}\n${rows.map((r) => r.line).join('\n')}`, truth, endT: T, startMs };
}

// 합성 타이머 로그: 고정 대기·센서 확인 동작의 실제 조건 도달 시간
export function generateTimerLog(items, { seed = 11, n = 400 } = {}) {
  const u = rng(seed);
  const lines = [TIMER_HEAD];
  for (const it of items) for (let k = 0; k < n; k++) {
    const x = it.setpointS * (it.lo + (it.hi - it.lo) * u()) * (u() < 0.01 ? 1.25 : 1);
    lines.push(`${it.eq},${it.step},${it.setpointS},${x.toFixed(3)}`);
  }
  return lines.join('\n');
}

// 정지 시간 분포(로그 눈금 막대) — 히스토그램 차트용. 10 s ~ 10,000 s
export function logHistogram(durS, bins = 30, lo = 10, hi = 10000) {
  const a = Math.log10(lo); const b = Math.log10(hi);
  const out = Array.from({ length: bins }, (_, k) => ({ fromS: 10 ** (a + (b - a) * k / bins), toS: 10 ** (a + (b - a) * (k + 1) / bins), n: 0 }));
  for (const d of durS) { const k = Math.floor((Math.log10(Math.min(hi * 0.999, Math.max(lo, d))) - a) / (b - a) * bins); out[Math.min(bins - 1, Math.max(0, k))].n++; }
  return out;
}

// 분 단위 상태 띠(타임라인 차트용): 1분마다 가장 오래 머문 상태 코드
//  R 가동 · Y 경고 중 가동 · M 짧은 정지 · B 고장 · P 계획 정지 · S 자재 대기 · K 배출 대기 · O 기타 대기
// offsetS = 로그 시작 시각의 하루 중 초(앞을 '.'(기록 없음)으로 채워 1일차가 0시에서 시작하게)
export function minuteBands(iv, endT, thresholdS, offsetS = 0) {
  const n = Math.ceil(endT / 60);
  const acc = Array.from({ length: n }, () => ({}));
  const code = (it) => (it.state === 'RUN' ? (it.light === 'Y' ? 'Y' : 'R') : it.state === 'IDLE' ? (it.cause === 'starved' ? 'S' : it.cause === 'blocked' ? 'K' : it.cause === 'unknown' ? 'U' : 'O') : it.reason === 'PM' || it.reason === 'SETUP' ? 'P' : it.end - it.start < thresholdS ? 'M' : 'B');
  for (const it of iv) {
    const c = code(it);
    for (let m = Math.floor(it.start / 60); m < n && m * 60 < it.end; m++) {
      const d = Math.min(it.end, (m + 1) * 60) - Math.max(it.start, m * 60);
      if (d > 0) acc[m][c] = (acc[m][c] || 0) + d;
    }
  }
  // 짧은 정지·고장은 1분 안에서 짧아도 보이게 가중(띠에서 사라지지 않게)
  return '.'.repeat(Math.floor(offsetS / 60)) + acc.map((o) => { let best = 'O'; let v = -1; for (const [k, x] of Object.entries(o)) { const w = k === 'M' || k === 'B' ? x * 4 : x; if (w > v) { v = w; best = k; } } return best; }).join('');
}

// 화면용 한 번에 분석(Worker에서 돌린다). 결과는 구조화 복제 가능한 값만 담는다.
export function analyzeLoss({ csv, timerCsv = '', line = [], procAlarms = [], thresholdS = null, monthHours = 600, ownerOf, timerNames = {} }) {
  progress(0, '로그 읽기');
  const p = parseStateLog(csv);
  if (!p.rows.length) return { errors: p.errors.length ? p.errors : ['읽을 수 있는 로그 행이 없습니다.'] };
  progress(0.15, '상태 구간·대기 원인 만들기');
  const endT = p.rows[p.rows.length - 1].t;
  if (!(endT > 0)) return { errors: ['로그 기간이 0입니다.'] };
  const byEq = inferIdle(toIntervals(p.rows, endT), line);
  if (!byEq.size) return { errors: [...p.errors.slice(0, 20), '상태(state) 행으로 만든 구간이 없습니다. 설비마다 상태 행이 두 개 이상(서로 다른 시각) 있어야 합니다.'] };
  const offsetS = Math.round(((p.base / 1000) % 86400 + 86400) % 86400); // 로그 시작 시각(하루 중 초)
  const shiftOf = (t) => defaultShift(t + offsetS);
  progress(0.35, '짧은 정지·고장 나누기');
  const st = analyzeStates(byEq, { thresholdS, procAlarms, offsetS });
  progress(0.55, '순간 병목 찾기');
  const th = st.threshold.thresholdS;
  // 순간 병목은 설정된 라인 설비가 모두 로그에 있을 때만 구한다(가운데 설비가 빠지면 이웃 관계가 깨짐)
  const lineEqs = line.map((x) => x.eq);
  const ab = lineEqs.length >= 2 && lineEqs.every((e) => byEq.has(e)) ? activeBottleneck(byEq, lineEqs, 0, endT) : null;
  const mainBn = ab ? [...ab.shares].sort((a, b) => b.total - a.total)[0].eq : null;
  progress(0.7, '고장 수리 시간 나누기');
  const mt = mttrBreakdown(p.rows, byEq, { thresholdS: th, shiftOf });
  progress(0.85, '담당 조직 붙이기');
  // 순간 병목을 못 구하면(라인 설비가 1대뿐 등) 비병목을 정할 수 없으므로 대기를 빼지 않는다
  const om = ownerMap(st, mt, ownerOf, { idleSkip: ab ? lineEqs.filter((e) => e !== mainBn) : [] });
  const tl = timerCsv ? parseTimerLog(timerCsv) : { rows: [], errors: [] };
  const logHours = endT / 3600;
  return {
    errors: [...p.errors.slice(0, 20), ...tl.errors.slice(0, 10)], rowsN: p.rows.length, base: p.base, logHours, monthFactor: monthHours / logHours, // 화면은 월 가동 시간이 바뀌어도 맞게 직접 다시 계산한다
    threshold: st.threshold, hist: logHistogram(st.stopDurS), equipment: st.equipment.map(({ heat, ...e }) => ({ ...e, heat })),
    yellow: yellowPrecursor(byEq, { thresholdS: th }), bottleneck: ab, mainBn,
    mttr: { stopsN: mt.stops.length, missing: mt.missing, byOperator: mt.byOperator, byShift: mt.byShift, byEq: mt.byEq, peopleMin: mt.stops.reduce((a, s) => a + (s.seg ? s.seg.cog + s.seg.travel : 0), 0) },
    skills: skillMatrix(mt), owners: om, timers: timerMargins(tl.rows, { names: timerNames }),
    bands: Object.fromEntries([...byEq].map(([eq, iv]) => [eq, minuteBands(iv, endT, th, offsetS)])), offsetS,
    stops: stopMarks(byEq, th),
    spans: Object.fromEntries([...byEq].map(([eq, iv]) => [eq, iv.map((it) => [it.start, it.end, it.state])])),
  };
}

// 손실 항목[h] → 담당 조직별 합계[h]. ownerOf = { 항목: 조직 } (화면에서 바꿀 수 있음)
export function groupOwners(buckets, ownerOf) {
  const by = Object.fromEntries(OWNERS.map((o) => [o, { owner: o, h: 0, parts: [] }]));
  for (const [k, h] of Object.entries(buckets)) {
    const o = by[ownerOf[k]] ? ownerOf[k] : LOSS_BUCKETS[k]?.owner || '설비팀';
    by[o].h += h; if (h > 0) by[o].parts.push({ key: k, h });
  }
  return Object.values(by).sort((a, b) => b.h - a.h);
}

// 타임라인 표시용 정지 목록: 설비별 [시작 s, 끝 s, 종류(M 짧은 정지 · B 고장 · P 계획 정지), 알람]
export function stopMarks(byEq, thresholdS) {
  const out = {};
  for (const [eq, iv] of byEq) {
    out[eq] = iv.filter((it) => it.state === 'STOP').map((it) => [it.start, it.end, it.reason === 'PM' || it.reason === 'SETUP' ? 'P' : it.end - it.start < thresholdS ? 'M' : 'B', it.alarm || it.reason || '']);
  }
  return out;
}

// 구간 가동률: 실제 상태 구간을 [aS, bS)로 잘라 RUN 시간 ÷ 기록된 시간(분 막대는 보기용이라 비율 계산에 쓰지 않는다)
export function runShare(spans, aS, bS) {
  let run = 0; let known = 0;
  for (const [s, e, st] of spans || []) {
    const d = Math.min(e, bS) - Math.max(s, aS);
    if (d <= 0) continue;
    known += d; if (st === 'RUN') run += d;
  }
  return known > 0 ? run / known : null;
}

// 기간 요약: 고른 기간·근무조의 고장(B)·짧은 정지(M)를 설비별·알람별·시간대별·일자별로 센다.
// 건수[건]는 시작 시각 기준, 시간[min]은 기간·근무조와 겹치는 만큼만 · stops = analyzeLoss().stops, 시각[s]은 로그 기준, offsetS = 로그 시작 시각(자정 기준 s). shift: all | day(8~20시) | night
export function stopSummary(stops, { fromDay = 0, toDay = 0, shift = 'all', offsetS = 0, kinds = ['B'] } = {}) {
  if (toDay < fromDay) throw new Error('기간 끝 일자가 시작 일자보다 앞입니다.');
  const inShift = (h) => shift === 'all' || (shift === 'day' ? h >= 8 && h < 20 : h < 8 || h >= 20);
  const byEq = {}; const byAlarm = {}; const byHour = Array(24).fill(0); const byDay = {};
  let n = 0; let min = 0;
  for (const [eq, list] of Object.entries(stops || {})) {
    for (const [s, e, kind, alarm] of list) {
      if (!kinds.includes(kind)) continue;
      // 시간[min]은 고른 기간·근무조와 겹치는 만큼만(시 경계로 잘라 더함), 건수는 시작 시각 기준
      let m = 0;
      for (let a = s + offsetS; a < e + offsetS;) {
        const b = Math.min(e + offsetS, (Math.floor(a / 3600) + 1) * 3600);
        const d = Math.floor(a / 86400); const h = Math.floor((a % 86400) / 3600);
        if (d >= fromDay && d <= toDay && inShift(h)) m += (b - a) / 60;
        a = b;
      }
      const clock = s + offsetS;
      const day = Math.floor(clock / 86400); const hour = Math.floor((clock % 86400) / 3600);
      const counted = day >= fromDay && day <= toDay && inShift(hour);
      if (!counted && m <= 0) continue;
      const c = counted ? 1 : 0;
      n += c; min += m;
      (byEq[eq] ||= { eq, n: 0, min: 0 }); byEq[eq].n += c; byEq[eq].min += m;
      const code = String(alarm || '사유 없음').split(' ')[0];
      (byAlarm[`${eq}|${code}`] ||= { eq, code, n: 0, min: 0 }); byAlarm[`${eq}|${code}`].n += c; byAlarm[`${eq}|${code}`].min += m;
      if (counted) { byHour[hour] += 1; byDay[day] = (byDay[day] || 0) + 1; }
    }
  }
  const sortMin = (o) => Object.values(o).sort((a, b) => b.min - a.min || b.n - a.n);
  const peakHour = byHour.some((v) => v) ? byHour.indexOf(Math.max(...byHour)) : null;
  return { n, min, byEq: sortMin(byEq), byAlarm: sortMin(byAlarm), byHour, byDay, peakHour };
}

// 효과 확인용 지표: 한 설비(eq, 빈칸 = 전체)·한 알람(code, 빈칸 = 고장 전체)의 하루당 값. res = analyzeLoss 결과
export function effectMetrics(res, { eq = '', code = '' } = {}) {
  if (!res?.stops || !(res.logHours > 0)) throw new Error('분석된 로그가 없습니다.');
  const eqs = eq ? [eq] : Object.keys(res.stops);
  if (eq && !res.stops[eq]) throw new Error(`로그에 '${eq}' 설비가 없습니다.`);
  // 하루당 환산 기간 = 그 설비가 실제로 기록된 시간(늦게 기록을 시작한 설비의 빈 기간을 '고장 없음'으로 세지 않게) · 전체면 로그 기간
  const covered = eq ? (res.spans?.[eq] || []).reduce((a, [s, t]) => a + Math.max(0, t - s), 0) / 86400 : 0;
  const days = eq && covered > 0 ? covered : res.logHours / 24;
  const c = { bmN: 0, bmMin: 0, microN: 0, codeN: 0, codeMin: 0 };
  const byCode = {};
  let run = 0; let stop = 0;
  for (const e of eqs) {
    for (const [s, t, kind, alarm] of res.stops[e] || []) {
      if (kind === 'P') continue;
      const min = (t - s) / 60; const k = String(alarm || '사유 없음').split(' ')[0];
      if (kind === 'B') { c.bmN++; c.bmMin += min; } else c.microN++;
      byCode[`${e}|${k}`] = (byCode[`${e}|${k}`] || 0) + 1;
      if (code && k === code) { c.codeN++; c.codeMin += min; }
    }
    for (const [s, t, st] of res.spans?.[e] || []) { if (st === 'RUN') run += t - s; else if (st === 'STOP') stop += t - s; }
  }
  if (!code) { c.codeN = c.bmN; c.codeMin = c.bmMin; }
  const perDay = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v / days]));
  return { days, counts: c, perDay, avail: run + stop > 0 ? run / (run + stop) : null, mttrMin: c.bmN ? c.bmMin / c.bmN : null, byCode };
}
