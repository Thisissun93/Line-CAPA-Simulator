// 회의 안건·요약 자료: 각 화면에서 담은 발견을 담당 조직별로 묶어 회의록 글과 CSV로 만든다(계산·문자열만, 화면 없음).
export const AGENDA_KEY = 'line-capa-agenda-v1';
export const STATUS = ['검토', '진행', '완료', '보류'];
export const AGENDA_OWNERS = ['생산기술', '공정기술', '설비팀', '제조', '생산관리', '품질'];

const clean = (t, n) => String(t ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);

// 같은 화면·같은 제목이면 같은 안건(중복으로 쌓이지 않게)
export function agendaId(src, title) {
  let h = 2166136261;
  for (const ch of `${src}|${title}`) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return `a${h.toString(36)}`;
}

export function makeItem({ src, title, detail = '', owner = '생산기술', effect = '' }, today = '') {
  const s = clean(src, 30); const t = clean(title, 160);
  if (!t) throw new Error('안건 제목이 비어 있습니다.');
  return { id: agendaId(s, t), src: s, title: t, detail: clean(detail, 300), owner: AGENDA_OWNERS.includes(owner) ? owner : '생산기술', effect: clean(effect, 120), due: '', status: '검토', added: today };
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
      it.status = STATUS.includes(x.status) ? x.status : '검토';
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
    for (const it of g.items) L.push(`- ${it.title}${it.detail ? ` — ${it.detail}` : ''} (출처: ${it.src} · 기한: ${it.due || '미정'} · 상태: ${it.status})`);
  }
  L.push('', '※ 합성 데이터 기반 데모 결과입니다.');
  return L.join('\n');
}

// CSV: 엑셀에서 수식으로 실행되지 않게 =,+,-,@ 로 시작하면 앞에 ' 를 붙인다
const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function agendaCsv(list) {
  const head = ['담당 조직', '안건', '내용', '출처 화면', '기대 효과', '기한', '상태', '담은 날'];
  return [head, ...list.map((it) => [it.owner, it.title, it.detail, it.src, it.effect, it.due, it.status, it.added])].map((r) => r.map(cell).join(',')).join('\n');
}
