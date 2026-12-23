// 실제 로그 변환: 경광등(빨강·노랑·초록) 신호 기록 → 이 앱의 상태 로그 CSV(LOG_HEAD 형식)
// 원본 머리글: time, equipment, r, y, g (필수) + count_out, alarm_code, reason, event, operator (있으면 그대로 옮김)
// 신호 값: 1/ON = 켜짐, 0/OFF/빈칸 = 꺼짐, B/BLINK = 점멸
import { LOG_HEAD } from './statelog.js';

export const RAW_HEAD = 'time,equipment,r,y,g,count_out,alarm_code,reason,event,operator';
export const CONVERT_DEFAULTS = { debounceS: 1, yellowOnly: 'IDLE', blink: 'on', gapH: 4 };
const MAX_ROWS = 300000;

const bit = (v) => {
  const s = String(v ?? '').trim().toUpperCase();
  if (s === '1' || s === 'ON') return 1;
  if (s === '' || s === '0' || s === 'OFF') return 0;
  if (s === 'B' || s === 'BLINK') return 2;
  return null;
};
// 2026-12-01T08:00:00 · 2026-12-01 08:00:00 · 소수점 초(.250) 허용 → ms
function parseT(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(String(t).trim());
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], m[7] ? +m[7].padEnd(3, '0') : 0);
}
const fmtT = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19); // 소수점 초는 버림

// 신호 조합 → [상태, 경광등]. 규칙(위에서부터): 빨강 → 정지 · 초록+노랑 → 경고 중 가동 · 초록 → 가동 · 노랑만 → 옵션 · 모두 꺼짐 → 대기
export function stateOf(r, y, g, { yellowOnly = 'IDLE', blink = 'on' } = {}) {
  const on = (x) => (x === 2 ? blink === 'on' : x === 1);
  if (on(r)) return ['STOP', 'R'];
  if (on(g) && on(y)) return ['RUN', 'Y'];
  if (on(g)) return ['RUN', 'G'];
  if (on(y)) return yellowOnly === 'STOP' ? ['STOP', 'R'] : yellowOnly === 'RUN' ? ['RUN', 'Y'] : ['IDLE', 'O'];
  return ['IDLE', 'O'];
}

export function convertLightLog(text, { debounceS = 1, yellowOnly = 'IDLE', blink = 'on', gapH = 4, map = {} } = {}) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = (lines[0] || '').split(',').map((h) => h.trim().toLowerCase());
  const col = (n) => head.indexOf(n);
  const missing = ['time', 'equipment', 'r', 'y', 'g'].filter((k) => col(k) < 0);
  if (missing.length) return { errors: [`머리글에 ${missing.join(', ')} 열이 없습니다. (필수: time,equipment,r,y,g)`], csv: '', checks: null };
  const bad = { time: 0, bits: 0, equipment: 0 };
  const badEx = [];
  const rows = [];
  for (let i = 1; i < lines.length && rows.length < MAX_ROWS; i++) {
    const f = lines[i].split(',').map((x) => x.trim());
    const get = (k) => (col(k) >= 0 ? f[col(k)] ?? '' : '');
    const ms = parseT(get('time'));
    if (!Number.isFinite(ms)) { bad.time++; if (badEx.length < 5) badEx.push(`${i + 1}행: 시각 형식`); continue; }
    const raw = get('equipment');
    if (!raw) { bad.equipment++; continue; }
    const ev = get('event').toUpperCase();
    const r = bit(get('r')); const y = bit(get('y')); const g = bit(get('g'));
    // 신호 칸이 모두 비어 있으면: 이벤트만 있는 행이면 이벤트 행, 아니면 '모두 꺼짐' 상태 행(빈칸 = 꺼짐)
    const allEmpty = get('r') === '' && get('y') === '' && get('g') === '';
    const hasLight = !(allEmpty && ev);
    if (hasLight && (r === null || y === null || g === null)) { bad.bits++; if (badEx.length < 5) badEx.push(`${i + 1}행: 신호 값(0/1/B)`); continue; }
    rows.push({ i, ms, raw, eq: map[raw] || raw, r, y, g, hasLight, cnt: get('count_out'), alarm: get('alarm_code'), reason: get('reason').toUpperCase(), ev, op: get('operator') });
  }
  if (!rows.length) return { errors: ['변환할 행이 없습니다.', ...badEx], csv: '', checks: null };
  // 시간 순 정렬(순서가 뒤바뀐 행 수를 센다)
  let reordered = 0;
  for (let k = 1; k < rows.length; k++) if (rows[k].ms < rows[k - 1].ms) reordered++;
  rows.sort((a, b) => a.ms - b.ms || a.i - b.i);
  const combos = {};
  const perEq = new Map();
  for (const x of rows) {
    if (!perEq.has(x.eq)) perEq.set(x.eq, []);
    perEq.get(x.eq).push(x);
    if (x.hasLight) { const k = `${'○●◐'[x.r]}${'○●◐'[x.y]}${'○●◐'[x.g]}`; combos[k] = (combos[k] || 0) + 1; }
  }
  const out = [];
  let glitches = 0; let countDown = 0; let dupes = 0;
  const gaps = [];
  const noCount = [];
  for (const [eq, list] of perEq) {
    // 상태 행: 깜빡임(debounceS 미만으로 바뀌었다 돌아온 상태)은 버린다
    const st = list.filter((x) => x.hasLight).map((x) => ({ ...x, s: stateOf(x.r, x.y, x.g, { yellowOnly, blink }) }));
    const kept = [];
    for (let k = 0; k < st.length; k++) {
      const cur = st[k]; const nxt = st[k + 1];
      const prev = kept[kept.length - 1];
      const dur = nxt ? (nxt.ms - cur.ms) / 1000 : Infinity;
      const sameAsPrev = prev && prev.s[0] === cur.s[0] && prev.s[1] === cur.s[1];
      if (prev && !sameAsPrev && dur < debounceS && nxt && nxt.s[0] === prev.s[0] && nxt.s[1] === prev.s[1]) { glitches++; continue; }
      if (prev && prev.ms === cur.ms && sameAsPrev && prev.cnt === cur.cnt) { dupes++; continue; }
      kept.push(cur);
    }
    let lastCnt = null; let any = false;
    for (let k = 0; k < kept.length; k++) {
      const x = kept[k];
      if (x.cnt !== '') { any = true; const c = Number(x.cnt); if (lastCnt !== null && c < lastCnt) countDown++; lastCnt = c; }
      if (k && (x.ms - kept[k - 1].ms) / 3600000 > gapH) gaps.push({ eq, from: fmtT(kept[k - 1].ms), hours: (x.ms - kept[k - 1].ms) / 3600000 });
      const reason = x.s[0] === 'STOP' ? (['BM', 'PM', 'SETUP'].includes(x.reason) ? x.reason : '') : '';
      out.push({ ms: x.ms, line: [fmtT(x.ms), eq, x.s[0], x.s[1], x.s[0] === 'STOP' ? x.alarm : '', reason, x.cnt, '', ''].join(',') });
    }
    if (!any) noCount.push(eq);
    // 이벤트(호출·도착·수리 등)는 신호 행에 같이 있어도 따로 한 행으로 옮긴다
    for (const x of list.filter((z) => z.ev)) out.push({ ms: x.ms, line: [fmtT(x.ms), eq, '', '', '', '', '', x.ev, x.op].join(',') });
  }
  out.sort((a, b) => a.ms - b.ms);
  const names = [...new Set(rows.map((x) => x.raw))];
  return {
    errors: [], csv: [LOG_HEAD, ...out.map((o) => o.line)].join('\n'),
    checks: { read: lines.length - 1, used: rows.length, badTime: bad.time, badBits: bad.bits, badEq: bad.equipment, badEx, reordered, glitches, dupes, countDown, gaps: gaps.sort((a, b) => b.hours - a.hours), noCount, combos, outRows: out.length, names, unmapped: names.filter((n) => !map[n]), hours: (rows[rows.length - 1].ms - rows[0].ms) / 3600000 },
  };
}

// 시연용 원본: 이 앱의 상태 로그를 경광등 신호 기록으로 되돌리고, 현장에서 흔한 문제를 일부러 넣는다
// (설비 코드 이름, 'YYYY-MM-DD HH:MM:SS.mmm' 시각, 깜빡임 1 s, 순서 뒤바뀐 행, 빨강 점멸)
export function makeRawSample(stateCsv, { names = {}, glitchEvery = 40, seed = 3 } = {}) {
  let s = seed; const u = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const lines = String(stateCsv).split(/\r?\n/).filter(Boolean);
  const head = lines[0].split(','); const c = (n) => head.indexOf(n);
  const out = [];
  let k = 0;
  for (const l of lines.slice(1)) {
    const f = l.split(',');
    const t = `${f[c('time')].replace('T', ' ')}.000`; // 소수점 초 형식(수집 장치 흉내)
    const eq = names[f[c('equipment')]] || f[c('equipment')];
    const st = f[c('state')]; const light = f[c('light')];
    if (!st) { out.push([t, eq, '', '', '', '', '', '', f[c('event')], f[c('operator')]].join(',')); continue; }
    const r = st === 'STOP' ? (u() < 0.2 ? 'B' : '1') : '0';
    const y = st === 'RUN' && light === 'Y' ? '1' : '0';
    const g = st === 'RUN' ? '1' : '0';
    out.push([t, eq, r, y, g, f[c('count_out')], f[c('alarm_code')], f[c('reason')], '', ''].join(','));
    if (st === 'RUN' && ++k % glitchEvery === 0) { // 깜빡임: 0.9 s 동안 꺼졌다 다시 원래 상태로(접점 튐 흉내)
      const ms = Date.parse(`${f[c('time')]}Z`);
      const t1 = new Date(ms + 1000).toISOString().slice(0, 19).replace('T', ' ');
      const t2 = new Date(ms + 1900).toISOString().slice(0, 23).replace('T', ' ');
      out.push([`${t1}.000`, eq, '0', '0', '0', '', '', '', '', ''].join(','));
      out.push([t2, eq, r, y, g, '', '', '', '', ''].join(','));
    }
  }
  // 순서 뒤바뀐 행 몇 개(수집 장치 버퍼 지연 흉내)
  for (let i = 10; i < out.length - 1; i += 997) [out[i], out[i + 1]] = [out[i + 1], out[i]];
  return [RAW_HEAD, ...out].join('\n');
}
