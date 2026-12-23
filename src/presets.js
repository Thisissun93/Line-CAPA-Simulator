// 화면 예시(합성): 반도체·PCB 후공정 설비 5대.
//  - 일체형 2대: 패키지 싱귤레이션 쏘 + 소터, 테스트 핸들러(Pick & Place)
//  - 연결 라인 3대: 솔더 페이스트 인쇄기 → 리플로우 오븐 → AOI 검사기 (투입기·버퍼·배출기는 부속)
// 동작 순서는 공개 특허·장비 소개 자료의 일반 흐름을 바탕으로 만든 가정값이며, 특정 회사 설비의 실제 값이 아니다.
// 시간 단위: 동작 s, 설비 CT s/개, 라인 계산 min/개·대(= s ÷ 60).

export const HOURS = 600; // 월 가동 시간[h/월]

export const SEQ_SAW = `step,unit,action,time_s,qty,resource,after,type,mode
S01,로더,매거진 스트립 밀어내기,2.0,1,로더 푸셔,,이동,
S02,로더,스트립 도착 센서 확인,0.2,1,로더 푸셔,S01,센서 확인,
S03,로더,온로더 Z축 하강,0.5,1,온로더 Z축,S02,이동,
S04,로더,온로더 진공 ON·도달 대기,0.6,1,온로더 진공,S03,고정 대기,
S05,로더,온로더 Z축 상승,0.5,1,온로더 Z축,S04,이동,
S06,사전 정렬,스트립 전체 정렬 촬영,1.2,1,정렬 카메라,S05,촬영,
S07,사전 정렬,절단 라인 보정량 연산,1.0,1,비전 PC,S06,연산,
S08,사전 정렬,온로더 X축 척 위치 이동,2.0,1,온로더 X축,S06,이동,
S09,절단부,척 테이블 놓기·척 진공 ON,0.6,1,척 테이블,S07;S08,집기·놓기,
S10,절단부,척 진공 도달 고정 대기,0.8,1,척 테이블,S09,고정 대기,
S11,절단부,척 테이블 절단 위치 이동,3.0,1,척 테이블,S10,이동,
S12,절단부,스핀들 기준 위치 촬영,0.5,1,스핀들 카메라,S11,촬영,
S13,절단부,Y 방향 절단(스핀들 1·2),38.0,1,스핀들,S12,기타,
S14,절단부,척 테이블 90° 회전,1.5,1,척 테이블,S13,이동,
S15,절단부,X 방향 절단(스핀들 1·2),32.0,1,스핀들,S14,기타,
S16,절단부,블레이드 마모 높이 측정(스트립당 환산),0.8,1,스핀들,S15,측정,
S17,절단부,척 테이블 배출 위치 이동,3.0,1,척 테이블,S15,이동,
S18,세정부,언로더 진공 흡착·이송,2.0,1,언로더,S17,집기·놓기,
S19,세정부,고압 수세정,6.0,1,세정 유닛,S18,기타,
S20,세정부,에어 나이프 건조,5.0,1,세정 유닛,S19,기타,
S21,건조부,건조 테이블 놓기,1.0,1,언로더,S20,집기·놓기,
S22,건조부,열 건조,8.0,1,건조 테이블,S21,고정 대기,
S23,검사부,상면(마킹) 비전 검사,4.0,1,검사 카메라,S22,촬영,
S24,검사부,상면 판정 연산,1.5,1,검사 PC,S23,연산,
S25,검사부,패키지 반전,1.5,1,반전 유닛,S23,이동,
S26,검사부,하면(볼) 비전 검사,4.0,1,검사 카메라,S25,촬영,
S27,검사부,하면 판정·분류 데이터 기록,1.0,1,검사 PC,S26;S24,기록·통신,
S28,분류부,소터 피커 양품 트레이 놓기,14.0,1,소터 피커,S27,집기·놓기,
S29,분류부,불량 빈 분류,1.5,1,소터 피커,S28,집기·놓기,
S30,분류부,양품 트레이 교체(작업자·스트립당 환산),2.0,1,작업자,S28,수작업,수작업`;
export const SEQ_HDL = `step,unit,action,time_s,qty,resource,after,type,mode
H01,투입부,투입 컨베이어 이송,1.2,1,투입 컨베이어,,이동,
H02,투입부,투입 위치 도착 센서 확인,0.1,1,투입 컨베이어,H01,센서 확인,
H03,이송부,로봇 X축 투입 위치 이동,0.8,1,이송 로봇 X축,H01:S,이동,
H04,이송부,로봇 Z축 하강(픽업),0.4,1,이송 로봇 Z축,H02;H03,이동,
H05,이송부,픽커 진공 ON,0.05,1,픽커 진공,H04-0.05,집기·놓기,
H06,이송부,진공 도달 고정 대기,0.3,1,픽커 진공,H05,고정 대기,
H07,이송부,로봇 Z축 상승,0.4,1,이송 로봇 Z축,H06,이동,
H08,이송부,로봇 X축 정렬부 이동,0.9,1,이송 로봇 X축,H07-0.15,이동,
H09,이송부,로봇 Z축 하강(안착),0.4,1,이송 로봇 Z축,H08,이동,
H10,이송부,진공 OFF·파기 블로,0.2,1,픽커 진공,H09,집기·놓기,
H11,이송부,로봇 Z축 상승,0.4,1,이송 로봇 Z축,H10,이동,
H12,이송부,로봇 X축 대기 위치 복귀,0.6,1,이송 로봇 X축,H11-0.1,이동,
H13,정렬부,정렬 클램프 전진,0.5,1,정렬 클램프,H10,이동,
H14,정렬부,클램프 전진 센서 확인,0.1,1,정렬 클램프,H13,센서 확인,
H15,정렬부,1차 위치 촬영,0.15,1,비전 카메라,H14;H11,촬영,
H16,정렬부,위치 보정량 연산,0.35,1,비전 PC,H15,연산,
H17,정렬부,θ·XY 보정 이동,0.6,1,정렬 스테이지,H16,이동,
H18,정렬부,정착 고정 대기(진동 감쇠),0.3,1,정렬 스테이지,H17,고정 대기,
H19,정렬부,2차 확인 촬영,0.15,1,비전 카메라,H18,촬영,
H20,정렬부,정렬 판정 연산,0.3,1,비전 PC,H19,연산,
H21,정렬부,외관 촬영(상면 조명),0.2,1,비전 카메라,H19,촬영,
H22,정렬부,외관 판정 연산,0.5,1,비전 PC,H21,연산,
H23,정렬부,정렬 클램프 후진,0.4,1,정렬 클램프,H20,이동,
H24,검사부,셔틀 검사 위치 이송,1.0,1,검사 셔틀,H23;H21,이동,
H25,검사부,프레스 Z축 고속 하강,0.5,1,프레스 Z축,H24-0.2,이동,
H26,검사부,프레스 저속 접근·접촉,0.4,1,프레스 Z축,H25,이동,
H27,검사부,접촉 안정화 고정 대기,1.0,1,프레스 Z축,H26,고정 대기,
H28,검사부,전기 검사 구역 1,3.0,1,테스터,H27,측정,
H29,검사부,전기 검사 구역 2,3.0,1,테스터,H28,측정,
H30,검사부,도통(Open/Short) 검사,1.5,1,테스터,H29,측정,
H31,검사부,측정값 저장·판정,0.4,1,검사 PC,H30,기록·통신,
H32,검사부,프레스 Z축 상승,0.6,1,프레스 Z축,H30,이동,
H33,검사부,셔틀 배출 위치 복귀,1.0,1,검사 셔틀,H32,이동,
H34,배출부,언로더 X축 셔틀 위치 이동,0.7,1,언로더 X축,H33:S,이동,
H35,배출부,언로더 Z축 하강,0.4,1,언로더 Z축,H33;H34,이동,
H36,배출부,언로더 진공 ON·도달 확인,0.35,1,언로더 진공,H35-0.05,센서 확인,
H37,배출부,언로더 Z축 상승,0.4,1,언로더 Z축,H36,이동,
H38,배출부,판정 결과 수신,0.05,1,검사 PC,H31,기록·통신,
H39,배출부,분류 위치로 X축 이동,0.9,1,언로더 X축,H37-0.1;H38;H22,이동,
H40,배출부,Z축 하강·진공 OFF(놓기),0.6,1,언로더 Z축,H39,집기·놓기,
H41,배출부,언로더 Z축 상승,0.4,1,언로더 Z축,H40,이동,
H42,분류부,분류 트레이 적재 센서 확인,0.2,1,분류 컨베이어,H40,센서 확인,
H43,분류부,양품 트레이 교체(25개마다 · 개당 환산),1.2,1,작업자,H42,수작업,수작업
H44,배출부,언로더 X축 대기 위치 복귀,0.7,1,언로더 X축,H41-0.1,이동,`;
export const SEQ_PRT = `step,unit,action,time_s,qty,resource,after,type,mode
P01,인쇄부,투입 컨베이어 보드 반입,2.5,1,컨베이어,,이동,
P02,인쇄부,정지 위치 센서 확인,0.2,1,컨베이어,P01,센서 확인,
P03,인쇄부,보드 클램프·지지 핀 상승,1.0,1,클램프,P02,이동,
P04,인쇄부,보드 피듀셜 촬영,0.8,1,정렬 카메라,P03,촬영,
P05,인쇄부,스텐실 피듀셜 촬영,0.8,1,정렬 카메라,P04,촬영,
P06,인쇄부,θ·XY 보정량 연산,0.4,1,비전 PC,P05,연산,
P07,인쇄부,θ·XY 테이블 보정,1.0,1,테이블,P06,이동,
P08,인쇄부,테이블 상승(스텐실 밀착),1.2,1,테이블,P07,이동,
P09,인쇄부,스퀴지 하강,0.4,1,스퀴지,P08,이동,
P10,인쇄부,스퀴지 인쇄 스트로크,6.0,1,스퀴지,P09,기타,
P11,인쇄부,저속 판분리,1.5,1,테이블,P10,고정 대기,
P12,인쇄부,테이블 하강,1.0,1,테이블,P11,이동,
P13,인쇄부,스퀴지 상승,0.4,1,스퀴지,P11,이동,
P14,인쇄부,인쇄 결과 2D 검사 촬영,1.5,1,정렬 카메라,P12,촬영,
P15,인쇄부,2D 검사 판정,0.6,1,비전 PC,P14,연산,
P16,인쇄부,클램프 해제,0.5,1,클램프,P14,이동,
P17,인쇄부,배출 컨베이어 보드 반출,2.5,1,컨베이어,P16;P15,이동,
P18,인쇄부,스텐실 하면 세정(10장마다·장당 환산),1.2,1,스텐실 세정 유닛,P17,기타,
P19,인쇄부,솔더 페이스트 보충 확인(작업자·장당 환산),0.3,1,작업자,P18,수작업,수작업`;
export const SEQ_PRT_FAST = `step,unit,action,time_s,qty,resource,after,type,mode
P01,인쇄부,투입 컨베이어 보드 반입,1.8,1,컨베이어,,이동,
P02,인쇄부,정지 위치 센서 확인,0.2,1,컨베이어,P01,센서 확인,
P03,인쇄부,보드 클램프·지지 핀 상승,1.0,1,클램프,P02,이동,
P04,인쇄부,보드 피듀셜 촬영,0.8,1,정렬 카메라,P03,촬영,
P05,인쇄부,스텐실 피듀셜 촬영,0.8,1,정렬 카메라,P04,촬영,
P06,인쇄부,θ·XY 보정량 연산,0.4,1,비전 PC,P05,연산,
P07,인쇄부,θ·XY 테이블 보정,0.6,1,테이블,P06,이동,
P08,인쇄부,테이블 상승(스텐실 밀착),1.2,1,테이블,P07,이동,
P09,인쇄부,스퀴지 하강,0.4,1,스퀴지,P08,이동,
P10,인쇄부,스퀴지 인쇄 스트로크,4.5,1,스퀴지,P09,기타,
P11,인쇄부,저속 판분리,1.5,1,테이블,P10,고정 대기,
P12,인쇄부,테이블 하강,1.0,1,테이블,P11,이동,
P13,인쇄부,스퀴지 상승,0.4,1,스퀴지,P11,이동,
P14,인쇄부,인쇄 결과 2D 검사 촬영,1.5,1,정렬 카메라,P12,촬영,
P15,인쇄부,2D 검사 판정,0.6,1,비전 PC,P14,연산,
P16,인쇄부,클램프 해제,0.5,1,클램프,P14,이동,
P17,인쇄부,배출 컨베이어 보드 반출,1.8,1,컨베이어,P16;P15,이동,
P18,인쇄부,스텐실 하면 세정(10장마다·장당 환산),1.2,1,스텐실 세정 유닛,P17,기타,
P19,인쇄부,솔더 페이스트 보충 확인(작업자·장당 환산),0.3,1,작업자,P18,수작업,수작업`;
export const SEQ_AOI_A = `step,unit,action,time_s,qty,resource,after,type,mode
A01,검사부,투입 컨베이어 보드 반입,2.5,1,컨베이어,,이동,
A02,검사부,정지 위치 센서 확인,0.2,1,컨베이어,A01,센서 확인,
A03,검사부,보드 클램프,0.6,1,클램프,A02,이동,
A04,검사부,피듀셜 촬영,0.6,1,검사 카메라,A03,촬영,
A05,검사부,위치 보정 연산,0.3,1,검사 PC,A04,연산,
A06,검사부,스캔 영역 1 촬영,3.5,1,검사 카메라,A05,촬영,
A07,검사부,스캔 영역 2 촬영,3.5,1,검사 카메라,A06,촬영,
A08,검사부,스캔 영역 3 촬영,3.5,1,검사 카메라,A07,촬영,
A09,검사부,스캔 영역 4 촬영,3.5,1,검사 카메라,A08,촬영,
A10,검사부,카메라 영역 간 이동(3회),2.4,1,검사 갠트리,A06:S,이동,
A11,검사부,결함 판정 연산,2.5,1,검사 PC,A09,연산,
A12,검사부,판정 결과 MES 전송,0.4,1,검사 PC,A11,기록·통신,
A13,검사부,클램프 해제,0.5,1,클램프,A11,이동,
A14,검사부,배출 컨베이어 보드 반출,2.5,1,컨베이어,A13;A12,이동,
A15,검사부,NG 리뷰(작업자·장당 환산),1.5,1,작업자,A14,수작업,수작업`;
export const SEQ_AOI_B = `step,unit,action,time_s,qty,resource,after,type,mode
B01,검사부,투입 컨베이어 보드 반입,2.0,1,컨베이어,,이동,
B02,검사부,정지 위치 센서 확인,0.2,1,컨베이어,B01,센서 확인,
B03,검사부,보드 클램프,0.5,1,클램프,B02,이동,
B04,검사부,피듀셜 촬영,0.5,1,검사 카메라 1,B03,촬영,
B05,검사부,위치 보정 연산,0.3,1,검사 PC,B04,연산,
B06,검사부,스캔 영역 1 촬영(카메라 1),3.5,1,검사 카메라 1,B05,촬영,
B07,검사부,스캔 영역 2 촬영(카메라 2),3.5,1,검사 카메라 2,B05,촬영,
B08,검사부,스캔 영역 3 촬영(카메라 1),3.5,1,검사 카메라 1,B06,촬영,
B09,검사부,스캔 영역 4 촬영(카메라 2),3.5,1,검사 카메라 2,B07,촬영,
B10,검사부,결함 판정 연산(GPU),1.2,1,검사 PC,B08;B09,연산,
B11,검사부,판정 결과 MES 전송,0.4,1,검사 PC,B10,기록·통신,
B12,검사부,클램프 해제,0.5,1,클램프,B10,이동,
B13,검사부,배출 컨베이어 보드 반출,2.0,1,컨베이어,B12;B11,이동,
B14,검사부,NG 리뷰(작업자·장당 환산),1.5,1,작업자,B13,수작업,수작업`;

// 셀(라인) 구성. demand = 월 수요[개/월], marginWon = 개당 공헌이익[원/개](가정값)
export const CELLS = [
  { id: 'L1', name: '셀 1 · 싱귤레이션', kind: 'integrated', unit: '개', unitNote: '스트립 1장', slots: ['SAW'], demand: 26000, marginWon: 30000 },
  { id: 'L2', name: '셀 2 · 테스트', kind: 'integrated', unit: '개', unitNote: '패키지 1개', slots: ['HDL'], demand: 180000, marginWon: 300 },
  { id: 'L3', name: '라인 3 · 인쇄 → 리플로우 → AOI', kind: 'line', unit: '개', unitNote: '보드(패널) 1장', slots: ['PRT', 'RFL', 'AOI'], demand: 85000, marginWon: 2000,
    accessories: [{ before: 'PRT', name: '투입기 · AGV 도킹' }, { before: 'AOI', name: '버퍼 컨베이어' }, { after: 'AOI', name: '스태커 · 배출기 · AGV 도킹' }] },
];

// 설비 자리(슬롯). stepName = 라인 계산 단계 이름, slotLengthMm = 자리 길이[mm], iface = 앞뒤 설비와 주고받는 신호 방식
// 가동률·재작업률·시뮬레이션 값은 자리(운영 조건)에 붙인다(설비를 바꿔도 그대로, 필요하면 화면에서 수정).
export const SLOTS = {
  SAW: { id: 'SAW', cell: 'L1', stepName: '싱귤레이션 쏘 + 소터', slotLengthMm: 3200, iface: '매거진·트레이(수동 공급)', availability: 0.9, reworkRate: 0.005, cv: 0.06, mttrMin: 60, buffer: 20, batch: 1 },
  HDL: { id: 'HDL', cell: 'L2', stepName: '테스트 핸들러', slotLengthMm: 2400, iface: '트레이(수동 공급)', availability: 0.9, reworkRate: 0.02, cv: 0.08, mttrMin: 45, buffer: 50, batch: 1 },
  PRT: { id: 'PRT', cell: 'L3', stepName: '① 솔더 인쇄', slotLengthMm: 1350, iface: 'SMEMA', availability: 0.88, reworkRate: 0.015, cv: 0.06, mttrMin: 40, buffer: 20, batch: 1 },
  RFL: { id: 'RFL', cell: 'L3', stepName: '② 리플로우', slotLengthMm: 5400, iface: 'SMEMA', availability: 0.95, reworkRate: 0, cv: 0.02, mttrMin: 120, buffer: 3, batch: 1 },
  AOI: { id: 'AOI', cell: 'L3', stepName: '③ AOI 검사', slotLengthMm: 1200, iface: 'SMEMA', availability: 0.92, reworkRate: 0.01, cv: 0.08, mttrMin: 30, buffer: 10, batch: 1 },
};

// 설비 후보(교체 라이브러리). current = 지금 설치된 설비. costM = 교체 투자비[백만원](현행은 0), priceM = 설비 1대 새로 살 때 가격[백만원](투자 비교의 '설비 +1대' 안).
// kind: sequence(동작 Sequence로 CT 계산) | flow(연속 컨베이어: CT = (보드 길이 + 간격) ÷ 컨베이어 속도)
// base + patch = 기존 설비의 유닛 하나만 바꾼 후보(유닛 교체). patch: scale(자원 시간 배율) · qty(자원 수량) · time(동작별 시간[s])
export const MODELS = [
  { id: 'SAW-1', slot: 'SAW', name: '싱귤레이션 쏘 + 소터(현행)', current: true, kind: 'sequence', seq: SEQ_SAW, pipeline: true, lengthMm: 3000, iface: '매거진·트레이(수동 공급)', costM: 0, priceM: 900 },
  { id: 'SAW-DS', slot: 'SAW', name: '절단부 · 고속 듀얼 스핀들 동시 절단', kind: 'sequence', base: 'SAW-1', patch: { scale: { resources: ['스핀들'], factor: 0.55 } }, lengthMm: 3000, iface: '매거진·트레이(수동 공급)', costM: 450, priceM: 1300, note: '스핀들 동작만 바꾸는 유닛 교체' },
  { id: 'SAW-IR', slot: 'SAW', name: '건조부 · IR 히터 건조(8 → 4 s)', kind: 'sequence', base: 'SAW-1', patch: { time: { S22: 4 } }, lengthMm: 3000, iface: '매거진·트레이(수동 공급)', costM: 80, priceM: 950, note: '병목이 아닌 유닛을 바꾸면 CT가 줄지 않는 예' },
  { id: 'HDL-1', slot: 'HDL', name: '테스트 핸들러(현행 · 1-para)', current: true, kind: 'sequence', seq: SEQ_HDL, pipeline: true, lengthMm: 2200, iface: '트레이(수동 공급)', costM: 0, priceM: 400 },
  { id: 'HDL-2P', slot: 'HDL', name: '검사부 · 2-para(검사 자리 2개)', kind: 'sequence', base: 'HDL-1', patch: { qty: { resources: ['검사 셔틀', '프레스 Z축', '테스터', '검사 PC'], qty: 2 } }, lengthMm: 2200, iface: '트레이(수동 공급)', costM: 250, priceM: 650, note: '검사 자리를 2개로 늘리는 유닛 교체(검사부 장치 4종 모두 2벌)' },
  { id: 'HDL-VS', slot: 'HDL', name: '정렬부 · 고속 비전(촬영·연산 −40 %)', kind: 'sequence', base: 'HDL-1', patch: { scale: { resources: ['비전 카메라', '비전 PC'], factor: 0.6 } }, lengthMm: 2200, iface: '트레이(수동 공급)', costM: 60, priceM: 450 },
  { id: 'PRT-1', slot: 'PRT', name: '솔더 페이스트 인쇄기(현행)', current: true, kind: 'sequence', seq: SEQ_PRT, pipeline: false, lengthMm: 1300, iface: 'SMEMA', costM: 0, priceM: 350 },
  { id: 'PRT-F', slot: 'PRT', name: '고속 인쇄기(반입·보정·스트로크 단축)', kind: 'sequence', seq: SEQ_PRT_FAST, pipeline: false, lengthMm: 1450, iface: 'SMEMA', costM: 400, priceM: 400 },
  { id: 'RFL-8', slot: 'RFL', name: '리플로우 오븐 8존(현행)', current: true, kind: 'flow', flow: { boardLengthMm: 250, gapMm: 50, heatedLengthMm: 3000, profileTimeS: 200, maxSpeedMmS: 25 }, lengthMm: 5200, iface: 'SMEMA', costM: 0, priceM: 500 },
  { id: 'RFL-10', slot: 'RFL', name: '리플로우 오븐 10존(가열 구간 3.75 m)', kind: 'flow', flow: { boardLengthMm: 250, gapMm: 50, heatedLengthMm: 3750, profileTimeS: 200, maxSpeedMmS: 25 }, lengthMm: 6300, iface: 'SMEMA', costM: 550, priceM: 550 },
  { id: 'AOI-A', slot: 'AOI', name: 'AOI 검사기 A(현행 · 카메라 1대)', current: true, kind: 'sequence', seq: SEQ_AOI_A, pipeline: false, lengthMm: 1100, iface: 'SMEMA', costM: 0, priceM: 300 },
  { id: 'AOI-B', slot: 'AOI', name: 'AOI 검사기 B(카메라 2대 · GPU 판정)', kind: 'sequence', seq: SEQ_AOI_B, pipeline: false, lengthMm: 1150, iface: 'SMEMA', costM: 350, priceM: 350 },
];

export const DEFAULT_SELECTION = Object.fromEntries(MODELS.filter((m) => m.current).map((m) => [m.slot, m.id]));

// 개선 기록 예시(합성): 설계 단계 권고의 근거로 쓴다.
export const SAMPLE_RECORDS = [
  { id: 'K1', equipment: 'AOI 검사기 A-2(합성)', unit: '검사부', action: '스캔 영역 촬영', beforeS: 3.5, afterS: 2.6, date: '2026-08-12', synthetic: true, type: '촬영', owner: '공정기술 A(합성)', actionDate: '2026-08-11', workHours: 3.5, note: '조명 안정 대기를 노출 중첩으로 바꾸고 촬영 영역 겹침을 10 % → 4 %로 줄임(검출력 비교 시험 후 적용)' },
  { id: 'K2', equipment: '솔더 페이스트 인쇄기 2호(합성)', unit: '인쇄부', action: '투입 컨베이어 보드 반입', beforeS: 2.5, afterS: 1.6, date: '2026-08-20', synthetic: true, type: '이동', owner: '설비기술 B(합성)', actionDate: '2026-08-19', vendor: '(합성) 컨베이어 업체 C', workHours: 2.0, note: '반입 감속 시작 위치를 정지 센서 30 mm 앞으로 옮기고 고속 구간 속도 상향' },
  { id: 'K3', equipment: '테스트 핸들러 3호(합성)', unit: '검사부', action: '접촉 안정화 고정 대기', beforeS: 1.0, afterS: 0.4, date: '2026-09-03', synthetic: true, type: '고정 대기', owner: '설비기술 A(합성)', actionDate: '2026-09-02', vendor: '(합성) 계측기 업체 M', workHours: 6.0, note: '접촉 후 측정값 안정 시간을 실측(최대 0.31 s)해 고정 대기 1.0 s → 0.4 s' },
  { id: 'K4', equipment: '싱귤레이션 쏘 1호(합성)', unit: '분류부', action: '소터 피커 양품 트레이 놓기', beforeS: 14, afterS: 10, date: '2026-09-15', synthetic: true, type: '집기·놓기', owner: '공정기술 C(합성)', actionDate: '2026-09-15', workHours: 1.5, note: '피커 경로를 트레이 행 순서로 바꾸고 Z축 대기 높이 5 mm → 2 mm' },
  { id: 'K5', equipment: 'AOI 검사기 A-1(합성)', unit: '검사부', action: '결함 판정 연산', beforeS: 2.5, afterS: 1.4, date: '2026-10-02', synthetic: true, type: '연산', owner: '공정기술 A(합성)', actionDate: '2026-10-01', vendor: '(합성) 비전 업체 V', workHours: 4.0, note: '판정을 반출과 겹치게(다음 보드 반입 중 연산) 순서 변경' },
];

// 작업 지침 예시(합성): 솔더 페이스트 인쇄기. std·actual = min, freq = 회/월
export const SAMPLE_DT = `instruction,category,task,std_min,actual_min,samples,mode,internal,externalizable,auto_kit,freq_per_month,issues,note
정기 PM(주 1회),정기 PM,교체 부품·세정액 준비,15,12,24,수작업,Y,Y,,4,0,정지 전에 준비 가능
정기 PM(주 1회),정기 PM,LOTO·전원 차단,10,8,24,수작업,Y,N,,4,0,안전 필수
정기 PM(주 1회),정기 PM,스퀴지 블레이드 분리·세척,20,9,24,수작업,Y,N,,4,3,인쇄 번짐 3건(6개월)
정기 PM(주 1회),정기 PM,스텐실 세정 롤 교체,10,10,24,수작업,Y,N,,4,0,
정기 PM(주 1회),정기 PM,세정 용제 탱크 보충,5,3,24,수작업,Y,Y,,4,0,가동 중 보충 가능 구조
정기 PM(주 1회),정기 PM,카메라 렌즈·조명 청소,10,4,24,수작업,Y,N,,4,2,피듀셜 인식 실패 2건(6개월)
정기 PM(주 1회),정기 PM,테이블 평탄도·지지 핀 높이 확인,20,28,24,수작업,Y,N,,4,0,기준 지그 세팅에 시간 소요
정기 PM(주 1회),정기 PM,컨베이어 벨트·폭 조정 확인,10,8,24,수작업,Y,N,,4,0,
정기 PM(주 1회),정기 PM,공운전·테스트 인쇄 1장,15,15,24,수작업,Y,N,,4,0,
정기 PM(주 1회),정기 PM,PM 체크시트·MES 기록,10,5,24,수작업,Y,Y,,4,0,재가동 후 작성 가능
모델 교체(스텐실 교체),모델 교체,신규 스텐실·지지 핀 출고 준비,10,10,60,수작업,Y,Y,,20,0,교체 전에 준비 가능
모델 교체(스텐실 교체),모델 교체,인쇄 프로그램 변경,3,3,60,자동,Y,N,,20,0,
모델 교체(스텐실 교체),모델 교체,기존 스텐실 분리·세척 보관,8,10,60,수작업,Y,N,Y,20,0,
모델 교체(스텐실 교체),모델 교체,신규 스텐실 장착·클램프 체결,6,8,60,수작업,Y,N,Y,20,0,
모델 교체(스텐실 교체),모델 교체,지지 핀 배치 변경(모델별),12,15,60,수작업,Y,N,Y,20,1,지지 핀 위치 실수 1건
모델 교체(스텐실 교체),모델 교체,컨베이어 폭 변경,4,4,60,수작업,Y,N,Y,20,0,
모델 교체(스텐실 교체),모델 교체,초품 인쇄·2D 검사 확인,8,8,60,수작업,Y,N,N,20,0,
모델 교체(스텐실 교체),모델 교체,교체 기록 작성,3,3,60,수작업,Y,Y,,20,0,
솔더 페이스트 교체(개봉 후 사용 시간),소모품 교체,신규 페이스트 상온 해동·교반,10,10,40,수작업,Y,Y,,12,0,정지 전에 준비 가능
솔더 페이스트 교체(개봉 후 사용 시간),소모품 교체,기존 페이스트 회수·폐기,5,6,40,수작업,Y,N,,12,0,
솔더 페이스트 교체(개봉 후 사용 시간),소모품 교체,신규 페이스트 투입·롤 형성,5,5,40,수작업,Y,N,,12,0,`;

// ---------- 손실 발굴 예시(합성): 설비 상태 로그 7일 ----------
// equipment = 로그에 찍히는 설비 이름, model = 동작 분석 후보 id(타이머 여유값의 CT 효과 계산용)
// microCodes.owner: 공정 = 공정 조건성 알람(공정기술), 설비 = 설비 알람(설비팀)
export const LOG_MACHINES = [
  { eq: '솔더 인쇄기', model: 'PRT-1', slot: 'PRT', team: 'B', ctS: 22.9, microPerH: 1.2, microCodes: [{ code: 'E-105 피듀셜 인식 실패', medianS: 60, owner: '공정' }, { code: 'E-110 보드 반입 지연', medianS: 45, owner: '설비' }, { code: 'E-131 페이스트 부족', medianS: 90, owner: '공정' }],
    bmPerH: 0.08, bmCodes: [{ code: 'E-201 스퀴지 모터 과부하', repairMin: 25 }, { code: 'E-215 테이블 원점 이탈', repairMin: 35 }], warnBeforeBm: 0.6, yellowPerH: 0.15,
    planned: [{ reason: 'SETUP', firstH: 6, everyH: 12, durMin: 25 }, { reason: 'PM', firstH: 58, everyH: 168, durMin: 120 }] },
  { eq: '리플로우', model: 'RFL-8', slot: 'RFL', team: 'B', ctS: 20, ctJitter: 0.01, microPerH: 0.2, microCodes: [{ code: 'E-301 컨베이어 간격 경보', medianS: 40, owner: '설비' }],
    bmPerH: 0.01, bmCodes: [{ code: 'E-410 히터 단선', repairMin: 60 }], warnBeforeBm: 0.8, yellowPerH: 0.05 },
  { eq: 'AOI 검사기', model: 'AOI-A', slot: 'AOI', team: 'B', ctS: 25.2, microPerH: 2.0, microCodes: [{ code: 'E-213 반입 센서 미감지', medianS: 90, owner: '설비' }, { code: 'E-220 피듀셜 미인식', medianS: 60, owner: '공정' }],
    bmPerH: 0.07, bmCodes: [{ code: 'E-501 카메라 통신 끊김', repairMin: 20 }, { code: 'E-505 클램프 실린더 이상', repairMin: 35 }], warnBeforeBm: 0.5, yellowPerH: 0.2,
    planned: [{ reason: 'SETUP', firstH: 6.5, everyH: 12, durMin: 15 }] },
  { eq: '싱귤레이션 쏘', model: 'SAW-1', slot: 'SAW', team: 'A', ctS: 79.4, microPerH: 0.8, microCodes: [{ code: 'E-610 블레이드 마모 경보', medianS: 120, owner: '공정' }, { code: 'E-622 척 진공 미달', medianS: 60, owner: '설비' }],
    bmPerH: 0.06, bmCodes: [{ code: 'E-701 스핀들 과부하', repairMin: 40 }, { code: 'E-705 블레이드 파손', repairMin: 30 }], warnBeforeBm: 0.7, yellowPerH: 0.1, outPerH: 0.15, outMin: 8,
    planned: [{ reason: 'SETUP', firstH: 10, everyH: 24, durMin: 20 }] },
  { eq: '테스트 핸들러', model: 'HDL-1', slot: 'HDL', team: 'A', ctS: 11.8, microPerH: 3.0, microCodes: [{ code: 'E-813 픽커 흡착 미스', medianS: 45, owner: '설비' }, { code: 'E-820 접촉 재시도', medianS: 30, owner: '공정' }],
    bmPerH: 0.08, bmCodes: [{ code: 'E-901 테스터 통신 오류', repairMin: 15 }, { code: 'E-905 프레스 Z축 이상', repairMin: 30 }], warnBeforeBm: 0.5, yellowPerH: 0.2, outPerH: 0.2, outMin: 6,
    planned: [{ reason: 'SETUP', firstH: 8, everyH: 12, durMin: 20 }] },
];
export const LOG_LINE = [{ eq: '솔더 인쇄기', bufferBefore: 0 }, { eq: '리플로우', bufferBefore: 3 }, { eq: 'AOI 검사기', bufferBefore: 10 }];
// 작업자(가상 ID): 팀별 [주간, 야간]. profile = 평균 대비 배율(심어 둔 패턴: OP-03 진단 2.5배, OP-04 이동 3.5배)
export const LOG_OPERATORS = {
  A: [{ id: 'OP-01', profile: {} }, { id: 'OP-03', profile: { diag: 2.5 } }],
  B: [{ id: 'OP-02', profile: {} }, { id: 'OP-04', profile: { travel: 3.5 } }],
};
export const PROC_ALARMS = LOG_MACHINES.flatMap((m) => m.microCodes.filter((c) => c.owner === '공정').map((c) => c.code));
// 타이머(고정 대기·센서 확인) 실제 도달 시간 분포: 설정값 × [lo, hi]
export const TIMER_ITEMS = [
  { eq: '솔더 인쇄기', step: 'P02', setpointS: 0.2, lo: 0.2, hi: 0.45 },
  { eq: '솔더 인쇄기', step: 'P11', setpointS: 1.5, lo: 0.7, hi: 0.95 },
  { eq: 'AOI 검사기', step: 'A02', setpointS: 0.2, lo: 0.3, hi: 0.5 },
  { eq: '테스트 핸들러', step: 'H02', setpointS: 0.1, lo: 0.3, hi: 0.6 },
  { eq: '테스트 핸들러', step: 'H06', setpointS: 0.3, lo: 0.3, hi: 0.5 },
  { eq: '테스트 핸들러', step: 'H27', setpointS: 1.0, lo: 0.2, hi: 0.31 },
  { eq: '싱귤레이션 쏘', step: 'S04', setpointS: 0.6, lo: 0.35, hi: 0.55 },
  { eq: '싱귤레이션 쏘', step: 'S10', setpointS: 0.8, lo: 0.3, hi: 0.5 },
  { eq: '싱귤레이션 쏘', step: 'S22', setpointS: 8, lo: 0.9, hi: 0.98 },
];
