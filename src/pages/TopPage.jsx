// TopPage — рейтинг недели: самые проверяемые токены и «скам недели».
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getTop } from '../lib/extra.js';
import { chainLabel } from '../lib/chains.js';
import { levelInfo, shortAddr } from '../lib/checkFormat.js';
import Disclaimer from '../components/Disclaimer.jsx';

const word = (n) => { const a = n % 10, b = n % 100; return `${n} ${a === 1 && b !== 11 ? 'проверка' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'проверки' : 'проверок'}`; };

export default function TopPage() {
  const [state, setState] = useState({ status: 'loading' });
  useEffect(() => {
    const ctl = new AbortController();
    getTop({ signal: ctl.signal }).then(
      (data) => setState({ status: 'ok', data }),
      (e) => { if (!e || e.name !== 'AbortError') setState({ status: 'error', message: (e && e.message) || 'Не получилось загрузить рейтинг.' }); },
    );
    return () => ctl.abort();
  }, []);

  const d = state.data;
  return (
    <>
      <h1>Рейтинг недели</h1>
      {state.status === 'loading' && <p className="status" role="status">Загружаем…</p>}
      {state.status === 'error' && <p className="status err" role="alert">{state.message}</p>}
      {state.status === 'ok' && d.entries.length === 0 && (
        <p className="lead">Рейтинг пока пуст: он появится, когда пользователи проверят несколько токенов.</p>
      )}
      {state.status === 'ok' && d.entries.length > 0 && (
        <>
          <p className="lead">{d.current ? `Пока за эту неделю (${d.label})` : `Неделя ${d.label}`}: самые проверяемые токены.</p>
          <ol className="top-list">
            {d.entries.slice(0, 5).map((e) => (
              <li key={`${e.c}:${e.a}`}>
                <span className="light" aria-hidden="true">{levelInfo(e.l).emoji}</span>
                <Link to={`/check/${e.c}/${e.a}`}>{shortAddr(e.a)}</Link>
                <span className="sym">{chainLabel(e.c)}</span>
                <span className="top-n">{word(e.n)}</span>
              </li>
            ))}
          </ol>
          {d.scam ? (
            <section className="result risk-high">
              <div className="verdict">Скам недели</div>
              <p className="meta">
                <Link to={`/check/${d.scam.c}/${d.scam.a}`}>{shortAddr(d.scam.a)}</Link> · {chainLabel(d.scam.c)} · оценка риска {d.scam.s} из 100, проверили {word(d.scam.n)}.
              </p>
            </section>
          ) : (
            <p className="status">Скама среди проверенных токенов на этой неделе не нашлось.</p>
          )}
        </>
      )}
      <Disclaimer />
    </>
  );
}
