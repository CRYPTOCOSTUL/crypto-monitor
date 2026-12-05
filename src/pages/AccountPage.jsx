// AccountPage — личный кабинет: вкладки «Демо-счета», «Портфель» (кошельки) и «Профиль» (вход, телефон, пароль).
// Счета хранятся на сервере. Вошедшему они принадлежат профилю; гостю — секретному ключу браузера.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { INSTRUMENTS, MAX_ACCOUNTS, REASONS, accountState, stats } from '../lib/demoTrading.js';
import { KEY_RE, getKey, setKey } from '../lib/demoApi.js';
import { useDemo, useLivePrices } from '../hooks/useDemo.js';
import { useAuth } from '../hooks/useAuth.js';
import ProfilePanel from '../components/account/ProfilePanel.jsx';
import WalletsPanel from '../components/account/WalletsPanel.jsx';
import { Notes } from '../components/trade/TradeTables.jsx';
import { LeverageHint, LeverageSelect, NewAccountForm, SpreadField, spreadText, usd } from '../components/DemoSettings.jsx';

const SYMS = INSTRUMENTS.map((i) => i.sym);
const dateRu = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const retText = (r) => `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2).replace('.', ',')}%`;

function Settings({ acc, onSave, onClose }) {
  const [name, setName] = useState(acc.name);
  const [leverage, setLeverage] = useState(acc.leverage);
  const [spread, setSpread] = useState(acc.spread);
  const [nick, setNick] = useState(acc.nick || '');
  const [pub, setPub] = useState(!!acc.public);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try { await onSave({ name, leverage, spread, nick, public: pub && !!nick.trim() }); onClose(); } catch (err) { setError(err.message); setSaving(false); }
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
      <fieldset className="leader-opt">
        <legend>Рейтинг демо-трейдеров</legend>
        <label className="field">
          <span>Ник в рейтинге</span>
          <input value={nick} onChange={(e) => setNick(e.target.value)} maxLength={24} placeholder="например, Волк с Уолл-стрит" aria-label="Ник в рейтинге" />
        </label>
        <label className="check">
          <input type="checkbox" checked={pub && !!nick.trim()} disabled={!nick.trim()} onChange={(e) => setPub(e.target.checked)} />
          <span>Участвовать в рейтинге недели</span>
        </label>
        <p className="tool-hint">В рейтинге видны только ник, доходность за неделю, число сделок и плечо счёта.</p>
      </fieldset>
      {error && <p className="status err" role="alert">{error}</p>}
      <div className="row">
        <button type="submit" className="primary" disabled={saving}>Сохранить</button>
        <button type="button" onClick={onClose}>Отмена</button>
      </div>
    </form>
  );
}

function AccountCard({ acc, active, mids, onTrade, onSave, onReset, onDelete }) {
  const [editing, setEditing] = useState(false);
  // пока котировки не пришли, берём оценку сервера
  const st = Object.keys(mids).length ? accountState(acc, mids) : { equity: acc.equity ?? acc.balance };
  const s = stats(acc);
  const ret = ((st.equity - acc.start) / acc.start) * 100;
  const weekRet = acc.week?.equity > 0 ? (st.equity / acc.week.equity - 1) * 100 : null;
  return (
    <section className={`demo-card${active ? ' active' : ''}`} aria-label={acc.name}>
      <header className="demo-card-head">
        <h2>{acc.name}</h2>
        {active && <span className="badge">выбран для торговли</span>}
        {acc.public && acc.nick && <span className="badge leader">🏆 в рейтинге как «{acc.nick}»</span>}
        <span className="mute small">открыт {dateRu(acc.createdAt)}</span>
      </header>
      <div className="demo-figures">
        <div><span>Средства</span><b>{usd(st.equity)}</b></div>
        <div><span>Результат</span><b className={ret >= 0 ? 'up' : 'down'}>{usd(st.equity - acc.start, { sign: true })} ({retText(ret)})</b></div>
        {weekRet != null && <div><span>За неделю</span><b className={weekRet >= 0 ? 'up' : 'down'}>{retText(weekRet)}</b></div>}
        <div><span>Баланс</span><b>{usd(acc.balance)}</b></div>
        <div><span>Позиций · заявок</span><b>{acc.positions.length} · {acc.orders.length}</b></div>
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
          <button onClick={() => setEditing(true)}>Настройки и рейтинг</button>
          <button onClick={onReset}>Начать заново</button>
          <button className="link danger" onClick={onDelete}>Удалить</button>
        </div>
      )}
    </section>
  );
}

// Доступ с других устройств: секретный ключ профиля
function KeyBox({ onChanged }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [entering, setEntering] = useState(false);
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  const key = getKey();
  const link = `${window.location.origin}${window.location.pathname}#/account?key=${key}`;
  async function copy(v) {
    try { await navigator.clipboard.writeText(v); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setShown(true); }
  }
  function use(e) {
    e.preventDefault();
    try { setKey(text); setErr(null); setEntering(false); setText(''); onChanged(); } catch (x) { setErr(x.message); }
  }
  return (
    <section className="coin-section key-box" aria-label="Доступ с других устройств">
      <h2>Доступ с других устройств</h2>
      <p>
        Регистрация не нужна: ваши счета привязаны к секретному ключу этого браузера. Откройте ссылку ниже на телефоне
        или другом компьютере — там будут те же счета. Не публикуйте ключ: с ним можно торговать вашими демо-счетами.
      </p>
      <div className="key-row">
        <code className="mono">{shown ? key : `${key.slice(0, 4)}${'•'.repeat(16)}${key.slice(-4)}`}</code>
        <button onClick={() => setShown((v) => !v)}>{shown ? 'Скрыть' : 'Показать'}</button>
        <button onClick={() => copy(link)}>{copied ? 'Скопировано ✓' : 'Скопировать ссылку'}</button>
      </div>
      {entering ? (
        <form className="key-row" onSubmit={use}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="ключ с другого устройства" aria-label="Ключ с другого устройства" />
          <button type="submit" className="primary">Открыть счета</button>
          <button type="button" className="link" onClick={() => setEntering(false)}>Отмена</button>
        </form>
      ) : (
        <p><button className="link" onClick={() => setEntering(true)}>У меня уже есть ключ с другого устройства</button></p>
      )}
      {err && <p className="status err" role="alert">{err}</p>}
      <p className="mute small">Если сменить ключ, счета текущего ключа останутся на сервере — вернуться к ним можно по старому ключу. Сохраните его, прежде чем менять.</p>
    </section>
  );
}

const TABS = [
  { key: 'demo', label: 'Демо-счета' },
  { key: 'wallets', label: 'Портфель' },
  { key: 'profile', label: 'Профиль' },
];

// Гость: предложение войти, чтобы счета и кошельки были в профиле
function GuestBanner() {
  return (
    <section className="guest-banner" aria-label="Вход в профиль">
      <div>
        <b>Войдите или зарегистрируйтесь</b>
        <p className="mute small">Почта или Telegram (с номером телефона). Демо-счета этого браузера перейдут в профиль и откроются на любом устройстве.</p>
      </div>
      <Link className="button primary" to="/login">Войти</Link>
      <Link className="button" to="/login?mode=register">Регистрация</Link>
    </section>
  );
}

export default function AccountPage() {
  const demo = useDemo();
  const auth = useAuth();
  const user = auth.status === 'user' ? auth.user : null;
  const { accounts } = demo;
  const anyOpen = accounts.some((a) => a.positions.length);
  const { mids, error } = useLivePrices(anyOpen ? SYMS : []);
  const [adding, setAdding] = useState(false);
  const [actErr, setActErr] = useState(null);
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some((t) => t.key === sp.get('tab')) ? sp.get('tab') : 'demo';
  const setTab = (k) => { const n = new URLSearchParams(sp); if (k === 'demo') n.delete('tab'); else n.set('tab', k); setSp(n, { replace: true }); };

  // Ссылка с ключом с другого устройства: #/account?key=…
  const incoming = sp.get('key');
  useEffect(() => {
    if (!incoming) return;
    const clean = () => { sp.delete('key'); setSp(sp, { replace: true }); };
    if (!KEY_RE.test(incoming) || incoming === getKey()) { clean(); return; }
    if (window.confirm('Открыть демо-счета по ключу из ссылки? Текущий ключ этого браузера будет заменён — сохраните его, если на нём есть счета.')) {
      setKey(incoming);
      demo.refresh();
    }
    clean();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const safe = async (fn) => { setActErr(null); try { return await demo.act(fn); } catch (e) { setActErr(e.message); throw e; } };
  const create = async (a) => {
    const d = await demo.act((api) => api.create(a));
    const made = d.accounts[d.accounts.length - 1];
    if (made) demo.setActive(made.id);
    setAdding(false);
  };

  return (
    <article className="account-page">
      <header>
        <h1>Личный кабинет{user ? <span className="mute hello">, {user.name}</span> : ''}</h1>
        <Link className="button" to="/leaders">🏆 Рейтинг недели</Link>
        <Link className="button primary" to="/trade">Торговать</Link>
      </header>
      {auth.status === 'guest' && <GuestBanner />}

      <span className="tabs account-tabs" role="tablist" aria-label="Разделы кабинета">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </span>

      {tab === 'profile' && (
        user ? (
          <ProfilePanel user={user} onUser={auth.setUser} onLogout={async () => { await auth.logout(); demo.refresh(); }} />
        ) : auth.status === 'loading' ? <div className="sk" style={{ height: 160 }} /> : (
          <p className="mute">Профиль появится после входа. <Link to="/login">Войти или зарегистрироваться</Link></p>
        )
      )}

      {tab === 'wallets' && auth.status !== 'loading' && <WalletsPanel user={user} onUser={auth.setUser} />}

      {tab === 'demo' && (<>
      <p className="lead">
        Демо-счета, чтобы попробовать себя в роли трейдера: деньги ненастоящие, сделки нигде не исполняются,
        но цены — живые рыночные. Счета хранятся на сервере: стопы и заявки срабатывают, даже когда сайт закрыт.
      </p>

      {demo.status === 'loading' && !accounts.length && <><div className="sk sk-line" /><div className="sk" style={{ height: 160 }} /></>}
      {demo.status === 'error' && !accounts.length && (
        <p className="status err">Не удалось загрузить демо-счета: {demo.error}. <button className="link" onClick={demo.refresh}>Повторить</button></p>
      )}

      <Notes notes={demo.notes} onDismiss={demo.dismiss} />

      {demo.status === 'ok' && (accounts.length === 0 || adding) ? (
        <NewAccountForm count={accounts.length} onCreate={create} onCancel={accounts.length ? () => setAdding(false) : null} />
      ) : (
        accounts.length > 0 && accounts.length < MAX_ACCOUNTS && (
          <p><button onClick={() => setAdding(true)}>＋ Открыть ещё один демо-счёт</button></p>
        )
      )}

      {error && anyOpen && <p className="status err">Котировки не обновляются: {error}</p>}
      {actErr && <p className="status err" role="alert">{actErr}</p>}

      {accounts.map((acc) => (
        <AccountCard
          key={acc.id}
          acc={acc}
          active={acc.id === demo.active?.id}
          mids={mids}
          onTrade={() => { demo.setActive(acc.id); navigate('/trade'); }}
          onSave={(patch) => demo.act((api) => api.settings(acc.id, patch))}
          onReset={() => {
            if (window.confirm(`Начать «${acc.name}» заново? Позиции, заявки и история удалятся, баланс вернётся к ${usd(acc.start)}.`)) safe((api) => api.reset(acc.id)).catch(() => {});
          }}
          onDelete={() => {
            if (window.confirm(`Удалить «${acc.name}» вместе с историей сделок?`)) safe((api) => api.remove(acc.id)).catch(() => {});
          }}
        />
      ))}

      {demo.status === 'ok' && !user && auth.status !== 'loading' && <KeyBox onChanged={demo.refresh} />}
      {user && <p className="mute small">Счета сохранены в профиле: войдите на любом устройстве — они будут там.</p>}

      <p className="mute small">
        Это тренажёр, а не инвестиционный совет. В демо нет комиссий за перенос позиций и проскальзывания крупных заявок,
        а стопы на сервере проверяются по минутным свечам: на реальном рынке результат может быть хуже.
      </p>
      </>)}
    </article>
  );
}
