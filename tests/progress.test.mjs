import test from 'node:test';
import assert from 'node:assert/strict';
import { setProgress, progress, part, etaS } from '../src/progress.js';
import { simulateLine } from '../src/linesim.js';
import { evaluateOptions } from '../src/invest.js';
import { lossSample } from '../src/lossjobs.js';
import { LOG_LINE, PROC_ALARMS } from '../src/presets.js';
import { LEGACY_STEPS as SIM_STEPS } from './fixtures.mjs';

const collect = () => { const L = []; setProgress((v, label) => L.push([v, label])); return L; };

test('알릴 곳이 없으면 progress·part는 아무 일도 안 하고 결과만 돌려준다', () => {
  setProgress(null);
  progress(0.5, 'x');
  assert.equal(part(0, 1, () => 42), 42);
});

test('part: 안쪽 0~1을 바깥 구간에 맞추고, 값은 뒤로 가지 않으며 끝은 1', () => {
  const L = collect();
  part(0, 0.5, () => { progress(0.5, 'A'); progress(0.2); }, 'A');
  part(0.5, 1, () => part(0, 0.5, () => progress(1, 'B')));
  setProgress(null);
  const vs = L.map((x) => x[0]);
  assert.ok(vs.every((v, i) => i === 0 || v >= vs[i - 1]), '진행률이 줄어듦');
  assert.ok(L.some(([v, l]) => Math.abs(v - 0.25) < 1e-9 && l === 'A'));
  assert.ok(L.some(([v, l]) => Math.abs(v - 0.75) < 1e-9 && l === 'B'));
  assert.equal(vs.at(-1), 1);
  assert.ok(vs.every((v) => v >= 0 && v <= 1));
});

test('etaS: 초반(10 % 미만·1 s 미만)은 추정 안 함, 그 뒤는 남은 비율로', () => {
  assert.equal(etaS(0.05, 3), null);
  assert.equal(etaS(0.5, 0.5), null);
  assert.equal(etaS(1, 5), null);
  assert.equal(etaS(0.25, 2), 6);
});

test('진행률을 켜도 계산 결과는 같다(시뮬레이션·투자 비교·손실 분석)', () => {
  const opts = { hours: 200, warmupHours: 24, reps: 3, seed: 5 };
  setProgress(null); const a = simulateLine(SIM_STEPS, opts);
  const L = collect(); const b = simulateLine(SIM_STEPS, opts); setProgress(null);
  assert.deepEqual(b.runs, a.runs);
  assert.ok(L.length >= 3 && L.at(-1)[0] === 1);
  const o = [{ type: 'machine', step: SIM_STEPS[1].name, amount: 1, costM: 80 }];
  const io = { hours: 200, demand: 1e9, marginWon: 1, reps: 2, warmupHours: 24 };
  const ia = evaluateOptions(SIM_STEPS, o, io);
  const L2 = collect(); const ib = evaluateOptions(SIM_STEPS, o, io); setProgress(null);
  assert.deepEqual(ib, ia);
  assert.ok(L2.some(([, l]) => /기준안/.test(l)) && L2.some(([, l]) => /투자안 1/.test(l)));
});

test('예시 로그 분석: 단계 이름이 순서대로 나오고 결과는 같다', () => {
  const o = { line: LOG_LINE, procAlarms: PROC_ALARMS, monthHours: 600 };
  setProgress(null); const a = lossSample(o);
  const L = collect(); const b = lossSample(o); setProgress(null);
  assert.deepEqual(b.equipment, a.equipment);
  const labels = [...new Set(L.map((x) => x[1]))];
  for (const k of ['예시 로그 7일 만들기', '로그 읽기', '순간 병목 찾기', '담당 조직 붙이기']) assert.ok(labels.includes(k), k);
  assert.ok(labels.indexOf('로그 읽기') < labels.indexOf('담당 조직 붙이기'));
});
