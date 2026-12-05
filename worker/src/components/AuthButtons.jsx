// AuthButtons — вход через Telegram. mode="login" — войти; mode="link" — привязать к открытому профилю.
import { useEffect, useRef, useState } from 'react';
import { authApi, setSession } from '../lib/authApi.js';

const POLL_MS = 2000;

// Telegram: сервер выдаёт код → открываем бота → человек делится номером → сайт узнаёт об этом опросом
export function TelegramLogin({ mode = 'login', onDone, label }) {
  const [wait, setWait] = useState(null); // { code, url, exp }
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function start() {
    setErr(null);
    setBusy(true);
    try {
      const r = await authApi.telegramStart();
      const url = `https://t.me/${r.bot}?start=lg_${r.code}`;
      setWait({ code: r.code, url, exp: r.exp });
      window.open(url, '_blank', 'noopener');
      poll(r.code);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  function poll(code) {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const r = await authApi.telegramPoll(code);
        if (r.status === 'wait') { poll(code); return; }
        if (r.status === 'expired') { setWait(null); setErr('Время на вход вышло. Нажмите кнопку ещё раз.'); return; }
        setWait(null);
        if (r.status === 'ok') setSession(r.token);
        onDone?.(r.user);
      } catch {
        poll(code); // нет связи — пробуем дальше, пока код жив
      }
    }, POLL_MS);
  }

  return (
    <div className="auth-tg">
      {!wait ? (
        <button type="button" className="auth-btn tg" onClick={start} disabled={busy}>
          <span aria-hidden="true">✈️</span> {label || (mode === 'link' ? 'Привязать Telegram' : 'Войти через Telegram')}
        </button>
      ) : (
        <div className="auth-wait" role="status">
          <p>Откройте бота и нажмите «📱 Поделиться номером» — сайт продолжит сам.</p>
          <p className="row">
            <a className="button primary" href={wait.url} target="_blank" rel="noopener noreferrer">Открыть Telegram</a>
            <button type="button" className="link" onClick={() => { clearTimeout(timer.current); setWait(null); }}>Отмена</button>
          </p>
          <p className="mute small"><span className="spinner" aria-hidden="true" /> Ждём подтверждения…</p>
        </div>
      )}
      {err && <p className="status err" role="alert">{err}</p>}
    </div>
  );
}
