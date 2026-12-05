// WalletsPanel — портфель: свои кошельки (EVM, Solana, Bitcoin, TON, TRON) и монеты на них по данным блокчейна.
// Вошедшему кошельки хранятся в профиле, гостю — только в этом браузере. Адрес публичный: ключи и фразы не нужны.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { WALLET_CHAINS, MAX_WALLETS, guessWalletChain, isWalletAddress, walletChainName } from '../../lib/wallets.js';
import { authApi, fetchBalances, guestWallets, saveGuestWallets } from '../../lib/authApi.js';
import { shortAddr } from '../../lib/checkFormat.js';

const usd = (v) => (v == null ? '—' : v.toLocaleString('ru-RU', { style: 'currency', currency: 'USD', maximumFractionDigits: v >= 1000 ? 0 : 2 }));
// цена дешёвых токенов — со значащими цифрами: 0,0001234 $
const price = (v) => (v == null ? '—' : v >= 1 ? usd(v) : `${v.toLocaleString('ru-RU', { maximumSignificantDigits: 4 })} $`);
const amt = (v) => v.toLocaleString('ru-RU', { maximumSignificantDigits: v >= 1 ? 8 : 5 });
const EXPLORER = {
  evm: (a) => `https://debank.com/profile/${a}`, sol: (a) => `https://solscan.io/account/${a}`, btc: (a) => `https://mempool.space/address/${a}`,
  ton: (a) => `https://tonviewer.com/${a}`, tron: (a) => `https://tronscan.org/#/address/${a}`,
};

function AddWallet({ onAdd, count }) {
  const [address, setAddress] = useState('');
  const [chain, setChain] = useState('evm');
  const [label, setLabel] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const a = address.trim();
  const onAddr = (v) => { setAddress(v); setErr(null); const g = guessWalletChain(v.trim()); if (g) setChain(g); };
  async function submit(e) {
    e.preventDefault();
    if (!isWalletAddress(chain, a)) { setErr(`Это не похоже на адрес ${walletChainName(chain)}.`); return; }
    setBusy(true);
    try { await onAdd({ chain, address: a, label: label.trim() }); setAddress(''); setLabel(''); } catch (x) { setErr(x.message); }
    setBusy(false);
  }
  if (count >= MAX_WALLETS) return <p className="mute small">Добавлено {MAX_WALLETS} кошельков — это максимум.</p>;
  return (
    <form className="wallet-add" onSubmit={submit} aria-label="Добавить кошелёк">
      <label className="field grow"><span>Адрес кошелька</span>
        <input value={address} onChange={(e) => onAddr(e.target.value)} placeholder="0x…, bc1…, UQ…, T…, адрес Solana" spellCheck={false} autoComplete="off" aria-label="Адрес кошелька" />
      </label>
      <label className="field"><span>Сеть</span>
        <select value={chain} onChange={(e) => setChain(e.target.value)} aria-label="Сеть кошелька">
          {WALLET_CHAINS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label className="field"><span>Название <span className="mute">(необязательно)</span></span>
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={30} placeholder="например, Ledger" aria-label="Название кошелька" />
      </label>
      <button type="submit" className="primary" disabled={busy || !a}>Добавить</button>
      <p className="tool-hint wide">{WALLET_CHAINS.find((c) => c.id === chain)?.hint}. Нужен только публичный адрес — никогда не вводите сид-фразу и приватный ключ.</p>
      {err && <p className="status err wide" role="alert">{err}</p>}
    </form>
  );
}

function WalletCard({ w, data, onRemove, onReload }) {
  const [open, setOpen] = useState(true);
  const d = data?.d;
  return (
    <section className="wallet-card" aria-label={`Кошелёк ${w.label || shortAddr(w.address)}`}>
      <header>
        <span className="chip">{walletChainName(w.chain)}</span>
        <b>{w.label || shortAddr(w.address)}</b>
        <a className="mono small" href={EXPLORER[w.chain]?.(w.address)} target="_blank" rel="noopener noreferrer" title={w.address}>{shortAddr(w.address)}</a>
        <span className="wallet-total">{data?.loading && !d ? <span className="spinner" aria-label="Загружаем" /> : usd(d?.total)}</span>
        <button className="link" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? 'Свернуть' : 'Монеты'}</button>
        <button className="link" onClick={onReload} title="Обновить">↻</button>
        <button className="link danger" onClick={onRemove} aria-label={`Удалить кошелёк ${w.label || w.address}`}>✕</button>
      </header>
      {data?.error && <p className="status err">{data.error} <button className="link" onClick={onReload}>Повторить</button></p>}
      {open && d && (
        d.items.length ? (
          <table className="holdings">
            <thead><tr><th>Монета</th><th>Сеть</th><th className="num">Количество</th><th className="num">Цена</th><th className="num">Стоимость</th><th className="num">Доля</th></tr></thead>
            <tbody>
              {d.items.map((i, k) => (
                <tr key={`${i.net}:${i.sym}:${k}`}>
                  <td>{i.logo && <img src={i.logo} alt="" width="18" height="18" loading="lazy" />} <b>{i.sym}</b> <span className="mute small">{i.name}</span></td>
                  <td className="mute">{i.net}</td>
                  <td className="num">{amt(i.amount)}</td>
                  <td className="num">{price(i.price)}</td>
                  <td className="num"><b>{usd(i.value)}</b></td>
                  <td className="num mute">{d.total > 0 && i.value != null ? `${((i.value / d.total) * 100).toFixed(1).replace('.', ',')}%` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mute">Монет на кошельке не нашли.</p>
      )}
      {open && d && (d.hidden > 0 || d.failed.length > 0) && (
        <p className="mute small">
          {d.hidden > 0 && `Скрыто ${d.hidden} токенов без цены или дешевле цента (часто это спам-раздачи). `}
          {d.failed.length > 0 && `Не ответили: ${d.failed.join(', ')} — эти балансы могут быть неполными.`}
        </p>
      )}
    </section>
  );
}

export default function WalletsPanel({ user, onUser }) {
  const [guest, setGuest] = useState(guestWallets);
  const wallets = user ? user.wallets : guest;
  const [bal, setBal] = useState({}); // id → { loading, d, error }

  const load = useCallback((w) => {
    setBal((b) => ({ ...b, [w.id]: { ...b[w.id], loading: true, error: null } }));
    fetchBalances(w.chain, w.address).then(
      (d) => setBal((b) => ({ ...b, [w.id]: { loading: false, d, error: null } })),
      (e) => setBal((b) => ({ ...b, [w.id]: { ...b[w.id], loading: false, error: e.message } })),
    );
  }, []);
  const ids = wallets.map((w) => w.id).join(',');
  useEffect(() => { wallets.forEach((w) => { if (!bal[w.id]) load(w); }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [ids]);

  async function add(w) {
    if (user) { onUser(await authApi.addWallet(w)); return; }
    const same = guest.some((x) => x.chain === w.chain && x.address.toLowerCase() === w.address.toLowerCase());
    if (same) throw new Error('Этот кошелёк уже добавлен.');
    const next = [...guest, { ...w, id: Math.random().toString(36).slice(2, 10), addedAt: Date.now() }];
    setGuest(next);
    saveGuestWallets(next);
  }
  async function remove(w) {
    if (!window.confirm(`Убрать кошелёк ${w.label || w.address} из портфеля? Сам кошелёк и монеты на нём это не затронет.`)) return;
    if (user) { onUser(await authApi.removeWallet(w.id)); return; }
    const next = guest.filter((x) => x.id !== w.id);
    setGuest(next);
    saveGuestWallets(next);
  }

  // Итог: по монетам всех кошельков
  const summary = useMemo(() => {
    const by = {};
    let total = 0, loaded = 0;
    for (const w of wallets) {
      const d = bal[w.id]?.d;
      if (!d) continue;
      loaded++;
      total += d.total;
      for (const i of d.items) {
        if (i.value == null) continue;
        const k = i.sym.replace(/^W(ETH|BTC)$/, '$1').replace(/^(BTCB|cbBTC)$/, 'BTC').replace(/^USDC\.e$/, 'USDC').replace(/^USD₮$/, 'USDT');
        by[k] = (by[k] || 0) + i.value;
      }
    }
    const top = Object.entries(by).sort((a, b) => b[1] - a[1]);
    return { total, loaded, top: top.slice(0, 6), rest: top.slice(6).reduce((s, [, v]) => s + v, 0) };
  }, [wallets, bal]);

  return (
    <section className="coin-section wallets" aria-label="Портфель">
      <h2>Портфель</h2>
      <p className="mute">
        Добавьте адреса своих кошельков — покажем, какие монеты на них лежат и сколько они стоят.
        {user ? ' Кошельки сохранены в профиле.' : ' Без входа список хранится только в этом браузере.'}
      </p>
      {wallets.length > 0 && (
        <section className="pf-summary" aria-label="Итого по портфелю">
          <div><span>Всего</span><b>{usd(summary.total)}</b>{summary.loaded < wallets.length && <span className="mute small"> · считаем…</span>}</div>
          {summary.total > 0 && (
            <div className="pf-bar" role="img" aria-label="Доли монет">
              {summary.top.map(([s, v], k) => <span key={s} style={{ flexGrow: v, background: `var(--pf${k})` }} title={`${s}: ${usd(v)}`} />)}
              {summary.rest > 0 && <span style={{ flexGrow: summary.rest, background: 'var(--line)' }} title={`Остальное: ${usd(summary.rest)}`} />}
            </div>
          )}
          <ul className="pf-legend">
            {summary.top.map(([s, v], k) => (
              <li key={s}><i style={{ background: `var(--pf${k})` }} />{s} <b>{usd(v)}</b> <span className="mute">{((v / summary.total) * 100).toFixed(1).replace('.', ',')}%</span></li>
            ))}
          </ul>
        </section>
      )}
      {wallets.map((w) => <WalletCard key={w.id} w={w} data={bal[w.id]} onRemove={() => remove(w).catch(() => {})} onReload={() => load(w)} />)}
      <AddWallet onAdd={add} count={wallets.length} />
    </section>
  );
}
