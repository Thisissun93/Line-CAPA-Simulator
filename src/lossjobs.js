// 손실 발굴 작업(Worker·화면 스레드 공용): 합성 로그 7일을 만들고 바로 분석한다(로그 CSV도 돌려줘 내려받을 수 있게).
import { analyzeLoss, generateLog, generateTimerLog } from './statelog.js';
import { LOG_MACHINES, LOG_LINE, LOG_OPERATORS, TIMER_ITEMS } from './presets.js';

export function lossSample(opts) {
  const g = generateLog({ machines: LOG_MACHINES, line: LOG_LINE, operators: LOG_OPERATORS, days: 7 });
  const timerCsv = generateTimerLog(TIMER_ITEMS);
  return { ...analyzeLoss({ ...opts, csv: g.csv, timerCsv }), csv: g.csv, timerCsv };
}
export { analyzeLoss as lossAnalyze };
