// 손실 발굴 작업(Worker·화면 스레드 공용): 합성 로그 7일을 만들고 바로 분석한다(로그 CSV도 돌려줘 내려받을 수 있게).
import { analyzeLoss, generateLog, generateTimerLog } from './statelog.js';
import { LOG_MACHINES, LOG_LINE, LOG_OPERATORS, TIMER_ITEMS } from './presets.js';
import { part } from './progress.js';

export function lossSample(opts) {
  const g = part(0, 0.55, () => generateLog({ machines: LOG_MACHINES, line: LOG_LINE, operators: LOG_OPERATORS, days: 7 }), '예시 로그 7일 만들기');
  const timerCsv = generateTimerLog(TIMER_ITEMS);
  return { ...part(0.55, 1, () => analyzeLoss({ ...opts, csv: g.csv, timerCsv })), csv: g.csv, timerCsv };
}
export { analyzeLoss as lossAnalyze };

// 실제 로그 변환(경광등 신호 → 상태 로그)
import { convertLightLog, makeRawSample } from './convert.js';
export const RAW_NAMES = Object.fromEntries(LOG_MACHINES.map((m, i) => [m.eq, `${m.slot}-0${i + 1}`])); // 시연용 설비 코드 이름
export function convertJob(raw, opts) { return convertLightLog(raw, opts); }
export function rawSample() {
  const g = generateLog({ machines: LOG_MACHINES, line: LOG_LINE, operators: LOG_OPERATORS, days: 7 });
  return makeRawSample(g.csv, { names: RAW_NAMES });
}

// 효과 확인 시연용 '적용 후' 로그: 대책을 한 알람(eq·code)이 remain(기본 30 %)만 남았다고 보고 7일을 다시 만든다(다른 seed = 다른 기간)
// 코드를 고르는 방식이 '목록에서 고르게 하나'라서, 다른 코드는 10번·대상 코드는 remain×10번 넣어 비율을 맞추고 전체 빈도를 그만큼 줄인다
export function afterSample({ eq, code, remain = 0.3, days = 7, seed = 29, ...opts }) {
  const thin = (list, perH) => {
    const k = list.length; const w = Math.round(remain * 10);
    if (!list.some((c) => c.code.split(' ')[0] === code)) return null;
    const codes = list.flatMap((c) => Array(c.code.split(' ')[0] === code ? w : 10).fill(c));
    return { codes: codes.length ? codes : list, perH: Math.max(1e-9, (perH * (k - 1 + w / 10)) / k) };
  };
  const machines = LOG_MACHINES.map((m) => {
    if (m.eq !== eq) return m;
    if (code) {
      const b = thin(m.bmCodes, m.bmPerH); if (b) return { ...m, bmCodes: b.codes, bmPerH: b.perH };
      const mi = thin(m.microCodes, m.microPerH); if (mi) return { ...m, microCodes: mi.codes, microPerH: mi.perH };
    }
    return { ...m, bmPerH: m.bmPerH * remain }; // 알람을 모르면 고장 빈도 전체를 줄임
  });
  const g = generateLog({ machines, line: LOG_LINE, operators: LOG_OPERATORS, days, seed });
  return analyzeLoss({ ...opts, csv: g.csv, line: LOG_LINE });
}
