// NavBar — переключение между монитором, проверкой токена и списком «Мои токены».
import { NavLink } from 'react-router-dom';

export default function NavBar() {
  return (
    <nav className="nav" aria-label="Разделы">
      <NavLink to="/" end className={({ isActive }) => (isActive ? 'on' : undefined)}>Монитор</NavLink>
      <NavLink to="/check" className={({ isActive }) => (isActive ? 'on' : undefined)}>Проверка токена</NavLink>
      <NavLink to="/safety" className={({ isActive }) => (isActive ? 'on' : undefined)}>Кошелёк и ссылка</NavLink>
      <NavLink to="/guide" className={({ isActive }) => (isActive ? 'on' : undefined)}>Справка</NavLink>
      <NavLink to="/portfolio" className={({ isActive }) => (isActive ? 'on' : undefined)}>Мои токены</NavLink>
    </nav>
  );
}
