// SafetyPage — проверка кошелька и ссылки: не связан ли адрес со скамом, не фишинг ли сайт.
import { useRef, useState } from 'react';
import { BOT_USERNAME } from '../lib/config.js';
import { checkSite, checkWallet, classifyInput } from '../lib/threats.js';
import { siteView, walletView } from '../lib/threatFormat.js';
import { threatCardModel } from '../lib/shareCard.js';
import ShareImageButton from '../components/ShareImageButton.jsx';
import Disclaimer from '../components/Disclaimer.jsx';

function Result({ view, kind }) {
  return (
    <section className={`result risk-${view.level}`} aria-live="polite">
      <div className="result-head">
        <div className="light" aria-hidden="true">{view.emoji}</div>
        <div>
          <div className="verdict">{view.headline}</div>
          <div className="meta">{kind === 'wallet' ? 'Кошелёк' : 'Сайт'} · {view.subject}</div>
        </div>
      </div>
      {view.lines.length > 0 && (
        <ul className="flags">
          {view.lines.map((l) => <li key={l} className="flag sev-serious"><strong>{l}</strong></li>)}
        </ul>
      )}
      <p className="alert-note">{view.note}</p>
      {view.source && <p className="cats-note">Источник: {view.source}</p>}
      <div className="actions">
        <ShareImageButton model={threatCardModel(view, kind === 'wallet' ? 'Проверка кошелька' : 'Проверка сайта')} text="Проверка безопасности" />
      </div>
    </section>
  );
}

export default function SafetyPage() {
  const [text, setText] = useState('');
  const [state, setState] = useState({ status: 'idle' });
  const abort = useRef(null);

  async function submit(e) {
    e.preventDefault();
    const input = classifyInput(text);
    if (!input) {
      setState({ status: 'error', message: 'Вставьте адрес кошелька (0x… или Solana) или ссылку на сайт.' });
      return;
    }
    if (abort.current) abort.current.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setState({ status: 'loading' });
    try {
      const data = input.type === 'wallet'
        ? walletView(await checkWallet(input.value, { signal: ctl.signal }))
        : siteView(await checkSite(input.value, { signal: ctl.signal }));
      setState({ status: 'done', type: input.type, view: data });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      setState({ status: 'error', message: err.message || 'Не удалось проверить.' });
    }
  }

  return (
    <>
      <h1>Кошелёк и ссылка</h1>
      <p className="lead">Вставьте адрес кошелька или ссылку на сайт. Подскажем, не связан ли адрес с мошенничеством и не фишинг ли сайт.</p>

      <form className="safety-form" onSubmit={submit}>
        <label className="field">
          <span>Адрес кошелька или ссылка</span>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="0x… или https://…" autoComplete="off" spellCheck="false" />
        </label>
        <button className="primary" type="submit" disabled={state.status === 'loading'}>
          {state.status === 'loading' ? 'Проверяем…' : 'Проверить'}
        </button>
      </form>

      {state.status === 'error' && <p className="status err" role="alert">{state.message}</p>}
      {state.status === 'done' && <Result view={state.view} kind={state.type} />}

      <p className="alert-note">Эти же проверки работают в боте: команды <code>/wallet</code> и <code>/site</code> в <a href={`https://t.me/${BOT_USERNAME}`} target="_blank" rel="noopener noreferrer">@{BOT_USERNAME}</a>.</p>
      <Disclaimer />
    </>
  );
}
