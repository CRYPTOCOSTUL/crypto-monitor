// TradePage — веб-платформа демо-торговли: инструменты, график с живой ценой, заявка с плечом и стопами,
// открытые позиции и история. Адрес: #/trade/<символ>, например #/trade/BTC.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  INSTRUMENTS, MIN_MARGIN, REASONS, STOP_OUT, accountState, closePosition, instrumentFor, liquidationPrice,
  openPosition, orderPreview, positionPnl, quote, setStops,
} from '../lib/demoTrading.js';
import { TIMEFRAMES, fetchCandles, withLive } from '../lib/livePrices.js';
import { activeAccount, useDemoStore, useDemoTicker, useLivePrices } from '../hooks/useDemo.js';
import { useLoad } from '../hooks/useLoad.js';
import PriceChart from '../components/PriceChart.jsx';
import { LeverageSelect, NewAccountForm, priceText, spreadText, usd } from '../components/DemoSettings.jsx';

const SYMS = INSTRUMENTS.map((i) => i.sym);
const changePct = (p) => (p?.open ? (p.price / p.open - 1) * 100 : null);
const pctText = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}%`);
const timeText = (t) => new Date(t).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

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

function OrderForm({ acc, sym, mids, onOpen }) {
  const [side, setSide] = useState('buy');
  const [margin, setMargin] = useState('100');
  const [leverage, setLeverage] = useState(Math.min(10, acc.leverage));
  const [sl, setSl] = useState('');
  const [tp, setTp] = useState('');
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (leverage > acc.leverage) setLeverage(acc.leverage); }, [acc.leverage, leverage]);
  useEffect(() => { setSl(''); setTp(''); setMsg(null); }, [sym]);

  const mid = mids[sym];
  const q = mid ? quote(mid, acc.spread) : null;
  const st = accountState(acc, mids);
  const m = Number(String(margin).replace(',', '.').replace(/\s/g, ''));
  const pv = mid && m > 0 ? orderPreview(acc, { sym, side, margin: m, leverage }, mid) : null;
  // цена ликвидации, если открыть эту сделку: считаем на копии счёта
  const liq = useMemo(() => {
    if (!pv) return null;
    try {
      const r = openPosition(acc, { sym, side, margin: m, leverage }, mids);
      return liquidationPrice(r.acc, r.pos.id, mids);
    } catch { return null; }
  }, [acc, sym, side, m, leverage, mids, pv]);

  // быстрые стопы: −2% / +4% от цены для покупки и наоборот для продажи
  const quick = (k) => {
    if (!mid) return;
    const dir = side === 'buy' ? 1 : -1;
    const v = k === 'sl' ? mid * (1 - dir * 0.02) : mid * (1 + dir * 0.04);
    const s = priceText(v).replace(/\s/g, '');
    if (k === 'sl') setSl(s); else setTp(s);
  };

  function submit(e) {
    e.preventDefault();
    try {
      onOpen({ sym, side, margin: m, leverage, sl, tp });
      setMsg({ ok: true, text: `${side === 'buy' ? 'Куплено' : 'Продано'}: ${sym} на ${usd(pv.notional)}` });
      setSl(''); setTp('');
    } catch (err) { setMsg({ ok: false, text: err.message }); }
  }

  const per1 = pv ? pv.notional / 100 : null;
  return (
    <form className="order-form" onSubmit={submit} aria-label="Новая сделка">
      <div className="side-switch" role="group" aria-label="Направление">
        <button type="button" className={`buy${side === 'buy' ? ' on' : ''}`} aria-pressed={side === 'buy'} onClick={() => setSide('buy')}>
          Купить<small>{q ? priceText(q.ask) : '…'}</small>
        </button>
        <button type="button" className={`sell${side === 'sell' ? ' on' : ''}`} aria-pressed={side === 'sell'} onClick={() => setSide('sell')}>
          Продать<small>{q ? priceText(q.bid) : '…'}</small>
        </button>
      </div>
      <p className="tool-hint">
        {side === 'buy' ? 'Покупка (лонг) зарабатывает, когда цена растёт.' : 'Продажа (шорт) зарабатывает, когда цена падает.'}
        {q ? ` Спред ${spreadText(acc.spread)} = ${usd(q.ask - q.bid)}.` : ''}
      </p>

      <label className="field">
        <span>Залог, $ <span className="mute">(свободно {usd(Math.max(0, st.free))})</span></span>
        <input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} aria-label="Залог в долларах" />
      </label>
      <span className="tabs quick" role="group" aria-label="Доля свободных средств">
        {[10, 25, 50, 100].map((p) => (
          <button type="button" key={p} onClick={() => setMargin(String(Math.floor(Math.max(0, st.free) * p) / 100))}>{p}%</button>
        ))}
      </span>
      <LeverageSelect value={leverage} onChange={setLeverage} max={acc.leverage} label={`Плечо (на счёте до ${acc.leverage}×)`} />

      <div className="stops">
        <label className="field">
          <span>Стоп-лосс <button type="button" className="link" onClick={() => quick('sl')}>{side === 'buy' ? '−2%' : '+2%'}</button></span>
          <input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} placeholder="не ставить" aria-label="Стоп-лосс, цена" />
        </label>
        <label className="field">
          <span>Тейк-профит <button type="button" className="link" onClick={() => quick('tp')}>{side === 'buy' ? '+4%' : '−4%'}</button></span>
          <input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} placeholder="не ставить" aria-label="Тейк-профит, цена" />
        </label>
      </div>

      {pv && (
        <dl className="order-preview">
          <dt>Размер позиции</dt><dd>{usd(pv.notional)} · {pv.qty.toLocaleString('ru-RU', { maximumSignificantDigits: 6 })} {sym}</dd>
          <dt>Цена входа</dt><dd>{priceText(pv.price)}</dd>
          <dt>Движение цены на 1%</dt><dd>±{usd(per1)} ({(leverage).toLocaleString('ru-RU')}% залога)</dd>
          <dt>Спред стоит</dt><dd>{usd(pv.spreadCost)}</dd>
          <dt>Стоп-аут при цене</dt><dd>{liq ? `≈ ${priceText(liq)}` : 'не дойдёт'}</dd>
        </dl>
      )}

      <button type="submit" className={`primary submit ${side}`} disabled={!mid || !(m >= MIN_MARGIN)}>
        {side === 'buy' ? 'Купить' : 'Продать'} {sym}{q ? ` по ${priceText(side === 'buy' ? q.ask : q.bid)}` : ''}
      </button>
      {msg && <p className={`status${msg.ok ? ' ok' : ' err'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </form>
  );
}

function StopsEditor({ acc, pos, mids, onSave, onClose }) {
  const [sl, setSl] = useState(pos.sl != null ? String(pos.sl) : '');
  const [tp, setTp] = useState(pos.tp != null ? String(pos.tp) : '');
  const [err, setErr] = useState(null);
  return (
    <form className="stops-edit" onSubmit={(e) => {
      e.preventDefault();
      try { onSave(setStops(acc, pos.id, { sl, tp }, mids)); onClose(); } catch (x) { setErr(x.message); }
    }}>
      <input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} placeholder="стоп-лосс" aria-label="Стоп-лосс" />
      <input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} placeholder="тейк-профит" aria-label="Тейк-профит" />
      <button type="submit">OK</button>
      <button type="button" className="link" onClick={onClose}>Отмена</button>
      {err && <span className="status err" role="alert">{err}</span>}
    </form>
  );
}

function Positions({ acc, mids, onClose, onSave, onPick }) {
  const [edit, setEdit] = useState(null);
  if (!acc.positions.length) return <p className="mute">Открытых позиций нет. Выберите инструмент и откройте сделку справа.</p>;
  return (
    <div className="wrap">
      <table className="pos-table">
        <thead>
          <tr><th>Инструмент</th><th>Сделка</th><th>Залог</th><th>Вход</th><th>Сейчас</th><th>Результат</th><th>Стопы</th><th>Стоп-аут</th><th /></tr>
        </thead>
        <tbody>
          {acc.positions.map((p) => {
            const mid = mids[p.sym];
            const pnl = positionPnl(p, mid, acc.spread);
            const liq = liquidationPrice(acc, p.id, mids);
            return (
              <tr key={p.id}>
                <td><button className="link" onClick={() => onPick(p.sym)}>{p.sym}</button></td>
                <td className={p.side === 'buy' ? 'up' : 'down'}>{p.side === 'buy' ? 'Покупка' : 'Продажа'} {p.leverage}×</td>
                <td>{usd(p.margin)}</td>
                <td>{priceText(p.entry)}</td>
                <td>{mid ? priceText(mid) : '…'}</td>
                <td className={pnl >= 0 ? 'up' : 'down'}>{usd(pnl, { sign: true })} <span className="small">({pctText((pnl / p.margin) * 100)})</span></td>
                <td>
                  {edit === p.id ? (
                    <StopsEditor acc={acc} pos={p} mids={mids} onSave={onSave} onClose={() => setEdit(null)} />
                  ) : (
                    <button className="link" onClick={() => setEdit(p.id)} title="Изменить стоп-лосс и тейк-профит">
                      {p.sl != null ? priceText(p.sl) : '—'} / {p.tp != null ? priceText(p.tp) : '—'}
                    </button>
                  )}
                </td>
                <td>{liq ? priceText(liq) : '—'}</td>
                <td><button onClick={() => onClose(p.id)} disabled={!mid}>Закрыть</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function History({ acc }) {
  if (!acc.history.length) return <p className="mute">Закрытых сделок пока нет.</p>;
  return (
    <div className="wrap">
      <table className="pos-table">
        <thead><tr><th>Закрыта</th><th>Инструмент</th><th>Сделка</th><th>Вход → выход</th><th>Причина</th><th>Результат</th></tr></thead>
        <tbody>
          {acc.history.map((t) => (
            <tr key={t.id}>
              <td>{timeText(t.closedAt)}</td>
              <td>{t.sym}</td>
              <td className={t.side === 'buy' ? 'up' : 'down'}>{t.side === 'buy' ? 'Покупка' : 'Продажа'} {t.leverage}×</td>
              <td>{priceText(t.entry)} → {priceText(t.exit)}</td>
              <td>{REASONS[t.reason]}</td>
              <td className={t.pnl >= 0 ? 'up' : 'down'}>{usd(t.pnl, { sign: true })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function TradePage() {
  const { sym: param } = useParams();
  const navigate = useNavigate();
  const sym = instrumentFor(param)?.sym || 'BTC';
  const { store, update } = useDemoStore();
  const acc = activeAccount(store);
  const live = useLivePrices(SYMS);
  const { mids } = live;
  const [notes, setNotes] = useState([]);
  useDemoTicker(update, mids, (events) => setNotes((n) => [...events.map((t) => ({ ...t, key: t.id })), ...n].slice(0, 5)));

  const [tf, setTf] = useState('1h');
  const [tab, setTab] = useState('pos');
  const [reload, setReload] = useState(0);
  const candles = useLoad(({ signal }) => fetchCandles(sym, tf, { signal }), [sym, tf, reload]);
  // свечи обновляем раз в минуту, живая цена двигает последнюю точку
  useEffect(() => { const id = setInterval(() => setReload((n) => n + 1), 60000); return () => clearInterval(id); }, []);
  const tfInfo = TIMEFRAMES.find((t) => t.key === tf);
  const points = candles.data ? withLive(candles.data.points, candles.data.step, mids[sym]) : null;

  // изменения считаем от свежего состояния счёта (его же меняет проверка стопов и другая вкладка)
  const mutate = (fn) => update((s) => ({ ...s, accounts: s.accounts.map((a) => (a.id === acc.id ? fn(a) : a)) }));
  const replace = (next) => mutate(() => next);
  const pick = (s) => navigate(`/trade/${s}`);

  if (!acc) {
    return (
      <article className="trade-page">
        <header><h1>Торговая платформа</h1></header>
        <p className="lead">Чтобы торговать, откройте демо-счёт: деньги ненастоящие, цены — рыночные. Счёт появится в <Link to="/account">личном кабинете</Link>.</p>
        <NewAccountForm count={0} onCreate={(a) => update(() => ({ active: a.id, accounts: [a] }))} />
      </article>
    );
  }

  const marks = [];
  for (const p of acc.positions.filter((x) => x.sym === sym)) {
    const short = p.side === 'buy' ? 'покупка' : 'продажа';
    marks.push({ key: `${p.id}e`, price: p.entry, kind: p.side, label: `${short} ${p.leverage}×` });
    if (p.sl != null) marks.push({ key: `${p.id}s`, price: p.sl, kind: 'sl', label: 'стоп-лосс' });
    if (p.tp != null) marks.push({ key: `${p.id}t`, price: p.tp, kind: 'tp', label: 'тейк-профит' });
    const liq = liquidationPrice(acc, p.id, mids);
    if (liq) marks.push({ key: `${p.id}l`, price: liq, kind: 'liq', label: 'стоп-аут' });
  }
  const cur = live.prices[sym];
  const q = mids[sym] ? quote(mids[sym], acc.spread) : null;

  return (
    <article className="trade-page">
      <header className="trade-head">
        <h1>Торговая платформа <span className="badge demo">ДЕМО</span></h1>
        <label className="acc-pick">
          <span className="mute small">Счёт</span>
          <select value={acc.id} onChange={(e) => update((s) => ({ ...s, active: e.target.value }))} aria-label="Демо-счёт">
            {store.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · до {a.leverage}× · спред {spreadText(a.spread)}</option>)}
          </select>
        </label>
        <Link to="/account" className="button">Личный кабинет</Link>
      </header>

      <Summary acc={acc} mids={mids} />

      {notes.length > 0 && (
        <ul className="trade-notes" aria-live="polite">
          {notes.map((t) => (
            <li key={t.key} className={t.pnl >= 0 ? 'up' : 'down'}>
              {t.sym}: {REASONS[t.reason]} ({t.account}) — {usd(t.pnl, { sign: true })}
              <button className="x" aria-label="Скрыть" onClick={() => setNotes((n) => n.filter((x) => x.key !== t.key))}>×</button>
            </li>
          ))}
        </ul>
      )}
      {live.error && <p className="status err">Котировки не обновляются: {live.error}. Пробуем снова…</p>}

      <div className="trade-grid">
        <nav className="instruments" aria-label="Инструменты">
          {INSTRUMENTS.map((i) => {
            const p = live.prices[i.sym];
            const ch = changePct(p);
            const open = acc.positions.some((x) => x.sym === i.sym);
            return (
              <button key={i.sym} className={i.sym === sym ? 'on' : ''} aria-pressed={i.sym === sym} onClick={() => pick(i.sym)}>
                <b>{i.sym}{open ? <span className="dot" title="Есть открытая позиция" /> : null}</b>
                <span>{p ? priceText(p.price) : '…'}</span>
                <span className={ch == null ? 'mute' : ch >= 0 ? 'up' : 'down'}>{pctText(ch)}</span>
              </button>
            );
          })}
        </nav>

        <section className="chart-card trade-chart" aria-label={`График ${sym}`}>
          <div className="chart-bar">
            <div className="inst-price">
              <b>{instrumentFor(sym).name} · {sym}/USD</b>
              <span className="big">{cur ? priceText(cur.price) : '…'}</span>
              <span className={changePct(cur) >= 0 ? 'up' : 'down'}>{pctText(changePct(cur))} за 24 ч</span>
              {q && <span className="mute small">продажа {priceText(q.bid)} · покупка {priceText(q.ask)}</span>}
            </div>
            <span className="tabs" role="group" aria-label="Период">
              {TIMEFRAMES.map((t) => (
                <button key={t.key} className={tf === t.key ? 'on' : ''} aria-pressed={tf === t.key} onClick={() => setTf(t.key)}>{t.label}</button>
              ))}
            </span>
          </div>
          {points ? (
            <PriceChart points={points} days={tfInfo.days} fmt={(v) => `$${priceText(v)}`} marks={marks} />
          ) : candles.status === 'error' ? (
            <p className="status err">Не удалось загрузить график ({candles.error}). <button onClick={candles.retry}>Повторить</button></p>
          ) : (
            <div className="chart-skel" aria-busy="true">Загружаем график…</div>
          )}
          <p className="mute small">Цены {live.src ? `${live.src}, ` : ''}обновляются каждые 3 секунды. Сделки демо: деньги ненастоящие.</p>
        </section>

        <OrderForm acc={acc} sym={sym} mids={mids} onOpen={(order) => {
          mutate((a) => openPosition(a, order, mids).acc);
        }} />
      </div>

      <section className="trade-bottom">
        <span className="tabs" role="tablist" aria-label="Позиции и история">
          <button role="tab" aria-selected={tab === 'pos'} className={tab === 'pos' ? 'on' : ''} onClick={() => setTab('pos')}>Открытые позиции ({acc.positions.length})</button>
          <button role="tab" aria-selected={tab === 'hist'} className={tab === 'hist' ? 'on' : ''} onClick={() => setTab('hist')}>История ({acc.history.length})</button>
        </span>
        {tab === 'pos' && acc.positions.length > 1 && (
          <button className="link" onClick={() => {
            if (!window.confirm('Закрыть все позиции по текущим ценам?')) return;
            mutate((a0) => {
              let a = a0;
              for (const p of a0.positions) if (mids[p.sym]) a = closePosition(a, p.id, mids).acc;
              return a;
            });
          }}>Закрыть все</button>
        )}
        {tab === 'pos'
          ? <Positions acc={acc} mids={mids} onSave={replace} onPick={pick} onClose={(id) => mutate((a) => closePosition(a, id, mids).acc)} />
          : <History acc={acc} />}
      </section>
    </article>
  );
}
