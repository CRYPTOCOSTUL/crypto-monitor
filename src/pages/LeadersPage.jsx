// LeadersPage — рейтинг демо-трейдеров: лучшая доходность за текущую неделю (с понедельника, UTC) и итоги прошлой.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { demoApi } from '../lib/demoApi.js';
import { useLoad } from '../hooks/useLoad.js';

const retText = (r) => `${r >= 0 ? '+' : '−'}${Math.abs(r * 100).toFixed(2).replace('.', ',')}%`;
const dayText = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const MEDALS = ['🥇', '🥈', '🥉'];

function Table({ rows, label }) {
  return (
    <div className="wrap">
      <table className="pos-table leaders" aria-label={label}>
        <thead><tr><th>Место</th><th>Трейдер</th><th>Доходность</th><th>Сделок</th><th>Плечо счёта</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.place}-${r.nick}`} className={r.me ? 'me' : undefined}>
              <td>{MEDALS[r.place - 1] || r.place}</td>
              <td>{r.nick}{r.me && <span className="badge">вы</span>}</td>
              <td className={r.ret >= 0 ? 'up' : 'down'}>{retText(r.ret)}</td>
              <td>{r.trades}</td>
              <td>до {r.leverage}×</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function LeadersPage() {
  const [n, setN] = useState(0);
  useEffect(() => { const id = setInterval(() => setN((x) => x + 1), 60000); return () => clearInterval(id); }, []);
  const board = useLoad(() => demoApi.leaderboard(), [n]);
  const d = board.data;
  const end = d ? d.week.start + 7 * 86400_000 - 1 : null;
  return (
    <article className="leaders-page">
      <header>
        <h1>🏆 Рейтинг демо-трейдеров</h1>
        <Link className="button" to="/account">Личный кабинет</Link>
        <Link className="button primary" to="/trade">Торговать</Link>
      </header>
      <p className="lead">
        Лучшие по доходности демо-счета за неделю. Счёт попадает в рейтинг, если в его настройках указан ник и включено участие,
        а за неделю была хотя бы одна сделка или есть открытая позиция.
      </p>

      {board.status === 'loading' && !d && <><div className="sk sk-line" /><div className="sk" style={{ height: 200 }} /></>}
      {board.status === 'error' && <p className="status err">Не удалось загрузить рейтинг ({board.error}). <button className="link" onClick={board.retry}>Повторить</button></p>}

      {d && (
        <>
          <section className="coin-section">
            <h2>Эта неделя: {dayText(d.week.start)} — {dayText(end)}</h2>
            {d.week.rows.length
              ? <><Table rows={d.week.rows} label="Рейтинг текущей недели" /><p className="mute small">Участников: {d.week.total}. Доходность считается от средств на начало недели, с учётом открытых позиций по текущей цене. Обновляется раз в минуту.</p></>
              : <p className="mute">На этой неделе в рейтинге пока никого. Включите участие в <Link to="/account">настройках счёта</Link> и откройте сделку — станете первым.</p>}
          </section>
          {d.last.rows.length > 0 && (
            <section className="coin-section">
              <h2>Итоги прошлой недели</h2>
              <Table rows={d.last.rows} label="Итоги прошлой недели" />
            </section>
          )}
        </>
      )}

      <section className="coin-section">
        <h2>Правила</h2>
        <ul>
          <li>Неделя начинается в понедельник в 00:00 по UTC (03:00 по Москве). Доходность каждого счёта считается заново.</li>
          <li>Каждый счёт участвует отдельно под своим ником. Сброс счёта («Начать заново») обнуляет и его результат недели.</li>
          <li>Высокое плечо быстро поднимает в рейтинге и так же быстро доводит до стоп-аута. Смотрите и на число сделок: одна удачная ставка — ещё не стратегия.</li>
        </ul>
      </section>
      <p className="disclaimer">Демо-торговля — тренажёр на ненастоящие деньги. Рейтинг не является рекомендацией копировать чьи-либо сделки.</p>
    </article>
  );
}
