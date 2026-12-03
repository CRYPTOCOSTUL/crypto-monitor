// Sparkline — мини-график цены за 7 дней. Принимает массив чисел.
export default function Sparkline({ points }) {
  if (!points || points.length < 2) return null;
  const w = 96, h = 28;
  const min = Math.min(...points), max = Math.max(...points), r = max - min || 1;
  const pts = points
    .map((v, i) => `${((i / (points.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / r) * (h - 4)).toFixed(1)}`)
    .join(' ');
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline fill="none" stroke="currentColor" strokeWidth="1.5" points={pts} />
    </svg>
  );
}
