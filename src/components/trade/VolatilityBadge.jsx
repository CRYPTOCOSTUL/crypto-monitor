// VolatilityBadge — плашка над терминалом: насколько резко сейчас ходит цена и стоит ли торговать.
export default function VolatilityBadge({ vol, sym }) {
  if (!vol) return null;
  const f = (v) => v.toFixed(2).replace('.', ',');
  return (
    <section className={`vol-badge vol-${vol.level}`} aria-label="Волатильность" role="status">
      <div className="vol-head">
        <span className="vol-dot" aria-hidden="true" />
        <b>Волатильность {sym}: {vol.label.toLowerCase()}</b>
        <span className="vol-verdict">{vol.verdict}</span>
      </div>
      <p>{vol.text}</p>
      <p className="mute small">
        Последние часы: в среднем {f(vol.hourPct)}% за час (обычно {f(vol.basePct)}%) · размах за сутки {f(vol.range24)}% ·
        разумное плечо сейчас — до {vol.maxLev}×. Оценка по колебаниям цены за неделю, не прогноз и не совет.
      </p>
    </section>
  );
}
