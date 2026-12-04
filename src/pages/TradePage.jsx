// TradePage — веб-платформа демо-торговли: инструменты, свечной график с инструментами анализа, заявки по рынку
// и по цене, позиции, заявки и история, плашка волатильности, разбор движения за 7 дней и новости.
// На графике: закрыть позицию, поставить, перетащить и убрать стоп-лосс и тейк-профит, снять заявку.
// Таймфрейм и вид графика запоминаются; цвета графика и тема — в панели «🎨 Цвета».
// Счета живут на сервере: стопы и заявки срабатывают, даже когда сайт закрыт. Адрес: #/trade/<символ>.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { INSTRUMENTS, ORDER_TYPES, STOP_OUT, accountState, instrumentFor, liquidationPrice, positionPnl, quote } from '../lib/demoTrading.js';
import { TIMEFRAMES, fetchCandles, tfInfo, withLive, withLiveOhlc } from '../lib/livePrices.js';
import { volatility } from '../lib/volatility.js';
import { analyze7d } from '../lib/coinAnalysis.js';
import { computeIndicators, pivotLevels } from '../lib/indicators.js';
import { activeCount, loadFib, loadTools, saveFib, saveTools } from '../lib/chartTools.js';
import { MAX_LEVELS, loadLevels, newLevel, parsePrice, roundPrice, saveLevels } from '../lib/priceLevels.js';
import { useDemo, useLivePrices, useTriggerWatch } from '../hooks/useDemo.js';
import { useLoad } from '../hooks/useLoad.js';
import PriceChart from '../components/PriceChart.jsx';
import ChartTools from '../components/ChartTools.jsx';
import ChartColors from '../components/ChartColors.jsx';
import CoinAnalysis from '../components/CoinAnalysis.jsx';
import NewsBox from '../components/NewsBox.jsx';
import OrderForm from '../components/trade/OrderForm.jsx';
import VolatilityBadge from '../components/trade/VolatilityBadge.jsx';
import { History, Notes, Orders, Positions, SymPositions } from '../components/trade/TradeTables.jsx';
import { NewAccountForm, priceText, spreadText, usd } from '../components/DemoSettings.jsx';

const SYMS = INSTRUMENTS.map((i) => i.sym);
const TF_KEY = 'cm_trade_tf';
const VIEW_KEY = 'cm_trade_view';
const readLS = (k, def) => { try { return localStorage.getItem(k) || def; } catch { return def; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, v); } catch { /* не страшно */ } };
// уровни дня (пивоты) и поддержка/сопротивление недели имеют смысл на внутридневных свечах
const INTRADAY = ['1m', '5m', '1h', '4h'];
const WEEK_TF = ['1h', '4h'];
const changePct = (p) => (p?.open ? (p.price / p.open - 1) * 100 : null);
const pctText = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}%`);

function Summary({ acc, mids }) {
  const st = accountState(acc, mids);
  const warn = st.level != null && st.level < 100;
  return (
    <div className="trade-summary" aria-label="Состояние счёта">
      <div><span>Баланс</span><b>{usd(acc.balance)}</b></div>
      <div><span>Средства</span><b>{usd(st.equity)}</b></div>
      <div><span>Результат позиций</span><b className={st.pnl >= 0 ? 'up' : 'down'}>{usd(st.pnl, { sign: true })}</b></div>
      <div><span>В залоге</span><b>{usd(st.used)}</b></div>
      <div><span>Свободно</span><b>{usd(Math.max(0, st.free))}</b></div>
      <div className={warn ? 'warn' : ''} title={`Средства ÷ залог. При ${STOP_OUT}% сработает стоп-аут: самая убыточная позиция закроется`}>
        <span>Уровень маржи</span><b>{st.level == null ? '—' : `${Math.round(st.level).toLocaleString('ru-RU')}%`}</b>
      </div>
    </div>
  );
}

// Объём за последние сутки против среднего дня недели — для разбора движения
function weekVolume(ohlc) {
  if (!ohlc || ohlc.length < 48) return null;
  const all = ohlc.reduce((s, k) => s + (k.v || 0), 0);
  const last = ohlc.slice(-24).reduce((s, k) => s + (k.v || 0), 0);
  const avg = all / (ohlc.length / 24);
  return avg > 0 && last > 0 ? { last, avg } : null;
}

export default function TradePage() {
  const { sym: param } = useParams();
  const navigate = useNavigate();
  const sym = instrumentFor(param)?.sym || 'BTC';
  const inst = instrumentFor(sym);
  const demo = useDemo();
  const acc = demo.active;
  const live = useLivePrices(SYMS, sym); // цена монеты на экране — с каждой сделкой на бирже
  const { mids } = live;
  useTriggerWatch(acc, mids, demo.refresh);

  const [tf, setTfState] = useState(() => tfInfo(readLS(TF_KEY, '5m')).key);
  const setTf = (v) => { setTfState(v); writeLS(TF_KEY, v); };
  const [tab, setTab] = useState('pos');
  const [candlesOn, setCandlesState] = useState(() => readLS(VIEW_KEY, 'candles') !== 'line');
  const setCandlesOn = (v) => { setCandlesState(v); writeLS(VIEW_KEY, v ? 'candles' : 'line'); };
  const [colorsOpen, setColorsOpen] = useState(false);
  const [reload, setReload] = useState(0);
  // свечи обновляем раз в минуту, живая цена двигает последнюю свечу
  useEffect(() => { const id = setInterval(() => setReload((n) => n + 1), 60000); return () => clearInterval(id); }, []);
  // мелкие свечи — каждую минуту, крупные — раз в 5 минут
  const tfReload = tf === '1m' || tf === '5m' ? reload : Math.floor(reload / 5);
  const candles = useLoad(({ signal }) => fetchCandles(sym, tf, { signal }), [sym, tf, tfReload]);
  // неделя часовыми свечами: волатильность, разбор движения, поддержка/сопротивление, пивоты
  const weekReload = Math.floor(reload / 5);
  const week = useLoad(({ signal }) => fetchCandles(sym, '1h', { signal }), [sym, weekReload]);
  const price = mids[sym];
  const points = candles.data ? withLive(candles.data.points, candles.data.step, price) : null;
  const ohlc = candles.data && candlesOn ? withLiveOhlc(candles.data.ohlc, candles.data.step, price) : null;

  // ---------- инструменты анализа (те же, что на странице монеты) ----------
  const [mode, setMode] = useState(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [tools, setToolsState] = useState(loadTools);
  const setTools = (next) => { setToolsState(next); saveTools(next); };
  const cancelMode = useCallback(() => setMode(null), []);
  const lvKey = `trade:${sym}`;
  const [levels, setLevels] = useState(() => loadLevels(lvKey, 'usd'));
  const [fibManual, setFibManual] = useState(() => loadFib(lvKey, 'usd'));
  useEffect(() => { setLevels(loadLevels(lvKey, 'usd')); setFibManual(loadFib(lvKey, 'usd')); setMode(null); }, [lvKey]);
  const updateLevels = (next) => { setLevels(next); saveLevels(lvKey, 'usd', next); };
  const updateFib = (f) => { setFibManual(f); saveFib(lvKey, 'usd', f); };
  const [levelText, setLevelText] = useState('');
  const [levelErr, setLevelErr] = useState('');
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

  // индикаторы считаем по закрытым свечам: живая точка не дёргает MA с каждым тиком
  const ind = useMemo(() => (candles.data ? computeIndicators(candles.data.points, tools, fibManual) : null), [candles.data, tools, fibManual]);
  const vol = useMemo(() => (week.data ? volatility(week.data.ohlc) : null), [week.data]);
  const analysis = useMemo(() => (week.data
    ? analyze7d(week.data.points, { volume: weekVolume(week.data.ohlc), userLevels: levels.map((l) => l.price), fmt: (v) => `$${priceText(v)}` })
    : null), [week.data, levels]);
  const pivots = useMemo(() => (week.data && tools.pivots.on && INTRADAY.includes(tf) ? pivotLevels(week.data.ohlc) : null), [week.data, tools.pivots.on, tf]);

  const pick = (s) => navigate(`/trade/${s}`);
  const run = (fn) => demo.act(fn);
  const [actErr, setActErr] = useState(null);
  const safe = async (fn) => { setActErr(null); try { await run(fn); } catch (e) { setActErr(e.message); } };

  if (demo.status === 'loading' && !demo.accounts.length) {
    return (
      <article className="trade-page">
        <header><h1>Торговая платформа</h1></header>
        <div className="sk sk-line" /><div className="sk" style={{ height: 280 }} />
      </article>
    );
  }
  if (demo.status === 'error' && !demo.accounts.length) {
    return (
      <article className="trade-page">
        <header><h1>Торговая платформа</h1></header>
        <p className="status err">Не удалось загрузить демо-счета: {demo.error}. <button className="link" onClick={demo.refresh}>Повторить</button></p>
      </article>
    );
  }
  if (!acc) {
    return (
      <article className="trade-page">
        <header><h1>Торговая платформа</h1></header>
        <p className="lead">Чтобы торговать, откройте демо-счёт: деньги ненастоящие, цены — рыночные. Счёт появится в <Link to="/account">личном кабинете</Link>.</p>
        <NewAccountForm count={0} onCreate={async (a) => {
          const d = await run((api) => api.create(a));
          const made = d.accounts[d.accounts.length - 1];
          if (made) demo.setActive(made.id);
        }} />
      </article>
    );
  }

  // ---------- сделки на графике ----------
  const marks = [];
  for (const p of acc.positions.filter((x) => x.sym === sym)) {
    const short = p.side === 'buy' ? 'Покупка' : 'Продажа';
    const pnl = price ? positionPnl(p, price, acc.spread) : null;
    const at = (v) => usd(positionPnl(p, v, acc.spread), { sign: true });
    marks.push({
      key: `${p.id}e`, pos: p.id, role: 'entry', price: p.entry, kind: p.side, label: `${short.toLowerCase()} ${p.leverage}×`,
      pill: { text: `${short} ${p.leverage}× · ${pnl == null ? '…' : usd(pnl, { sign: true })}`, tone: pnl == null ? '' : pnl >= 0 ? 'up' : 'down' },
      actions: [
        ...(p.sl == null ? [{ id: 'sl', label: '+ SL', title: 'Поставить стоп-лосс' }] : []),
        ...(p.tp == null ? [{ id: 'tp', label: '+ TP', title: 'Поставить тейк-профит' }] : []),
        { id: 'close', label: '✕', title: `Закрыть позицию ${sym} (${short.toLowerCase()} ${p.leverage}×)`, confirm: 'Закрыть?' },
      ],
    });
    if (p.sl != null) {
      marks.push({
        key: `${p.id}s`, pos: p.id, role: 'sl', price: p.sl, kind: 'sl', label: 'стоп-лосс', drag: true,
        pill: { text: `SL · ${at(p.sl)}` }, textAt: (v) => `SL ${priceText(v)} · ${at(v)}`,
        actions: [{ id: 'rm', label: '✕', title: 'Убрать стоп-лосс' }],
      });
    }
    if (p.tp != null) {
      marks.push({
        key: `${p.id}t`, pos: p.id, role: 'tp', price: p.tp, kind: 'tp', label: 'тейк-профит', drag: true,
        pill: { text: `TP · ${at(p.tp)}` }, textAt: (v) => `TP ${priceText(v)} · ${at(v)}`,
        actions: [{ id: 'rm', label: '✕', title: 'Убрать тейк-профит' }],
      });
    }
    const liq = liquidationPrice(acc, p.id, mids);
    if (liq) marks.push({ key: `${p.id}l`, price: liq, kind: 'liq', label: 'стоп-аут' });
  }
  for (const o of acc.orders.filter((x) => x.sym === sym)) {
    marks.push({
      key: `${o.id}o`, order: o.id, price: o.price, kind: 'order', label: 'заявка',
      pill: { text: `${ORDER_TYPES[`${o.side}-${o.type}`] || 'Заявка'} ${o.leverage}× · ${usd(o.margin)}` },
      actions: [{ id: 'cancel', label: '✕', title: `Снять заявку ${sym} по ${priceText(o.price)}`, confirm: 'Снять?' }],
    });
  }

  // стоп по кнопке «+ SL / + TP»: на видимом участке графика, потом его можно перетащить
  function defaultStop(p, role) {
    const mid = mids[p.sym];
    const k = candles.data?.ohlc || [];
    const range = k.length ? Math.max(...k.map((c) => c.h)) - Math.min(...k.map((c) => c.l)) : mid * 0.02;
    const dist = Math.min(mid * 0.02, range * 0.3) * (role === 'tp' ? 2 : 1);
    const dir = p.side === 'buy' ? 1 : -1;
    return roundPrice(role === 'sl' ? mid - dir * dist : mid + dir * dist);
  }
  function onMarkAction(m, id) {
    if (id === 'cancel') return safe((api) => api.cancel(acc.id, m.order));
    const p = acc.positions.find((x) => x.id === m.pos);
    if (!p) return undefined;
    if (id === 'close') return safe((api) => api.close(acc.id, p.id, mids[p.sym]));
    if (id === 'sl') return safe((api) => api.stops(acc.id, p.id, defaultStop(p, 'sl'), p.tp));
    if (id === 'tp') return safe((api) => api.stops(acc.id, p.id, p.sl, defaultStop(p, 'tp')));
    if (id === 'rm') return safe((api) => api.stops(acc.id, p.id, m.role === 'sl' ? null : p.sl, m.role === 'tp' ? null : p.tp));
    return undefined;
  }
  function onMarkMove(m, v) {
    const p = acc.positions.find((x) => x.id === m.pos);
    if (!p) return undefined;
    const r = roundPrice(v);
    return safe((api) => api.stops(acc.id, p.id, m.role === 'sl' ? r : p.sl, m.role === 'tp' ? r : p.tp));
  }
  if (pivots) {
    for (const k of ['R2', 'R1', 'P', 'S1', 'S2']) marks.push({ key: `pv${k}`, price: pivots[k], kind: 'pivot', label: k });
  }
  const cur = live.prices[sym];
  const q = price ? quote(price, acc.spread) : null;

  return (
    <article className="trade-page">
      <header className="trade-head">
        <h1>Торговая платформа <span className="badge demo">ДЕМО</span></h1>
        <label className="acc-pick">
          <span className="mute small">Счёт</span>
          <select value={acc.id} onChange={(e) => demo.setActive(e.target.value)} aria-label="Демо-счёт">
            {demo.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · до {a.leverage}× · спред {spreadText(a.spread)}</option>)}
          </select>
        </label>
        <Link to="/leaders" className="button">🏆 Рейтинг недели</Link>
        <Link to="/account" className="button">Личный кабинет</Link>
      </header>

      <VolatilityBadge vol={vol} sym={sym} />

      <Summary acc={acc} mids={mids} />
      <Notes notes={demo.notes} onDismiss={demo.dismiss} />
      {live.error && <p className="status err">Котировки не обновляются: {live.error}. Пробуем снова…</p>}
      {demo.error && <p className="status err">Сервер демо-торговли: {demo.error}. Показываем последнее известное состояние.</p>}
      {actErr && <p className="status err" role="alert">{actErr}</p>}

      <div className="trade-grid">
        <div className="inst-wrap">
        <nav className="instruments" aria-label="Инструменты">
          {INSTRUMENTS.map((i) => {
            const p = live.prices[i.sym];
            const ch = changePct(p);
            const open = acc.positions.some((x) => x.sym === i.sym);
            const ord = acc.orders.some((x) => x.sym === i.sym);
            return (
              <button key={i.sym} className={i.sym === sym ? 'on' : ''} aria-pressed={i.sym === sym} onClick={() => pick(i.sym)}>
                <b>{i.sym}{open ? <span className="dot" title="Есть открытая позиция" /> : ord ? <span className="dot order" title="Есть заявка" /> : null}</b>
                <span>{p ? priceText(p.price) : '…'}</span>
                <span className={ch == null ? 'mute' : ch >= 0 ? 'up' : 'down'}>{pctText(ch)}</span>
              </button>
            );
          })}
        </nav>
        </div>

        <section className="chart-card trade-chart" aria-label={`График ${sym}`}>
          <div className="chart-bar">
            <div className="inst-price">
              <b>{inst.name} · {sym}/USD</b>
              <span className="big">{cur ? priceText(cur.price) : '…'}</span>
              <span className={changePct(cur) >= 0 ? 'up' : 'down'}>{pctText(changePct(cur))} за 24 ч</span>
              {q && <span className="mute small">продажа {priceText(q.bid)} · покупка {priceText(q.ask)}</span>}
            </div>
            <span className="tabs" role="group" aria-label="Таймфрейм">
              {TIMEFRAMES.map((t) => (
                <button key={t.key} className={tf === t.key ? 'on' : ''} aria-pressed={tf === t.key} title={t.title} onClick={() => setTf(t.key)}>{t.label}</button>
              ))}
            </span>
            <span className="tabs" role="group" aria-label="Вид графика">
              <button className={candlesOn ? 'on' : ''} aria-pressed={candlesOn} onClick={() => setCandlesOn(true)}>Свечи</button>
              <button className={!candlesOn ? 'on' : ''} aria-pressed={!candlesOn} onClick={() => setCandlesOn(false)}>Линия</button>
            </span>
            <button
              className={`tools-btn${toolsOpen ? ' primary' : ''}`}
              aria-expanded={toolsOpen}
              aria-controls="chart-tools"
              onClick={() => { setToolsOpen((v) => !v); if (toolsOpen) setMode(null); }}
            >
              📐 Инструменты анализа{activeCount(tools) > 0 && <span className="tools-count">{activeCount(tools)}</span>}
            </button>
            <button className={`tools-btn colors-btn${colorsOpen ? ' primary' : ''}`} aria-expanded={colorsOpen} aria-controls="chart-colors" onClick={() => setColorsOpen((v) => !v)}>
              🎨 Цвета
            </button>
          </div>

          {mode && points && (
            <p className="mode-bar" role="status">
              {mode === 'level' ? 'Кликните по графику, чтобы поставить уровень.'
                : mode === 'fib' ? 'Фибоначчи: кликните по началу движения, затем по его концу.'
                : 'Линейка: зажмите и протяните по графику.'}
              <button className="link" onClick={cancelMode}>{mode === 'ruler' ? 'Готово' : 'Отмена'}</button>
              <span className="mute small">Esc — выйти</span>
            </p>
          )}

          {points ? (
            <PriceChart
              points={points}
              ohlc={ohlc}
              fill
              fmt={(v) => `$${priceText(v)}`}
              marks={marks}
              onMarkAction={onMarkAction}
              onMarkMove={onMarkMove}
              levels={levels}
              autoLevels={tools.sr.on && WEEK_TF.includes(tf) && analysis ? analysis.levels : null}
              ind={ind}
              mode={mode}
              onAdd={(p) => { addLevel(p); setMode(null); }}
              onMove={(lid, p) => updateLevels(levels.map((l) => (l.id === lid ? { ...l, price: roundPrice(p) } : l)).sort((a, b) => b.price - a.price))}
              onFib={(f) => { updateFib(f); setMode(null); }}
              onCancel={cancelMode}
            />
          ) : candles.status === 'error' ? (
            <p className="status err">Не удалось загрузить график ({candles.error}). <button onClick={candles.retry}>Повторить</button></p>
          ) : (
            <div className="chart-skel" aria-busy="true">Загружаем график…</div>
          )}

          {colorsOpen && <ChartColors />}
          {toolsOpen && (
            <ChartTools
              tools={tools}
              onChange={setTools}
              mode={mode}
              setMode={setMode}
              levelText={levelText}
              setLevelText={setLevelText}
              onSubmitLevel={submitLevel}
              canDraw={!!points}
              fibManual={fibManual}
              onFibClear={() => { updateFib(null); if (mode === 'fib') setMode(null); }}
              srAvailable={WEEK_TF.includes(tf)}
              pivotsAvailable
            />
          )}
          {levelErr && <p className="status err">{levelErr}</p>}
          {levels.length > 0 && (
            <ul className="level-list" aria-label="Ваши уровни">
              {levels.map((l) => (
                <li key={l.id}>
                  <span className="level-dot" aria-hidden="true" />
                  <b>${priceText(l.price)}</b>
                  {price && <span className={l.price >= price ? 'up' : 'down'}>{pctText((l.price / price - 1) * 100)} от цены</span>}
                  <button className="x" onClick={() => updateLevels(levels.filter((x) => x.id !== l.id))} aria-label={`Удалить уровень ${priceText(l.price)}`}>×</button>
                </li>
              ))}
              {levels.length > 1 && <li className="level-clear"><button className="link" onClick={() => updateLevels([])}>Удалить все</button></li>}
            </ul>
          )}
          <p className="mute small">
            Цены {live.src ? `${live.src}, ` : ''}{live.live ? 'идут в реальном времени' : 'обновляются каждые 3 секунды'}{candles.data ? `, свечи — ${candles.data.src}` : ''}. Сделки демо: деньги ненастоящие.
            {' '}Позицию можно закрыть кнопкой ✕ на графике, стоп-лосс и тейк-профит — поставить кнопками «+ SL» и «+ TP» и перетащить мышью.
            {tools.sr.on && !WEEK_TF.includes(tf) ? ' Поддержка и сопротивление видны на свечах «1 ч» и «4 ч».' : ''}
            {tools.pivots.on && !INTRADAY.includes(tf) ? ' Пивоты — уровни одного дня, они видны на свечах до 4 ч.' : ''}
          </p>
        </section>

        <div className="trade-side">
          <OrderForm
            acc={acc}
            sym={sym}
            mids={mids}
            suggestLev={vol?.maxLev ?? null}
            onSubmit={(op, order) => run((api) => api[op](acc.id, order))}
          />
          <SymPositions acc={acc} sym={sym} mids={mids} onClose={(id) => safe((api) => api.close(acc.id, id, mids[sym]))} />
        </div>
      </div>

      <section className="trade-bottom">
        <span className="tabs" role="tablist" aria-label="Позиции, заявки и история">
          <button role="tab" aria-selected={tab === 'pos'} className={tab === 'pos' ? 'on' : ''} onClick={() => setTab('pos')}>Открытые позиции ({acc.positions.length})</button>
          <button role="tab" aria-selected={tab === 'ord'} className={tab === 'ord' ? 'on' : ''} onClick={() => setTab('ord')}>Заявки ({acc.orders.length})</button>
          <button role="tab" aria-selected={tab === 'hist'} className={tab === 'hist' ? 'on' : ''} onClick={() => setTab('hist')}>История ({acc.history.length})</button>
        </span>
        {tab === 'pos' && acc.positions.length > 1 && (
          <button className="link" onClick={() => {
            if (window.confirm('Закрыть все позиции по текущим ценам?')) safe((api) => api.closeAll(acc.id, mids));
          }}>Закрыть все</button>
        )}
        {tab === 'pos' && (
          <Positions
            acc={acc}
            mids={mids}
            onPick={pick}
            onClose={(id) => safe((api) => api.close(acc.id, id, mids[acc.positions.find((x) => x.id === id)?.sym]))}
            onStops={(posId, sl, tp) => run((api) => api.stops(acc.id, posId, sl, tp))}
          />
        )}
        {tab === 'ord' && <Orders acc={acc} mids={mids} onPick={pick} onCancel={(id) => safe((api) => api.cancel(acc.id, id))} />}
        {tab === 'hist' && <History acc={acc} />}
        <p className="mute small">
          Стопы, цели и заявки проверяет сервер раз в минуту по минутным свечам — даже когда сайт закрыт. Пока страница открыта,
          срабатывание видно сразу.
        </p>
      </section>

      <CoinAnalysis analysis={analysis} status={week.status} error={week.error} onRetry={week.retry} />
      <NewsBox sym={sym} name={inst.name} />

      <p className="disclaimer">Демо-торговля — тренажёр. Разбор и волатильность описывают прошлое движение цены, а не прогноз и не инвестиционный совет.</p>
    </article>
  );
}

