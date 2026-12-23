// 개선 아이디어 찾기: 수작업 동작이나 "비전 속도를 올리고 싶어" 같은 설비 문제 문장을 받아 비슷한 개선 카드를 찾는다.
// 방식: 카드마다 예문을 두고, 입력 문장과 예문의 글자 2개 묶음(bigram) 유사도(TF-IDF 코사인)로 고른다.
// 낱말이 정확히 같지 않아도("저장이 느려" ↔ "데이터 저장 지연") 비슷한 문장이면 찾는다. 외부 AI·네트워크 호출 없음.
// 특정 회사 제품이 아니라 방식(도구·설정 종류)만 적는다. 비용 등급·효과는 대략적인 일반값.
export const PATTERNS = [
  { id: 'fasten', group: '수작업', title: '체결 → 토크 관리 공구', words: ['체결', '볼트', '나사', '토크', '조임'],
    examples: ['커버 볼트 체결', '나사를 손으로 조인다', '토크가 사람마다 다르다', '볼트 풀림 불량'],
    ideas: ['프리셋 토크 렌치(설정 토크에서 딸깍 · 과·미체결 방지)', '카운트 기능 전동 드라이버(체결 개수 부족 시 알람)', '체결 순서 지그 + 소켓 트레이(순서 고정)'],
    cost: '하', effect: '체결 편차·재작업 감소, 숙련도 영향 감소', check: '체결 시간[s/개], 토크 편차[N·m], 재체결 건수[건/월]',
    caution: '토크값은 설비 매뉴얼·도면 값 그대로 · 공구 주기 교정 필요', search: 'preset torque wrench' },
  { id: 'align', group: '수작업', title: '정렬·장착 → 지그·포카요케', words: ['정렬', '얼라인', '장착', '삽입', '안착', '끼우'],
    examples: ['부품을 손으로 위치 맞춰 장착', '지그에 끼울 때 방향이 헷갈린다', '오장착이 가끔 난다', '얼라인을 눈으로 맞춘다'],
    ideas: ['가이드 핀·기준 블록 지그(한 방향으로만 들어감)', '포카요케 형상(비대칭 핀·키)', '퀵 체인지 위치 결정 플레이트'],
    cost: '하', effect: '정렬 시간 단축, 오장착 방지', check: '장착 시간[s/개], 오장착 건수[건/월]',
    caution: '지그 마모·변형 점검 주기 필요 · 정밀 정렬은 측정 확인 유지', search: 'poka yoke fixture locating pin' },
  { id: 'visual', group: '수작업', title: '육안 확인 → 센서·비전', words: ['육안', '외관', '눈으로', '검수', '리뷰', '재판정'],
    examples: ['작업자가 눈으로 외관 확인', 'NG 리뷰를 사람이 다시 본다', '유무를 육안으로 확인', '재판정을 사람이 한다'],
    ideas: ['유무 확인: 광전·근접 센서', '색·표식 확인: 컬러 센서', 'NG 재판정: 이미지 저장 + 판정 기준 사진 화면(리뷰 시간 단축)', '외관·문자 확인: 간이 비전 카메라'],
    cost: '중', effect: '확인 누락 방지, 판정 기록 자동 남김', check: '확인 시간[s/개], 놓친 불량[ppm], 과검출률[%]',
    caution: '오판정(가성 불량) 기준을 정하고 초기에는 사람 확인 병행', search: 'vision sensor presence detection' },
  { id: 'record', group: '수작업', title: '수기 기록 → 바코드·자동 기록', words: ['기록', '수기', '체크시트', '라벨', '입력'],
    examples: ['LOT 번호를 손으로 적는다', '체크시트를 수기로 작성', '작업 일지를 나중에 입력', '라벨을 보고 타이핑'],
    ideas: ['바코드·QR 스캔으로 LOT·자재 자동 입력', 'RFID 태그(지그·소모품 이력)', '설비 신호(완료·카운트)로 자동 기록'],
    cost: '중', effect: '기록 시간 단축, 오기입 감소, 추적성 확보', check: '기록 시간[s/건], 오기입 건수[건/월]',
    caution: 'MES 연동 범위는 IT 보안·승인 절차 확인', search: 'barcode traceability manufacturing' },
  { id: 'clean', group: '수작업', title: '닦기·세정 → 자동 세정', words: ['닦', '세정', '청소', '와이핑', '이물', '먼지'],
    examples: ['스텐실 밑면을 손으로 닦는다', '이물 때문에 자주 청소', '먼지 제거를 작업자가 한다'],
    ideas: ['자동 와이핑(롤 클리너) 주기 설정', '에어 블로우·이오나이저 노즐 고정 설치', '세정 주기를 카운트 기반으로 자동 호출'],
    cost: '중', effect: '세정 품질 편차 감소, 작업자 대기 감소', check: '세정 시간[min/회], 이물 불량[ppm]',
    caution: '세정제·에어 압력 변경은 품질 영향 검증(DOE) 후 적용', search: 'auto wiping cleaner stencil' },
  { id: 'consume', group: '수작업', title: '소모품 교체 → 원터치·미리 준비', words: ['소모품', '갈아', '보충', '리필', '노즐', '블레이드'],
    examples: ['블레이드를 교체할 때 오래 멈춘다', '노즐 교체가 번거롭다', '소모품을 보충하러 간다', '페이스트 리필'],
    ideas: ['퀵 체인지 클램프·원터치 커넥터', '교체품 미리 세팅(외부 작업 전환 · SMED)', '잔량·수명 카운터로 교체 시점 사전 알림'],
    cost: '하~중', effect: '정지 시간 단축(내부 → 외부 작업)', check: '교체 정지 시간[min/회], 교체 횟수[회/월]',
    caution: '안전 잠금(LOTO) 절차는 줄이지 않음', search: 'quick change clamp SMED' },
  { id: 'tray', group: '수작업', title: '트레이·매거진 교체 → 자동 공급·배출', words: ['트레이', '매거진', '릴', '카세트', '적재'],
    examples: ['양품 트레이가 차면 사람이 바꾼다', '매거진 교체 때 설비가 기다린다', '빈 트레이를 손으로 넣는다', '릴 교체'],
    ideas: ['트레이 스태커(여러 장 쌓아 자동 교체)', '매거진 버퍼 2단(하나 바꾸는 동안 다른 쪽 사용)', '교체 예고 알림(남은 수량 기준)'],
    cost: '중', effect: '설비 대기 감소, 작업자 묶임 감소', check: '교체 대기[s/회], 교체 횟수[회/일]',
    caution: '트레이 규격(JEDEC 등)·방향 확인 · 낙하·걸림 감지 센서 유지', search: 'tray stacker auto exchange' },
  { id: 'dose', group: '수작업', title: '계량·도포 → 정량 디스펜서', words: ['계량', '정량', '도포', '주입', '디스펜'],
    examples: ['접착제를 손으로 바른다', '양을 저울로 잰다', '도포량이 사람마다 다르다'],
    ideas: ['정량 디스펜서(시간·압력 또는 체적식)', '저울 연동 자동 계량', '1회분 카트리지'],
    cost: '중', effect: '양 편차 감소, 재료 낭비 감소', check: '도포량 편차[mg], 계량 시간[s/회]',
    caution: '도포량은 품질 특성 · 변경 시 고객 승인 여부 확인', search: 'volumetric dispenser' },
  { id: 'move', group: '수작업', title: '운반·이동 → 슈트·컨베이어·배치 변경', words: ['운반', '옮기', '나르', '보행', '대차'],
    examples: ['트레이를 손으로 다음 공정에 옮긴다', '자재를 가지러 멀리 걸어간다', '대차로 나른다'],
    ideas: ['중력 슈트·롤러 컨베이어', '부품·공구를 사용 위치 가까이(작업대 배치 변경)', '대차·키트화(한 번에 모아 공급)'],
    cost: '하', effect: '보행·운반 시간 감소', check: '보행 거리[m/회], 운반 시간[s/회]',
    caution: '통로·비상구 확보 · 중량물은 인력 운반 기준 확인', search: 'gravity chute roller conveyor workstation' },
  { id: 'adjust', group: '수작업', title: '수동 조정 → 기준값 고정·레시피', words: ['조정', '조절', '튜닝', '눈금', '레벨'],
    examples: ['모델 바꿀 때 폭을 손으로 조정', '레일 폭을 눈금 보며 맞춘다', '조정이 사람마다 다르다'],
    ideas: ['조정 위치 눈금·스토퍼(한 번에 맞춤)', '디지털 인디케이터로 값 확인', '레시피 저장(모델별 위치 자동 이동)'],
    cost: '하~중', effect: '조정 반복 감소, 사람 간 편차 감소', check: '조정 시간[min/회], 재조정 횟수[회/월]',
    caution: '레시피 변경 권한·이력 관리 필요', search: 'digital position indicator setup reduction' },
  // ---- 설비 문제(수작업이 아닌 것) ----
  { id: 'sensor', group: '설비 문제', title: '센서 감지 불안정 → 원인부터, 그다음 감도·방식', words: ['센서', '감도', '오감지', '미감지', '오검출'],
    examples: ['센서 감도를 더 높은 걸 쓰고 싶어', '센서가 가끔 못 잡는다', '센서 오감지로 설비가 선다', '반사 때문에 감지가 안 된다'],
    ideas: ['먼저 원인 구분: 설치 거리·각도, 반사·투명 소재, 먼지, 배선 노이즈, 응답 시간[ms]', '방식 변경: 확산형 → 회귀 반사형·투과형, 투명체 전용, 레이저 거리형', '감도만 올리기 전 히스테리시스·필터 시간(채터링 방지) 확인'],
    cost: '하', effect: '짧은 정지(센서 알람) 감소', check: '센서 알람 횟수[회/일], 짧은 정지[h/월]',
    caution: '감도를 올리면 배경·이웃 물체까지 잡는 과검출이 늘 수 있음 · 안전 센서(라이트 커튼 등)는 설정 변경 금지', search: 'photoelectric sensor sensing mode transparent object' },
  { id: 'vision', group: '설비 문제', title: '비전 속도 → 촬영·처리·전송을 나눠 보기', words: ['비전', '카메라', '촬영', '검사 속도', '영상', '조명'],
    examples: ['비전 속도를 향상 시키고 싶어', '카메라 검사 시간이 너무 길다', '촬영 대기가 길다', '검사 처리 시간이 병목'],
    ideas: ['시간 쪼개기: 이동·정착[s] / 노출[ms] / 처리[s] / 결과 전송[s] 중 가장 긴 것부터', '촬영 중 이동(on-the-fly)·스트로브 조명으로 정착 대기 줄이기', '검사 영역(ROI) 줄이기·병렬 처리·카메라 추가(설비 교체 화면에서 비교)', '결과 판정과 다음 이동 겹치기(Sequence 겹침)'],
    cost: '중~상', effect: '설비 CT 단축(병목일 때만 CAPA 증가)', check: '촬영~판정 시간[s/개], 과검출률[%], 놓친 불량[ppm]',
    caution: '노출·해상도를 낮추면 검출력이 떨어질 수 있음 → 불량 샘플로 재검증, 고객 승인 필요할 수 있음', search: 'machine vision cycle time on the fly strobe' },
  { id: 'data', group: '설비 문제', title: '데이터 저장·통신 지연 → 비동기·버퍼', words: ['데이터', '저장', '전송', '통신', 'mes', '서버', '네트워크'],
    examples: ['데이터 저장이 너무 오래걸려', '결과를 MES에 보내는 동안 설비가 기다린다', '서버 응답이 느려 멈춘다', '이미지 저장 때문에 CT가 늘어난다'],
    ideas: ['저장·전송을 다음 동작과 겹치기(비동기 · 결과는 큐에 쌓고 설비는 진행)', '로컬 버퍼 저장 후 묶어서 전송', '저장 대상 줄이기(NG 이미지만 원본, OK는 축소본)', '저장 장치·네트워크 대역 점검(SSD, 스위치 포트 오류)'],
    cost: '하~중', effect: '대기 시간 제거, 통신 끊김 시 정지 감소', check: '저장·전송 시간[s/개], 통신 알람[회/일]',
    caution: '추적성(LOT·판정 결과) 누락 없게 재전송·확인 절차 필요 · IT 보안 승인', search: 'asynchronous data logging buffer MES' },
  { id: 'vacuum', group: '설비 문제', title: '진공 흡착·도달 대기 → 누설·용량·판정값', words: ['진공', '흡착', '픽업', '석션', '패드'],
    examples: ['진공 도달 시간이 길다', '흡착 불량으로 떨어뜨린다', '픽업 실패가 잦다'],
    ideas: ['누설 점검: 패드 마모·배관 길이·연결부', '이젝터·밸브를 패드 가까이(배관 체적 감소)', '도달 판정값을 실제 흡착력 기준으로 재설정(타이머 여유값 화면 참고)'],
    cost: '하', effect: '대기 시간 단축, 낙하 감소', check: '진공 도달 시간[ms], 픽업 실패[회/일]',
    caution: '판정값을 낮추면 흡착력 부족으로 낙하 위험 · 무게·가속도 기준 확인', search: 'vacuum pad leak ejector response time' },
  { id: 'motion', group: '설비 문제', title: '이송 속도 → 가감속·경로·대기 위치', words: ['이송', '가속', '감속', '모터', '로봇', '축 이동'],
    examples: ['이송 속도를 올리고 싶다', '로봇 이동이 느리다', '축 이동 시간이 길다'],
    ideas: ['최고 속도보다 가감속 시간 먼저 확인(짧은 거리는 가속 구간이 대부분)', '대기 위치를 다음 작업 가까이', '경로 겹치기(두 축 동시 이동)'],
    cost: '하', effect: '동작 시간 단축', check: '이동 시간[s/회], 위치 오차[μm], 진동 알람[회/일]',
    caution: '속도·가속 상향은 진동·위치 오차·부품 낙하 위험 → 정착 시간과 품질 확인, 안전 속도 제한 영역은 바꾸지 않음', search: 'servo acceleration settling time optimization' },
  { id: 'thermal', group: '설비 문제', title: '온도 안정화 대기 → 예열·판정 기준', words: ['온도', '예열', '안정화', '가열', '냉각', '히터'],
    examples: ['온도가 안정될 때까지 기다린다', '모델 바꾸면 예열이 오래 걸린다', '냉각 대기가 길다'],
    ideas: ['다음 모델 예열을 미리(외부 작업 전환)', '안정 판정을 시간 대신 실제 온도 범위[°C] 기준으로', '단열·히터 용량·센서 위치 점검'],
    cost: '하~중', effect: '모델 교체·시작 대기 감소', check: '안정화 시간[min/회], 온도 편차[°C]',
    caution: '프로파일·온도 조건은 품질 특성 → DOE 검증, 고객 변경 승인 확인', search: 'thermal stabilization preheat setup time' },
];

const clean = (t) => String(t || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
function grams(t) {
  const s = clean(t); const m = new Map();
  if (s.length === 1) m.set(s, 1);
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
  return m;
}
// 카드 문서 = 제목 + 낱말 + 예문 · IDF는 카드 전체에서 한 번만 계산
const DOCS = PATTERNS.map((p) => grams([p.title, ...p.words, ...p.examples].join(' ')));
const DF = new Map();
for (const d of DOCS) for (const g of d.keys()) DF.set(g, (DF.get(g) || 0) + 1);
const idf = (g) => Math.log((PATTERNS.length + 1) / ((DF.get(g) || 0) + 1)) + 1;
function vec(m) { const v = new Map(); let n = 0; for (const [g, c] of m) { const w = c * idf(g); v.set(g, w); n += w * w; } return { v, n: Math.sqrt(n) || 1 }; }
const DOCV = DOCS.map(vec);
function cosine(a, b) { let s = 0; for (const [g, w] of a.v) { const x = b.v.get(g); if (x) s += w * x; } return s / (a.n * b.n); }

// 문장 → 비슷한 카드(점수 순, 최대 limit개). 점수 = bigram 코사인 + 낱말이 그대로 들어 있으면 가산.
export function suggestAutomation(text, { limit = 3, min = 0.12 } = {}) {
  if (!clean(text)) return [];
  const q = vec(grams(text)); const raw = String(text).toLowerCase();
  return PATTERNS.map((p, i) => {
    const hits = p.words.filter((w) => raw.includes(w.toLowerCase()));
    return { ...p, hits, score: cosine(q, DOCV[i]) + 0.15 * Math.min(2, hits.length) };
  }).filter((p) => p.score >= min).sort((a, b) => b.score - a.score).slice(0, limit);
}

// 사용자가 직접 찾아볼 수 있는 검색 링크(사용자가 눌렀을 때만 열림 · 앱이 요청을 보내지 않음)
export function searchLinks(p, action = '') {
  const ko = `${action} ${p.title.split('→')[1] || ''}`.trim();
  const q = encodeURIComponent;
  return [
    ['특허(KIPRIS)', `https://www.kipris.or.kr/khome/search/searchResult.do?queryText=${q(ko)}`],
    ['영상(YouTube)', `https://www.youtube.com/results?search_query=${q(p.search)}`],
    ['웹 검색', `https://www.google.com/search?q=${q(`${p.search} ${ko}`)}`],
  ];
}

// AI에 붙여 넣을 질문(복사만 · 이 앱은 외부 AI를 부르지 않음)
export function automationPrompt(action, timeS, list) {
  return [
    `제조 현장의 개선 과제: "${action}"${timeS !== '?' ? ` (현재 약 ${timeS} s/회)` : ''}.`,
    list.length ? `규칙 기반으로 찾은 후보: ${list.map((p) => p.title).join(', ')}.` : '',
    '1) 원인을 나눠 확인할 순서, 2) 비용 등급(하/중/상)별 방안 3개, 3) 각 방안의 안전·품질 위험, 4) 효과 확인 방법(측정 항목과 단위)을 알려 주세요.',
    '안전 기능(인터록·LOTO·안전 센서)을 줄이는 방안은 제외해 주세요.',
  ].filter(Boolean).join('\n');
}
