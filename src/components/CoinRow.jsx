// CoinRow — одна строка таблицы монет.
import { memo } from 'react';
import { money, big, pct } from '../lib/format.js';
import Sparkline from './Sparkline.jsx';

function CoinRow({ coin, cur, isFav, onToggleFav }) {
  const ch = coin.price_change_percentage_24h_in_currency;
  const s = coin.sparkline_in_7d && coin.sparkline_in_7d.price;
  const sUp = s && s[s.length - 1] >= s[0];

  return (
    <tr>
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
          <span>{coin.name}<span className="sym">{coin.symbol.toUpperCase()}</span></span>
        </div>
      </td>
      <td>{money(coin.current_price, cur)}</td>
      <td className={ch >= 0 ? 'up' : 'down'}>{pct(ch)}</td>
      <td className="hide-s">{big(coin.market_cap, cur)}</td>
      <td className={`hide-s ${sUp ? 'up' : 'down'}`}><Sparkline points={s} /></td>
    </tr>
  );
}

export default memo(CoinRow);
