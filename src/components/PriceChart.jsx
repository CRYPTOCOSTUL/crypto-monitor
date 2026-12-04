// PriceChart — график цены монеты (SVG, без библиотек).
// Наведение — перекрестие и подсказка с ценой и временем, легенда показывает значения индикаторов в этой точке.
// Режимы (mode): 'level' — клик ставит уровень; 'fib' — два клика строят сетку Фибоначчи;
// 'ruler' — линейка: зажать и протянуть. Готовый уровень пользователя можно перетащить мышью или пальцем.
// Индикаторы (ind) считает computeIndicators: средние, Боллинджер и ZigZag рисуются на цене, RSI и MACD — панелями ниже.
// ohlc (необязательно) — свечи { o, h, l, c, v } в том же порядке, что points: тогда рисуем японские свечи и объём.
// marks — отметки сделок и точки разворота: горизонтальные линии с подписью.
//   У отметки сделки может быть плашка (pill: { text, tone }) с кнопками (actions: [{ id, label, title, confirm? }]):
//   клик — onMarkAction(mark, id); если есть confirm — сначала кнопка спрашивает подтверждение.
//   drag: true — линию и плашку можно перетащить: onMarkMove(mark, price) (может вернуть промис — линия ждёт ответа).
//   textAt(price) — подпись плашки при перетаскивании.
// fill — график растягивается на высоту родителя (родитель — flex-колонка); иначе высота области цены 280.
// Цвета берутся из темы; свои цвета (useChartColors) переопределяют CSS-переменные графика.
import { useEffect, useMemo, useRef, useState } from 'react';
import { rsiZone } from '../lib/indicators.js';
import { chartStyle } from '../lib/theme.js';
import { useChartColors } from '../hooks/useTheme.js';

const MAIN_H0 = 280;                      // высота области цены (без fill)
const PANE_H = { rsi: 90, macd: 100 };    // высота панелей индикаторов
const GAP = 14;
const PAD = { l: 8, r: 78, t: 14, b: 26 };
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const isNum = (v) => v != null && Number.isFinite(v);

// Подписи шкалы: без валюты и с разумной точностью
export function axisNum(v) {
  if (!Number.isFinite(v)) return '';
  const a = Math.abs(v);
  const opts = a >= 1000 ? { maximumFractionDigits: 0 } : a >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 };
  return v.toLocaleString('ru-RU', opts);
}

// Подпись деления с точностью по шагу шкалы: шаг 0,005 → три знака после запятой
export function tickText(v, step) {
  if (!Number.isFinite(v)) return '';
  const dec = step > 0 ? Math.min(8, Math.max(0, -Math.floor(Math.log10(step) + 1e-9))) : 2;
  return v.toLocaleString('ru-RU', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

// Подробная цена для плашек на шкале
export function priceTag(v) {
  if (!Number.isFinite(v)) return '';
  const a = Math.abs(v);
  const opts = a >= 1000 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : a >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 5 };
  return v.toLocaleString('ru-RU', opts);
}

// «Круглые» деления шкалы: шаг 1, 2 или 5 × 10ⁿ
export function niceTicks(lo, hi, count = 5) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  // ближайший к нужному шаг: делений получается примерно столько, сколько просили
  const step = [1, 2, 5, 10].map((m) => m * mag).reduce((b, s) => (Math.abs(Math.log(s / raw)) < Math.abs(Math.log(b / raw)) ? s : b));
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

// Длительность для линейки: «45 мин», «5 ч 30 мин», «3 д 4 ч»
export function spanText(ms) {
  const min = Math.round(Math.abs(ms) / 60000);
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return m ? `${h} ч ${m} мин` : `${h} ч`;
  const d = Math.floor(h / 24), hh = h % 24;
  return hh ? `${d} д ${hh} ч` : `${d} д`;
}

function timeLabel(t, days) {
  const d = new Date(t);
  if (days <= 1) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (days <= 200) return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  if (days > 2500) return String(d.getFullYear());
  return `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`;
}
function fullTime(t, days) {
  const d = new Date(t);
  const date = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  return days >= 90 ? date : `${date}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function nearestIndex(points, t) {
  let lo = 0, hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] < t) lo = mid; else hi = mid;
  }
  return Math.abs(points[lo][0] - t) <= Math.abs(points[hi][0] - t) ? lo : hi;
}

// Линия по значениям с пропусками (null) — разрывы не соединяем
function pathOf(values, points, x, y) {
  let d = '', pen = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${x(points[i][0]).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  }
  return d;
}

const pctSigned = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(2)}%`;
const fibPct = (r) => `${(r * 100).toFixed(1).replace('.', ',').replace(',0', '')}%`;

export default function PriceChart({
  points, days: daysProp, fmt, levels = [], marks = [], ohlc = null, autoLevels = null, ind = null, mode = null,
  onAdd, onMove, onFib, onCancel, onMarkAction, onMarkMove, fill = false,
}) {
  const wrapRef = useRef(null);
  const plotRef = useRef(null);
  const svgRef = useRef(null);
  const colors = useChartColors();
  const [width, setWidth] = useState(640);
  const [plotH, setPlotH] = useState(0);
  const [mdrag, setMdrag] = useState(null);       // { key, price, saving } — перетаскиваемая отметка сделки
  const [confirm, setConfirm] = useState(null);   // 'ключ:действие' — кнопка ждёт подтверждения
  const geoRef = useRef(null);
  const dragOff = useRef(null);
  const days = daysProp ?? (points[points.length - 1][0] - points[0][0]) / 86400000;
  const [hover, setHover] = useState(null);       // { x, y } в координатах SVG
  const [drag, setDrag] = useState(null);         // { id, price } — перетаскиваемый уровень
  const [fibStart, setFibStart] = useState(null); // первая точка Фибоначчи { t, p }
  const [ruler, setRuler] = useState(null);       // { a: {t,p}, b: {t,p}, active }
  const movedRef = useRef(false);
  const suppressClick = useRef(false); // клик по уровню — это начало перетаскивания, а не новый уровень

  useEffect(() => {
    const el = fill ? plotRef.current : wrapRef.current;
    if (!el) return undefined;
    const update = () => {
      setWidth(Math.max(280, Math.round(el.clientWidth)));
      if (fill) setPlotH(Math.round(el.clientHeight));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fill]);
  useEffect(() => () => dragOff.current?.(), []);
  useEffect(() => {
    if (!confirm) return undefined;
    const id = setTimeout(() => setConfirm(null), 4000);
    return () => clearTimeout(id);
  }, [confirm]);

  // Смена режима сбрасывает незаконченные построения; Esc — выход из режима
  useEffect(() => {
    setFibStart(null);
    if (mode !== 'ruler') setRuler(null);
    if (!mode) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onCancel?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onCancel]);

  const plotW = width - PAD.l - PAD.r;

  // Панели индикаторов под ценой
  const panesH = ['rsi', 'macd'].reduce((s, k) => s + (ind?.[k] ? GAP + PANE_H[k] : 0), 0);
  const MAIN_H = fill && plotH ? Math.max(200, plotH - PAD.t - PAD.b - panesH) : MAIN_H0;
  const panes = [];
  let bottom = PAD.t + MAIN_H;
  for (const k of ['rsi', 'macd']) {
    if (!ind?.[k]) continue;
    const top = bottom + GAP;
    panes.push({ k, top, h: PANE_H[k] });
    bottom = top + PANE_H[k];
  }
  const H = bottom + PAD.b;

  const geo = useMemo(() => {
    const t0 = points[0][0], t1 = points[points.length - 1][0];
    let lo = Infinity, hi = -Infinity;
    for (const [, p] of points) { if (p < lo) lo = p; if (p > hi) hi = p; }
    if (ohlc) for (const k of ohlc) { if (k.l > 0 && k.l < lo) lo = k.l; if (k.h > hi) hi = k.h; }
    const span0 = hi - lo || hi * 0.01 || 1;
    const near = (p, k = 0.6) => isNum(p) && p >= lo - span0 * k && p <= hi + span0 * k;
    // Уровни, средние и полосы рядом с графиком расширяют шкалу; далёкие уровни показываем стрелкой у края.
    // Свои сделки (вход, стопы, заявки) берём с запасом побольше: их линии нужны, чтобы двигать стопы
    const extra = [...levels.map((l) => l.price), ...marks.filter((m) => !m.pill).map((m) => m.price)];
    for (const m of marks) if (m.pill && near(m.price, 1.5)) { if (m.price < lo) lo = m.price; if (m.price > hi) hi = m.price; }
    if (ind?.bb) extra.push(...ind.bb.upper, ...ind.bb.lower);
    if (ind?.fib) extra.push(...ind.fib.levels.map((l) => l.price));
    for (const p of extra) if (near(p)) { if (p < lo) lo = p; if (p > hi) hi = p; }
    const span = hi - lo || hi * 0.01 || 1;
    const yLo = Math.max(0, lo - span * 0.06), yHi = hi + span * 0.06;
    const x = (t) => PAD.l + ((t - t0) / (t1 - t0 || 1)) * plotW;
    const y = (p) => PAD.t + ((yHi - p) / (yHi - yLo)) * MAIN_H;
    const price = (py) => yHi - ((py - PAD.t) / MAIN_H) * (yHi - yLo);
    const tAt = (px) => t0 + ((px - PAD.l) / plotW) * (t1 - t0);
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
    const area = `${line}L${x(t1).toFixed(1)},${PAD.t + MAIN_H}L${x(t0).toFixed(1)},${PAD.t + MAIN_H}Z`;
    const yTicks = niceTicks(yLo, yHi, Math.max(5, Math.round(MAIN_H / 42)));
    const yStep = yTicks.length > 1 ? yTicks[1] - yTicks[0] : span;
    // мелкие деления между подписями
    const minor = [];
    for (let i = 0; i < yTicks.length; i++) for (let j = 1; j < 5; j++) { const v = yTicks[i] - (yStep * j) / 5; if (v > yLo) minor.push(v); }
    for (let j = 1; j < 5; j++) { const v = yTicks[yTicks.length - 1] + (yStep * j) / 5; if (v < yHi) minor.push(v); }
    const nx = Math.max(5, Math.round(plotW / 130));
    const xTicks = Array.from({ length: nx }, (_, i) => t0 + ((t1 - t0) * (i + 0.5)) / nx);
    return { t0, t1, yLo, yHi, x, y, price, tAt, line, area, yTicks, yStep, minor, xTicks };
  }, [points, levels, marks, ohlc, ind, plotW, MAIN_H]);
  geoRef.current = geo;

  // Полоса Боллинджера — заливка между верхней и нижней линией
  const bbArea = useMemo(() => {
    if (!ind?.bb) return '';
    const idx = [];
    for (let i = 0; i < points.length; i++) if (isNum(ind.bb.upper[i])) idx.push(i);
    if (idx.length < 2) return '';
    const up = idx.map((i, k) => `${k ? 'L' : 'M'}${geo.x(points[i][0]).toFixed(1)},${geo.y(ind.bb.upper[i]).toFixed(1)}`).join('');
    const down = [...idx].reverse().map((i) => `L${geo.x(points[i][0]).toFixed(1)},${geo.y(ind.bb.lower[i]).toFixed(1)}`).join('');
    return `${up}${down}Z`;
  }, [ind, points, geo]);

  const first = points[0][1];
  const lastP = points[points.length - 1];
  const tone = lastP[1] >= first ? 'up' : 'down';
  const inMain = (p) => p.x >= PAD.l && p.x <= PAD.l + plotW && p.y >= PAD.t && p.y <= PAD.t + MAIN_H;
  const clampMain = (py) => Math.min(PAD.t + MAIN_H, Math.max(PAD.t, py));
  const clampX = (px) => Math.min(PAD.l + plotW, Math.max(PAD.l, px));
  const pointAt = (p) => ({ t: geo.tAt(clampX(p.x)), p: geo.price(clampMain(p.y)) });

  function local(e) {
    const r = svgRef.current.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * width, y: ((e.clientY - r.top) / r.height) * H };
  }

  function onPointerMove(e) {
    const p = local(e);
    if (drag) {
      movedRef.current = true;
      setDrag({ ...drag, price: geo.price(clampMain(p.y)) });
      return;
    }
    if (ruler?.active) { setRuler({ ...ruler, b: pointAt(p) }); return; }
    if (p.x < PAD.l || p.x > PAD.l + plotW || p.y < PAD.t || p.y > bottom) { setHover(null); return; }
    setHover(p);
  }

  function onPointerDown(e) {
    if (mode !== 'ruler') return;
    const p = local(e);
    if (!inMain(p)) return;
    svgRef.current.setPointerCapture?.(e.pointerId);
    const a = pointAt(p);
    setRuler({ a, b: a, active: true });
  }

  function startDrag(e, level) {
    if (!onMove) return;
    e.stopPropagation();
    movedRef.current = false;
    suppressClick.current = true;
    svgRef.current.setPointerCapture?.(e.pointerId);
    setDrag({ id: level.id, price: level.price });
  }

  // Перетаскивание стопа: слушаем окно, чтобы плашка (HTML) и линия (SVG) вели себя одинаково
  function startMarkDrag(e, m) {
    if (!onMarkMove || mdrag?.saving) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    let price = m.price, moved = false;
    setMdrag({ key: m.key, price });
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientY - startY) < 3) return;
      moved = true;
      const g = geoRef.current;
      const r = svgRef.current.getBoundingClientRect();
      const py = ((ev.clientY - r.top) / r.height) * H;
      price = g.price(Math.min(PAD.t + MAIN_H, Math.max(PAD.t, py)));
      setMdrag({ key: m.key, price });
    };
    const up = async () => {
      off();
      if (!moved) { setMdrag(null); return; }
      setMdrag({ key: m.key, price, saving: true });
      try { await onMarkMove(m, price); } catch { /* ошибку показывает страница */ } finally { setMdrag(null); }
    };
    const off = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      dragOff.current = null;
    };
    const cancel = () => { off(); setMdrag(null); };
    dragOff.current = off;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }

  function markAction(m, a) {
    const k = `${m.key}:${a.id}`;
    if (a.confirm && confirm !== k) { setConfirm(k); return; }
    setConfirm(null);
    onMarkAction?.(m, a.id);
  }

  function onPointerUp() {
    if (ruler?.active) setRuler({ ...ruler, active: false });
    if (!drag) return;
    if (movedRef.current) onMove(drag.id, drag.price);
    setDrag(null);
  }

  function onClick(e) {
    if (suppressClick.current) { suppressClick.current = false; return; }
    const p = local(e);
    if (!inMain(p)) return;
    if (mode === 'level' && onAdd) onAdd(geo.price(p.y));
    if (mode === 'fib' && onFib) {
      const pt = pointAt(p);
      if (!fibStart) { setFibStart(pt); return; }
      if (pt.p === fibStart.p) return;
      // точки в порядке времени: первая — начало движения
      const [a, b] = pt.t >= fibStart.t ? [fibStart, pt] : [pt, fibStart];
      onFib({ t1: a.t, p1: a.p, t2: b.t, p2: b.p });
      setFibStart(null);
    }
  }

  // Точка под курсором: подсказка и значения в легенде
  const hi = hover && !drag ? nearestIndex(points, geo.tAt(hover.x)) : null;
  const idx = hi ?? points.length - 1;
  const tip = hi != null ? { cx: geo.x(points[hi][0]), cy: geo.y(points[hi][1]), t: points[hi][0], p: points[hi][1], ch: points[hi][1] / first - 1 } : null;
  const showCross = tip && mode !== 'level' && !ruler?.active;

  const shown = levels.map((l) => (drag && drag.id === l.id ? { ...l, price: drag.price } : l));
  const edge = (p) => (p > geo.yHi ? 'top' : p < geo.yLo ? 'bottom' : null);
  const axisX = PAD.l + plotW + 4;
  const freeDraw = mode === 'fib' || mode === 'ruler';

  const label = `График цены за период: от ${fmt(first)} до ${fmt(lastP[1])}`;

  // ---------- легенда ----------
  const legend = [];
  for (const m of ind?.ma || []) legend.push({ key: m.key, cls: `c${m.color}`, text: m.empty ? `${m.label}: мало точек` : `${m.label} ${axisNum(m.values[idx])}`, dim: m.empty });
  if (ind?.bb) legend.push({ key: 'bb', cls: 'bb', text: ind.bb.empty ? `${ind.bb.label}: мало точек` : `${ind.bb.label} ${axisNum(ind.bb.upper[idx])} / ${axisNum(ind.bb.lower[idx])}`, dim: ind.bb.empty });
  if (ind?.fib) legend.push({ key: 'fib', cls: 'fib', text: `Фибоначчи ${ind.fib.auto ? 'по периоду' : 'по точкам'}` });
  if (ind?.zigzag) legend.push({ key: 'zz', cls: 'zz', text: ind.zigzag.length > 1 ? `ZigZag ${String(ind.zigzagDev).replace('.', ',')}%` : `ZigZag ${String(ind.zigzagDev).replace('.', ',')}%: разворотов нет`, dim: ind.zigzag.length < 2 });

  // ---------- линейка ----------
  let rulerBox = null;
  if (ruler) {
    const x1 = geo.x(ruler.a.t), x2 = geo.x(ruler.b.t), y1 = geo.y(ruler.a.p), y2 = geo.y(ruler.b.p);
    const ch = ruler.b.p / ruler.a.p - 1;
    rulerBox = {
      x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1),
      x1, y1, x2, y2, up: ch >= 0,
      text: `${pctSigned(ch)} · ${ch >= 0 ? '+' : '−'}${axisNum(Math.abs(ruler.b.p - ruler.a.p))} · ${spanText(ruler.b.t - ruler.a.t)}`,
    };
  }

  return (
    <div ref={wrapRef} className={`pc ${mode ? 'pc-add' : ''} ${drag || mdrag ? 'pc-drag' : ''} ${fill ? 'pc-fill' : ''}`} style={chartStyle(colors)}>
      {legend.length > 0 && (
        <ul className="pc-legend" aria-label="Индикаторы на графике">
          {legend.map((l) => <li key={l.key} className={l.dim ? 'dim' : undefined}><span className={`swatch ${l.cls}`} aria-hidden="true" />{l.text}</li>)}
        </ul>
      )}
      <div className="pc-plot" ref={plotRef}>
        <svg
          ref={svgRef}
          width={width}
          height={H}
          viewBox={`0 0 ${width} ${H}`}
          role="img"
          aria-label={label}
          onPointerMove={onPointerMove}
          onPointerDown={onPointerDown}
          onPointerLeave={() => !drag && !ruler?.active && setHover(null)}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { setDrag(null); if (ruler?.active) setRuler(null); }}
          onClick={onClick}
        >
          <defs>
            <linearGradient id="pc-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: `var(--${tone})`, stopOpacity: 0.22 }} />
              <stop offset="100%" style={{ stopColor: `var(--${tone})`, stopOpacity: 0 }} />
            </linearGradient>
          </defs>

          {/* сетка и шкала цены */}
          <line className="pc-axis-line" x1={PAD.l + plotW} x2={PAD.l + plotW} y1={PAD.t} y2={PAD.t + MAIN_H} />
          {geo.minor.map((v) => (
            <line key={`m${v}`} className="pc-minor" x1={PAD.l + plotW} x2={PAD.l + plotW + 3} y1={geo.y(v)} y2={geo.y(v)} />
          ))}
          {geo.yTicks.map((v) => (
            <g key={v}>
              <line className="pc-grid" x1={PAD.l} x2={PAD.l + plotW} y1={geo.y(v)} y2={geo.y(v)} />
              <line className="pc-minor" x1={PAD.l + plotW} x2={PAD.l + plotW + 5} y1={geo.y(v)} y2={geo.y(v)} />
              <text className="pc-axis" x={axisX + 3} y={geo.y(v) + 4}>{tickText(v, geo.yStep)}</text>
            </g>
          ))}
          {geo.xTicks.map((t) => (
            <text key={t} className="pc-axis" x={geo.x(t)} y={H - 8} textAnchor="middle">{timeLabel(t, days)}</text>
          ))}

          {/* полосы Боллинджера — под ценой */}
          {ind?.bb && bbArea && (
            <g className="pc-bb">
              <path className="band" d={bbArea} />
              <path d={pathOf(ind.bb.upper, points, geo.x, geo.y)} />
              <path d={pathOf(ind.bb.lower, points, geo.x, geo.y)} />
              <path className="mid" d={pathOf(ind.bb.mid, points, geo.x, geo.y)} />
            </g>
          )}

          {ohlc ? (() => {
            // объём — бледные столбики внизу области цены, свечи поверх
            const vmax = Math.max(...ohlc.map((k) => k.v || 0)) || 1;
            const cw = Math.max(1, Math.min(14, (plotW / ohlc.length) * 0.7));
            return (
              <g className="pc-candles">
                {ohlc.map((k, i) => {
                  const x = geo.x(points[i][0]);
                  const vh = ((k.v || 0) / vmax) * MAIN_H * 0.18;
                  return vh > 0.5 ? <rect key={`v${i}`} className={`pc-vol ${k.c >= k.o ? 'up' : 'down'}`} x={x - cw / 2} y={PAD.t + MAIN_H - vh} width={cw} height={vh} /> : null;
                })}
                {ohlc.map((k, i) => {
                  const x = geo.x(points[i][0]);
                  const up = k.c >= k.o;
                  const y1 = geo.y(Math.max(k.o, k.c)), y2 = geo.y(Math.min(k.o, k.c));
                  return (
                    <g key={i} className={up ? 'up' : 'down'}>
                      <line x1={x} x2={x} y1={geo.y(k.h)} y2={geo.y(k.l)} />
                      <rect x={x - cw / 2} y={y1} width={cw} height={Math.max(1, y2 - y1)} />
                    </g>
                  );
                })}
              </g>
            );
          })() : (
            <>
              <path d={geo.area} fill="url(#pc-fill)" />
              <path d={geo.line} className={`pc-line ${tone}`} />
            </>
          )}

          {/* ZigZag: ломаная по разворотам, у каждой вершины — размер движения */}
          {ind?.zigzag && ind.zigzag.length > 1 && (
            <g className="pc-zz">
              <path d={ind.zigzag.map((z, i) => `${i ? 'L' : 'M'}${geo.x(z.t).toFixed(1)},${geo.y(z.p).toFixed(1)}`).join('')} className={ind.zigzag[ind.zigzag.length - 1].confirmed ? '' : 'open'} />
              {ind.zigzag.slice(1).map((z, i) => (
                <text key={z.t} className={z.kind} x={geo.x(z.t)} y={geo.y(z.p) + (z.kind === 'hi' ? -6 : 13)} textAnchor="middle">
                  {pctSigned(z.p / ind.zigzag[i].p - 1)}
                </text>
              ))}
            </g>
          )}

          {/* скользящие средние */}
          {(ind?.ma || []).map((m) => <path key={m.key} className={`pc-ma c${m.color}`} d={pathOf(m.values, points, geo.x, geo.y)} />)}

          {/* Фибоначчи */}
          {ind?.fib && (() => {
            const xs = Math.max(PAD.l, Math.min(PAD.l + plotW, geo.x(ind.fib.t1)));
            const xe = Math.max(PAD.l, Math.min(PAD.l + plotW, geo.x(ind.fib.t2)));
            const lv = ind.fib.levels;
            return (
              <g className="pc-fib">
                {lv.slice(1).map((l, i) => {
                  const ya = geo.y(lv[i].price), yb = geo.y(l.price);
                  return <rect key={`b${l.ratio}`} className={`fb${i % 2}`} x={xs} width={PAD.l + plotW - xs} y={Math.min(ya, yb)} height={Math.abs(yb - ya)} />;
                })}
                <line className="trend" x1={xs} y1={geo.y(ind.fib.p1)} x2={xe} y2={geo.y(ind.fib.p2)} />
                {lv.map((l) => (
                  <g key={l.ratio}>
                    <line className={l.ratio === 0.618 || l.ratio === 0.5 ? 'key' : undefined} x1={xs} x2={PAD.l + plotW} y1={geo.y(l.price)} y2={geo.y(l.price)} />
                    <text x={xs + 4} y={geo.y(l.price) - 3}>{fibPct(l.ratio)} · {axisNum(l.price)}</text>
                  </g>
                ))}
              </g>
            );
          })()}

          {/* поддержка и сопротивление из анализа */}
          {autoLevels && [...autoLevels.support.map((l) => ['s', l]), ...autoLevels.resistance.map((l) => ['r', l])]
            .filter(([, l]) => !edge(l.price))
            .map(([k, l]) => (
              <g key={`${k}${l.price}`} className={`pc-auto ${k === 's' ? 'sup' : 'res'}`}>
                <line x1={PAD.l} x2={PAD.l + plotW} y1={geo.y(l.price)} y2={geo.y(l.price)} />
                <text x={PAD.l + 4} y={geo.y(l.price) - 4}>{k === 's' ? 'поддержка' : 'сопротивление'} {axisNum(l.price)}</text>
              </g>
            ))}

          {/* отметки сделок: вход, стопы, стоп-аут (не перетаскиваются) */}
          {marks.map((m) => {
            const pr = mdrag?.key === m.key ? mdrag.price : m.price;
            const e = edge(pr);
            if (m.pill) {
              if (e) return null;
              const yy = geo.y(pr);
              return (
                <g key={m.key} className={`pc-mark ${m.kind}${mdrag?.key === m.key ? ' on' : ''}`}>
                  <line x1={PAD.l} x2={PAD.l + plotW} y1={yy} y2={yy} />
                  <rect x={axisX - 2} y={yy - 9} width={PAD.r - 4} height={18} rx={3} className="pc-mark-tag" />
                  <text x={axisX + 2} y={yy + 4} className="pc-mark-tagt">{priceTag(pr)}</text>
                  {m.drag && !freeDraw && (
                    <line className="pc-hit" x1={PAD.l} x2={PAD.l + plotW} y1={yy} y2={yy} onPointerDown={(ev) => startMarkDrag(ev, m)}>
                      <title>Перетащите, чтобы сдвинуть</title>
                    </line>
                  )}
                </g>
              );
            }
            if (e) {
              return (
                <text key={m.key} className={`pc-off pc-mark-off ${m.kind}`} x={PAD.l + 4} y={e === 'top' ? PAD.t + 10 : PAD.t + MAIN_H - 4}>
                  {e === 'top' ? '↑' : '↓'} {m.label} {axisNum(m.price)}
                </text>
              );
            }
            const yy = geo.y(m.price);
            return (
              <g key={m.key} className={`pc-mark ${m.kind}`}>
                <line x1={PAD.l} x2={PAD.l + plotW} y1={yy} y2={yy} />
                <text x={PAD.l + 4} y={yy - 4}>{m.label} {axisNum(m.price)}</text>
              </g>
            );
          })}

          {/* максимум и минимум периода */}
          {ind?.extremes && (
            <g className="pc-ext">
              {[['hi', ind.extremes.hi, -8], ['lo', ind.extremes.lo, 15]].map(([k, e, dy]) => {
                const cx = geo.x(e.t), cy = geo.y(e.p);
                const anchor = cx < PAD.l + 60 ? 'start' : cx > PAD.l + plotW - 60 ? 'end' : 'middle';
                return (
                  <g key={k} className={k}>
                    <circle cx={cx} cy={cy} r={3.5} />
                    <text x={cx} y={cy + dy} textAnchor={anchor}>{k === 'hi' ? 'макс' : 'мин'} {axisNum(e.p)}</text>
                  </g>
                );
              })}
            </g>
          )}

          {/* последняя цена */}
          <line className={`pc-last ${tone}`} x1={PAD.l} x2={PAD.l + plotW} y1={geo.y(lastP[1])} y2={geo.y(lastP[1])} />
          <g className={`pc-tag ${tone}`}>
            <rect x={axisX - 2} y={geo.y(lastP[1]) - 9} width={PAD.r - 4} height={18} rx={3} />
            <text x={axisX + 2} y={geo.y(lastP[1]) + 4}>{priceTag(lastP[1])}</text>
          </g>

          {/* уровни пользователя */}
          {shown.map((l) => {
            const e = edge(l.price);
            if (e) {
              const yy = e === 'top' ? PAD.t + 10 : PAD.t + MAIN_H - 4;
              return (
                <text key={l.id} className="pc-off" x={PAD.l + plotW - 4} y={yy} textAnchor="end">
                  {e === 'top' ? '↑' : '↓'} уровень {axisNum(l.price)}
                </text>
              );
            }
            const yy = geo.y(l.price);
            return (
              <g key={l.id} className={`pc-level ${drag?.id === l.id ? 'on' : ''}`}>
                <line x1={PAD.l} x2={PAD.l + plotW} y1={yy} y2={yy} />
                {!freeDraw && (
                  <line className="pc-hit" x1={PAD.l} x2={PAD.l + plotW} y1={yy} y2={yy} onPointerDown={(ev) => startDrag(ev, l)}>
                    <title>Перетащите, чтобы сдвинуть уровень</title>
                  </line>
                )}
                <rect x={axisX - 2} y={yy - 9} width={PAD.r - 4} height={18} rx={3} />
                <text x={axisX + 2} y={yy + 4}>{axisNum(l.price)}</text>
              </g>
            );
          })}

          {/* ---------- панели индикаторов ---------- */}
          {panes.map(({ k, top, h }) => {
            if (k === 'rsi') {
              const r = ind.rsi;
              const yr = (v) => top + ((100 - v) / 100) * h;
              const v = r.values[idx];
              return (
                <g key={k} className="pc-pane pc-rsi">
                  <rect className="pane-bg" x={PAD.l} y={top} width={plotW} height={h} />
                  <rect className="zone" x={PAD.l} y={yr(r.upper)} width={plotW} height={yr(r.lower) - yr(r.upper)} />
                  {[r.upper, r.lower].map((lv) => (
                    <g key={lv}>
                      <line className="bound" x1={PAD.l} x2={PAD.l + plotW} y1={yr(lv)} y2={yr(lv)} />
                      <text className="pc-axis" x={axisX} y={yr(lv) + 4}>{lv}</text>
                    </g>
                  ))}
                  <path className="ind" d={pathOf(r.values, points, geo.x, yr)} />
                  <text className="pane-label" x={PAD.l + 6} y={top + 13}>
                    {r.label}{r.empty ? ': мало точек на этом периоде' : isNum(v) ? ` ${v.toFixed(1).replace('.', ',')} · ${rsiZone(v, r.upper, r.lower)}` : ''}
                  </text>
                </g>
              );
            }
            const m = ind.macd;
            let mx = 0;
            for (const arr of [m.line, m.signal, m.hist]) for (const v of arr) if (isNum(v) && Math.abs(v) > mx) mx = Math.abs(v);
            mx = mx || 1;
            const ym = (v) => top + h / 2 - (v / mx) * (h / 2 - 4);
            const bw = Math.max(1, (plotW / points.length) * 0.7);
            let pos = '', neg = '';
            m.hist.forEach((v, i) => {
              if (!isNum(v)) return;
              const seg = `M${geo.x(points[i][0]).toFixed(1)},${ym(0).toFixed(1)}V${ym(v).toFixed(1)}`;
              if (v >= 0) pos += seg; else neg += seg;
            });
            const lv = m.line[idx], sv = m.signal[idx];
            return (
              <g key={k} className="pc-pane pc-macd">
                <rect className="pane-bg" x={PAD.l} y={top} width={plotW} height={h} />
                <line className="bound" x1={PAD.l} x2={PAD.l + plotW} y1={ym(0)} y2={ym(0)} />
                <text className="pc-axis" x={axisX} y={ym(0) + 4}>0</text>
                <path className="hist up" d={pos} style={{ strokeWidth: bw }} />
                <path className="hist down" d={neg} style={{ strokeWidth: bw }} />
                <path className="ind" d={pathOf(m.line, points, geo.x, ym)} />
                <path className="sig" d={pathOf(m.signal, points, geo.x, ym)} />
                <text className="pane-label" x={PAD.l + 6} y={top + 13}>
                  {m.label}{m.empty ? ': мало точек на этом периоде' : isNum(lv) && isNum(sv) ? ` ${axisNum(lv)} / ${axisNum(sv)} · ${lv >= sv ? 'выше сигнальной' : 'ниже сигнальной'}` : ''}
                </text>
              </g>
            );
          })}

          {/* предпросмотр нового уровня */}
          {mode === 'level' && hover && !drag && hover.y <= PAD.t + MAIN_H && (
            <g className="pc-preview">
              <line x1={PAD.l} x2={PAD.l + plotW} y1={hover.y} y2={hover.y} />
              <text x={PAD.l + plotW - 4} y={hover.y - 5} textAnchor="end">+ уровень {axisNum(geo.price(hover.y))}</text>
            </g>
          )}

          {/* Фибоначчи: первая точка поставлена, тянем ко второй */}
          {mode === 'fib' && fibStart && (
            <g className="pc-preview">
              <circle cx={geo.x(fibStart.t)} cy={geo.y(fibStart.p)} r={4} />
              {hover && hover.y <= PAD.t + MAIN_H && <line x1={geo.x(fibStart.t)} y1={geo.y(fibStart.p)} x2={hover.x} y2={hover.y} />}
            </g>
          )}

          {/* линейка */}
          {rulerBox && (
            <g className={`pc-ruler ${rulerBox.up ? 'up' : 'down'}`}>
              <rect x={rulerBox.x} y={rulerBox.y} width={rulerBox.w} height={rulerBox.h} />
              <line x1={rulerBox.x1} y1={rulerBox.y1} x2={rulerBox.x2} y2={rulerBox.y2} />
              <text
                x={Math.min(Math.max(rulerBox.x2, PAD.l + 120), PAD.l + plotW - 120)}
                y={rulerBox.y2 + (rulerBox.up ? -8 : 16)}
                textAnchor="middle"
              >
                {rulerBox.text}
              </text>
            </g>
          )}

          {/* перекрестие: вертикаль через все панели, горизонталь — по цене */}
          {showCross && (
            <g className="pc-cross">
              <line x1={tip.cx} x2={tip.cx} y1={PAD.t} y2={bottom} />
              {hover.y <= PAD.t + MAIN_H && <line x1={PAD.l} x2={PAD.l + plotW} y1={tip.cy} y2={tip.cy} />}
              <circle className={tone} cx={tip.cx} cy={tip.cy} r={4} />
              {hover.y <= PAD.t + MAIN_H && (
                <g className="pc-cross-tag">
                  <rect x={axisX - 2} y={hover.y - 9} width={PAD.r - 4} height={18} rx={3} />
                  <text x={axisX + 2} y={hover.y + 4}>{priceTag(geo.price(hover.y))}</text>
                </g>
              )}
            </g>
          )}
        </svg>

        {marks.some((m) => m.pill) && (
          <div className="pc-overlay">
            {marks.filter((m) => m.pill).map((m) => {
              const dragging = mdrag?.key === m.key;
              const pr = dragging ? mdrag.price : m.price;
              const e = edge(pr);
              const top = e === 'top' ? PAD.t + 11 : e === 'bottom' ? PAD.t + MAIN_H - 11 : geo.y(pr);
              const text = dragging && m.textAt ? m.textAt(pr) : m.pill.text;
              return (
                <div
                  key={m.key}
                  className={`pc-pill ${m.kind}${m.drag ? ' grab' : ''}${dragging ? ' on' : ''}${e ? ' edge' : ''}`}
                  style={{ top, left: PAD.l + 6 }}
                  onPointerDown={m.drag && !freeDraw ? (ev) => startMarkDrag(ev, m) : undefined}
                  title={m.drag ? 'Перетащите, чтобы сдвинуть' : undefined}
                  data-mark={m.key}
                >
                  <span className={`pc-pill-t ${m.pill.tone || ''}`}>{e ? (e === 'top' ? '↑ ' : '↓ ') : ''}{text}{dragging && mdrag.saving ? ' …' : ''}</span>
                  {(m.actions || []).map((a) => {
                    const asking = confirm === `${m.key}:${a.id}`;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        className={`pc-pill-b ${a.id}${asking ? ' ask' : ''}`}
                        aria-label={asking ? `${a.title}: подтвердить` : a.title}
                        title={a.title}
                        onPointerDown={(ev) => ev.stopPropagation()}
                        onClick={(ev) => { ev.stopPropagation(); markAction(m, a); }}
                      >
                        {asking ? a.confirm : a.label}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}

        {showCross && (
          <div className="pc-tip" style={{ left: Math.min(Math.max(tip.cx - 80, 4), width - PAD.r - 164) }}>
            <b>{fmt(tip.p)}</b> <span className={tip.ch >= 0 ? 'up' : 'down'}>{pctSigned(tip.ch)}</span>
            {ohlc && ohlc[hi] && (
              <span className="pc-tip-t">О {axisNum(ohlc[hi].o)} · М {axisNum(ohlc[hi].h)} · Н {axisNum(ohlc[hi].l)} · З {axisNum(ohlc[hi].c)}</span>
            )}
            <span className="pc-tip-t">{fullTime(tip.t, days)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
