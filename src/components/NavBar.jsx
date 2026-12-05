// NavBar — разделы сайта. «Торговать» выделена: это вход в демо-платформу. Справа — тема и вход в профиль.
import { NavLink } from 'react-router-dom';
import { THEMES, setTheme } from '../lib/theme.js';
import { useTheme } from '../hooks/useTheme.js';
import { useAuth } from '../hooks/useAuth.js';

const ICON = { auto: '🌓', light: '☀️', dark: '🌙' };

export function ThemeToggle() {
  const { choice } = useTheme();
  const i = THEMES.findIndex((t) => t.key === choice);
  const next = THEMES[(i + 1) % THEMES.length];
  return (
    <button
      type="button"
      className="theme-btn"
      onClick={() => setTheme(next.key)}
      aria-label={`Тема: ${THEMES[i].label}. Переключить на «${next.label}»`}
      title={`Тема: ${THEMES[i].label}`}
    >
      {ICON[choice]}
    </button>
  );
}

export default function NavBar() {
  const auth = useAuth();
  return (
    <nav className="nav" aria-label="Разделы">
      <NavLink to="/" end className={({ isActive }) => (isActive ? 'on' : undefined)}>Монитор</NavLink>
      <NavLink to="/check" className={({ isActive }) => (isActive ? 'on' : undefined)}>Проверка токена</NavLink>
      <NavLink to="/safety" className={({ isActive }) => (isActive ? 'on' : undefined)}>Кошелёк и ссылка</NavLink>
      <NavLink to="/compare" className={({ isActive }) => (isActive ? 'on' : undefined)}>Сравнение</NavLink>
      <NavLink to="/top" className={({ isActive }) => (isActive ? 'on' : undefined)}>Рейтинг</NavLink>
      <NavLink to="/pro" className={({ isActive }) => (isActive ? 'on' : undefined)}>Pro</NavLink>
      <NavLink to="/guide" className={({ isActive }) => (isActive ? 'on' : undefined)}>Справка</NavLink>
      <NavLink to="/portfolio" className={({ isActive }) => (isActive ? 'on' : undefined)}>Мои токены</NavLink>
      <NavLink to="/account" className={({ isActive }) => (isActive ? 'on' : undefined)}>Личный кабинет</NavLink>
      <NavLink to="/trade" className={({ isActive }) => `trade-link${isActive ? ' on' : ''}`}>Торговать</NavLink>
      <ThemeToggle />
      {auth.status === 'user' ? (
        <NavLink to="/account?tab=profile" className="nav-user" title="Профиль">👤 {auth.user.name.split(' ')[0]}</NavLink>
      ) : auth.status === 'guest' ? (
        <NavLink to="/login" className={({ isActive }) => `nav-user${isActive ? ' on' : ''}`}>Войти</NavLink>
      ) : null}
    </nav>
  );
}
