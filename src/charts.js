// 작은 SVG 차트 모음(화면 전용, 계산 없음). 모든 글자는 esc로 이스케이프해 넣는다.
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (x) => (Number.isFinite(x) ? (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('ko-KR') : x.toFixed(1)) : '–');

export function legend(items) {
  return `<div class="lgd">${items.map(([label, color]) => `<span><i style="background:${color}"></i>${esc(label)}</span>`).join('')}</div>`;
}

// 가로 누적 막대. rows = [{ label, sub?, segs: [{ v, color, name }] }], unit = 값 단위, max = 축 최대(없으면 자동)
export function hbars(rows, { unit = '', max = null, labelW = 150, width = 760, rowH = 26, valueText = null, refLine = null, title = '' } = {}) {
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
  return `<svg viewBox="0 0 ${width} ${H}" width="100%" role="img"${title ? ` aria-label="${esc(title)}"` : ''}>${parts.join('')}</svg>`;
}

// 전·후 비교 막대(같은 행에 두 줄): rows = [{ label, a, b, hi? }], ref = 기준선(예: 수요)
export function beforeAfter(rows, { unit = '', ref = null, labelW = 130, width = 760, lowerIsBetter = false, aText = '전', bText = '후', title = '' } = {}) {
  const M = Math.max(1e-9, ...rows.flatMap((r) => [r.a, r.b]), ref?.v ?? 0) * 1.05;
  const plotW = width - labelW - 110;
  const rowH = 40;
  const H = rows.length * rowH + 26;
  const p = [];
  rows.forEach((r, i) => {
    const y = 6 + i * rowH;
    p.push(`<text x="${labelW - 8}" y="${y + 18}" text-anchor="end" dominant-baseline="middle" font-size="12" font-weight="${r.hi ? 700 : 400}" fill="${r.hi ? '#b91c1c' : '#0f172a'}">${esc(r.label)}</text>`);
    p.push(`<rect x="${labelW}" y="${y + 3}" width="${(r.a / M) * plotW}" height="13" fill="#94a3b8" rx="2"/><text x="${labelW + (r.a / M) * plotW + 5}" y="${y + 10}" dominant-baseline="middle" font-size="11" fill="#475569">${esc(aText)} ${n1(r.a)}</text>`);
    p.push(`<rect x="${labelW}" y="${y + 19}" width="${(r.b / M) * plotW}" height="13" fill="${(lowerIsBetter ? r.b <= r.a : r.b >= r.a) ? '#1d4ed8' : '#c2410c'}" rx="2"/><text x="${labelW + (r.b / M) * plotW + 5}" y="${y + 26}" dominant-baseline="middle" font-size="11" font-weight="700" fill="#1e3a8a">${esc(bText)} ${n1(r.b)}</text>`);
  });
  if (ref) {
    const x = labelW + (ref.v / M) * plotW;
    p.push(`<line x1="${x}" y1="2" x2="${x}" y2="${H - 16}" stroke="#dc2626" stroke-width="2" stroke-dasharray="5 3"/><text x="${x}" y="${H - 4}" text-anchor="middle" font-size="11" fill="#dc2626">${esc(ref.label)}</text>`);
  }
  return `<svg viewBox="0 0 ${width} ${H}" width="100%" role="img" aria-label="${esc(title || `교체 전·후 ${unit}`)}">${p.join('')}</svg>`;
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

// 상태 타임라인(개선판): 큰 덩어리만 색으로(가동·고장·계획 정지·대기), 황색은 막대 위 얇은 띠,
// 짧은 정지는 막대 아래 눈금, 20 min 넘는 고장은 알람 코드를 글자로 붙인다. 오른쪽 = 구간 가동률.
const TL_GROUP = { R: 'G', Y: 'G', M: 'G', B: 'B', P: 'P', S: 'S', K: 'K', O: 'O', U: 'O', '.': '.' };
export const TL_COLOR = { G: '#22c55e', B: '#dc2626', P: '#7c3aed', S: '#94a3b8', K: '#cbd5e1', O: '#e2e8f0', '.': '#ffffff' };
export const TL_LABEL = { G: '가동', B: '고장', P: '계획 정지(PM·모델 교체)', S: '자재 대기', K: '배출 대기', O: '기타·원인 미확인 대기' };
export function stateTimeline(bands, stops, { fromMin, toMin, offsetS = 0, avail = {}, width = 980, labelW = 110, rightW = 90 } = {}) {
  const eqs = Object.keys(bands);
  const rowH = 46; const plotW = width - labelW - rightW;
  const span = toMin - fromMin;
  const xOf = (m) => labelW + ((m - fromMin) / span) * plotW;
  const p = [];
  eqs.forEach((eq, i) => {
    const s = bands[eq];
    const y = 22 + i * rowH;
    p.push(`<text x="${labelW - 8}" y="${y + 15}" text-anchor="end" dominant-baseline="middle" font-size="13" font-weight="600" fill="#0f172a">${esc(eq)}</text>`);
    let k = fromMin;
    while (k < toMin) {
      const g = TL_GROUP[s[k] ?? '.'] || 'O';
      let j = k; while (j < toMin && (TL_GROUP[s[j] ?? '.'] || 'O') === g) j++;
      p.push(`<rect x="${xOf(k)}" y="${y + 6}" width="${Math.max(0.6, xOf(j) - xOf(k))}" height="18" fill="${TL_COLOR[g]}"><title>${esc(eq)} ${hm(k)}~${hm(j)} (${j - k} min) · ${TL_LABEL[g] || '기록 없음'}</title></rect>`);
      k = j;
    }
    // 황색(경고 중 가동): 막대 위 얇은 띠
    k = fromMin;
    while (k < toMin) {
      if (s[k] !== 'Y') { k++; continue; }
      let j = k; while (j < toMin && s[j] === 'Y') j++;
      p.push(`<rect x="${xOf(k)}" y="${y + 1}" width="${Math.max(1.2, xOf(j) - xOf(k))}" height="4" fill="#eab308"><title>${hm(k)}~${hm(j)} 황색(경고 중 가동)</title></rect>`);
      k = j;
    }
    for (const [a, b, kind, alarm] of stops[eq] || []) {
      const ma = (a + offsetS) / 60; const mb = (b + offsetS) / 60;
      if (mb < fromMin || ma > toMin) continue;
      if (kind === 'M') p.push(`<line x1="${xOf(ma)}" y1="${y + 26}" x2="${xOf(ma)}" y2="${y + 33}" stroke="#f97316" stroke-width="1.5"><title>${hm(ma)} 짧은 정지 ${Math.round(b - a)} s · ${esc(alarm)}</title></line>`);
      else if (kind === 'B' && mb - ma >= 20 && xOf(Math.min(mb, toMin)) - xOf(Math.max(ma, fromMin)) > 30) {
        const code = String(alarm).split(' ')[0];
        p.push(`<text x="${(xOf(Math.max(ma, fromMin)) + xOf(Math.min(mb, toMin))) / 2}" y="${y + 43}" text-anchor="middle" font-size="10" fill="#b91c1c">${esc(code)} ${Math.round(mb - ma)}분</text>`);
      }
    }
    p.push(`<text x="${width - rightW + 8}" y="${y + 15}" dominant-baseline="middle" font-size="13" font-weight="700" fill="${avail[eq] != null && avail[eq] < 0.8 ? '#b91c1c' : '#15803d'}">가동 ${avail[eq] != null ? Math.round(avail[eq] * 100) : '–'}%</text>`);
  });
  const stepH = span > 900 ? 120 : 60;
  for (let m = Math.ceil(fromMin / stepH) * stepH; m <= toMin; m += stepH) {
    p.push(`<text x="${xOf(m)}" y="12" text-anchor="middle" font-size="11" fill="#64748b">${hm(m)}</text><line x1="${xOf(m)}" y1="16" x2="${xOf(m)}" y2="${22 + eqs.length * rowH - 8}" stroke="#e2e8f0"/>`);
  }
  return `<svg viewBox="0 0 ${width} ${22 + eqs.length * rowH}" width="100%" role="img" aria-label="설비 상태 타임라인">${p.join('')}</svg>`;
}
function hm(m) { const d = Math.floor(m / 1440); const h = Math.floor((m % 1440) / 60); const mm = Math.floor(m % 60); return `${d ? `${d + 1}일 ` : ''}${h}:${String(mm).padStart(2, '0')}`; }

// 타이머 표(차트형): 설비별로 묶고, 한 줄 = 설정값 막대(s) 위에 실제 최대·남길 여유·줄일 폭을 겹쳐 그린다.
// rows = [{ label, setpoint, max, keep, reduce, ctGain, tag }] (같은 그룹 안에서 같은 축)
export function timerBars(groups, { width = 980, labelW = 200, rightW = 300 } = {}) {
  const plotW = width - labelW - rightW;
  const rowH = 28;
  const p = [];
  let y = 4;
  for (const g of groups) {
    p.push(`<text x="4" y="${y + 14}" font-size="13" font-weight="700" fill="#0f172a">${esc(g.title)}</text><text x="${width - 4}" y="${y + 14}" text-anchor="end" font-size="12" fill="#334155">${esc(g.sub)}</text>`);
    y += 22;
    const M = Math.max(1e-9, ...g.rows.map((r) => Math.max(r.setpoint, r.max)));
    for (const r of g.rows) {
      const x0 = labelW; const xs = x0 + (r.setpoint / M) * plotW; const xm = x0 + (Math.min(r.max, r.setpoint) / M) * plotW; const xk = x0 + (Math.min(r.keep, r.setpoint) / M) * plotW;
      p.push(`<text x="${labelW - 8}" y="${y + rowH / 2}" text-anchor="end" dominant-baseline="middle" font-size="12" fill="#0f172a">${esc(r.label)}</text>`);
      p.push(`<rect x="${x0}" y="${y + 6}" width="${xs - x0}" height="${rowH - 12}" fill="#f8fafc" stroke="#94a3b8"><title>설정값 ${r.setpoint} s</title></rect>`);
      p.push(`<rect x="${x0}" y="${y + 6}" width="${xm - x0}" height="${rowH - 12}" fill="#334155"><title>실제 최대 ${r.max.toFixed(3)} s</title></rect>`);
      if (r.reduce > 0) {
        p.push(`<rect x="${xm}" y="${y + 6}" width="${Math.max(0, xk - xm)}" height="${rowH - 12}" fill="#cbd5e1"><title>남길 여유(실제 최대 × 0.2)</title></rect>`);
        p.push(`<rect x="${xk}" y="${y + 6}" width="${Math.max(0, xs - xk)}" height="${rowH - 12}" fill="#22c55e"><title>줄일 수 있는 폭 ${r.reduce.toFixed(2)} s</title></rect>`);
      } else if (r.max > r.setpoint) p.push(`<rect x="${xs}" y="${y + 6}" width="4" height="${rowH - 12}" fill="#dc2626"><title>실제가 설정값보다 김(${r.max.toFixed(3)} s)</title></rect>`);
      p.push(`<text x="${xs + 6}" y="${y + rowH / 2}" dominant-baseline="middle" font-size="11" fill="#475569">${r.setpoint} s</text>`);
      p.push(`<text x="${width - rightW + 44}" y="${y + rowH / 2}" dominant-baseline="middle" font-size="12" font-weight="700" fill="${r.ctGain > 0 ? '#15803d' : '#64748b'}">${esc(r.tag)}</text>`);
      y += rowH;
    }
    y += 8;
  }
  return `<svg viewBox="0 0 ${width} ${y}" width="100%" role="img" aria-label="타이머 여유값">${p.join('')}</svg>`;
}

// 세로 막대(시간대·일자별 건수). vals[i], labels[i], hi = 강조 인덱스, shade(i) = 배경 색(근무조 구분)
export function columns(vals, labels, { width = 980, height = 150, unit = '건', hi = null, shade = null } = {}) {
  const L = 34; const B = 22; const plotW = width - L - 6; const plotH = height - B - 16;
  const M = Math.max(1, ...vals); const bw = plotW / vals.length;
  const p = [];
  vals.forEach((v, i) => {
    const x = L + i * bw;
    if (shade) p.push(`<rect x="${x}" y="6" width="${bw}" height="${plotH + 10}" fill="${shade(i)}"/>`);
    const h = (v / M) * plotH;
    p.push(`<rect x="${x + bw * 0.15}" y="${16 + plotH - h}" width="${bw * 0.7}" height="${h}" fill="${i === hi ? '#dc2626' : '#475569'}" rx="2"><title>${esc(labels[i])}: ${v} ${esc(unit)}</title></rect>`);
    if (v && bw > 16) p.push(`<text x="${x + bw / 2}" y="${12 + plotH - h}" text-anchor="middle" font-size="10" fill="#334155">${v}</text>`);
    if (vals.length <= 12 || i % 2 === 0) p.push(`<text x="${x + bw / 2}" y="${height - 6}" text-anchor="middle" font-size="10" fill="#64748b">${esc(labels[i])}</text>`);
  });
  p.push(`<text x="4" y="14" font-size="10" fill="#64748b">[${esc(unit)}]</text>`);
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img">${p.join('')}</svg>`;
}

// 산점도(투자비 vs 월 이익): pts = [{ x, y, key, frontier, hi, title }], vline = { v, label } 예산선
export function scatter(pts, { width = 1000, height = 330, xUnit = '', yUnit = '', vline = null } = {}) {
  const L = 70; const B = 40; const T = 14; const R = 20;
  const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y);
  const xM = Math.max(1, ...xs, vline?.v ?? 0) * 1.05; const yMin = Math.min(0, ...ys); const yM = Math.max(1e-9, ...ys) * 1.1;
  const X = (v) => L + (v / xM) * (width - L - R); const Y = (v) => T + (1 - (v - yMin) / (yM - yMin)) * (height - T - B);
  const p = [];
  const nice = (m) => { const e = 10 ** Math.floor(Math.log10(m)); return [1, 2, 5, 10].map((k) => k * e).find((k) => m / k <= 6); };
  const xs0 = nice(xM); for (let v = 0; v <= xM; v += xs0) p.push(`<line x1="${X(v)}" y1="${T}" x2="${X(v)}" y2="${height - B}" stroke="#f1f5f9"/><text x="${X(v)}" y="${height - B + 16}" text-anchor="middle" font-size="11" fill="#64748b">${Math.round(v).toLocaleString('ko-KR')}</text>`);
  const ys0 = nice(yM - yMin); for (let v = Math.ceil(yMin / ys0) * ys0; v <= yM; v += ys0) p.push(`<line x1="${L}" y1="${Y(v)}" x2="${width - R}" y2="${Y(v)}" stroke="#f1f5f9"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="#64748b">${(+v.toFixed(1)).toLocaleString('ko-KR')}</text>`);
  p.push(`<text x="${(L + width - R) / 2}" y="${height - 6}" text-anchor="middle" font-size="12" fill="#334155">${esc(xUnit)}</text><text x="14" y="${(T + height - B) / 2}" transform="rotate(-90 14 ${(T + height - B) / 2})" text-anchor="middle" font-size="12" fill="#334155">${esc(yUnit)}</text>`);
  const fr = pts.filter((q) => q.frontier).sort((a, b) => a.x - b.x);
  if (fr.length > 1) p.push(`<polyline points="${fr.map((q) => `${X(q.x)},${Y(q.y)}`).join(' ')}" fill="none" stroke="#16a34a" stroke-width="2"/>`);
  if (vline) p.push(`<line x1="${X(vline.v)}" y1="${T}" x2="${X(vline.v)}" y2="${height - B}" stroke="#dc2626" stroke-width="2" stroke-dasharray="5 3"/><text x="${X(vline.v) + 4}" y="${T + 12}" font-size="12" fill="#dc2626">${esc(vline.label)}</text>`);
  for (const q of pts) p.push(`<circle cx="${X(q.x)}" cy="${Y(q.y)}" r="${q.hi ? 8 : q.frontier ? 6 : 4}" fill="${q.hi ? '#1d4ed8' : q.frontier ? '#16a34a' : '#cbd5e1'}" stroke="#fff" stroke-width="1.5" ${q.key != null ? `data-combo="${esc(q.key)}" style="cursor:pointer"` : ''}><title>${esc(q.title || '')}</title></circle>${q.label ? `<text x="${X(q.x) + 10}" y="${Y(q.y) - 8}" font-size="12" font-weight="700" fill="#1d4ed8">${esc(q.label)}</text>` : ''}`);
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="투자비와 월 이익 증가">${p.join('')}</svg>`;
}

// 토네이도(민감도). rows = [{ label, lo: { v, text, keep, to? }, hi: { v, text, keep, to? } }] (v = 지표 값, Infinity = 계산 불가)
// center = 지금 가정의 값. 값이 작을수록 좋은 지표(회수 기간)를 가정해 왼쪽 = 좋아짐. 1순위가 바뀌는 끝은 빨강 점 + '→ 안 이름'.
export function tornado(rows, center, { unit = '', width = 980, labelW = 190, rightW = 250, rowH = 40, infText = '회수 불가', title = '민감도 토네이도 차트' } = {}) {
  const fin = rows.flatMap((r) => [r.lo.v, r.hi.v]).concat(center).filter(Number.isFinite);
  const lo = Math.min(...fin); const hi = Math.max(...fin);
  const pad = (hi - lo) * 0.08 || Math.abs(center) * 0.1 || 1;
  const a = Math.max(0, lo - pad); const b = hi + pad;
  const plotW = width - labelW - rightW;
  const X = (v) => labelW + (Number.isFinite(v) ? ((v - a) / (b - a)) * plotW : plotW + 14);
  const H = rows.length * rowH + 40;
  const parts = [`<text x="${X(center)}" y="12" text-anchor="middle" font-size="11" fill="#334155">지금 ${esc(n1(center))} ${esc(unit)}</text>`,
    `<line x1="${X(center)}" y1="18" x2="${X(center)}" y2="${H - 18}" stroke="#334155" stroke-width="1.5"/>`];
  rows.forEach((r, i) => {
    const y = 22 + i * rowH; const m = y + rowH / 2;
    parts.push(`<text x="${labelW - 10}" y="${m}" text-anchor="end" dominant-baseline="middle" font-size="12.5" font-weight="600" fill="#0f172a">${esc(r.label)}</text>`);
    for (const e of [r.lo, r.hi]) {
      const x0 = X(center); const x1 = X(e.v);
      const good = Number.isFinite(e.v) && e.v <= center;
      parts.push(`<rect x="${Math.min(x0, x1)}" y="${y + 8}" width="${Math.max(1, Math.abs(x1 - x0))}" height="${rowH - 16}" fill="${good ? '#86efac' : '#fdba74'}" rx="2"><title>${esc(r.label)} ${esc(e.text)}: ${Number.isFinite(e.v) ? `${n1(e.v)} ${esc(unit)}` : esc(infText)}${e.keep ? ' · 1순위 유지' : ` · 1순위가 ${esc(e.to || '')}(으)로 바뀜`}</title></rect>`);
      parts.push(`<circle cx="${x1}" cy="${m}" r="${e.keep ? 4 : 6}" fill="${e.keep ? '#475569' : '#dc2626'}"/>`);
      const left = x1 < x0;
      parts.push(`<text x="${x1 + (left ? -8 : 8)}" y="${y + 6}" text-anchor="${left ? 'end' : 'start'}" font-size="11" fill="#334155">${esc(e.text)} · ${Number.isFinite(e.v) ? `${esc(n1(e.v))} ${esc(unit)}` : esc(infText)}</text>`);
    }
    const flips = [r.lo, r.hi].filter((e) => !e.keep);
    // 끝마다 자기 결과를 쓴다(두 끝이 같은 안으로 바뀔 때만 묶음)
    const flipTxt = flips.length === 2 && flips[0].to === flips[1].to ? `${flips[0].text} · ${flips[1].text}: → ${flips[0].to || ''}` : flips.map((e) => `${e.text}: → ${e.to || ''}`).join(' / ');
    parts.push(`<text x="${width - rightW + 22}" y="${m}" dominant-baseline="middle" font-size="12" font-weight="${flips.length ? 700 : 400}" fill="${flips.length ? '#b91c1c' : '#15803d'}">${flips.length ? esc(flipTxt) : '1순위 유지'}<title>${esc(flips.length ? flipTxt : '1순위 유지')}</title></text>`);
  });
  parts.push(`<text x="${labelW}" y="${H - 4}" font-size="11" fill="#15803d">← 짧아짐(좋아짐)</text><text x="${labelW + plotW}" y="${H - 4}" text-anchor="end" font-size="11" fill="#c2410c">길어짐(나빠짐) →</text>`);
  return `<svg viewBox="0 0 ${width} ${H}" style="width:100%;height:auto" font-family="inherit" role="img" aria-label="${esc(title)}">${parts.join('')}</svg>`;
}

// 구성 바꿔 보기: x = 한 모델의 수요 비율[%], y = 라인 CAPA[개/월]. 점 색 = 그 구성의 병목 단계. 빨강 점선 = 수요, 세로선 = 지금 구성.
export function mixSweep(pts, { current = null, demand = null, model = '', width = 760, height = 260 } = {}) {
  if (!pts.length) return '';
  const L = 70, R = 20, T = 20, B = 46;
  const ys = pts.map((p) => p.capacity).concat(demand ?? []);
  const lo = Math.min(...ys) * 0.95; const hi = Math.max(...ys) * 1.04;
  const X = (x) => L + (x / 100) * (width - L - R);
  const Y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (height - T - B);
  const names = [...new Set(pts.map((p) => p.bottleneck))];
  const COL = ['#1d4ed8', '#c2410c', '#15803d', '#7c3aed', '#be185d'];
  const col = (n) => COL[names.indexOf(n) % COL.length];
  const parts = [];
  for (let k = 0; k <= 4; k++) { const v = lo + ((hi - lo) * k) / 4; parts.push(`<line x1="${L}" x2="${width - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e2e8f0"/><text x="${L - 6}" y="${Y(v)}" text-anchor="end" dominant-baseline="middle" font-size="11" fill="#475569">${esc(n1(v))}</text>`); }
  for (let x = 0; x <= 100; x += 20) parts.push(`<text x="${X(x)}" y="${height - B + 16}" text-anchor="middle" font-size="11" fill="#475569">${x} %</text>`);
  parts.push(`<text x="${(L + width - R) / 2}" y="${height - 6}" text-anchor="middle" font-size="11.5" fill="#0f172a">${esc(model)} 수요 비율 [%] (나머지 모델은 지금 비율대로 나눔)</text>`);
  parts.push(`<text x="12" y="${T - 6}" font-size="11.5" fill="#0f172a">라인 CAPA [개/월]</text>`);
  if (Number.isFinite(demand)) parts.push(`<line x1="${L}" x2="${width - R}" y1="${Y(demand)}" y2="${Y(demand)}" stroke="#dc2626" stroke-width="1.5" stroke-dasharray="5 3"/><text x="${width - R}" y="${Y(demand) - 5}" text-anchor="end" font-size="11" fill="#dc2626">수요 ${esc(n1(demand))}</text>`);
  for (let i = 1; i < pts.length; i++) parts.push(`<line x1="${X(pts[i - 1].x)}" y1="${Y(pts[i - 1].capacity)}" x2="${X(pts[i].x)}" y2="${Y(pts[i].capacity)}" stroke="${col(pts[i].bottleneck)}" stroke-width="2.5"/>`);
  for (const p of pts) parts.push(`<circle cx="${X(p.x)}" cy="${Y(p.capacity)}" r="3.5" fill="${col(p.bottleneck)}"><title>${esc(model)} ${n1(p.x)} %: ${esc(n1(p.capacity))} 개/월 · 병목 ${esc(p.bottleneck)}</title></circle>`);
  if (Number.isFinite(current)) parts.push(`<line x1="${X(current)}" x2="${X(current)}" y1="${T}" y2="${height - B}" stroke="#0f172a" stroke-width="1.5"/><text x="${X(current) + 4}" y="${T + 10}" font-size="11" font-weight="700" fill="#0f172a">지금 ${esc(n1(current))} %</text>`);
  const lg = names.map((n, i) => `<span><i style="background:${COL[i % COL.length]}"></i>병목 = ${esc(n)}</span>`).join('');
  return `<svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto" role="img" aria-label="${esc(`${model} 비율에 따른 라인 CAPA와 병목 변화`)}">${parts.join('')}</svg><div class="lgd">${lg}</div>`;
}

// 월별 수요 계획: 막대 = 달별 수요(부족한 달 빨강), 파랑 선·점 = 그 달 라인 CAPA. 아래 띠 = 오늘 · 발주 마감 · 입고 · 설치·검증 · 부족 시작.
// T = { today, deadline, shortDay, leadWeeks, installWeeks, endDay } (날짜 YYYY-MM-DD · 없으면 띠 생략)
export function planChart(rows, T = {}, { width = 980 } = {}) {
  if (!rows.length) return '';
  const L = 76, R = 20, top = 22, chartH = 200, stripY = top + chartH + 46;
  const H = T.deadline ? stripY + 82 : top + chartH + 40;
  const maxV = Math.max(...rows.flatMap((r) => [r.demand, r.capacity])) * 1.08 || 1;
  const bw = (width - L - R) / rows.length;
  const Y = (v) => top + (1 - v / maxV) * chartH;
  const p = [];
  for (let k = 0; k <= 4; k++) { const v = (maxV * k) / 4; p.push(`<line x1="${L}" x2="${width - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e2e8f0"/><text x="${L - 6}" y="${Y(v)}" text-anchor="end" dominant-baseline="middle" font-size="11" fill="#475569">${esc(Math.round(v).toLocaleString('ko-KR'))}</text>`); }
  p.push(`<text x="8" y="12" font-size="11.5" fill="#0f172a">[개/월]</text>`);
  rows.forEach((r, i) => {
    const x = L + i * bw;
    p.push(`<rect x="${x + bw * 0.18}" y="${Y(r.demand)}" width="${bw * 0.64}" height="${top + chartH - Y(r.demand)}" fill="${r.short ? '#fca5a5' : '#cbd5e1'}" rx="2"><title>${esc(r.ym)} 수요 ${esc(n1(r.demand))} 개/월 · CAPA ${esc(n1(r.capacity))} 개/월${r.short ? ` · 부족 ${esc(n1(r.gap))}` : ''} · 병목 ${esc(r.bottleneck)}</title></rect>`);
    p.push(`<text x="${x + bw / 2}" y="${top + chartH + 14}" text-anchor="middle" font-size="11.5" font-weight="${r.short ? 700 : 400}" fill="${r.short ? '#b91c1c' : '#334155'}">${esc(r.ym)}</text>`);
    if (i === 0 || r.bottleneck !== rows[i - 1].bottleneck) p.push(`<text x="${x + bw / 2}" y="${top + chartH + 28}" text-anchor="middle" font-size="10.5" fill="#475569">병목 ${esc(r.bottleneck)}</text>`);
  });
  const cx = (i) => L + i * bw + bw / 2;
  p.push(`<polyline fill="none" stroke="#1d4ed8" stroke-width="2.5" points="${rows.map((r, i) => `${cx(i)},${Y(r.capacity)}`).join(' ')}"/>`);
  rows.forEach((r, i) => p.push(`<circle cx="${cx(i)}" cy="${Y(r.capacity)}" r="4" fill="#1d4ed8"/>`));
  if (T.deadline) {
    const day = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
    const a = Math.min(day(T.today), day(T.deadline)); const b = day(T.endDay);
    const X = (s) => L + ((day(s) - a) / (b - a || 1)) * (width - L - R);
    const add = (s, w) => new Date(day(s) + w * 7 * 86400000).toISOString().slice(0, 10);
    const inDay = add(T.deadline, T.leadWeeks);
    p.push(`<text x="8" y="${stripY + 14}" font-size="11.5" font-weight="700" fill="#0f172a">발주 일정</text>`);
    p.push(`<rect x="${X(T.deadline)}" y="${stripY + 4}" width="${Math.max(2, X(inDay) - X(T.deadline))}" height="18" fill="#93c5fd"><title>발주 → 입고 ${T.leadWeeks}주</title></rect><text x="${(X(T.deadline) + X(inDay)) / 2}" y="${stripY + 17}" text-anchor="middle" font-size="10.5" fill="#1e3a8a">발주→입고 ${T.leadWeeks}주</text>`);
    p.push(`<rect x="${X(inDay)}" y="${stripY + 4}" width="${Math.max(2, X(T.shortDay) - X(inDay))}" height="18" fill="#c4b5fd"><title>설치·검증 ${T.installWeeks}주</title></rect><text x="${(X(inDay) + X(T.shortDay)) / 2}" y="${stripY + 17}" text-anchor="middle" font-size="10.5" fill="#3b0764">설치·검증 ${T.installWeeks}주</text>`);
    // 표식 글자는 줄을 나눠 겹치지 않게(가장자리에서는 안쪽으로 붙임)
    const mark = (s, label, col, row) => { const x = X(s); const anchor = x < L + 60 ? 'start' : x > width - R - 60 ? 'end' : 'middle'; p.push(`<line x1="${x}" x2="${x}" y1="${stripY - 4}" y2="${stripY + 26 + row * 16}" stroke="${col}" stroke-width="2" stroke-dasharray="${row ? '3 2' : ''}"/><text x="${x}" y="${stripY + 38 + row * 16}" text-anchor="${anchor}" font-size="11" font-weight="700" fill="${col}">${esc(label)}</text>`); };
    mark(T.deadline, `발주 마감 ${T.deadline}`, T.deadline < T.today ? '#b91c1c' : '#c2410c', 0);
    mark(T.today, `오늘 ${T.today}`, '#0f172a', 1);
    mark(T.shortDay, `부족 시작 ${T.shortDay.slice(0, 7)}`, '#b91c1c', 2);
  }
  return `<svg viewBox="0 0 ${width} ${H}" style="width:100%;height:auto" role="img" aria-label="${esc(`월별 수요와 라인 CAPA${T.deadline ? `, 부족 시작 ${T.shortDay.slice(0, 7)}, 발주 마감 ${T.deadline}` : ', 계획 기간 안 부족 없음'}`)}">${p.join('')}</svg>`;
}
