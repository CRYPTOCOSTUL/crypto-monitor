// CoinRow — одна строка таблицы монет.
import { memo } from 'react';
import { money, big, pct } from '../lib/format.js';
import Sparkline from './Sparkline.jsx';
import { Link, useNavigate } from 'react-router-dom';
import { contractFor } from '../lib/coinRisk.js';
import { nativeFor } from '../lib/nativeCoins.js';
import { LEVELS } from '../lib/checkFormat.js';

function RiskCell({ coin, risk }) {
  const c = contractFor(coin.symbol);
  if (!c) {
    const title = nativeFor(coin.id) || !coin.id
      ? 'Основная монета сети: у неё нет контракта, проверять нечего. Обёрнутые версии можно проверить на странице монеты'
      : 'Светофор — только у крупных токенов-контрактов из нашего списка. Откройте монету: там видно, есть ли у неё токены для проверки';
    return <span className="risk-na" title={title}>—</span>;
  }
  if (!risk) return <span className="risk-na" title="Проверяем…">…</span>;
  const info = LEVELS[risk.l] || LEVELS.unknown;
  return <Link to={`/check/${c.chain}/${c.address}`} title={`${info.label}, оценка ${risk.s} из 100`} aria-label={`Риск: ${info.label}`}>{info.emoji}</Link>;
}

export const coinPath = (coin) => `/coin/${encodeURIComponent(coin.id)}?s=${encodeURIComponent(String(coin.symbol).toUpperCase())}`;

function CoinRow({ coin, cur, isFav, onToggleFav, risk }) {
  const ch = coin.price_change_percentage_24h_in_currency;
  const s = coin.sparkline_in_7d && coin.sparkline_in_7d.price;
  const sUp = s && s[s.length - 1] >= s[0];
  const navigate = useNavigate();
  const to = coinPath(coin);
  const state = { coin, cur };
  // Клик по строке открывает страницу монеты (кроме звезды и светофора — у них свои действия)
  const openRow = (e) => { if (!e.target.closest('a,button')) navigate(to, { state }); };

  return (
    <tr className="coin-row" onClick={openRow}>
      <td>
        <button
          className={`star${isFav ? ' on' : ''}`}
          onClick={() => onToggleFav(coin.id)}
          aria-label={`Избранное: ${coin.name}`}
          aria-pressed={isFav}
        >★</button>
      </td>
      <td>
        <div className="coin">
          {coin.image
            ? <img src={coin.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
            : <span style={{ width: 24, height: 24 }} />}
          <Link to={to} state={state} className="coin-link">{coin.name}<span className="sym">{coin.symbol.toUpperCase()}</span></Link>
        </div>
      </td>
      <td>{money(coin.current_price, cur)}</td>
      <td className={ch >= 0 ? 'up' : 'down'}>{pct(ch)}</td>
      <td className="risk-cell"><RiskCell coin={coin} risk={risk} /></td>
      <td className="hide-s">{big(coin.market_cap, cur)}</td>
      <td className={`hide-s ${sUp ? 'up' : 'down'}`}><Sparkline points={s} /></td>
    </tr>
  );
}

export default memo(CoinRow);
