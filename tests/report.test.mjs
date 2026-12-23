import test from 'node:test';
import assert from 'node:assert/strict';
import { makeItem, addItem, parseAgenda, groupByOwner, agendaText, agendaCsv } from '../src/report.js';

test('같은 화면·제목 안건은 한 번만 담김, 빈 제목은 오류', () => {
  const a = makeItem({ src: '손실 발굴', title: 'E-905 고장 9건', owner: '설비팀' });
  let L = addItem([], a); L = addItem(L, makeItem({ src: '손실 발굴', title: 'E-905 고장 9건' }));
  assert.equal(L.length, 1);
  assert.throws(() => makeItem({ src: 'x', title: '  ' }));
  assert.equal(makeItem({ src: 'x', title: 't', owner: '없는 조직' }).owner, '생산기술');
});

test('저장 값 복원은 잘못된 항목을 버리고 기한·상태를 검증', () => {
  const raw = JSON.stringify([{ src: 'a', title: '안건1', due: '2026-12-31', status: '진행' }, { title: 5 }, null, { src: 'a', title: '안건2', due: '내일', status: '???' }]);
  const L = parseAgenda(raw);
  assert.equal(L.length, 2); assert.equal(L[0].due, '2026-12-31'); assert.equal(L[1].due, ''); assert.equal(L[1].status, '검토');
  assert.deepEqual(parseAgenda('not json'), []);
});

test('회의록 글은 담당 조직별로 묶고, CSV는 수식 실행을 막음', () => {
  const L = [makeItem({ src: 'a', title: '타이머 단축', owner: '공정기술' }), makeItem({ src: 'b', title: '=HYPERLINK("x")', owner: '설비팀' }), makeItem({ src: 'c', title: '교육', owner: '설비팀' })];
  const g = groupByOwner(L);
  assert.equal(g[0].owner, '공정기술'); assert.equal(g[1].items.length, 2);
  const t = agendaText(L, { facts: ['라인 3 병목 AOI'] });
  assert.match(t, /\[설비팀\]/); assert.match(t, /합성 데이터/);
  const csv = agendaCsv(L);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.equal(csv.split('\n').length, 4);
});
