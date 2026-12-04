// AccountPage — личный кабинет: демо-счета, их настройки (плечо, спред) и результаты.
// Счета хранятся в этом браузере (localStorage): регистрация не нужна, но на другом устройстве их не будет.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { INSTRUMENTS, MAX_ACCOUNTS, REASONS, accountState, resetAccount, stats, updateSettings } from '../lib/demoTrading.js';
import { useDemoStore, useDemoTicker, useLivePrices } from '../hooks/useDemo.js';
import { LeverageHint, LeverageSelect, NewAccountForm, SpreadField, spreadText, usd } from '../components/DemoSettings.jsx';

const SYMS = INSTRUMENTS.map((i) => i.sym);
const dateRu = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

function Settings({ acc, onSave, onClose }) {
  const [name, setName] = useState(acc.name);
  const [leverage, setLeverage] = useState(acc.leverage);
  const [spread, setSpread] = useState(acc.spread);
  const [error, setError] = useState(null);
  function save(e) {
    e.preventDefault();
    try { onSave(updateSettings(acc, { name, leverage, spread })); onClose(); } catch (err) { setError(err.message); }
  }
  return (
    <form className="demo-form inner" onSubmit={save}>
      <label className="field"><span>Название</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></label>
      <LeverageSelect value={leverage} onChange={setLeverage} label="Кредитное плечо (наибольшее для сделок)" />
      <LeverageHint leverage={leverage} />
      <SpreadField value={spread} onChange={setSpread} />
      {acc.positions.length > 0 && (
        <p className="tool-hint">Открытые позиции сохранят своё плечо. Новый спред сразу меняет цену, по которой они закроются.</p>
      )}
      {error && <p className="status err" role="alert">{error}</p>}
      <div className="row">
        <button type="submit" className="primary">Сохранить</button>
        <button type="button" onClick={onClose}>Отмена</button>
      </div>
    </form>
  );
}

function AccountCard({ acc, active, mids, onTrade, onSave, onReset, onDelete }) {
  const [editing, setEditing] = useState(false);
  const st = accountState(acc, mids);
  const s = stats(acc);
  const ret = ((st.equity - acc.start) / acc.start) * 100;
  return (
    <section className={`demo-card${active ? ' active' : ''}`} aria-label={acc.name}>
      <header className="demo-card-head">
        <h2>{acc.name}</h2>
        {active && <span className="badge">выбран для торговли</span>}
        <span className="mute small">открыт {dateRu(acc.createdAt)}</span>
      </header>
      <div className="demo-figures">
        <div><span>Средства</span><b>{usd(st.equity)}</b></div>
        <div><span>Результат</span><b className={ret >= 0 ? 'up' : 'down'}>{usd(st.equity - acc.start, { sign: true })} ({ret >= 0 ? '+' : '−'}{Math.abs(ret).toFixed(2).replace('.', ',')}%)</b></div>
        <div><span>Баланс</span><b>{usd(acc.balance)}</b></div>
        <div><span>Открыто позиций</span><b>{acc.positions.length}</b></div>
        <div><span>Плечо</span><b>до {acc.leverage}×</b></div>
        <div><span>Спред</span><b>{spreadText(acc.spread)}</b></div>
        <div><span>Сделок</span><b>{s.trades}{s.winRate != null ? ` · ${Math.round(s.winRate)}% в плюс` : ''}</b></div>
      </div>
      {acc.history.length > 0 && (
        <ul className="demo-last">
          {acc.history.slice(0, 3).map((t) => (
            <li key={t.id}>
              <span>{t.side === 'buy' ? 'Покупка' : 'Продажа'} {t.sym} ×{t.leverage}</span>
              <span className="mute">{REASONS[t.reason]}</span>
              <b className={t.pnl >= 0 ? 'up' : 'down'}>{usd(t.pnl, { sign: true })}</b>
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <Settings acc={acc} onSave={onSave} onClose={() => setEditing(false)} />
      ) : (
        <div className="row">
          <button className="primary" onClick={onTrade}>Торговать</button>
          <button onClick={() => setEditing(true)}>Плечо и спред</button>
          <button onClick={onReset}>Начать заново</button>
          <button className="link danger" onClick={onDelete}>Удалить</button>
        </div>
      )}
    </section>
  );
}

export default function AccountPage() {
  const { store, update } = useDemoStore();
  const { mids, error } = useLivePrices(store.accounts.some((a) => a.positions.length) ? SYMS : []);
  useDemoTicker(update, mids);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const { accounts } = store;
  const activeId = store.active ?? accounts[0]?.id;

  const replace = (acc) => update((s) => ({ ...s, accounts: s.accounts.map((a) => (a.id === acc.id ? acc : a)) }));
  const create = (acc) => {
    update((s) => ({ active: acc.id, accounts: [...s.accounts, acc] }));
    setAdding(false);
  };

  return (
    <article className="account-page">
      <header>
        <h1>Личный кабинет</h1>
        <Link className="button primary" to="/trade">Торговать</Link>
      </header>
      <p className="lead">
        Демо-счета, чтобы попробовать себя в роли трейдера: деньги ненастоящие, сделки нигде не исполняются,
        но цены — живые рыночные. Счета хранятся в этом браузере.
      </p>

      {accounts.length === 0 || adding ? (
        <NewAccountForm count={accounts.length} onCreate={create} onCancel={accounts.length ? () => setAdding(false) : null} />
      ) : (
        accounts.length < MAX_ACCOUNTS && (
          <p><button onClick={() => setAdding(true)}>＋ Открыть ещё один демо-счёт</button></p>
        )
      )}

      {error && accounts.some((a) => a.positions.length) && <p className="status err">Котировки не обновляются: {error}</p>}

      {accounts.map((acc) => (
        <AccountCard
          key={acc.id}
          acc={acc}
          active={acc.id === activeId}
          mids={mids}
          onTrade={() => { update((s) => ({ ...s, active: acc.id })); navigate('/trade'); }}
          onSave={replace}
          onReset={() => {
            if (window.confirm(`Начать «${acc.name}» заново? Позиции и история удалятся, баланс вернётся к ${usd(acc.start)}.`)) replace(resetAccount(acc));
          }}
          onDelete={() => {
            if (window.confirm(`Удалить «${acc.name}» вместе с историей сделок?`)) {
              update((s) => {
                const rest = s.accounts.filter((a) => a.id !== acc.id);
                return { active: s.active === acc.id ? rest[0]?.id ?? null : s.active, accounts: rest };
              });
            }
          }}
        />
      ))}

      <p className="mute small">
        Это тренажёр, а не инвестиционный совет. В демо нет комиссий за перенос позиций и проскальзывания крупных заявок,
        а стопы проверяются, только пока сайт открыт: на реальном рынке результат может быть хуже.
      </p>
    </article>
  );
}
