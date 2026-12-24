// 오래 걸리는 계산의 진행률(0~1)을 화면에 알린다.
// 알릴 곳(setProgress)이 없으면(테스트·Node·화면 스레드 대체 실행) 아무것도 하지 않는다.
// part(a, b, fn): fn 안에서 낸 0~1 진행률을 바깥 구간 a~b에 맞춰 넣는다(시뮬레이션 안의 반복 → 투자안 평가 전체).
let report = null;
let spans = [[0, 1, '']];
let lastAt = 0;
let lastV = 0;
let lastLabel = '';
const GAP_MS = 100; // 너무 자주 보내면 화면이 더 느려진다

export function setProgress(fn) {
  report = typeof fn === 'function' ? fn : null;
  spans = [[0, 1, '']];
  lastAt = 0; lastV = 0; lastLabel = '';
}

export function progress(frac, label) {
  if (!report) return;
  const [lo, hi, pl] = spans[spans.length - 1];
  const f = Number.isFinite(frac) ? Math.min(1, Math.max(0, frac)) : 0;
  const v = Math.max(lastV, lo + (hi - lo) * f); // 뒤로 가지 않게
  const lab = label || pl || lastLabel;
  const now = Date.now();
  if (lab === lastLabel && now - lastAt < GAP_MS && v - lastV < 0.02 && v < 1) return; // 같은 단계 안 작은 변화는 묶는다(단계당 최대 약 50번)
  lastAt = now; lastV = v; lastLabel = lab;
  report(v, lab);
}

export function part(a, b, fn, label = '') {
  if (!report) return fn();
  const [lo, hi, pl] = spans[spans.length - 1];
  spans.push([lo + (hi - lo) * a, lo + (hi - lo) * b, label && pl ? `${pl} › ${label}` : label || pl]); // 겹친 구간은 바깥 › 안쪽 이름
  try {
    progress(0);
    const r = fn();
    progress(1);
    return r;
  } finally { spans.pop(); }
}

// 남은 시간 추정 [s]: 진행 10 % 미만이거나 1 s도 안 지났으면 추정하지 않는다(초반 값은 크게 틀린다)
export function etaS(v, elapsedS) {
  if (!(v >= 0.1 && v < 1 && elapsedS >= 1)) return null;
  return Math.max(0, (elapsedS / v) * (1 - v));
}
