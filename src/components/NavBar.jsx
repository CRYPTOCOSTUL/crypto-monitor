// NavBar — переключение между монитором и проверкой токена.
import { NavLink } from 'react-router-dom';

export default function NavBar() {
  return (
    <nav className="nav" aria-label="Разделы">
      <NavLink to="/" end className={({ isActive }) => (isActive ? 'on' : undefined)}>Монитор</NavLink>
      <NavLink to="/check" className={({ isActive }) => (isActive ? 'on' : undefined)}>Проверка токена</NavLink>
    </nav>
  );
}
