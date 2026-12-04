// NewsBox — новости криптовалют Investing.com: сначала про выбранную монету, потом остальные.
import { useLoad } from '../hooks/useLoad.js';
import { fetchNews, newsAbout } from '../lib/demoApi.js';

function ago(t) {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'только что';
  if (m < 60) return `${m} мин назад`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ч назад`;
  return new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

export default function NewsBox({ sym, name }) {
  const news = useLoad(() => fetchNews(), []);
  const items = news.data?.items || [];
  const about = items.filter((n) => newsAbout(sym, n.title));
  const rest = items.filter((n) => !newsAbout(sym, n.title));
  const list = (arr) => (
    <ul className="news-list">
      {arr.map((n) => (
        <li key={n.link}>
          <a href={n.link} target="_blank" rel="noopener noreferrer">{n.title}</a>
          <span className="mute small">{ago(n.t)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="coin-section news-box" aria-label="Новости">
      <h2>Новости</h2>
      {news.status === 'loading' && !items.length && <><div className="sk sk-line" /><div className="sk sk-line short" /></>}
      {news.status === 'error' && <p className="status err">Не удалось загрузить новости ({news.error}). <button className="link" onClick={news.retry}>Повторить</button></p>}
      {items.length > 0 && (
        <>
          <h3>{about.length ? `Про ${name}` : `Про ${name} свежих новостей нет`}</h3>
          {about.length > 0 && list(about.slice(0, 6))}
          <h3>Рынок криптовалют</h3>
          {list(rest.slice(0, 8))}
          <p className="mute small">Источник: <a href="https://ru.investing.com/news/cryptocurrency-news" target="_blank" rel="noopener noreferrer">Investing.com</a>. Новости открываются на их сайте.</p>
        </>
      )}
    </section>
  );
}
