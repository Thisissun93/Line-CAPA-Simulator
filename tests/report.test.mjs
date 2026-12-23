import test from 'node:test';
import assert from 'node:assert/strict';
import { makeItem, addItem, parseAgenda, groupByOwner, agendaText, agendaCsv, guessType, moveStage, changeType, progressOf, isDone, daysLeft, stagesOf, whyShort } from '../src/report.js';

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
  assert.equal(L.length, 2); assert.equal(L[0].due, '2026-12-31'); assert.equal(L[1].due, ''); assert.equal(L[1].status, '진행');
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

test('진척: 대책 종류별 단계, 앞뒤 이동·이력, 끝에서 멈춤, 옛 완료 형식 이어받기', () => {
  assert.equal(guessType('AOI 검사기 교체 변경안'), 'part');
  assert.equal(guessType('대기 타이머 단축 검토'), 'setting');
  assert.equal(guessType('E-905 고장 대책'), 'repair');
  let it = makeItem({ src: 'a', title: 'AOI 검사기 교체' });
  assert.equal(stagesOf(it)[0], '사양 검토'); assert.equal(it.stage, 0); assert.equal(progressOf(it), 0);
  it = moveStage(it, 1, '2026-12-24'); assert.equal(stagesOf(it)[it.stage], '부품 발주'); assert.equal(it.history.length, 1);
  for (let i = 0; i < 20; i++) it = moveStage(it, 1, 'd');
  assert.ok(isDone(it)); assert.equal(progressOf(it), 1);
  assert.equal(moveStage(it, 1).stage, it.stage);
  assert.equal(moveStage(makeItem({ src: 'a', title: 'x' }), -1).stage, 0);
  const old = parseAgenda(JSON.stringify([{ src: 'a', title: '교육', status: '완료' }]))[0];
  assert.ok(isDone(old));
  assert.equal(daysLeft({ due: '2026-12-31' }, '2026-12-24'), 7);
  assert.equal(daysLeft({ due: '2026-12-20' }, '2026-12-24'), -4);
  assert.equal(daysLeft({ due: '' }, '2026-12-24'), null);
});

test('왜 부족한가: 라인 증가량으로 순위(다음 병목·수요 한도), 필요 CT와 다음 병목 여유', () => {
  // 1대 · 600 h · 가동률 0.9 · 재작업 0.02 · CT 0.5 min(30 s)
  const cap = (ct, a, rw, m = 1) => m * 600 * 60 * a / (ct * (1 + rw));
  const rows = [{ name: 'A', ctMin: 0.5, machines: 1, availability: 0.9, reworkRate: 0.02, capacity: cap(0.5, 0.9, 0.02) }, { name: 'B', ctMin: 0.4, machines: 1, availability: 0.95, reworkRate: 0, capacity: cap(0.4, 0.95, 0) }];
  const w = whyShort({ rows, demand: 80000, hours: 600, inner: { unit: '카메라', improvedCtS: 20 }, loss: [{ label: '고장', hPerMonth: 30 }], alarm: { code: 'E-1', n: 5, min: 100, minPerMonth: 200 } });
  assert.equal(w.bottleneck, 'A');
  assert.ok(w.top.length <= 3);
  for (let i = 1; i < w.all.length; i++) assert.ok(w.all[i - 1].lineGain >= w.all[i].lineGain);
  // 라인 증가는 다음 병목 단계·수요를 넘지 않음
  for (const t of w.all) { assert.ok(t.lineGain <= Math.min(w.next.capacity, 80000) - w.capacity + 1e-6); assert.ok(t.lineGain <= t.stepGain + 1e-6); }
  assert.equal(w.all.find((x) => x.key === 'inner').limitedBy, '수요'); // B(85,500) > 수요(80,000) → 수요에서 막힘
  const av = w.all.find((x) => x.key === 'avail'); assert.ok(Math.abs(av.lossPerMonth - (rows[0].capacity / 0.9 - rows[0].capacity)) < 1e-6);
  const inn = w.all.find((x) => x.key === 'inner'); assert.ok(Math.abs(inn.lossPerMonth - (rows[0].capacity * 1.5 - rows[0].capacity)) < 1e-6);
  assert.ok(Math.abs(w.all.find((x) => x.key === 'alarm').lossPerMonth - 200 * 60 / 30 / 1.02) < 1e-6);
  // 필요 CT로 다시 계산하면 수요와 같아야 함
  assert.ok(Math.abs(cap(w.needCtS / 60, 0.9, 0.02) - 80000) < 1e-6);
  assert.equal(w.next.name, 'B'); assert.ok(w.next.headroom > 0);
  assert.throws(() => whyShort({ rows: [], demand: 1, hours: 1 }));
});

test('대책 종류를 바꾸면 처음 단계로, 이력에 예전 단계 이름이 남음', () => {
  let it = makeItem({ src: 'a', title: 'AOI 검사기 교체' });
  it = moveStage(moveStage(it, 1, 'd1'), 1, 'd2'); // 입고 대기
  const r = changeType(it, 'review', 'd3');
  assert.equal(r.stage, 0); assert.ok(!isDone(r));
  assert.match(r.history.at(-1).label, /입고 대기/);
  assert.equal(r.history[0].label, '부품 발주');
  assert.equal(changeType(it, 'nope'), it);
});

test('왜 부족한가: 고장 시간 회복은 재작업을 반영, 수요 0이면 라인 증가 0', () => {
  const rows = [{ name: 'A', ctMin: 1, machines: 1, availability: 0.5, reworkRate: 0.5, capacity: 100 * 60 * 0.5 / 1.5 }];
  const w = whyShort({ rows, demand: 1e9, hours: 100, alarm: { code: 'E', n: 1, min: 600, minPerMonth: 600 } });
  assert.ok(Math.abs(w.all.find((x) => x.key === 'alarm').stepGain - 400) < 1e-9);
  const z = whyShort({ rows, demand: 0, hours: 100 });
  for (const t of z.all) assert.equal(t.lineGain, 0);
});

test('고장 회복은 지금 가동률로 남은 비가동 시간까지만(가동률 100 %면 0)', () => {
  const rows = [{ name: 'A', ctMin: 1, machines: 1, availability: 1, reworkRate: 0, capacity: 6000 }];
  const w = whyShort({ rows, demand: 1e9, hours: 100, alarm: { code: 'E', n: 1, min: 600, minPerMonth: 600 } });
  assert.equal(w.all.find((x) => x.key === 'alarm'), undefined);
  const rows2 = [{ name: 'A', ctMin: 1, machines: 1, availability: 0.95, reworkRate: 0, capacity: 5700 }];
  const w2 = whyShort({ rows: rows2, demand: 1e9, hours: 100, alarm: { code: 'E', n: 1, min: 600, minPerMonth: 600 } });
  assert.ok(Math.abs(w2.all.find((x) => x.key === 'alarm').stepGain - 300) < 1e-9); // 남은 비가동 300 min
});

test('효과 비교: 건수 비율 신뢰구간으로 판정, 필요한 기간, 부작용', async () => {
  const { compareEffect, cleanMetrics } = await import('../src/report.js');
  const m = (days, n, by = {}) => ({ days, counts: { codeN: n }, perDay: { codeN: n / days }, byCode: by });
  assert.equal(compareEffect(m(7, 30), m(7, 3)).verdict, '효과 있음');
  assert.equal(compareEffect(m(7, 3), m(7, 30)).verdict, '나빠짐');
  assert.equal(compareEffect(m(7, 9), m(7, 7)).verdict, '아직 판단 어려움');
  assert.equal(compareEffect(m(7, 0), m(7, 0)).verdict, '해당 없음');
  const c = compareEffect(m(7, 30), m(14, 6)); assert.ok(Math.abs(c.change - (6 / 14 / (30 / 7) - 1)) < 1e-12);
  assert.ok(compareEffect(m(7, 30), m(7, 3)).needDays > 0);
  const s = compareEffect(m(7, 10, { 'A|E-1': 2 }), m(7, 2, { 'A|E-1': 9 }));
  assert.equal(s.side[0].key, 'A|E-1');
  assert.equal(cleanMetrics({ days: 0 }), null);
  assert.deepEqual(cleanMetrics({ days: 7, counts: { a: 1, b: 'x' } }).counts, { a: 1 });
});

test('안건의 효과 대상·기준 지표는 저장 후 복원 시 검증', () => {
  const it = makeItem({ src: '손실 발굴', title: 'E-905 대책', target: { eq: '테스트 핸들러', code: 'E-905' }, baseline: { m: { days: 7, counts: { codeN: 9 }, perDay: { codeN: 9 / 7 }, byCode: {} }, src: '예시', date: '2026-12-24' } });
  assert.equal(it.target.code, 'E-905'); assert.equal(it.baseline.m.counts.codeN, 9);
  const back = parseAgenda(JSON.stringify([{ ...it, baseline: { m: { days: -1 } } }]))[0];
  assert.equal(back.baseline, null); assert.equal(back.target.eq, '테스트 핸들러');
});
