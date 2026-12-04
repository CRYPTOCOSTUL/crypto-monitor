// CoinPage — страница монеты: цена, график с уровнями, разбор движения за 7 дней, данные и описание.
// Адрес: #/coin/<id>?s=<символ>. id — из таблицы курсов (CoinGecko, CoinPaprika или Binance), символ нужен
// для запасных источников.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { RANGES, fetchCoinDetails, fetchPriceSeries } from '../lib/coinApi.js';
import { analyze7d } from '../lib/coinAnalysis.js';
import { MAX_LEVELS, loadLevels, newLevel, parsePrice, roundPrice, saveLevels } from '../lib/priceLevels.js';
import { activeCount, loadFib, loadTools, saveFib, saveTools } from '../lib/chartTools.js';
import { computeIndicators } from '../lib/indicators.js';
import { big, money, pct } from '../lib/format.js';
import { loadCur, loadFavs, saveCur, saveFavs } from '../lib/storage.js';
import { chainLabel } from '../lib/chains.js';
import { nativeFor } from '../lib/nativeCoins.js';
import { instrumentFor } from '../lib/demoTrading.js';
import { shortAddr } from '../lib/checkFormat.js';
import { useLoad } from '../hooks/useLoad.js';
import PriceChart from '../components/PriceChart.jsx';
import ChartTools from '../components/ChartTools.jsx';
import CoinAnalysis from '../components/CoinAnalysis.jsx';
import TokenCheckResult from '../components/TokenCheckResult.jsx';
import WhatIfCalc from '../components/WhatIfCalc.jsx';
import { useCheckLists } from '../hooks/useCheckLists.js';

export default function CoinPage() {
  const { id } = useParams();
  // Открываем монету с начала страницы, даже если пришли из середины другой (например, с проверки)
  useEffect(() => { window.scrollTo?.(0, 0); }, [id]);
  return <CoinView key={id} id={id} />;
}

const dateRu = (s) => {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
};
const amount = (v) => (v == null ? '—' : v.toLocaleString('ru-RU', { notation: 'compact', maximumFractionDigits: 2 }));

function Change({ v }) {
  if (v == null) return <span className="mute">—</span>;
  return <span className={v >= 0 ? 'up' : 'down'}>{pct(v)}</span>;
}

function CoinView({ id }) {
  const [sp] = useSearchParams();
  const location = useLocation();
  const listed = location.state?.coin || null; // строка из таблицы: показываем сразу, пока грузятся подробности
  const symbol = (sp.get('s') || listed?.symbol || '').toUpperCase();

  const [cur, setCur] = useState(loadCur);
  const [days, setDays] = useState(7);
  const [favs, setFavs] = useState(loadFavs);
  const [openCheck, setOpenCheck] = useState(null); // сеть токена, проверка которого раскрыта
  const lists = useCheckLists();
  const [mode, setMode] = useState(null); // режим рисования на графике: level | fib | ruler
  const [toolsOpen, setToolsOpen] = useState(false);
  const [tools, setToolsState] = useState(loadTools);
  const setTools = (next) => { setToolsState(next); saveTools(next); };
  const cancelMode = useCallback(() => setMode(null), []);
  const [levelText, setLevelText] = useState('');
  const [levelErr, setLevelErr] = useState('');

  const details = useLoad(() => fetchCoinDetails(id, symbol, cur), [id, symbol, cur]);
  const week = useLoad(() => fetchPriceSeries(id, symbol, cur, 7), [id, symbol, cur]);
  const other = useLoad(() => (days === 7 ? Promise.resolve(null) : fetchPriceSeries(id, symbol, cur, days)), [id, symbol, cur, days]);
  const series = days === 7 ? week : other;

  // Валюта графика может отличаться: если CoinGecko недоступен, Binance даёт пару к USDT
  const chartCur = series.data?.cur || cur;
  const weekCur = week.data?.cur || cur;
  const fmtChart = useCallback((v) => money(v, chartCur), [chartCur]);
  const fmtWeek = useCallback((v) => money(v, weekCur), [weekCur]);

  const [levels, setLevels] = useState(() => loadLevels(id, chartCur));
  useEffect(() => { setLevels(loadLevels(id, chartCur)); }, [id, chartCur]);
  const updateLevels = (next) => { setLevels(next); saveLevels(id, chartCur, next); };

  const [fibManual, setFibManual] = useState(() => loadFib(id, chartCur));
  useEffect(() => { setFibManual(loadFib(id, chartCur)); }, [id, chartCur]);
  const updateFib = (f) => { setFibManual(f); saveFib(id, chartCur, f); };

  const ind = useMemo(
    () => (series.data ? computeIndicators(series.data.points, tools, fibManual) : null),
    [series.data, tools, fibManual],
  );

  const analysis = useMemo(
    () => (week.data ? analyze7d(week.data.points, { volume: week.data.volume, userLevels: weekCur === chartCur ? levels.map((l) => l.price) : [], fmt: fmtWeek }) : null),
    [week.data, levels, fmtWeek, weekCur, chartCur],
  );

  const d = details.data;
  const m = d?.market;
  const name = d?.name || listed?.name || symbol || id;
  const sym = d?.symbol || symbol;
  const image = d?.image || listed?.image || '';
  const listedSameCur = listed && location.state?.cur === cur; // цена из таблицы годится, только если валюта та же
  const price = m?.price ?? (listedSameCur ? listed.current_price : null);
  const ch24 = m?.change.h24 ?? (listedSameCur ? listed.price_change_percentage_24h_in_currency : null) ?? null;
  const isFav = favs.includes(id);

  function toggleFav() {
    const next = isFav ? favs.filter((x) => x !== id) : [...favs, id];
    setFavs(next);
    saveFavs(next);
  }
  function changeCur(v) { setCur(v); saveCur(v); }

  function addLevel(p) {
    const r = roundPrice(p);
    if (!r) return;
    if (levels.length >= MAX_LEVELS) { setLevelErr(`Можно отметить до ${MAX_LEVELS} уровней.`); return; }
    if (levels.some((l) => Math.abs(l.price / r - 1) < 0.0005)) return;
    setLevelErr('');
    updateLevels([...levels, newLevel(r)].sort((a, b) => b.price - a.price));
  }
  function submitLevel(e) {
    e.preventDefault();
    const p = parsePrice(levelText);
    if (!p) { setLevelErr('Введите цену числом, например 65000 или 0,0012.'); return; }
    addLevel(p);
    setLevelText('');
  }
  const moveLevel = (lid, p) => updateLevels(levels.map((l) => (l.id === lid ? { ...l, price: roundPrice(p) } : l)).sort((a, b) => b.price - a.price));
  const removeLevel = (lid) => updateLevels(levels.filter((l) => l.id !== lid));

  const lastPrice = series.data ? series.data.points[series.data.points.length - 1][1] : null;
  // Токены монеты в сетях, которые умеет проверять воркер (по одному адресу на сеть)
  const contracts = (d?.platforms || []).filter((p, i, all) => p.chain && all.findIndex((x) => x.chain === p.chain) === i);
  // У основной монеты сети (BTC, ETH …) контракта нет — показываем её обёрнутые версии (WBTC, WETH …)
  const native = nativeFor(id);
  const wrapped = !contracts.length && native ? native.wrapped : null;
  const checkable = wrapped || contracts;
  const otherChains = [...new Set((d?.platforms || []).filter((p) => !p.chain).map((p) => p.platform))];

  return (
    <article className="coin-page">
      <p className="back"><Link to="/">← Все монеты</Link></p>

      <header className="coin-head">
        {image ? <img src={image} alt="" width="40" height="40" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /> : null}
        <div className="coin-title">
          <h1>{name} <span className="sym">{sym}</span></h1>
          {(d?.rank || listed?.market_cap_rank) && <span className="badge">#{d?.rank || listed?.market_cap_rank} по капитализации</span>}
        </div>
        <button className={`star${isFav ? ' on' : ''}`} onClick={toggleFav} aria-pressed={isFav} aria-label={`Избранное: ${name}`}>★</button>
        {instrumentFor(sym) && <Link className="button primary trade-btn" to={`/trade/${instrumentFor(sym).sym}`} title="Демо-торговля: деньги ненастоящие">Торговать</Link>}
        <select aria-label="Валюта" value={cur} onChange={(e) => changeCur(e.target.value)}>
          <option value="usd">USD</option>
          <option value="brl">BRL</option>
          <option value="eur">EUR</option>
        </select>
      </header>

      <p className="coin-price">
        <b>{price != null ? money(price, cur) : '…'}</b> <Change v={ch24} /> <span className="mute">за 24 ч</span>
      </p>

      {/* ---------- график ---------- */}
      <section className="chart-card" aria-label="График цены">
        <div className="chart-bar">
          <span className="tabs" role="group" aria-label="Период">
            {RANGES.map((r) => (
              <button key={r.days} className={days === r.days ? 'on' : ''} aria-pressed={days === r.days} onClick={() => setDays(r.days)}>{r.label}</button>
            ))}
          </span>
          {series.status === 'loading' && series.data && <span className="mute small">обновляем…</span>}
          <button
            className={`tools-btn${toolsOpen ? ' primary' : ''}`}
            aria-expanded={toolsOpen}
            aria-controls="chart-tools"
            onClick={() => { setToolsOpen((v) => !v); if (toolsOpen) setMode(null); }}
          >
            📐 Инструменты анализа{activeCount(tools) > 0 && <span className="tools-count">{activeCount(tools)}</span>}
          </button>
        </div>

        {mode && series.data && (
          <p className="mode-bar" role="status">
            {mode === 'level' ? 'Кликните по графику, чтобы поставить уровень.'
              : mode === 'fib' ? 'Фибоначчи: кликните по началу движения, затем по его концу.'
              : 'Линейка: зажмите и протяните по графику.'}
            <button className="link" onClick={cancelMode}>{mode === 'ruler' ? 'Готово' : 'Отмена'}</button>
            <span className="mute small">Esc — выйти</span>
          </p>
        )}

        {series.data ? (
          <PriceChart
            points={series.data.points}
            days={days}
            fmt={fmtChart}
            levels={levels}
            autoLevels={tools.sr.on && days === 7 && analysis ? analysis.levels : null}
            ind={ind}
            mode={mode}
            onAdd={(p) => { addLevel(p); setMode(null); }}
            onMove={moveLevel}
            onFib={(f) => { updateFib(f); setMode(null); }}
            onCancel={cancelMode}
          />
        ) : series.status === 'error' ? (
          <div className="chart-empty">
            <p className="status err">Не удалось загрузить график ({series.error}).</p>
            <button onClick={series.retry}>Повторить</button>
          </div>
        ) : (
          <div className="chart-empty"><div className="sk" style={{ height: 280 }} /></div>
        )}

        {toolsOpen && (
          <ChartTools
            tools={tools}
            onChange={setTools}
            mode={mode}
            setMode={setMode}
            levelText={levelText}
            setLevelText={setLevelText}
            onSubmitLevel={submitLevel}
            canDraw={!!series.data}
            fibManual={fibManual}
            onFibClear={() => { updateFib(null); if (mode === 'fib') setMode(null); }}
            srAvailable={days === 7}
          />
        )}
        {levelErr && <p className="status err">{levelErr}</p>}

        {levels.length > 0 && (
          <ul className="level-list" aria-label="Ваши уровни">
            {levels.map((l) => (
              <li key={l.id}>
                <span className="level-dot" aria-hidden="true" />
                <b>{money(l.price, chartCur)}</b>
                {lastPrice && <span className={l.price >= lastPrice ? 'up' : 'down'}>{pct((l.price / lastPrice - 1) * 100)} от цены</span>}
                <button className="x" onClick={() => removeLevel(l.id)} aria-label={`Удалить уровень ${money(l.price, chartCur)}`}>×</button>
              </li>
            ))}
            {levels.length > 1 && <li className="level-clear"><button className="link" onClick={() => updateLevels([])}>Удалить все</button></li>}
          </ul>
        )}
        <p className="cats-note">
          {series.data ? `График: ${series.data.src}${chartCur !== cur ? ` · цены в долларах: пары в ${cur.toUpperCase()} у источника нет` : ''}. ` : ''}
          Уровни и настройки инструментов сохраняются в этом браузере; уровни на графике можно перетаскивать.
          {days !== 7 && tools.sr.on ? ' Поддержка и сопротивление считаются по 7 дням и видны на периоде «7 д».' : ''}
        </p>
      </section>

      {/* ---------- разбор движения ---------- */}
      <CoinAnalysis analysis={analysis} status={week.status} error={week.error} onRetry={week.retry} />

      {/* ---------- данные ---------- */}
      {m && (
        <section className="coin-section" aria-label="Рыночные данные">
          <h2>Данные</h2>
          <dl className="coin-facts">
            <dt>Капитализация</dt><dd>{big(m.marketCap, cur)}</dd>
            <dt>Полная оценка (FDV)</dt><dd>{big(m.fdv, cur)}</dd>
            <dt>Объём торгов за 24 ч</dt><dd>{big(m.volume, cur)}</dd>
            <dt>Мин. / макс. за 24 ч</dt><dd>{m.low24 != null ? `${money(m.low24, cur)} / ${money(m.high24, cur)}` : '—'}</dd>
            <dt>Изменение: 1 ч · 24 ч · 7 д</dt><dd><Change v={m.change.h1} /> · <Change v={m.change.h24} /> · <Change v={m.change.d7} /></dd>
            <dt>Изменение: 30 д · 1 год</dt><dd><Change v={m.change.d30} /> · <Change v={m.change.y1} /></dd>
            <dt>Исторический максимум</dt>
            <dd>{m.ath != null ? <>{money(m.ath, cur)} {dateRu(m.athDate) && <span className="mute">({dateRu(m.athDate)})</span>} <Change v={m.athChange} /></> : '—'}</dd>
            <dt>Исторический минимум</dt>
            <dd>{m.atl != null ? <>{money(m.atl, cur)} {dateRu(m.atlDate) && <span className="mute">({dateRu(m.atlDate)})</span>}</> : '—'}</dd>
            <dt>В обращении</dt><dd>{m.circulating ? `${amount(m.circulating)} ${sym}` : '—'}</dd>
            <dt>Всего выпущено</dt><dd>{m.total ? `${amount(m.total)} ${sym}` : '—'}</dd>
            <dt>Максимальный выпуск</dt><dd>{m.max ? `${amount(m.max)} ${sym}` : 'не ограничен'}</dd>
          </dl>
          {m.max && m.circulating ? (
            <div className="supply" title="Сколько монет уже в обращении от максимального выпуска">
              <span className="cat-bar"><span className="cat-fill" style={{ width: `${Math.min(100, (m.circulating / m.max) * 100)}%` }} /></span>
              <span className="mute small">В обращении {Math.round((m.circulating / m.max) * 100)}% от максимального выпуска</span>
            </div>
          ) : null}
        </section>
      )}

      {/* ---------- о монете ---------- */}
      {d && (
        <section className="coin-section" aria-label="О монете">
          <h2>О монете</h2>
          {d.description.length > 0 && (
            <>
              {d.descriptionLang !== 'ru' && <p className="mute small">Описание из {d.src} на английском.</p>}
              {d.description.slice(0, 2).map((p, i) => <p key={i}>{p}</p>)}
              {d.description.length > 2 && (
                <details className="more">
                  <summary>Читать полностью</summary>
                  {d.description.slice(2).map((p, i) => <p key={i}>{p}</p>)}
                </details>
              )}
            </>
          )}
          {d.categories.length > 0 && (
            <ul className="chips" aria-label="Категории">{d.categories.slice(0, 10).map((c) => <li key={c}>{c}</li>)}</ul>
          )}
          <dl className="coin-facts">
            {dateRu(d.genesis) && <><dt>Запуск</dt><dd>{dateRu(d.genesis)}</dd></>}
            {d.hashing && <><dt>Алгоритм</dt><dd>{d.hashing}</dd></>}
            <dt>Данные</dt><dd>{d.src}</dd>
          </dl>
          <ul className="coin-links">
            {d.links.homepage && <li><a href={d.links.homepage} target="_blank" rel="noopener noreferrer">Сайт</a></li>}
            {d.links.whitepaper && <li><a href={d.links.whitepaper} target="_blank" rel="noopener noreferrer">Whitepaper</a></li>}
            {d.links.explorers.map((u) => <li key={u}><a href={u} target="_blank" rel="noopener noreferrer">{hostOf(u)}</a></li>)}
            {d.links.twitter && <li><a href={d.links.twitter} target="_blank" rel="noopener noreferrer">X (Twitter)</a></li>}
            {d.links.telegram && <li><a href={d.links.telegram} target="_blank" rel="noopener noreferrer">Telegram</a></li>}
            {d.links.reddit && <li><a href={d.links.reddit} target="_blank" rel="noopener noreferrer">Reddit</a></li>}
            {d.links.github && <li><a href={d.links.github} target="_blank" rel="noopener noreferrer">GitHub</a></li>}
          </ul>
          <h3>Токены монеты</h3>
          {wrapped ? (
            <p className="mute small">
              У {name} нет контракта: это основная монета своей сети, и проверять саму её нечего. На децентрализованных биржах
              её покупают в «обёрнутом» виде — это отдельные токены с той же ценой. Проверьте тот, который собираетесь купить.
            </p>
          ) : checkable.length > 0 ? (
            <p className="mute small">Адреса контрактов в разных сетях. Проверка покажет риск прямо здесь.</p>
          ) : otherChains.length > 0 ? (
            <p className="mute small">Контракты {sym} есть только в сетях, которые мы пока не проверяем: {otherChains.slice(0, 6).join(', ')}.</p>
          ) : (
            <p className="mute small">У {name} нет контракта: это основная монета своей сети, проверять нечего. Проверка работает для токенов в сетях Ethereum, BNB Chain, Base, Arbitrum, Polygon, Optimism, Avalanche и Solana.</p>
          )}
          {checkable.length > 0 && (
            <>
              <ul className="contracts">
                {checkable.map((p) => {
                  const open = openCheck === p.chain;
                  return (
                    <li key={p.chain} className={open ? 'open' : undefined}>
                      <div className="contract-row">
                        <span className="contract-chain">{p.symbol ? <><b>{p.symbol}</b> · </> : null}{chainLabel(p.chain)}</span>
                        <span className="mono" title={p.address}>{shortAddr(p.address)}</span>
                        <button
                          className={open ? '' : 'primary'}
                          aria-expanded={open}
                          onClick={() => setOpenCheck(open ? null : p.chain)}
                        >
                          {open ? 'Скрыть' : 'Проверить'}
                        </button>
                        <Link to={`/check/${p.chain}/${p.address}`} className="small">Открыть отдельно</Link>
                      </div>
                      {open && <TokenCheckResult chain={p.chain} address={p.address} lists={lists} />}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      )}

      {checkable.length > 0 && (
        <section className="coin-section" aria-label="Что если вложить">
          <h2>Что если вложить</h2>
          <p className="mute small">
            Сколько вы реально получите и вернёте, если купить {wrapped ? `${sym} на DEX в обёрнутом виде (${[...new Set(wrapped.map((w) => w.symbol))].join(', ')})` : `${sym} на DEX`}:
            с налогами токена и сдвигом цены в пуле.
          </p>
          <WhatIfCalc key={id} tokens={checkable.map((p) => ({ chain: p.chain, address: p.address, symbol: p.symbol }))} />
        </section>
      )}
      {details.status === 'error' && !d && (
        <p className="status err">Не удалось загрузить описание монеты ({details.error}). <button className="link" onClick={details.retry}>Повторить</button></p>
      )}

      <p className="disclaimer">Описание прошлого движения цены, а не прогноз и не инвестиционный совет.</p>
    </article>
  );
}

function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'Обозреватель'; }
}
