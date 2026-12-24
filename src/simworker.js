// 라인 시뮬레이션을 화면과 다른 스레드에서 돌린다(계산 중 화면이 멈추지 않게).
import { simulateLine, bufferSweep } from './linesim.js';
import { evaluateOptions } from './invest.js';
import { simCompare } from './layout.js';
import { lossSample, lossAnalyze, convertJob, rawSample, afterSample } from './lossjobs.js';
import { setProgress } from './progress.js';
import { physSensitivity } from './sensitivity.js';

const JOBS = { line: simulateLine, sweep: bufferSweep, invest: evaluateOptions, swap: simCompare, lossSample, lossAnalyze, convertJob, rawSample, afterSample, sens: physSensitivity };

self.onmessage = (e) => {
  const { id, kind, args } = e.data;
  try {
    if (!JOBS[kind]) throw new Error(`알 수 없는 작업: ${kind}`);
    setProgress((v, label) => self.postMessage({ id, progress: v, label })); // 진행률은 결과와 따로 여러 번 보낸다
    self.postMessage({ id, ok: true, result: JOBS[kind](...args) });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err.message });
  } finally { setProgress(null); }
};
