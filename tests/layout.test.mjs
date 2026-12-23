import test from 'node:test';
import assert from 'node:assert/strict';
import { flowCt, applyPatch, modelCt, modelSteps, cellSteps, compareSwap, fitChecks, taktS, effectiveCtS, simCompare } from '../src/layout.js';
import { CELLS, SLOTS, MODELS, DEFAULT_SELECTION, HOURS, SAMPLE_RECORDS, SAMPLE_DT } from '../src/presets.js';
import { parseSequenceCsv, validateRecord } from '../src/sequence.js';
import { parseDowntimeCsv, analyzeDowntime } from '../src/downtime.js';
import { stepCapacity } from '../src/capa.js';
import { validateSim } from '../src/linesim.js';

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const cell = (id) => CELLS.find((c) => c.id === id);
const cmp = (id, patch) => compareSwap({ cell: cell(id), slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: { ...DEFAULT_SELECTION, ...patch }, hours: HOURS });

test('연속 설비 CT: 프로파일 유지 시간이 속도 상한을 정한다', () => {
  // 8존: 가열 3,000 mm ÷ 200 s = 15 mm/s < 장비 최대 25 mm/s → CT = (250 + 50) mm ÷ 15 mm/s = 20 s
  const f = flowCt({ boardLengthMm: 250, gapMm: 50, heatedLengthMm: 3000, profileTimeS: 200, maxSpeedMmS: 25 });
  close(f.speedMmS, 15); close(f.ctS, 20); close(f.boardsInOven, 10);
  assert.match(f.limitedBy, /프로파일/);
  // 가열 구간이 아주 길면 장비 최대 속도가 정한다
  const g = flowCt({ boardLengthMm: 250, gapMm: 50, heatedLengthMm: 9000, profileTimeS: 200, maxSpeedMmS: 25 });
  close(g.ctS, 12); assert.match(g.limitedBy, /최대/);
  assert.throws(() => flowCt({ boardLengthMm: 250, gapMm: 50, heatedLengthMm: 0, profileTimeS: 200, maxSpeedMmS: 25 }));
  assert.throws(() => flowCt({ boardLengthMm: 250, gapMm: 50, heatedLengthMm: 3000, profileTimeS: 0, maxSpeedMmS: 25 }));
});

test('유닛 교체 패치: 원본은 그대로, 없는 자원·동작은 오류', () => {
  const steps = parseSequenceCsv(MODELS.find((m) => m.id === 'SAW-1').seq).steps;
  const before = JSON.stringify(steps);
  const p = applyPatch(steps, { scale: { resources: ['스핀들'], factor: 0.5 }, time: { S22: 4 } });
  assert.equal(JSON.stringify(steps), before);
  close(p.find((s) => s.step === 'S13').timeS, 19);
  close(p.find((s) => s.step === 'S22').timeS, 4);
  const q = applyPatch(steps, { qty: { resources: ['척 테이블'], qty: 2 } });
  assert.ok(q.filter((s) => s.resource === '척 테이블').every((s) => s.qty === 2));
  assert.throws(() => applyPatch(steps, { scale: { resources: ['없는 자원'], factor: 0.5 } }), /없는 자원/);
  assert.throws(() => applyPatch(steps, { time: { S99: 1 } }), /없는 동작/);
  assert.throws(() => applyPatch(steps, { qty: { resources: ['스핀들'], qty: 1.5 } }));
  assert.throws(() => applyPatch(steps, { foo: 1 }), /알 수 없는/);
});

test('예시 설비 9개 후보 모두 계산되고, 동작 Sequence 오류가 없다', () => {
  for (const m of MODELS) {
    if (m.seq) assert.deepEqual(parseSequenceCsv(m.seq).errors, [], m.id);
    const c = modelCt(MODELS, m.id);
    assert.ok(c.ctS > 0, m.id);
    assert.ok(SLOTS[m.slot], m.id);
  }
  assert.equal(modelSteps(MODELS, 'RFL-8'), null);
  // 자리마다 현행이 정확히 1개
  for (const sid of Object.keys(SLOTS)) assert.equal(MODELS.filter((m) => m.slot === sid && m.current).length, 1, sid);
});

test('라인 계산 단계: CT[min/개·대] = 설비 CT[s/개] ÷ 60, 정적 CAPA 산식과 같다', () => {
  const steps = cellSteps(cell('L3'), SLOTS, MODELS, DEFAULT_SELECTION);
  assert.deepEqual(steps.map((s) => s.name), ['① 솔더 인쇄', '② 리플로우', '③ AOI 검사']);
  const aoi = steps[2];
  close(aoi.ctMin, modelCt(MODELS, 'AOI-A').ctS / 60);
  close(stepCapacity(aoi, HOURS), (HOURS * 3600 * aoi.availability) / (modelCt(MODELS, 'AOI-A').ctS * (1 + aoi.reworkRate)));
  assert.equal(validateSim(steps, { hours: HOURS, warmupHours: 24, reps: 2 }).length, 0);
  assert.throws(() => cellSteps(cell('L3'), SLOTS, MODELS, { ...DEFAULT_SELECTION, AOI: 'PRT-F' }), /자리용 후보가 아닙니다/);
});

test('Takt·실효 CT: Takt = 가동 시간 × 3600 ÷ 수요, 실효 CT = CT × (1 + 재작업률) ÷ 가동률', () => {
  close(taktS(600, 85000), 600 * 3600 / 85000);
  assert.equal(taktS(600, 0), Infinity);
  close(effectiveCtS({ ctMin: 0.5, reworkRate: 0.02, availability: 0.9 }), 30 * 1.02 / 0.9);
  const r = cmp('L3', {});
  // Takt 여유가 음수인 단계 = 처리능력 < 수요인 단계
  for (const row of r.before.rows) assert.equal(row.taktMargin < 0, row.capacity < cell('L3').demand, row.name);
  // 설비 여러 대: 2대면 실효 CT가 절반이고, 처리능력 ≥ 수요이면 Takt 여유도 0 이상
  close(effectiveCtS({ ctMin: 0.5, reworkRate: 0.02, availability: 0.9, machines: 2 }), 30 * 1.02 / 0.9 / 2);
  for (const k of [1, 2, 3]) {
    const m = compareSwap({ cell: cell('L2'), slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: DEFAULT_SELECTION, hours: HOURS, overrides: { HDL: { machines: k } } });
    for (const row of m.before.rows) assert.equal(row.taktMargin < 0, row.capacity < cell('L2').demand, `${k}대`);
  }
});

test('AOI A → B 교체: 병목이 인쇄기로 이동해 단독 증가보다 라인 증가가 훨씬 작다', () => {
  const r = cmp('L3', { AOI: 'AOI-B' });
  assert.equal(r.before.bottleneck, '③ AOI 검사');
  assert.equal(r.after.bottleneck, '① 솔더 인쇄');
  const alone = r.alone[0].delta;
  const line = r.after.capacity - r.before.capacity;
  assert.ok(alone > 10 * line, `${alone} vs ${line}`);
  assert.ok(r.warnings.some((w) => w.startsWith('병목 이동')));
  close(r.costM, 350);
  close(r.sellGain, Math.min(r.after.capacity, 85000) - Math.min(r.before.capacity, 85000));
  close(r.gainWon, r.sellGain * 2000);
  close(r.paybackMonths, 350e6 / r.gainWon);
  assert.ok(r.checks.every((c) => c.ok));
});

test('판매 가능 증가는 수요 한도 안에서만 센다', () => {
  const r = compareSwap({ cell: { ...cell('L3'), demand: 80000 }, slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: { ...DEFAULT_SELECTION, AOI: 'AOI-B', PRT: 'PRT-F' }, hours: HOURS });
  close(r.sellGain, 80000 - r.before.capacity);
  assert.ok(r.after.capacity > 80000);
});

test('병목이 아닌 유닛 교체(IR 건조)는 CT·CAPA 변화 0이고 경고한다', () => {
  const r = cmp('L1', { SAW: 'SAW-IR' });
  close(r.after.capacity, r.before.capacity);
  assert.equal(r.sellGain, 0);
  assert.equal(r.paybackMonths, Infinity);
  assert.ok(r.warnings.some((w) => w.includes('설비 CT가 그대로')));
  // 병목 유닛(스핀들) 교체는 CT가 줄고 설비 안 다음 병목 후보를 알려 준다
  const d = cmp('L1', { SAW: 'SAW-DS' });
  assert.ok(d.inner[0].afterCtS < d.inner[0].beforeCtS);
  assert.ok(d.inner[0].afterNext && d.inner[0].afterNext.name !== d.inner[0].afterInner);
});

test('검사부 2-para: 검사부 장치 4종이 모두 2벌이면 검사부 점유가 절반', () => {
  const a = modelCt(MODELS, 'HDL-1'); const b = modelCt(MODELS, 'HDL-2P');
  assert.equal(a.innerBottleneck, '검사부');
  close(b.ctS, a.ctS / 2, 1e-6);
});

test('설치 점검: 길이 초과·신호 방식 불일치를 찾는다', () => {
  const ok = fitChecks(SLOTS.AOI, MODELS.find((m) => m.id === 'AOI-B'));
  assert.ok(ok.every((c) => c.ok));
  const long = fitChecks(SLOTS.RFL, MODELS.find((m) => m.id === 'RFL-10'));
  assert.equal(long.find((c) => c.item === '설치 길이').ok, false);
  assert.match(long.find((c) => c.item === '설치 길이').msg, /900 mm 부족/);
  const iface = fitChecks(SLOTS.AOI, { ...MODELS.find((m) => m.id === 'AOI-B'), iface: 'SECS/GEM' });
  assert.equal(iface.find((c) => c.item === '신호 방식').ok, false);
});

test('교체 없음 비교는 전·후가 같고, 잘못된 입력은 오류', () => {
  const r = cmp('L3', {});
  assert.equal(r.changed.length, 0); assert.equal(r.costM, 0); assert.equal(r.sellGain, 0);
  close(r.after.capacity, r.before.capacity);
  assert.throws(() => compareSwap({ cell: cell('L3'), slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: DEFAULT_SELECTION, hours: 0 }));
  assert.throws(() => compareSwap({ cell: { ...cell('L3'), demand: -1 }, slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: DEFAULT_SELECTION, hours: HOURS }));
  assert.throws(() => cmp('L3', { AOI: '없는 후보' }), /찾을 수 없습니다/);
});

test('운영 조건 덮어쓰기: 화면에서 고친 가동률이 비교에 들어간다', () => {
  const base = compareSwap({ cell: cell('L3'), slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: DEFAULT_SELECTION, hours: HOURS });
  const low = compareSwap({ cell: cell('L3'), slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: DEFAULT_SELECTION, hours: HOURS, overrides: { AOI: { availability: 0.8 } } });
  close(low.before.rows[2].capacity, base.before.rows[2].capacity * 0.8 / 0.92);
});

test('교체 전·후 동적 시뮬레이션: 같은 입력이면 차이 0(공통 난수)', () => {
  const steps = cellSteps(cell('L3'), SLOTS, MODELS, DEFAULT_SELECTION);
  const r = simCompare(steps, steps, { hours: 200, warmupHours: 12, reps: 2 });
  assert.equal(r.diff.mean, 0);
  close(r.a.mean, r.b.mean);
});

test('화면 예시: 개선 기록·작업 지침이 점검을 통과한다', () => {
  for (const rec of SAMPLE_RECORDS) assert.deepEqual(validateRecord(rec, { requireAudit: true }), [], rec.id);
  const p = parseDowntimeCsv(SAMPLE_DT);
  assert.deepEqual(p.errors, []);
  const a = analyzeDowntime(p.tasks, { planHours: HOURS });
  // 인쇄기 계획 정지가 ① 솔더 인쇄의 가동률 손실 안에 들어가야 라인 시뮬레이션이 돈다
  assert.ok(a.monthlyH <= (1 - SLOTS.PRT.availability) * HOURS, `${a.monthlyH}`);
});

test('설비 대수 유지: 화면에서 2대로 바꾸면 교체 비교의 교체 전도 2대, 교체 투자비도 2대분', () => {
  const ov = { HDL: { machines: 2 } };
  const r = compareSwap({ cell: cell('L2'), slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: { ...DEFAULT_SELECTION, HDL: 'HDL-2P' }, hours: HOURS, overrides: ov });
  const one = compareSwap({ cell: cell('L2'), slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: DEFAULT_SELECTION, hours: HOURS });
  close(r.before.capacity, one.before.capacity * 2);
  close(r.costM, 250 * 2);
  assert.throws(() => cellSteps(cell('L2'), SLOTS, MODELS, DEFAULT_SELECTION, { HDL: { machines: 0 } }));
});

test('설비 추가 구매가(priceM)는 교체 투자비(costM)와 별개: 현행 설비도 추가 구매가는 0이 아니다', () => {
  for (const m of MODELS) assert.ok(m.priceM > 0, m.id);
  const steps = cellSteps(cell('L3'), SLOTS, MODELS, DEFAULT_SELECTION);
  assert.ok(steps.every((s) => s.machineCostM > 0));
  // 이미 적용한 후보에서 원래 설비로 되돌리는 교체 투자비는 음수가 아니라 0
  const back = compareSwap({ cell: cell('L3'), slots: SLOTS, models: MODELS, before: { ...DEFAULT_SELECTION, AOI: 'AOI-B' }, after: DEFAULT_SELECTION, hours: HOURS });
  assert.equal(back.costM, 0);
});

test('타이머 하나씩 CT 효과: 병목 유닛 타이머만 CT를 줄이고, 설정값이 다르면 제외, Sequence 없는 설비도 목록에 남음', async () => {
  const { timerItemEffects, modelSteps } = await import('../src/layout.js');
  const { MODELS, LOG_MACHINES } = await import('../src/presets.js');
  const hdl = LOG_MACHINES.find((m) => (modelSteps(MODELS, m.model) || []).length > 20);
  const steps = modelSteps(MODELS, hdl.model);
  const timers = steps.slice(0, 6).map((s) => ({ eq: hdl.eq, step: s.step, setpointS: s.timeS, reduceS: s.timeS * 0.5 }));
  timers.push({ eq: hdl.eq, step: steps[0].step + 'X', setpointS: 1, reduceS: 0.5 });
  timers.push({ eq: '없는 설비', step: 'Z1', setpointS: 2, reduceS: 1 });
  const out = timerItemEffects(timers, LOG_MACHINES, MODELS);
  assert.equal(out.length, timers.length);
  for (const t of out) { assert.ok(t.ctGainS >= 0); assert.ok(t.ctGainS <= t.reduceS + 1e-9); }
  assert.equal(out.find((t) => t.eq === '없는 설비').ctBefore, null);
  assert.equal(out.find((t) => t.step.endsWith('X')).ctGainS, 0);
});

test('여러 자리를 한 번에 바꾸면 투자비는 자리별 합, 병목은 둘 다 바꾼 상태로 계산', () => {
  const cell = CELLS.find((c) => c.slots.includes('AOI') && c.slots.includes('PRT'));
  const aoiB = MODELS.find((m) => m.slot === 'AOI' && m.id !== DEFAULT_SELECTION.AOI && !m.base);
  const prtF = MODELS.find((m) => m.slot === 'PRT' && m.id !== DEFAULT_SELECTION.PRT);
  const both = { ...DEFAULT_SELECTION, AOI: aoiB.id, PRT: prtF.id };
  const r2 = compareSwap({ cell, slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: both, hours: HOURS });
  const rA = compareSwap({ cell, slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: { ...DEFAULT_SELECTION, AOI: aoiB.id }, hours: HOURS });
  const rP = compareSwap({ cell, slots: SLOTS, models: MODELS, before: DEFAULT_SELECTION, after: { ...DEFAULT_SELECTION, PRT: prtF.id }, hours: HOURS });
  assert.deepEqual(r2.changed.sort(), ['AOI', 'PRT']);
  assert.ok(Math.abs(r2.costM - (rA.costM + rP.costM)) < 1e-9);
  assert.ok(r2.after.capacity >= Math.max(rA.after.capacity, rP.after.capacity) - 1e-9);
  assert.equal(r2.afterSel.AOI, aoiB.id);
});

test('설비 안 병목 개선 CT는 Sequence 재분석 값(1개씩 처리 설비는 다음 자원 부하보다 큼)', async () => {
  const { innerImprovedCt, modelCt } = await import('../src/layout.js');
  const r = innerImprovedCt(MODELS, 'AOI-A');
  const mc = modelCt(MODELS, 'AOI-A');
  assert.ok(r.improvedCtS < r.ctS);
  assert.ok(r.improvedCtS > mc.innerNext.s); // 나머지 직렬 동작 시간이 남음
  assert.equal(innerImprovedCt(MODELS, 'RFL-8'), null); // 연속 설비
});
