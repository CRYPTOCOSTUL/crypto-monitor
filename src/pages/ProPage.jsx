// ProPage — что даёт Pro-подписка. Оплата идёт в Telegram (Stars), здесь только описание и ссылка на бота.
import { BOT_USERNAME } from '../lib/config.js';

export const PRO_STARS = 150;

export default function ProPage() {
  return (
    <article className="guide">
      <h1>Pro</h1>
      <p className="lead">Подписка для тех, кто следит за многими токенами. Платно только расширение возможностей: проверки остаются бесплатными.</p>
      <div className="wrap pro-table">
        <table>
          <thead><tr><th></th><th>Бесплатно</th><th>Pro</th></tr></thead>
          <tbody>
            <tr><td>Слежение за токенами</td><td>5 (до 10 за приглашения)</td><td>25</td></tr>
            <tr><td>Оповещения о новых рискованных токенах</td><td>до 3 в сутки</td><td>до 20 в сутки</td></tr>
            <tr><td>Очередь проверок</td><td>обычная</td><td>в первую очередь</td></tr>
            <tr><td>Проверки токенов, кошельков и сайтов</td><td>без ограничений</td><td>без ограничений</td></tr>
          </tbody>
        </table>
      </div>
      <p>Цена: {PRO_STARS} Stars в месяц (около $3). Оплата внутри Telegram, продлевается раз в 30 дней, отменить можно в любой момент: Настройки Telegram, Подписки.</p>
      <p><a className="btn" href={`https://t.me/${BOT_USERNAME}?start=pro`} target="_blank" rel="noopener noreferrer">⭐ Оформить в Telegram</a></p>
    </article>
  );
}
