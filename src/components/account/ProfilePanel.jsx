// ProfilePanel — профиль: имя, способы входа (почта, Telegram с телефоном), пароль, выход.
import { useEffect, useState } from 'react';
import { authApi } from '../../lib/authApi.js';
import { TelegramLogin } from '../AuthButtons.jsx';

const dateRu = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

function NameForm({ user, onUser }) {
  const [name, setName] = useState(user.name);
  const [msg, setMsg] = useState(null);
  useEffect(() => setName(user.name), [user.name]);
  async function save(e) {
    e.preventDefault();
    try { onUser(await authApi.profile({ name })); setMsg({ ok: true, text: 'Сохранено' }); } catch (x) { setMsg({ ok: false, text: x.message }); }
  }
  return (
    <form className="key-row" onSubmit={save}>
      <input value={name} onChange={(e) => { setName(e.target.value); setMsg(null); }} maxLength={40} aria-label="Имя в профиле" />
      <button type="submit" disabled={name.trim() === user.name}>Сохранить имя</button>
      {msg && <span className={msg.ok ? 'up small' : 'down small'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span>}
    </form>
  );
}

function PasswordForm({ user, onUser, onClose }) {
  const [email, setEmail] = useState('');
  const [old, setOld] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState(null);
  async function save(e) {
    e.preventDefault();
    setErr(null);
    try { onUser(await authApi.password({ email: user.email ? undefined : email, old: old || undefined, password })); onClose(true); } catch (x) { setErr(x.message); }
  }
  return (
    <form className="demo-form inner" onSubmit={save}>
      {!user.email && (
        <label className="field"><span>Почта для входа</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
      )}
      {user.hasPassword && (
        <label className="field"><span>Текущий пароль <span className="mute">(не нужен, если вошли через Telegram)</span></span>
          <input type="password" value={old} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" aria-label="Текущий пароль" />
        </label>
      )}
      <label className="field"><span>Новый пароль</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" aria-label="Новый пароль" />
      </label>
      <p className="tool-hint">Не короче 8 символов, нужны буквы и цифры.</p>
      {err && <p className="status err" role="alert">{err}</p>}
      <div className="row">
        <button type="submit" className="primary">Сохранить</button>
        <button type="button" onClick={() => onClose(false)}>Отмена</button>
      </div>
    </form>
  );
}

export default function ProfilePanel({ user, onUser, onLogout }) {
  const [pass, setPass] = useState(false);
  const [note, setNote] = useState(null);
  const [err, setErr] = useState(null);
  const ways = [user.hasPassword && user.email, user.telegram].filter(Boolean).length;
  const unlink = async (what, title) => {
    if (!window.confirm(`Отвязать ${title}? Входить этим способом больше не получится.`)) return;
    setErr(null);
    try { onUser(await authApi.unlink(what)); } catch (x) { setErr(x.message); }
  };
  const linked = (text) => (u) => { if (u) onUser(u); setNote(text); };

  return (
    <section className="coin-section profile" aria-label="Профиль">
      <h2>Профиль</h2>
      <p className="mute small">С нами с {dateRu(user.createdAt)}</p>
      <NameForm user={user} onUser={onUser} />

      <h3>Способы входа</h3>
      <ul className="login-ways">
        <li>
          <span className="way">✉️ Почта и пароль</span>
          {user.email && user.hasPassword ? (
            <>
              <b>{user.email}</b>
              <button className="link" onClick={() => setPass(true)}>Сменить пароль</button>
              {ways > 1 && <button className="link danger" onClick={() => unlink('email', 'почту')}>Отвязать</button>}
            </>
          ) : (
            <>
              <span className="mute">{user.email ? `${user.email} — пароль не задан` : 'не привязана'}</span>
              <button className="link" onClick={() => setPass(true)}>Задать почту и пароль</button>
            </>
          )}
        </li>
        <li>
          <span className="way">✈️ Telegram и телефон</span>
          {user.telegram ? (
            <>
              <b>{user.telegram.username ? `@${user.telegram.username}` : user.telegram.name || 'привязан'}</b>
              <span>{user.phone ? `📱 ${user.phone}` : <span className="mute">номер не указан</span>}</span>
              {ways > 1 && <button className="link danger" onClick={() => unlink('telegram', 'Telegram и телефон')}>Отвязать</button>}
            </>
          ) : (
            <TelegramLogin mode="link" onDone={linked('Telegram привязан ✓')} />
          )}
        </li>
      </ul>
      {pass && <PasswordForm user={user} onUser={onUser} onClose={(ok) => { setPass(false); if (ok) setNote('Пароль сохранён ✓'); }} />}
      {note && <p className="status ok" role="status">{note}</p>}
      {err && <p className="status err" role="alert">{err}</p>}
      <p><button onClick={onLogout}>Выйти из профиля</button></p>
    </section>
  );
}
