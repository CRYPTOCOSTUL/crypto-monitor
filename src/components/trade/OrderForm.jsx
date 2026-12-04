// OrderForm — заявка в терминале: «по рынку» открывает сделку сразу, «по цене» ставит отложенную заявку
// (лимитную или на пробое — тип зависит от цены относительно рынка).
import { useEffect, useMemo, useState } from 'react';
import {
  MIN_MARGIN, ORDER_TYPES, accountState, liquidationPrice, openPosition, orderPreview, orderType, quote,
} from '../../lib/demoTrading.js';
import { LeverageSelect, priceText, spreadText, usd } from '../DemoSettings.jsx';

const num = (v) => Number(String(v ?? '').replace(',', '.').replace(/\s/g, ''));
const plain = (v) => priceText(v).replace(/\s/g, '');

export default function OrderForm({ acc, sym, mids, onSubmit, suggestLev = null }) {
  const [kind, setKind] = useState('market'); // market | pending
  const [side, setSide] = useState('buy');
  const [margin, setMargin] = useState('100');
  const [leverage, setLeverage] = useState(Math.min(10, acc.leverage));
  const [price, setPrice] = useState('');
  const [sl, setSl] = useState('');
  const [tp, setTp] = useState('');
  const [msg, setMsg] = useState(null);
  const [sending, setSending] = useState(false);
  useEffect(() => { if (leverage > acc.leverage) setLeverage(acc.leverage); }, [acc.leverage, leverage]);
  useEffect(() => { setSl(''); setTp(''); setPrice(''); setMsg(null); }, [sym]);

  const mid = mids[sym];
  const q = mid ? quote(mid, acc.spread) : null;
  const st = accountState(acc, mids);
  const m = num(margin);
  const at = kind === 'pending' ? num(price) : null;
  const type = kind === 'pending' && mid && at > 0 ? orderType(side, at, mid, acc.spread) : null;
  const pv = mid && m > 0 ? orderPreview(acc, { sym, side, margin: m, leverage }, kind === 'pending' && at > 0 ? at : mid) : null;
  // для заявки цена входа — цена заявки, для рынка — ask/bid
  const entry = kind === 'pending' ? (at > 0 ? at : null) : pv?.price;
  const liq = useMemo(() => {
    if (!pv || kind !== 'market') return null;
    try {
      const r = openPosition(acc, { sym, side, margin: m, leverage }, mids);
      return liquidationPrice(r.acc, r.pos.id, mids);
    } catch { return null; }
  }, [acc, sym, side, m, leverage, mids, pv, kind]);

  // быстрые стопы от цены входа: стоп −2%, цель +4% (для продажи наоборот)
  const base = kind === 'pending' && at > 0 ? at : mid;
  const quick = (k) => {
    if (!base) return;
    const dir = side === 'buy' ? 1 : -1;
    const v = k === 'sl' ? base * (1 - dir * 0.02) : base * (1 + dir * 0.04);
    if (k === 'sl') setSl(plain(v)); else setTp(plain(v));
  };

  async function submit(e) {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    setMsg(null);
    const order = { sym, side, margin: m, leverage, sl, tp, ...(kind === 'pending' ? { price: at } : {}) };
    try {
      await onSubmit(kind === 'pending' ? 'place' : 'open', order);
      setMsg({
        ok: true,
        text: kind === 'pending'
          ? `Заявка поставлена: ${ORDER_TYPES[`${side}-${type}`]} ${sym} по ${priceText(at)}`
          : `${side === 'buy' ? 'Куплено' : 'Продано'}: ${sym} на ${usd(pv.notional)}`,
      });
      setSl(''); setTp(''); setPrice('');
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setSending(false);
    }
  }

  const per1 = pv ? pv.notional / 100 : null;
  const verb = side === 'buy' ? 'Купить' : 'Продать';
  return (
    <form className="order-form" onSubmit={submit} aria-label="Новая сделка">
      <span className="tabs order-kind" role="group" aria-label="Тип заявки">
        <button type="button" className={kind === 'market' ? 'on' : ''} aria-pressed={kind === 'market'} onClick={() => setKind('market')}>По рынку</button>
        <button type="button" className={kind === 'pending' ? 'on' : ''} aria-pressed={kind === 'pending'} onClick={() => { setKind('pending'); if (!price && mid) setPrice(plain(mid)); }}>По цене</button>
      </span>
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

      {kind === 'pending' && (
        <>
          <label className="field">
            <span>Цена заявки</span>
            <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Цена заявки" />
          </label>
          <p className="tool-hint order-type">
            {type === 'limit' && side === 'buy' && `Покупка по лимиту: откроется, когда цена опустится до ${priceText(at)}.`}
            {type === 'stop' && side === 'buy' && `Покупка на пробое: откроется, когда цена поднимется до ${priceText(at)}.`}
            {type === 'limit' && side === 'sell' && `Продажа по лимиту: откроется, когда цена поднимется до ${priceText(at)}.`}
            {type === 'stop' && side === 'sell' && `Продажа на пробое: откроется, когда цена опустится до ${priceText(at)}.`}
            {!type && 'Укажите цену выше или ниже рыночной. Заявку проверяет сервер раз в минуту — даже когда сайт закрыт.'}
          </p>
        </>
      )}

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
      {suggestLev != null && leverage > suggestLev && (
        <p className="tool-hint warn-text">При текущей волатильности разумное плечо — до {suggestLev}×.</p>
      )}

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
          <dt>Размер позиции</dt><dd>{usd(pv.notional)} · {(pv.notional / (entry || pv.price)).toLocaleString('ru-RU', { maximumSignificantDigits: 6 })} {sym}</dd>
          <dt>Цена входа</dt><dd>{entry ? priceText(entry) : '—'}</dd>
          <dt>Движение цены на 1%</dt><dd>±{usd(per1)} ({leverage.toLocaleString('ru-RU')}% залога)</dd>
          <dt>Спред стоит</dt><dd>{usd(pv.spreadCost)}</dd>
          {kind === 'market' && <><dt>Стоп-аут при цене</dt><dd>{liq ? `≈ ${priceText(liq)}` : 'не дойдёт'}</dd></>}
        </dl>
      )}

      <button type="submit" className={`primary submit ${side}`} disabled={sending || !mid || !(m >= MIN_MARGIN) || (kind === 'pending' && !type)}>
        {sending ? 'Отправляем…' : kind === 'pending'
          ? `Поставить заявку: ${verb.toLowerCase()} ${sym}${at > 0 ? ` по ${priceText(at)}` : ''}`
          : `${verb} ${sym}${q ? ` по ${priceText(side === 'buy' ? q.ask : q.bid)}` : ''}`}
      </button>
      {msg && <p className={`status${msg.ok ? ' ok' : ' err'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </form>
  );
}
