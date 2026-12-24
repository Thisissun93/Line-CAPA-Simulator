// 혼류(여러 모델을 한 라인에서 섞어 생산) CAPA.
//
// 셀 단계(기준 = 모델 배수 1.0)에 모델별 사이클타임 배수와 월 수요 비율을 주면, '등가 단일 제품'으로 바꿔 기존 계산(정적 CAPA·시뮬레이션·투자 비교·회의 자료)이 그대로 쓴다.
//   등가 CT[min/개·대]      = 기준 CT × Σ 비율ᵢ × 배수ᵢ(단계)
//   모델 전환 정지[h/월·대]  = 전환 시간[min/회](단계) × 전환 횟수[회/월] ÷ 60  → 계획 정지에 더한다(시뮬레이션도 계획 정지로 돈다)
//   등가 가동률              = 가동률 × (1 − p − c) ÷ (1 − p)   (p = 계획 정지 몫, c = 전환 몫: 고장 몫 가동률은 그대로, 전환 시간만큼 가동 시간이 준다)
// 혼류를 끄거나 모델 1개·배수 1·전환 0이면 원래 단계와 같다(회귀 테스트).
import { lineCapacity } from './capa.js';

export const MIX_MAX_MODELS = 4;
export const MIX_DEFAULT = () => ({ on: false, models: [{ name: '모델 A', share: 100, f: {} }], setupMin: {}, changes: 0 });

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
export const factorOf = (m, step) => (fin(m.f?.[step]) ? m.f[step] : 1);

// steps를 주면 계획 정지 + 전환 정지가 월 가동 시간을 넘지 않는지와 등가 가동률 > 0도 본다.
export function validateMix(mix, stepNames, hours, steps = null) {
  const e = [];
  if (!mix || !mix.on) return e;
  const ms = mix.models;
  if (!Array.isArray(ms) || ms.length < 1 || ms.length > MIX_MAX_MODELS) return [`모델은 1~${MIX_MAX_MODELS}개여야 합니다.`];
  const names = new Set();
  for (const m of ms) {
    if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 30) e.push('모델 이름은 1~30자여야 합니다.');
    else if (names.has(m.name.trim())) e.push(`모델 이름 '${m.name}'이 겹칩니다.`); else names.add(m.name.trim());
    if (!(fin(m.share) && m.share >= 0 && m.share <= 100)) e.push(`${m.name}: 수요 비율[%]은 0~100이어야 합니다.`);
    for (const s of stepNames) { const f = factorOf(m, s); if (!(f > 0 && f <= 10)) e.push(`${m.name} · ${s}: CT 배수는 0 초과 10 이하여야 합니다.`); }
  }
  const sum = ms.reduce((a, m) => a + (fin(m.share) ? m.share : 0), 0);
  if (Math.abs(sum - 100) > 1e-6) e.push(`수요 비율 합이 ${Math.round(sum * 10) / 10} %입니다. 100 %가 되게 맞춰 주세요.`);
  if (!(Number.isInteger(mix.changes) && mix.changes >= 0 && mix.changes <= 1000)) e.push('모델 전환 횟수[회/월]는 0~1,000 정수여야 합니다.');
  for (const s of stepNames) {
    const t = fin(mix.setupMin?.[s]) ? mix.setupMin[s] : 0;
    if (!(t >= 0 && t <= 1440)) e.push(`${s}: 전환 시간[min/회]은 0~1,440이어야 합니다.`);
    else if (fin(hours) && hours > 0 && Number.isInteger(mix.changes)) {
      const st = steps?.find((x) => x.name === s);
      const planned = fin(st?.plannedH) ? st.plannedH : 0;
      if (planned + (t * mix.changes) / 60 >= hours) e.push(`${s}: 계획 정지 ${Math.round(planned * 10) / 10} h/월 + 전환 정지 ${Math.round((t * mix.changes) / 6) / 10} h/월이 월 가동 시간 ${hours} h/월 이상입니다. 전환 시간·횟수를 줄여 주세요.`);
    }
  }
  return e;
}

// 단계마다 등가 값으로 바꾼 새 배열(원본 불변). 입력이 틀리면 원래 단계를 그대로 돌려준다(오류는 validateMix로 따로 보여 준다).
export function applyMix(steps, mix, hours) {
  if (!mix || !mix.on) return steps;
  const names = steps.map((s) => s.name);
  if (validateMix(mix, names, hours, steps).length) return steps;
  return steps.map((s) => {
    const ctF = mix.models.reduce((a, m) => a + (m.share / 100) * factorOf(m, s.name), 0);
    const coH = ((fin(mix.setupMin?.[s.name]) ? mix.setupMin[s.name] : 0) * mix.changes) / 60;
    const p = hours > 0 ? (s.plannedH || 0) / hours : 0;
    const c = hours > 0 ? coH / hours : 0;
    const out = { ...s, ctMin: s.ctMin * ctF, idealCtMin: (s.idealCtMin ?? s.ctMin) * ctF };
    if (coH > 0) {
      out.availability = s.availability * Math.max(0, 1 - p - c) / (1 - p);
      out.plannedH = (s.plannedH || 0) + coH;
      out.plannedPerMonth = (s.plannedPerMonth || 0) + mix.changes;
    }
    return out;
  });
}

// 모델 하나만 만들 때(전환 없음)의 단계
export function onlyModel(steps, m) {
  return steps.map((s) => { const f = factorOf(m, s.name); return { ...s, ctMin: s.ctMin * f, idealCtMin: (s.idealCtMin ?? s.ctMin) * f }; });
}

// 화면용 요약: 혼류 CAPA, 모델별(단독 CAPA·병목·혼류 중 생산량·수요), 단계별 모델 부하[min/월·대 기준 시간 비율]
export function mixDetail(steps, mix, hours, demand) {
  const eff = applyMix(steps, mix, hours);
  const all = lineCapacity(eff, hours, demand);
  const models = mix.models.map((m) => {
    const solo = lineCapacity(onlyModel(steps, m), hours, demand);
    return { name: m.name, share: m.share, soloCapacity: solo.capacity, soloBottleneck: solo.bottleneck, output: all.capacity * (m.share / 100), demand: demand * (m.share / 100) };
  });
  // 단계별 실효 시간[s/개] = CT × (1 + 재작업률) ÷ (가동률 × 설비 대수)를 모델 몫으로 나눔. 가장 긴 단계 = 병목, Takt보다 길면 수요 미달.
  //   월 가동 시간[h/월] × 3600 ÷ 가장 긴 실효 시간 = 혼류 CAPA (같은 산식)
  const load = eff.map((s, i) => {
    const k = (1 + s.reworkRate) / (s.availability * s.machines);
    const parts = mix.models.map((m) => ({ name: m.name, v: (m.share / 100) * factorOf(m, s.name) * steps[i].ctMin * 60 * k }));
    return { name: s.name, parts, totalS: parts.reduce((a, x) => a + x.v, 0) };
  });
  const taktS = demand > 0 ? (hours * 3600) / demand : null;
  const bnChange = models.some((m) => m.share > 0 && m.soloBottleneck !== all.bottleneck);
  return { capacity: all.capacity, bottleneck: all.bottleneck, shortfall: all.shortfall, rows: all.rows, models, load, taktS, bnChange };
}

// 구성 바꿔 보기: 모델 k의 비율을 0~100 %로 바꾸고 나머지는 지금 비율대로 나눈다(나머지가 모두 0이면 똑같이 나눔).
export function shareSweep(steps, mix, hours, demand, k, n = 21) {
  if (!mix?.on || !mix.models[k]) return [];
  const others = mix.models.map((m, i) => (i === k ? 0 : m.share));
  const rest = others.reduce((a, b) => a + b, 0);
  const cnt = mix.models.length - 1;
  const pts = [];
  for (let j = 0; j < n; j++) {
    const x = (100 * j) / (n - 1);
    const models = mix.models.map((m, i) => ({ ...m, share: i === k ? x : cnt === 0 ? 0 : rest > 0 ? (others[i] / rest) * (100 - x) : (100 - x) / cnt }));
    if (cnt === 0 && x < 100) continue;
    const r = lineCapacity(applyMix(steps, { ...mix, models }, hours), hours, demand);
    pts.push({ x, capacity: r.capacity, bottleneck: r.bottleneck });
  }
  return pts;
}

// 예시: 첫 단계는 모델 B가 무겁고(×1.35), 마지막 단계는 모델 C가 무겁다(×1.6). 합성 가정값.
export function sampleMix(stepNames) {
  const first = stepNames[0]; const last = stepNames[stepNames.length - 1];
  const fB = { [first]: 1.35 }; const fC = { [last]: 1.6 };
  if (stepNames.length > 1) { fB[last] = 0.85; fC[first] = 0.9; }
  return {
    on: true,
    models: [{ name: '모델 A', share: 60, f: {} }, { name: '모델 B', share: 30, f: fB }, { name: '모델 C', share: 10, f: fC }],
    setupMin: Object.fromEntries(stepNames.map((n, i) => [n, [25, 40, 10][i % 3]])),
    changes: 20,
  };
}

// 혼류 시뮬레이션용 모델 정보(linesim.simulateOnce의 models).
//   rel[모델][단계] = 그 모델 배수 ÷ 혼류 평균 배수 → 비율로 섞으면 평균 1(등가 CT와 같은 평균)
//   lots = 한 바퀴 투입 순서(모델 번호) · 비율대로 고르게 섞음(가중 라운드 로빈). 칸 수 N은 모든 비율 × N ÷ 100이 정수가 되는 가장 작은 수(최대 1,000) → 한 바퀴 비율 = 입력 비율
//   lot = 1회 생산 단위[개] = 월 CAPA × (한 바퀴 안 모델이 바뀌는 횟수 ÷ 칸 수) ÷ 월 전환 횟수 → 시뮬레이션의 월 전환 횟수 ≈ 입력 횟수
//   전환 0회면 1개씩 섞음(lot = 1).
export function mixSimModels(steps, mix, hours) {
  if (!mix?.on || validateMix(mix, steps.map((s) => s.name), hours, steps).length) return null;
  const rel = mix.models.map((m) => steps.map((s) => { const avg = mix.models.reduce((a, x) => a + (x.share / 100) * factorOf(x, s.name), 0); return factorOf(m, s.name) / avg; }));
  let N = 1;
  while (N < 1000 && !mix.models.every((m) => Math.abs((m.share * N) / 100 - Math.round((m.share * N) / 100)) < 1e-9)) N++;
  const credit = mix.models.map(() => 0); const lots = [];
  for (let j = 0; j < N; j++) {
    mix.models.forEach((m, k) => { credit[k] += m.share; });
    let best = 0; credit.forEach((c, k) => { if (c > credit[best]) best = k; });
    lots.push(best); credit[best] -= 100;
  }
  const sw = lots.filter((k, j) => k !== lots[(j + 1) % N]).length;
  const cap = lineCapacity(applyMix(steps, mix, hours), hours, 0).capacity;
  // 한 바퀴(lot × N개)가 한 달 CAPA를 넘으면 측정 시간 안에 비율이 안 나오므로 lot ≤ CAPA ÷ N으로 자른다
  //   이때 실제 월 전환 횟수(effChanges)는 입력보다 많아질 수 있어 화면에 함께 보여 준다.
  const want = mix.changes > 0 && sw > 0 ? Math.max(1, Math.round((cap * (sw / N)) / mix.changes)) : 1;
  const lot = Math.max(1, Math.min(want, Math.floor(cap / N)));
  const effChanges = lot > 1 || mix.changes > 0 ? (cap * (sw / N)) / lot : 0;
  return { names: mix.models.map((m) => m.name), rel, lots, lot, effChanges, clipped: lot < want };
}
