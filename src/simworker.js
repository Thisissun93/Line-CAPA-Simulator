// 라인 시뮬레이션을 화면과 다른 스레드에서 돌린다(계산 중 화면이 멈추지 않게).
import { simulateLine, bufferSweep } from './linesim.js';
import { evaluateOptions } from './invest.js';
import { simCompare } from './layout.js';
import { lossSample, lossAnalyze, convertJob, rawSample, afterSample } from './lossjobs.js';

const JOBS = { line: simulateLine, sweep: bufferSweep, invest: evaluateOptions, swap: simCompare, lossSample, lossAnalyze, convertJob, rawSample, afterSample };

self.onmessage = (e) => {
  const { id, kind, args } = e.data;
  try {
    if (!JOBS[kind]) throw new Error(`알 수 없는 작업: ${kind}`);
    self.postMessage({ id, ok: true, result: JOBS[kind](...args) });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err.message });
  }
};
