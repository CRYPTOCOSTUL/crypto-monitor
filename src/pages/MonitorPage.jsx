// MonitorPage — таблица монет: поиск, валюта, сортировка, избранное.
import { useMemo, useState } from 'react';
import { useMarkets } from '../hooks/useMarkets.js';
import { loadCur, saveCur, loadFavs, saveFavs } from '../lib/storage.js';
import CoinRow from '../components/CoinRow.jsx';
import { useCoinRisk } from '../hooks/useCoinRisk.js';

const COLUMNS = [
  { key: 'market_cap_rank', label: 'Монета', defaultDir: 1 },
  { key: 'current_price', label: 'Цена', defaultDir: -1 },
  { key: 'price_change_percentage_24h_in_currency', label: '24 ч', defaultDir: -1 },
  { key: 'market_cap', label: 'Капитализация', defaultDir: -1, hideSmall: true },
];

export default function MonitorPage() {
  const [cur, setCur] = useState(loadCur);
  const [q, setQ] = useState('');
  const [onlyFav, setOnlyFav] = useState(false);
  const [sort, setSort] = useState('market_cap_rank');
  const [dir, setDir] = useState(1);
  const [favs, setFavs] = useState(loadFavs);

  const { list, src, updatedAt, error, loading } = useMarkets(cur);
  const risk = useCoinRisk(list);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = list.filter((c) => {
      if (onlyFav && !favs.includes(c.id)) return false;
      return !needle || c.name.toLowerCase().includes(needle) || c.symbol.toLowerCase().includes(needle);
    });
    return filtered.sort((a, b) => {
      const x = a[sort], y = b[sort];
      if (x == null) return 1;
      if (y == null) return -1;
      return (x - y) * dir;
    });
  }, [list, q, onlyFav, favs, sort, dir]);

  function changeCur(value) {
    setCur(value);
    saveCur(value);
  }

  function toggleFav(id) {
    setFavs((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      saveFavs(next);
      return next;
    });
  }

  function sortBy(col) {
    if (sort === col.key) setDir((d) => -d);
    else { setSort(col.key); setDir(col.defaultDir); }
  }

  let statusText = 'Загрузка…';
  if (error) statusText = `Не удалось загрузить данные ни из одного источника (${error}). Повтор через минуту.`;
  else if (updatedAt) {
    const time = updatedAt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    statusText = `Источник: ${src} · обновлено в ${time} · автообновление раз в минуту`;
  }

  return (
    <>
      <header>
        <h1>Крипто-монитор</h1>
        <input
          type="search"
          placeholder="Найти монету"
          aria-label="Найти монету"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select aria-label="Валюта" value={cur} onChange={(e) => changeCur(e.target.value)}>
          <option value="usd">USD</option>
          <option value="brl">BRL</option>
          <option value="eur">EUR</option>
        </select>
        <span className="tabs">
          <button className={!onlyFav ? 'on' : ''} onClick={() => setOnlyFav(false)}>Все</button>{' '}
          <button className={onlyFav ? 'on' : ''} onClick={() => setOnlyFav(true)}>Избранное</button>
        </span>
      </header>

      <p className={`status${error ? ' err' : ''}`} role="status">{statusText}</p>

      <div className="wrap">
        <table>
          <thead>
            <tr>
              <th></th>
              {COLUMNS.slice(0, 3).map((col) => (
                <th key={col.key} className={col.hideSmall ? 'hide-s' : undefined} onClick={() => sortBy(col)}>
                  {col.label}
                </th>
              ))}
              <th title="Светофор риска: только для токенов-контрактов">Риск</th>
              {COLUMNS.slice(3).map((col) => (
                <th key={col.key} className={col.hideSmall ? 'hide-s' : undefined} onClick={() => sortBy(col)}>{col.label}</th>
              ))}
              <th className="hide-s">7 дней</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((coin) => (
              <CoinRow key={coin.id} coin={coin} cur={cur} isFav={favs.includes(coin.id)} onToggleFav={toggleFav} risk={risk[coin.symbol.toUpperCase()]} />
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', color: 'var(--mute)', padding: 28 }}>
                  {onlyFav ? 'Нажмите ★ рядом с монетой, чтобы добавить её в избранное.' : 'Ничего не найдено.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
