// CoinInfoButton — «Информация о монете» на странице проверки: ищет монету по адресу контракта
// (CoinGecko, затем CoinPaprika) и открывает её страницу с графиком и описанием.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { findCoinByContract } from '../lib/coinApi.js';

export default function CoinInfoButton({ chain, address }) {
  const navigate = useNavigate();
  const [state, setState] = useState({ status: 'idle' });

  async function open() {
    setState({ status: 'loading' });
    try {
      const coin = await findCoinByContract(chain, address);
      if (!coin) { setState({ status: 'notfound' }); return; }
      navigate(`/coin/${encodeURIComponent(coin.id)}?s=${encodeURIComponent(coin.symbol)}`);
    } catch {
      setState({ status: 'error' });
    }
  }

  return (
    <>
      <button onClick={open} disabled={state.status === 'loading' || state.status === 'notfound'}>
        {state.status === 'loading' ? 'Ищем монету…' : 'ℹ️ Информация о монете'}
      </button>
      {state.status === 'notfound' && (
        <p className="alert-note" role="status">Этого токена нет в CoinGecko и CoinPaprika: графика и описания по нему нет. Так бывает у новых и мелких токенов.</p>
      )}
      {state.status === 'error' && (
        <p className="alert-note" role="alert">Источники сейчас не отвечают. Попробуйте ещё раз через минуту.</p>
      )}
    </>
  );
}
