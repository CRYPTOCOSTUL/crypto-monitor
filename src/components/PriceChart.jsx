// PriceChart — график цены монеты (SVG, без библиотек).
// Наведение — перекрестие и подсказка с ценой и временем. Уровни пользователя — сплошные линии:
// в режиме «добавить» клик ставит уровень, готовый уровень можно перетащить мышью или пальцем.
// Автоуровни (поддержка и сопротивление из анализа) — пунктир.
import { useEffect, useMemo, useRef, useState } from 'react';

const H = 320;
const PAD = { l: 8, r: 78, t: 14, b: 26 };
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

// Подписи шкалы: без валюты и с разумной точностью
export function axisNum(v) {
  if (!Number.isFinite(v)) return '';
  const a = Math.abs(v);
  const opts = a >= 1000 ? { maximumFractionDigits: 0 } : a >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 };
  return v.toLocaleString('ru-RU', opts);
}

// «Круглые» деления шкалы: шаг 1, 2 или 5 × 10ⁿ
export function niceTicks(lo, hi, count = 5) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

function timeLabel(t, days) {
  const d = new Date(t);
  if (days <= 1) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (days <= 90) return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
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

export default function PriceChart({ points, days, fmt, levels = [], autoLevels = null, addMode = false, onAdd, onMove }) {
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState(null);   // { x, y } в координатах SVG
  const [drag, setDrag] = useState(null);     // { id, price }
  const movedRef = useRef(false);
  const suppressClick = useRef(false); // клик по уровню — это начало перетаскивания, а не новый уровень

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const update = () => setWidth(Math.max(280, Math.round(el.clientWidth)));
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const plotW = width - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;

  const geo = useMemo(() => {
    const t0 = points[0][0], t1 = points[points.length - 1][0];
    let lo = Infinity, hi = -Infinity;
    for (const [, p] of points) { if (p < lo) lo = p; if (p > hi) hi = p; }
    const span0 = hi - lo || hi * 0.01 || 1;
    // Уровни пользователя рядом с графиком расширяют шкалу, далёкие показываем стрелкой у края
    for (const l of levels) if (l.price >= lo - span0 * 0.6 && l.price <= hi + span0 * 0.6) { lo = Math.min(lo, l.price); hi = Math.max(hi, l.price); }
    const span = hi - lo || hi * 0.01 || 1;
    const yLo = Math.max(0, lo - span * 0.06), yHi = hi + span * 0.06;
    const x = (t) => PAD.l + ((t - t0) / (t1 - t0 || 1)) * plotW;
    const y = (p) => PAD.t + ((yHi - p) / (yHi - yLo)) * plotH;
    const price = (py) => yHi - ((py - PAD.t) / plotH) * (yHi - yLo);
    const tAt = (px) => t0 + ((px - PAD.l) / plotW) * (t1 - t0);
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
    const area = `${line}L${x(t1).toFixed(1)},${PAD.t + plotH}L${x(t0).toFixed(1)},${PAD.t + plotH}Z`;
    const xTicks = Array.from({ length: 5 }, (_, i) => t0 + ((t1 - t0) * (i + 0.5)) / 5);
    return { t0, t1, yLo, yHi, x, y, price, tAt, line, area, yTicks: niceTicks(yLo, yHi, 5), xTicks };
  }, [points, levels, plotW, plotH]);

  const first = points[0][1];
  const lastP = points[points.length - 1];
  const tone = lastP[1] >= first ? 'up' : 'down';
  const inPlot = (py) => py >= PAD.t && py <= PAD.t + plotH;

  function local(e) {
    const r = svgRef.current.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * width, y: ((e.clientY - r.top) / r.height) * H };
  }

  function onPointerMove(e) {
    const p = local(e);
    if (drag) {
      movedRef.current = true;
      const py = Math.min(PAD.t + plotH, Math.max(PAD.t, p.y));
      setDrag({ ...drag, price: geo.price(py) });
      return;
    }
    if (p.x < PAD.l || p.x > PAD.l + plotW || !inPlot(p.y)) { setHover(null); return; }
    setHover(p);
  }

  function startDrag(e, level) {
    if (!onMove) return;
    e.stopPropagation();
    movedRef.current = false;
    suppressClick.current = true;
    svgRef.current.setPointerCapture?.(e.pointerId);
    setDrag({ id: level.id, price: level.price });
  }

  function onPointerUp() {
    if (!drag) return;
    if (movedRef.current) onMove(drag.id, drag.price);
    setDrag(null);
  }

  function onClick(e) {
    if (suppressClick.current) { suppressClick.current = false; return; }
    if (!addMode || !onAdd) return;
    const p = local(e);
    if (p.x >= PAD.l && p.x <= PAD.l + plotW && inPlot(p.y)) onAdd(geo.price(p.y));
  }

  // Подсказка при наведении
  let tip = null;
  if (hover && !drag) {
    const i = nearestIndex(points, geo.tAt(hover.x));
    const [t, p] = points[i];
    tip = { cx: geo.x(t), cy: geo.y(p), t, p, ch: p / first - 1 };
  }

  const shown = levels.map((l) => (drag && drag.id === l.id ? { ...l, price: drag.price } : l));
  const edge = (p) => (p > geo.yHi ? 'top' : p < geo.yLo ? 'bottom' : null);
  const axisX = PAD.l + plotW + 4;

  const label = `График цены за период: от ${fmt(first)} до ${fmt(lastP[1])}`;

  return (
    <div ref={wrapRef} className={`pc ${addMode ? 'pc-add' : ''} ${drag ? 'pc-drag' : ''}`}>
      <svg
        ref={svgRef}
        width={width}
        height={H}
        viewBox={`0 0 ${width} ${H}`}
        role="img"
        aria-label={label}
        onPointerMove={onPointerMove}
        onPointerLeave={() => !drag && setHover(null)}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        onClick={onClick}
      >
        <defs>
          <linearGradient id="pc-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: `var(--${tone})`, stopOpacity: 0.22 }} />
            <stop offset="100%" style={{ stopColor: `var(--${tone})`, stopOpacity: 0 }} />
          </linearGradient>
        </defs>

        {/* сетка и шкала цены */}
        {geo.yTicks.map((v) => (
          <g key={v}>
            <line className="pc-grid" x1={PAD.l} x2={PAD.l + plotW} y1={geo.y(v)} y2={geo.y(v)} />
            <text className="pc-axis" x={axisX} y={geo.y(v) + 4}>{axisNum(v)}</text>
          </g>
        ))}
        {geo.xTicks.map((t) => (
          <text key={t} className="pc-axis" x={geo.x(t)} y={H - 8} textAnchor="middle">{timeLabel(t, days)}</text>
        ))}

        <path d={geo.area} fill="url(#pc-fill)" />
        <path d={geo.line} className={`pc-line ${tone}`} />

        {/* поддержка и сопротивление из анализа */}
        {autoLevels && [...autoLevels.support.map((l) => ['s', l]), ...autoLevels.resistance.map((l) => ['r', l])]
          .filter(([, l]) => !edge(l.price))
          .map(([k, l]) => (
            <g key={`${k}${l.price}`} className={`pc-auto ${k === 's' ? 'sup' : 'res'}`}>
              <line x1={PAD.l} x2={PAD.l + plotW} y1={geo.y(l.price)} y2={geo.y(l.price)} />
              <text x={PAD.l + 4} y={geo.y(l.price) - 4}>{k === 's' ? 'поддержка' : 'сопротивление'} {axisNum(l.price)}</text>
            </g>
          ))}

        {/* последняя цена */}
        <line className={`pc-last ${tone}`} x1={PAD.l} x2={PAD.l + plotW} y1={geo.y(lastP[1])} y2={geo.y(lastP[1])} />
        <g className={`pc-tag ${tone}`}>
          <rect x={axisX - 2} y={geo.y(lastP[1]) - 9} width={PAD.r - 4} height={18} rx={3} />
          <text x={axisX + 2} y={geo.y(lastP[1]) + 4}>{axisNum(lastP[1])}</text>
        </g>

        {/* уровни пользователя */}
        {shown.map((l) => {
          const e = edge(l.price);
          if (e) {
            const yy = e === 'top' ? PAD.t + 10 : PAD.t + plotH - 4;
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
              <line className="pc-hit" x1={PAD.l} x2={PAD.l + plotW} y1={yy} y2={yy} onPointerDown={(ev) => startDrag(ev, l)}>
                <title>Перетащите, чтобы сдвинуть уровень</title>
              </line>
              <rect x={axisX - 2} y={yy - 9} width={PAD.r - 4} height={18} rx={3} />
              <text x={axisX + 2} y={yy + 4}>{axisNum(l.price)}</text>
            </g>
          );
        })}

        {/* предпросмотр нового уровня */}
        {addMode && hover && !drag && (
          <g className="pc-preview">
            <line x1={PAD.l} x2={PAD.l + plotW} y1={hover.y} y2={hover.y} />
            <text x={PAD.l + plotW - 4} y={hover.y - 5} textAnchor="end">+ уровень {axisNum(geo.price(hover.y))}</text>
          </g>
        )}

        {/* перекрестие */}
        {tip && !addMode && (
          <g className="pc-cross">
            <line x1={tip.cx} x2={tip.cx} y1={PAD.t} y2={PAD.t + plotH} />
            <line x1={PAD.l} x2={PAD.l + plotW} y1={tip.cy} y2={tip.cy} />
            <circle className={tone} cx={tip.cx} cy={tip.cy} r={4} />
          </g>
        )}
      </svg>

      {tip && !addMode && (
        <div className="pc-tip" style={{ left: Math.min(Math.max(tip.cx - 80, 4), width - PAD.r - 164) }}>
          <b>{fmt(tip.p)}</b> <span className={tip.ch >= 0 ? 'up' : 'down'}>{tip.ch >= 0 ? '+' : '−'}{Math.abs(tip.ch * 100).toFixed(2)}%</span>
          <span className="pc-tip-t">{fullTime(tip.t, days)}</span>
        </div>
      )}
    </div>
  );
}
