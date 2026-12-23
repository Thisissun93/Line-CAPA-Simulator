import test from 'node:test';
import assert from 'node:assert/strict';
import { convertLightLog, makeRawSample, stateOf } from '../src/convert.js';
import { generateLog, parseStateLog, toIntervals } from '../src/statelog.js';
import { LOG_MACHINES, LOG_LINE, LOG_OPERATORS } from '../src/presets.js';

test('신호 조합 규칙: 빨강 > 초록+노랑 > 초록 > 노랑만(옵션) > 소등, 점멸 옵션', () => {
  assert.deepEqual(stateOf(1, 1, 1), ['STOP', 'R']);
  assert.deepEqual(stateOf(0, 1, 1), ['RUN', 'Y']);
  assert.deepEqual(stateOf(0, 0, 1), ['RUN', 'G']);
  assert.deepEqual(stateOf(0, 1, 0), ['IDLE', 'O']);
  assert.deepEqual(stateOf(0, 1, 0, { yellowOnly: 'STOP' }), ['STOP', 'R']);
  assert.deepEqual(stateOf(2, 0, 0), ['STOP', 'R']);
  assert.deepEqual(stateOf(2, 0, 0, { blink: 'off' }), ['IDLE', 'O']);
});

test('왕복: 상태 로그 → 경광등 원본(깜빡임·순서 뒤바뀜·코드 이름) → 변환 결과의 구간이 원래와 같음', () => {
  const g = generateLog({ machines: LOG_MACHINES, line: LOG_LINE, operators: LOG_OPERATORS, days: 1 });
  const names = Object.fromEntries(LOG_MACHINES.map((m, i) => [m.eq, `EQ-0${i + 1}`]));
  const raw = makeRawSample(g.csv, { names });
  const map = Object.fromEntries(Object.entries(names).map(([a, b]) => [b, a]));
  const r = convertLightLog(raw, { map });
  assert.deepEqual(r.errors, []);
  assert.ok(r.checks.glitches > 0); assert.ok(r.checks.reordered > 0);
  assert.deepEqual(r.checks.unmapped, []);
  const A = parseStateLog(g.csv); const B = parseStateLog(r.csv);
  assert.deepEqual(B.errors, []);
  const end = A.rows.at(-1).t;
  const ia = toIntervals(A.rows, end); const ib = toIntervals(B.rows, end);
  for (const [eq, a] of ia) {
    const b = ib.get(eq);
    assert.ok(b, eq);
    const key = (x) => x.map((v) => `${v.state}/${v.light}/${v.start}/${v.end}/${v.reason}`).join('|');
    assert.equal(key(b), key(a), eq);
  }
  // 이벤트 행(호출·도착 등)도 그대로
  assert.equal(B.rows.filter((x) => x.event).length, A.rows.filter((x) => x.event).length);
});

test('점검: 필수 열 없음, 잘못된 신호·시각, 배출 수 감소, 빈 구간, 이름 미연결을 센다', () => {
  assert.match(convertLightLog('time,equipment,r\n').errors[0], /y, g/);
  const raw = ['time,equipment,r,y,g,count_out', '2026-12-01 08:00:00,A,0,0,1,10', '2026-12-01 08:00:05,A,0,0,1,8', 'bad,A,0,0,1,', '2026-12-01 08:00:09,A,X,0,1,', '2026-12-01 12:00:00,A,1,0,0,9'].join('\n');
  const r = convertLightLog(raw, { gapH: 2 });
  assert.equal(r.checks.badTime, 1); assert.equal(r.checks.badBits, 1);
  assert.equal(r.checks.countDown, 1);
  assert.equal(r.checks.gaps.length, 1); assert.ok(Math.abs(r.checks.gaps[0].hours - (4 - 5 / 3600)) < 1e-6);
  assert.deepEqual(r.checks.unmapped, ['A']);
  assert.match(r.csv.split('\n')[0], /^time,equipment,state/);
});

test('신호와 같은 행에 있는 이벤트도 따로 옮김', () => {
  const raw = ['time,equipment,r,y,g,count_out,alarm_code,reason,event,operator', '2026-12-01 08:00:00,A,0,0,1,1,,,,', '2026-12-01 08:01:00,A,1,0,0,2,E-1,,CALL,OP-1', '2026-12-01 08:03:00,A,0,0,1,2,,,RESTART,OP-1'].join('\n');
  const r = convertLightLog(raw);
  const ev = r.csv.split('\n').filter((l) => /,(CALL|RESTART),/.test(l));
  assert.equal(ev.length, 2);
  assert.match(ev[0], /,CALL,OP-1$/);
});

test('신호 칸이 모두 빈 행은 이벤트가 없으면 모두 꺼짐(대기)으로', () => {
  const raw = ['time,equipment,r,y,g,event', '2026-12-01 08:00:00,A,0,0,1,', '2026-12-01 08:10:00,A,,,,', '2026-12-01 08:15:00,A,,,,CALL', '2026-12-01 08:20:00,A,0,0,1,'].join('\n');
  const lines = convertLightLog(raw).csv.split('\n');
  assert.ok(lines.some((l) => l.startsWith('2026-12-01T08:10:00,A,IDLE,O')));
  assert.ok(lines.some((l) => /08:15:00,A,,,,,,CALL/.test(l)));
  assert.ok(!lines.some((l) => l.startsWith('2026-12-01T08:15:00,A,IDLE')));
});
