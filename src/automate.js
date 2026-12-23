// 수작업 → 자동화·보조 도구 제안: 동작 이름의 키워드로 일반적인 개선 방식을 찾아 준다.
// 규칙 기반(외부 API 없음). 특정 회사 제품이 아니라 방식(도구 종류)만 적는다. 비용 등급·효과는 대략적인 일반값.
export const PATTERNS = [
  { id: 'fasten', words: ['체결', '볼트', '나사', '스크류', '토크', '조임', '조이'], title: '체결 → 토크 관리 공구',
    ideas: ['프리셋 토크 렌치(설정 토크에서 딸깍 · 과·미체결 방지)', '카운트 기능 전동 드라이버(체결 개수 부족 시 알람)', '체결 순서 지그 + 소켓 트레이(순서 고정)'],
    cost: '하', effect: '체결 편차·재작업 감소, 숙련도 영향 감소', caution: '토크값은 설비 매뉴얼·도면 값 그대로 · 공구 주기 교정 필요', search: 'preset torque wrench' },
  { id: 'align', words: ['정렬', '맞춤', '위치 맞', '얼라인', '세팅', '끼우', '장착', '삽입', '로딩', '안착'], title: '정렬·장착 → 지그·포카요케',
    ideas: ['가이드 핀·기준 블록 지그(한 방향으로만 들어감)', '포카요케 형상(비대칭 핀·키)', '퀵 체인지 위치 결정 플레이트'],
    cost: '하', effect: '정렬 시간 단축, 오장착 방지', caution: '지그 마모·변형 점검 주기 필요 · 정밀 정렬은 측정 확인 유지', search: 'poka yoke fixture locating pin' },
  { id: 'visual', words: ['육안', '확인', '외관', '눈으로', '검수', '점검', '리뷰', '재판정'], title: '육안 확인 → 센서·비전',
    ideas: ['유무 확인: 광전·근접 센서', '색·표식 확인: 컬러 센서', '외관·문자 확인: 간이 비전 카메라'],
    cost: '중', effect: '확인 누락 방지, 판정 기록 자동 남김', caution: '오판정(가성 불량) 기준을 정하고 초기에는 사람 확인 병행', search: 'vision sensor presence detection' },
  { id: 'record', words: ['기록', '수기', '작성', '입력', '로그', '체크시트', '라벨'], title: '수기 기록 → 바코드·자동 기록',
    ideas: ['바코드·QR 스캔으로 LOT·자재 자동 입력', 'RFID 태그(지그·소모품 이력)', '설비 신호(완료·카운트)로 자동 기록'],
    cost: '중', effect: '기록 시간 단축, 오기입 감소, 추적성 확보', caution: 'MES 연동 범위는 IT 보안·승인 절차 확인', search: 'barcode traceability manufacturing' },
  { id: 'clean', words: ['닦', '세정', '청소', '와이핑', '이물', '먼지'], title: '닦기·세정 → 자동 세정',
    ideas: ['자동 와이핑(롤 클리너) 주기 설정', '에어 블로우·이오나이저 노즐 고정 설치', '세정 주기를 카운트 기반으로 자동 호출'],
    cost: '중', effect: '세정 품질 편차 감소, 작업자 대기 감소', caution: '세정제·에어 압력 변경은 품질 영향 검증(DOE) 후 적용', search: 'auto wiping cleaner stencil' },
  { id: 'consume', words: ['교체', '교환', '소모품', '갈아', '보충', '리필', '충전'], title: '소모품 교체 → 원터치·미리 준비',
    ideas: ['퀵 체인지 클램프·원터치 커넥터', '교체품 미리 세팅(외부 작업 전환 · SMED)', '잔량 센서로 교체 시점 사전 알림'],
    cost: '하~중', effect: '정지 시간 단축(내부 → 외부 작업)', caution: '안전 잠금(LOTO) 절차는 줄이지 않음', search: 'quick change clamp SMED' },
  { id: 'dose', words: ['계량', '정량', '도포', '주입', '디스펜', '붓', '바르'], title: '계량·도포 → 정량 디스펜서',
    ideas: ['정량 디스펜서(시간·압력 또는 체적식)', '저울 연동 자동 계량', '1회분 카트리지'],
    cost: '중', effect: '양 편차 감소, 재료 낭비 감소', caution: '도포량은 품질 특성 · 변경 시 고객 승인 여부 확인', search: 'volumetric dispenser' },
  { id: 'move', words: ['운반', '이동', '옮기', '이송', '가져', '나르', '반송', '보행'], title: '운반·이동 → 슈트·컨베이어·배치 변경',
    ideas: ['중력 슈트·롤러 컨베이어', '부품·공구를 사용 위치 가까이(작업대 배치 변경)', '대차·키트화(한 번에 모아 공급)'],
    cost: '하', effect: '보행·운반 시간 감소', caution: '통로·비상구 확보 · 중량물은 인력 운반 기준 확인', search: 'gravity chute roller conveyor workstation' },
  { id: 'adjust', words: ['조정', '조절', '튜닝', '맞추', '눈금', '레벨'], title: '수동 조정 → 기준값 고정·디지털 표시',
    ideas: ['조정 위치 눈금·스토퍼(한 번에 맞춤)', '디지털 인디케이터로 값 확인', '레시피 저장(모델별 위치 자동 이동)'],
    cost: '하~중', effect: '조정 반복 감소, 사람 간 편차 감소', caution: '레시피 변경 권한·이력 관리 필요', search: 'digital position indicator setup reduction' },
];

const norm = (t) => String(t || '').toLowerCase();

// 동작 이름(여러 개 가능) → 맞는 패턴 목록. 키워드가 많이 맞을수록 앞.
export function suggestAutomation(text) {
  const t = norm(text);
  if (!t.trim()) return [];
  return PATTERNS.map((p) => ({ p, hits: p.words.filter((w) => t.includes(w)) }))
    .filter((x) => x.hits.length)
    .sort((a, b) => b.hits.length - a.hits.length)
    .map(({ p, hits }) => ({ ...p, hits }));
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
    `제조 현장의 수작업 동작 "${action}"(현재 약 ${timeS} s/회)을 자동화하거나 보조 도구로 줄이고 싶습니다.`,
    list.length ? `규칙 기반으로 찾은 후보: ${list.map((p) => p.title).join(', ')}.` : '',
    '1) 비용 등급(하/중/상)별 방안 3개, 2) 각 방안의 안전·품질 위험, 3) 효과 확인 방법(측정 항목과 단위)을 알려 주세요.',
    '안전 기능(인터록·LOTO)을 줄이는 방안은 제외해 주세요.',
  ].filter(Boolean).join('\n');
}
