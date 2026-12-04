// WhatIfCalc — «Что если вложить $N»: сколько реально получите и вернёте с учётом налогов и проскальзывания.
// Два режима:
//   без tokens — поле для любого адреса токена (страница «Что если»);
//   tokens = [{ chain, address }] — выбор из контрактов монеты (страница монеты).
import { useState } from 'react';
import { getWhatIf } from '../lib/extra.js';
import { isValidAddress, chainLabel } from '../lib/chains.js';
import { shortAddr } from '../lib/checkFormat.js';
import { MAX_AMOUNT, MIN_AMOUNT, parseAmount, whatifView } from '../lib/whatifFormat.js';
import TokenField from './TokenField.jsx';

export default function WhatIfCalc({ tokens = null }) {
  const [tok, setTok] = useState(() => (tokens && tokens[0] ? { ...tokens[0] } : { chain: 'eth', address: '' }));
  const [amount, setAmount] = useState('100');
  const [state, setState] = useState({ status: 'idle' });

  async function submit(e) {
    e.preventDefault();
    const addr = tok.address.trim();
    const n = parseAmount(amount);
    if (!isValidAddress(tok.chain, addr)) { setState({ status: 'error', message: 'Нужен адрес контракта токена.' }); return; }
    if (n === null || n < MIN_AMOUNT || n > MAX_AMOUNT) {
      setState({ status: 'error', message: `Сумма должна быть от $${MIN_AMOUNT} до $${MAX_AMOUNT.toLocaleString('ru-RU')}.` });
      return;
    }
    setState({ status: 'loading' });
    try {
      const resp = await getWhatIf(tok.chain, addr, n);
      setState({ status: 'ok', view: whatifView(resp), who: `${shortAddr(resp.address || addr)} · ${chainLabel(resp.chain || tok.chain)}` });
    } catch (err) {
      setState({ status: 'error', message: (err && err.message) || 'Не получилось посчитать. Попробуйте ещё раз.' });
    }
  }

  function pickChain(chain) {
    const t = tokens.find((x) => x.chain === chain);
    if (t) { setTok({ ...t }); setState({ status: 'idle' }); }
  }

  const v = state.status === 'ok' ? state.view : null;
  return (
    <>
      <form className="compare-form" onSubmit={submit}>
        {tokens ? (
          tokens.length > 1 && (
            <label className="field">
              <span>Сеть, в которой покупаете</span>
              <select value={tok.chain} onChange={(e) => pickChain(e.target.value)}>
                {tokens.map((t) => <option key={t.chain} value={t.chain}>{t.symbol ? `${t.symbol} · ` : ''}{chainLabel(t.chain)} · {shortAddr(t.address)}</option>)}
              </select>
            </label>
          )
        ) : (
          <TokenField label="Адрес токена" value={tok} onChange={setTok} />
        )}
        <label className="field">
          <span>Сумма, $</span>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <button type="submit" className="primary" disabled={state.status === 'loading'}>
          {state.status === 'loading' ? 'Считаем…' : 'Посчитать'}
        </button>
      </form>
      {state.status === 'error' && <p className="status err" role="alert">{state.message}</p>}
      {v && v.unknown && <p className="status" role="status">По этому токену данных пока мало, посчитать честно не получится.</p>}
      {v && !v.unknown && (
        <section className={`result ${v.cannotSell ? 'risk-high' : 'risk-low'}`} aria-live="polite">
          <div className="meta">{state.who}</div>
          <dl className="cmp-facts">
            <dt>Вложить</dt><dd>{v.amount}</dd>
            <dt>Налог на покупку</dt><dd>{v.buyTax}{v.impact && <> · цена сдвигается на {v.impact}</>}</dd>
            <dt>В токенах окажется на</dt><dd>{v.holding}</dd>
            <dt>Налог на продажу</dt><dd>{v.sellTax}</dd>
            <dt>Вернётся при продаже</dt><dd>{v.cannotSell ? 'скорее всего ничего' : `${v.back} (потеря около ${v.loss})`}</dd>
          </dl>
          {v.cannotSell && <p className="alert-note">Продать обратно, скорее всего, не получится (или заберут почти всю сумму). Вложенные деньги можно считать потерянными.</p>}
          {v.warnings.map((w) => <p key={w} className="alert-note">{w}</p>)}
          {v.safeAmount && <p className="alert-note">Чтобы цена сдвигалась не больше чем на 1%, вкладывайте до {v.safeAmount}.</p>}
          <p className="cats-note">Это грубая оценка, не гарантия: реальная цена зависит от сети, комиссий и момента сделки.</p>
        </section>
      )}
    </>
  );
}
