// ComparePage — сравнение двух токенов: у кого риск ниже.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { checkToken } from '../lib/api.js';
import { isValidAddress, chainLabel } from '../lib/chains.js';
import { levelInfo, shortAddr, fmtUsd, fmtPercent, fmtCount } from '../lib/checkFormat.js';
import { catWord } from '../components/ResultCard.jsx';
import { categoryRows, compareWinner, WINNER_TEXT } from '../lib/compare.js';
import TokenField from '../components/TokenField.jsx';
import Disclaimer from '../components/Disclaimer.jsx';

const EMPTY = { chain: 'eth', address: '' };

function Side({ tag, data, win }) {
  const info = levelInfo(data.level);
  const d = data.details;
  return (
    <section className={`result risk-${data.level} cmp-side${win ? ' cmp-win' : ''}`}>
      <div className="result-head">
        <div className="light" aria-hidden="true">{info.emoji}</div>
        <div>
          <div className="verdict">Токен {tag}</div>
          <div className="meta">{info.label}{data.level !== 'unknown' && <> · оценка {data.score} из 100</>}</div>
        </div>
      </div>
      <div className="addr" title={data.address}>{shortAddr(data.address)} · {chainLabel(data.chain)}</div>
      <dl className="cmp-facts">
        <dt>Деньги в пуле</dt><dd>{fmtUsd(d.liquidityUsd)}</dd>
        <dt>Налог на покупку / продажу</dt><dd>{fmtPercent(d.buyTax)} / {fmtPercent(d.sellTax)}</dd>
        <dt>Владельцев токена</dt><dd>{fmtCount(d.holders)}</dd>
      </dl>
      <Link to={`/check/${data.chain}/${data.address}`}>Полная проверка</Link>
    </section>
  );
}

export default function ComparePage() {
  const [a, setA] = useState(EMPTY);
  const [b, setB] = useState(EMPTY);
  const [state, setState] = useState({ status: 'idle' });

  async function submit(e) {
    e.preventDefault();
    const aa = a.address.trim(), bb = b.address.trim();
    if (!isValidAddress(a.chain, aa) || !isValidAddress(b.chain, bb)) {
      setState({ status: 'error', message: 'Проверьте оба адреса: нужен адрес контракта токена.' });
      return;
    }
    if (a.chain === b.chain && aa.toLowerCase() === bb.toLowerCase()) {
      setState({ status: 'error', message: 'Это один и тот же токен. Вставьте два разных адреса.' });
      return;
    }
    setState({ status: 'loading' });
    try {
      const [ra, rb] = await Promise.all([checkToken(a.chain, aa), checkToken(b.chain, bb)]);
      setState({ status: 'ok', ra, rb });
    } catch (err) {
      setState({ status: 'error', message: (err && err.message) || 'Не получилось сравнить. Попробуйте ещё раз.' });
    }
  }

  const winner = state.status === 'ok' ? compareWinner(state.ra, state.rb) : null;
  const rows = state.status === 'ok' ? categoryRows(state.ra, state.rb) : [];

  return (
    <>
      <h1>Сравнение токенов</h1>
      <p className="lead">Вставьте два адреса, и мы покажем, у какого токена риск ниже.</p>
      <form className="compare-form" onSubmit={submit}>
        <TokenField label="Токен A" value={a} onChange={setA} />
        <TokenField label="Токен B" value={b} onChange={setB} />
        <button type="submit" className="primary" disabled={state.status === 'loading'}>
          {state.status === 'loading' ? 'Сравниваем…' : 'Сравнить'}
        </button>
      </form>
      {state.status === 'error' && <p className="status err" role="alert">{state.message}</p>}
      {state.status === 'ok' && (
        <div aria-live="polite">
          <p className="cmp-verdict">
            {winner ? WINNER_TEXT[winner] : 'По одному из токенов данных мало, честно сравнить нельзя.'}
          </p>
          <div className="cmp-grid">
            <Side tag="A" data={state.ra} win={winner === 'a'} />
            <Side tag="B" data={state.rb} win={winner === 'b'} />
          </div>
          {rows.length > 0 && (
            <div className="wrap cmp-cats">
              <table>
                <thead><tr><th>Категория</th><th>A</th><th>B</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}><td>{r.title}</td><td>{catWord(r.a.level, r.a.score)}</td><td>{catWord(r.b.level, r.b.score)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <Disclaimer />
    </>
  );
}
