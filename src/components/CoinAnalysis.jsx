// CoinAnalysis — блок «Движение за 7 дней» под графиком: короткие цифры и разбор простыми словами.
const pctText = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`;
const TONE_LABEL = { up: 'Рост за неделю', down: 'Снижение за неделю', flat: 'Без изменений за неделю' };

export default function CoinAnalysis({ analysis, status, error, onRetry }) {
  if (!analysis) {
    if (status === 'loading') return <section className="coin-section"><h2>Движение за 7 дней</h2><div className="sk sk-line" /><div className="sk sk-line short" /></section>;
    if (status === 'error') {
      return (
        <section className="coin-section">
          <h2>Движение за 7 дней</h2>
          <p className="status err">Не удалось загрузить цены за неделю ({error}). <button className="link" onClick={onRetry}>Повторить</button></p>
        </section>
      );
    }
    return null;
  }
  const f = analysis.facts;
  return (
    <section className={`coin-section analysis tone-${analysis.tone}`} aria-label="Движение цены за 7 дней">
      <h2>Движение за 7 дней</h2>
      <div className="an-stats">
        <div><span>{TONE_LABEL[analysis.tone]}</span><b className={f.change >= 0 ? 'up' : 'down'}>{pctText(f.change)}</b></div>
        <div><span>За сутки</span><b className={f.change24 >= 0 ? 'up' : 'down'}>{pctText(f.change24)}</b></div>
        <div><span>Колебания</span><b>{f.volLabel}</b></div>
        <div><span>Макс. просадка</span><b>{(f.drawdown * 100).toFixed(1)}%</b></div>
        {f.volumeRatio != null && <div><span>Объём к среднему</span><b>{pctText(f.volumeRatio - 1)}</b></div>}
      </div>
      <p className="an-trend">Характер движения: <b>{analysis.trend.label}</b></p>
      {analysis.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
      <p className="cats-note">Разбор строится автоматически по почасовым ценам за 7 дней. Он описывает, что уже произошло, и не предсказывает, куда цена пойдёт дальше.</p>
    </section>
  );
}
