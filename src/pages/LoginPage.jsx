// LoginPage — вход и регистрация: почта и пароль, Telegram (с номером телефона).
// После входа демо-счета этого браузера переходят в профиль, и всё открывается на любом устройстве.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../lib/authApi.js';
import { useAuth } from '../hooks/useAuth.js';
import { TelegramLogin } from '../components/AuthButtons.jsx';

export default function LoginPage() {
  const [sp] = useSearchParams();
  const [mode, setMode] = useState(sp.get('mode') === 'register' ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const auth = useAuth();
  const navigate = useNavigate();
  const next = sp.get('next') || '/account';

  useEffect(() => { if (auth.status === 'user') navigate(next, { replace: true }); }, [auth.status, navigate, next]);

  const done = (u) => { if (u) auth.setUser(u); navigate(next, { replace: true }); };

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      done(mode === 'register' ? await authApi.register(email, password, name) : await authApi.login(email, password));
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  }

  return (
    <article className="login-page">
      <h1>{mode === 'register' ? 'Регистрация' : 'Вход'}</h1>
      <p className="lead">Профиль хранит демо-счета, кошельки и настройки — они откроются на любом устройстве после входа.</p>

      <div className="login-grid">
        <section className="login-box" aria-label="Быстрый вход">
          <h2>Быстрый вход</h2>
          <TelegramLogin onDone={done} />
          <p className="mute small">Бот попросит поделиться номером телефона — по нему вы будете входить без пароля.</p>
        </section>

        <section className="login-box" aria-label="Почта и пароль">
          <span className="tabs" role="group" aria-label="Вход или регистрация">
            <button type="button" className={mode === 'login' ? 'on' : ''} aria-pressed={mode === 'login'} onClick={() => { setMode('login'); setErr(null); }}>Вход</button>
            <button type="button" className={mode === 'register' ? 'on' : ''} aria-pressed={mode === 'register'} onClick={() => { setMode('register'); setErr(null); }}>Регистрация</button>
          </span>
          <form className="demo-form" onSubmit={submit}>
            {mode === 'register' && (
              <label className="field"><span>Имя</span>
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="name" placeholder="как к вам обращаться" />
              </label>
            )}
            <label className="field"><span>Почта</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" inputMode="email" />
            </label>
            <label className="field"><span>Пароль</span>
              <span className="pass-row">
                <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'} aria-label="Пароль" />
                <button type="button" className="link" onClick={() => setShow((v) => !v)}>{show ? 'Скрыть' : 'Показать'}</button>
              </span>
            </label>
            {mode === 'register' && <p className="tool-hint">Не короче 8 символов, нужны буквы и цифры.</p>}
            {err && <p className="status err" role="alert">{err}</p>}
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Подождите…' : mode === 'register' ? 'Зарегистрироваться' : 'Войти'}</button>
          </form>
          {mode === 'login' && (
            <p className="mute small">Забыли пароль? Войдите через Telegram, если он привязан, — в профиле можно задать новый пароль.</p>
          )}
        </section>
      </div>
      <p className="mute small">Без входа сайт тоже работает: демо-счета и кошельки сохранятся только в этом браузере. <Link to="/account">Продолжить без входа</Link></p>
    </article>
  );
}
