// NavBar — разделы сайта. «Торговать» выделена: это вход в демо-платформу.
import { NavLink } from 'react-router-dom';

export default function NavBar() {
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
    </nav>
  );
}
