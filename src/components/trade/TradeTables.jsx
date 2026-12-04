// TradeTables — низ терминала: открытые позиции, заявки и история сделок.
import { useState } from 'react';
import { ORDER_TYPES, REASONS, liquidationPrice, positionPnl } from '../../lib/demoTrading.js';
import { priceText, usd } from '../DemoSettings.jsx';

const pctText = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}%`);
export const timeText = (t) => new Date(t).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function StopsEditor({ pos, onSave, onClose }) {
  const [sl, setSl] = useState(pos.sl != null ? String(pos.sl) : '');
  const [tp, setTp] = useState(pos.tp != null ? String(pos.tp) : '');
  const [err, setErr] = useState(null);
  return (
    <form className="stops-edit" onSubmit={async (e) => {
      e.preventDefault();
      try { await onSave(sl, tp); onClose(); } catch (x) { setErr(x.message); }
    }}>
      <input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} placeholder="стоп-лосс" aria-label="Стоп-лосс" />
      <input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} placeholder="тейк-профит" aria-label="Тейк-профит" />
      <button type="submit">OK</button>
      <button type="button" className="link" onClick={onClose}>Отмена</button>
      {err && <span className="status err" role="alert">{err}</span>}
    </form>
  );
}

export function Positions({ acc, mids, onClose, onStops, onPick }) {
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
                    <StopsEditor pos={p} onSave={(sl, tp) => onStops(p.id, sl, tp)} onClose={() => setEdit(null)} />
                  ) : (
                    <button className="link" onClick={() => setEdit(p.id)} title="Изменить стоп-лосс и тейк-профит">
                      {p.sl != null ? priceText(p.sl) : '—'} / {p.tp != null ? priceText(p.tp) : '—'}
                    </button>
                  )}
                </td>
                <td>{liq ? priceText(liq) : '—'}</td>
                <td>
                  <button className={`close-btn ${pnl >= 0 ? 'up' : 'down'}`} onClick={() => onClose(p.id)} disabled={!mid} aria-label={`Закрыть позицию ${p.sym}`}>
                    Закрыть {mid ? usd(pnl, { sign: true }) : ''}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// Позиции по выбранной монете — под формой сделки: закрыть в одно нажатие
export function SymPositions({ acc, sym, mids, onClose }) {
  const list = acc.positions.filter((p) => p.sym === sym);
  if (!list.length) return null;
  const mid = mids[sym];
  return (
    <section className="sym-pos" aria-label={`Открытые позиции ${sym}`}>
      <h3>Открыто по {sym}</h3>
      {list.map((p) => {
        const pnl = mid ? positionPnl(p, mid, acc.spread) : null;
        const tone = pnl == null ? '' : pnl >= 0 ? 'up' : 'down';
        const side = p.side === 'buy' ? 'Покупка' : 'Продажа';
        return (
          <div className="sym-pos-row" key={p.id}>
            <span><b className={p.side === 'buy' ? 'up' : 'down'}>{side} {p.leverage}×</b> · залог {usd(p.margin)}</span>
            <button className={tone} onClick={() => onClose(p.id)} disabled={!mid} aria-label={`Закрыть ${side.toLowerCase()} ${sym} ${p.leverage}×`}>Закрыть</button>
            <span className={tone}>{pnl == null ? '…' : `${usd(pnl, { sign: true })} (${pctText((pnl / p.margin) * 100)})`}</span>
          </div>
        );
      })}
    </section>
  );
}

export function Orders({ acc, mids, onCancel, onPick }) {
  if (!acc.orders.length) return <p className="mute">Заявок нет. Во вкладке «По цене» можно поставить заявку: сделка откроется сама, когда цена дойдёт до нужной.</p>;
  return (
    <div className="wrap">
      <table className="pos-table">
        <thead><tr><th>Инструмент</th><th>Заявка</th><th>Цена</th><th>До цены</th><th>Залог</th><th>Стопы</th><th>Поставлена</th><th /></tr></thead>
        <tbody>
          {acc.orders.map((o) => {
            const mid = mids[o.sym];
            return (
              <tr key={o.id}>
                <td><button className="link" onClick={() => onPick(o.sym)}>{o.sym}</button></td>
                <td className={o.side === 'buy' ? 'up' : 'down'}>{ORDER_TYPES[`${o.side}-${o.type}`]} {o.leverage}×</td>
                <td>{priceText(o.price)}</td>
                <td>{mid ? pctText((o.price / mid - 1) * 100) : '…'}</td>
                <td>{usd(o.margin)}</td>
                <td>{o.sl != null ? priceText(o.sl) : '—'} / {o.tp != null ? priceText(o.tp) : '—'}</td>
                <td>{timeText(o.createdAt)}</td>
                <td><button onClick={() => onCancel(o.id)}>Снять</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function History({ acc }) {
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

// Уведомления о том, что произошло на сервере: стоп, цель, стоп-аут, исполненная заявка
export function noteText(e) {
  if (e.type === 'filled') return `${e.sym}: заявка исполнена — ${e.side === 'buy' ? 'покупка' : 'продажа'} по ${priceText(e.price)}`;
  if (e.type === 'cancelled') return `${e.sym}: заявка по ${priceText(e.price)} отменена — не хватило свободных средств`;
  return `${e.sym}: ${REASONS[e.reason]} — ${usd(e.pnl, { sign: true })}`;
}

export function Notes({ notes, onDismiss }) {
  if (!notes.length) return null;
  return (
    <ul className="trade-notes" aria-live="polite">
      {notes.map((n) => (
        <li key={n.key} className={n.type === 'close' ? (n.pnl >= 0 ? 'up' : 'down') : 'info'}>
          <span>{noteText(n)} <span className="mute small">· {n.account}, {timeText(n.t)}</span></span>
          <button className="x" aria-label="Скрыть" onClick={() => onDismiss(n)}>×</button>
        </li>
      ))}
      {notes.length > 1 && <li className="notes-all"><button className="link" onClick={() => onDismiss(null)}>Скрыть все</button></li>}
    </ul>
  );
}
