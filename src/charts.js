// 작은 SVG 차트 모음(화면 전용, 계산 없음). 모든 글자는 esc로 이스케이프해 넣는다.
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (x) => (Number.isFinite(x) ? (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('ko-KR') : x.toFixed(1)) : '–');

export function legend(items) {
  return `<div class="lgd">${items.map(([label, color]) => `<span><i style="background:${color}"></i>${esc(label)}</span>`).join('')}</div>`;
}

// 가로 누적 막대. rows = [{ label, sub?, segs: [{ v, color, name }] }], unit = 값 단위, max = 축 최대(없으면 자동)
export function hbars(rows, { unit = '', max = null, labelW = 150, width = 760, rowH = 26, valueText = null, refLine = null } = {}) {
  const tot = rows.map((r) => r.segs.reduce((a, s) => a + Math.max(0, s.v), 0));
  const M = max ?? Math.max(1e-9, ...tot, refLine?.v ?? 0);
  const plotW = width - labelW - 90;
  const H = rows.length * rowH + 22;
  const parts = [];
  rows.forEach((r, i) => {
    const y = 8 + i * rowH;
    parts.push(`<text x="${labelW - 8}" y="${y + rowH / 2}" text-anchor="end" dominant-baseline="middle" font-size="12" fill="#0f172a">${esc(r.label)}</text>`);
    let x = labelW;
    for (const s of r.segs) {
      const w = (Math.max(0, s.v) / M) * plotW;
      if (w > 0.3) parts.push(`<rect x="${x}" y="${y + 4}" width="${w}" height="${rowH - 9}" fill="${s.color}" rx="2"><title>${esc(s.name)}: ${n1(s.v)} ${esc(unit)}</title></rect>`);
      x += w;
    }
    parts.push(`<text x="${x + 6}" y="${y + rowH / 2}" dominant-baseline="middle" font-size="12" font-weight="600" fill="#334155">${esc(valueText ? valueText(r, tot[i]) : `${n1(tot[i])} ${unit}`)}</text>`);
  });
  if (refLine) {
    const x = labelW + (refLine.v / M) * plotW;
    parts.push(`<line x1="${x}" y1="4" x2="${x}" y2="${H - 14}" stroke="#dc2626" stroke-width="2" stroke-dasharray="5 3"/><text x="${x}" y="${H - 2}" text-anchor="middle" font-size="11" fill="#dc2626">${esc(refLine.label)}</text>`);
  }
  return `<svg viewBox="0 0 ${width} ${H}" width="100%" role="img">${parts.join('')}</svg>`;
}

// 전·후 비교 막대(같은 행에 두 줄): rows = [{ label, a, b, hi? }], ref = 기준선(예: 수요)
export function beforeAfter(rows, { unit = '', ref = null, labelW = 130, width = 760, lowerIsBetter = false } = {}) {
  const M = Math.max(1e-9, ...rows.flatMap((r) => [r.a, r.b]), ref?.v ?? 0) * 1.05;
  const plotW = width - labelW - 110;
  const rowH = 40;
  const H = rows.length * rowH + 26;
  const p = [];
  rows.forEach((r, i) => {
    const y = 6 + i * rowH;
    p.push(`<text x="${labelW - 8}" y="${y + 18}" text-anchor="end" dominant-baseline="middle" font-size="12" font-weight="${r.hi ? 700 : 400}" fill="${r.hi ? '#b91c1c' : '#0f172a'}">${esc(r.label)}</text>`);
    p.push(`<rect x="${labelW}" y="${y + 3}" width="${(r.a / M) * plotW}" height="13" fill="#94a3b8" rx="2"/><text x="${labelW + (r.a / M) * plotW + 5}" y="${y + 10}" dominant-baseline="middle" font-size="11" fill="#475569">전 ${n1(r.a)}</text>`);
    p.push(`<rect x="${labelW}" y="${y + 19}" width="${(r.b / M) * plotW}" height="13" fill="${(lowerIsBetter ? r.b <= r.a : r.b >= r.a) ? '#1d4ed8' : '#c2410c'}" rx="2"/><text x="${labelW + (r.b / M) * plotW + 5}" y="${y + 26}" dominant-baseline="middle" font-size="11" font-weight="700" fill="#1e3a8a">후 ${n1(r.b)}</text>`);
  });
  if (ref) {
    const x = labelW + (ref.v / M) * plotW;
    p.push(`<line x1="${x}" y1="2" x2="${x}" y2="${H - 16}" stroke="#dc2626" stroke-width="2" stroke-dasharray="5 3"/><text x="${x}" y="${H - 4}" text-anchor="middle" font-size="11" fill="#dc2626">${esc(ref.label)}</text>`);
  }
  return `<svg viewBox="0 0 ${width} ${H}" width="100%" role="img" aria-label="교체 전·후 ${esc(unit)}">${p.join('')}</svg>`;
}

// 정지 시간 분포(로그 눈금) + 기준선
export function histogram(bins, thresholdS, { width = 760, height = 190 } = {}) {
  const M = Math.max(1, ...bins.map((b) => b.n));
  const L = 40; const B = 34; const plotW = width - L - 10; const plotH = height - B - 10;
  const bw = plotW / bins.length;
  const lx = (s) => L + ((Math.log10(s) - 1) / 3) * plotW; // 10 s ~ 10,000 s
  const p = [];
  bins.forEach((b, k) => {
    const h = (b.n / M) * plotH;
    p.push(`<rect x="${L + k * bw + 1}" y="${10 + plotH - h}" width="${bw - 2}" height="${h}" fill="${b.toS <= thresholdS ? '#f59e0b' : '#dc2626'}"><title>${Math.round(b.fromS)}~${Math.round(b.toS)} s: ${b.n}건</title></rect>`);
  });
  for (const [s, t] of [[10, '10 s'], [60, '1 min'], [600, '10 min'], [3600, '1 h'], [10000, '']]) if (t) p.push(`<text x="${lx(s)}" y="${height - 18}" text-anchor="middle" font-size="11" fill="#64748b">${t}</text><line x1="${lx(s)}" y1="${10 + plotH}" x2="${lx(s)}" y2="${14 + plotH}" stroke="#94a3b8"/>`);
  const tx = lx(thresholdS);
  p.push(`<line x1="${tx}" y1="6" x2="${tx}" y2="${10 + plotH}" stroke="#0f172a" stroke-width="2" stroke-dasharray="4 3"/><text x="${tx + 4}" y="16" font-size="12" font-weight="700" fill="#0f172a">기준 ${Math.round(thresholdS)} s</text>`);
  p.push(`<text x="${L}" y="${height - 3}" font-size="11" fill="#64748b">정지 시간(로그 눈금) · 막대 = 건수 · 주황 = 짧은 정지 · 빨강 = 고장</text>`);
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="정지 시간 분포">${p.join('')}</svg>`;
}

// 요일(일차) × 시각 히트맵
export function heatmap(heat, { width = 760, label = '건' } = {}) {
  const L = 44; const cw = (width - L - 10) / 24; const ch = 18;
  const M = Math.max(1, ...heat.flat());
  const p = [];
  heat.forEach((row, d) => {
    p.push(`<text x="${L - 6}" y="${14 + d * ch + ch / 2}" text-anchor="end" dominant-baseline="middle" font-size="11" fill="#475569">${d + 1}일차</text>`);
    row.forEach((v, h) => { const a = v / M; p.push(`<rect x="${L + h * cw}" y="${14 + d * ch}" width="${cw - 1}" height="${ch - 1}" fill="rgba(220,38,38,${(0.06 + 0.94 * a).toFixed(3)})"><title>${d + 1}일차 ${h}시: ${v}${label}</title></rect>`); });
  });
  for (let h = 0; h < 24; h += 3) p.push(`<text x="${L + h * cw + cw / 2}" y="10" text-anchor="middle" font-size="10" fill="#64748b">${h}시</text>`);
  return `<svg viewBox="0 0 ${width} ${14 + heat.length * ch + 4}" width="100%" role="img" aria-label="시간대별 짧은 정지">${p.join('')}</svg>`;
}

// 분 단위 상태 띠: bands = { 설비: 'RRYMB…' }, day = 0~ (1440분씩)
export const BAND_COLOR = { '.': '#ffffff', R: '#16a34a', Y: '#facc15', M: '#f97316', B: '#dc2626', P: '#7c3aed', S: '#94a3b8', K: '#c4b5fd', O: '#e2e8f0', U: '#fde68a' };
export const BAND_LABEL = { '.': '기록 없음', R: '가동', Y: '경고 중 가동(황색)', M: '짧은 정지', B: '고장', P: '계획 정지', S: '자재 대기', K: '배출 대기', O: '기타 대기', U: '원인 미확인 대기' };
export function stateBands(bands, day, { width = 760, labelW = 110 } = {}) {
  const eqs = Object.keys(bands);
  const rowH = 24; const plotW = width - labelW - 10;
  const p = [];
  eqs.forEach((eq, i) => {
    const s = bands[eq].slice(day * 1440, (day + 1) * 1440);
    const y = 16 + i * rowH;
    p.push(`<text x="${labelW - 6}" y="${y + rowH / 2 - 2}" text-anchor="end" dominant-baseline="middle" font-size="12" fill="#0f172a">${esc(eq)}</text>`);
    let k = 0;
    while (k < s.length) {
      let j = k; while (j < s.length && s[j] === s[k]) j++;
      p.push(`<rect x="${labelW + (k / 1440) * plotW}" y="${y}" width="${Math.max(0.6, ((j - k) / 1440) * plotW)}" height="${rowH - 6}" fill="${BAND_COLOR[s[k]] || '#e2e8f0'}"><title>${esc(eq)} ${Math.floor(k / 60)}:${String(k % 60).padStart(2, '0')}~ ${j - k} min · ${BAND_LABEL[s[k]]}</title></rect>`);
      k = j;
    }
  });
  for (let h = 0; h <= 24; h += 4) p.push(`<text x="${labelW + (h / 24) * plotW}" y="10" text-anchor="middle" font-size="10" fill="#64748b">${h}시</text>`);
  p.push(`<line x1="${labelW + (8 / 24) * plotW}" y1="12" x2="${labelW + (8 / 24) * plotW}" y2="${16 + eqs.length * rowH}" stroke="#0f172a" stroke-dasharray="2 3"/><line x1="${labelW + (20 / 24) * plotW}" y1="12" x2="${labelW + (20 / 24) * plotW}" y2="${16 + eqs.length * rowH}" stroke="#0f172a" stroke-dasharray="2 3"/>`);
  return `<svg viewBox="0 0 ${width} ${20 + eqs.length * rowH}" width="100%" role="img" aria-label="설비 상태 타임라인">${p.join('')}</svg>`;
}

// 시간대별 주 병목 띠(1칸 = 1 h)
export function hourStrip(hourly, colorOf, { width = 760 } = {}) {
  const n = hourly.length; const cw = (width - 10) / n;
  const p = hourly.map((eq, h) => `<rect x="${5 + h * cw}" y="14" width="${Math.max(0.8, cw - 0.4)}" height="26" fill="${eq ? colorOf(eq) : '#e2e8f0'}"><title>${Math.floor(h / 24) + 1}일차 ${h % 24}시: ${esc(eq || '–')}</title></rect>`);
  for (let d = 0; d * 24 < n; d++) p.push(`<text x="${5 + d * 24 * cw + 2}" y="10" font-size="10" fill="#64748b">${d + 1}일차</text>`);
  return `<svg viewBox="0 0 ${width} 44" width="100%" role="img" aria-label="시간대별 병목">${p.join('')}</svg>`;
}

// 설정값 vs 실제 최대(덤벨): 설정값 = 100 %로 맞춰 그린다(동작마다 시간 크기가 달라도 비교되게).
// rows = [{ label, setpoint, max, keep, reduce, text }]
export function dumbbell(rows, { width = 760, labelW = 270 } = {}) {
  rows = rows.map((r) => ({ ...r, setpoint: 1, max: r.max / r.setpoint, keep: r.keep / r.setpoint, sp: r.setpoint, mx: r.max }));
  const M = Math.max(1.3, ...rows.map((r) => r.max)) * 1.02;
  const plotW = width - labelW - 90; const rowH = 24;
  const p = [];
  rows.forEach((r, i) => {
    const y = 8 + i * rowH + rowH / 2;
    const xs = labelW + (r.setpoint / M) * plotW; const xm = labelW + (r.max / M) * plotW; const xk = labelW + (r.keep / M) * plotW;
    p.push(`<text x="${labelW - 8}" y="${y}" text-anchor="end" dominant-baseline="middle" font-size="12" fill="#0f172a">${esc(r.label)}</text>`);
    p.push(`<line x1="${Math.min(xm, xs)}" y1="${y}" x2="${Math.max(xm, xs)}" y2="${y}" stroke="${r.reduce > 0 ? '#16a34a' : '#cbd5e1'}" stroke-width="5"/>`);
    p.push(`<circle cx="${xm}" cy="${y}" r="5" fill="#0f172a"><title>실제 최대 ${r.mx.toFixed(3)} s (설정값의 ${Math.round(r.max * 100)}%)</title></circle><circle cx="${xs}" cy="${y}" r="6" fill="#fff" stroke="#1d4ed8" stroke-width="3"><title>설정값 ${r.sp} s</title></circle>`);
    if (r.reduce > 0) p.push(`<line x1="${xk}" y1="${y - 8}" x2="${xk}" y2="${y + 8}" stroke="#16a34a" stroke-width="2"/>`);
    p.push(`<text x="${Math.max(xs, xm) + 10}" y="${y}" dominant-baseline="middle" font-size="12" font-weight="600" fill="${r.reduce > 0 ? '#15803d' : '#64748b'}">${esc(r.text)}</text>`);
  });
  return `<svg viewBox="0 0 ${width} ${rows.length * rowH + 16}" width="100%" role="img" aria-label="타이머 여유값">${p.join('')}</svg>`;
}
