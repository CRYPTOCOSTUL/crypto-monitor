// PortfolioPage — «Мои токены»: список слежения из Telegram-бота с оценкой риска.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BOT_USERNAME } from '../lib/config.js';
import { chainLabel } from '../lib/chains.js';
import { levelInfo, shortAddr } from '../lib/checkFormat.js';
import { clearToken, fetchPortfolio, getToken, linkWithCode, unlink } from '../lib/portfolio.js';
import { ago, headline, sortItems, summarize } from '../lib/portfolioFormat.js';
import Disclaimer from '../components/Disclaimer.jsx';

function LinkForm({ onLinked, notice }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError('');
    try {
      const token = await linkWithCode(code);
      onLinked(token);
    } catch (err) {
      setError(err.message || 'Не получилось привязать.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="result">
      <h2>Привяжите Telegram</h2>
      {notice && <p className="status err" role="alert">{notice}</p>}
      <ol className="steps">
        <li>Откройте бота <a href={`https://t.me/${BOT_USERNAME}`} target="_blank" rel="noopener noreferrer">@{BOT_USERNAME}</a>.</li>
        <li>Отправьте ему команду <code>/link</code>, он пришлёт код на 10 минут.</li>
        <li>Введите код здесь.</li>
      </ol>
      <form className="link-form" onSubmit={submit}>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="XXXX-XXXX"
          aria-label="Код из бота"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <button className="primary" type="submit" disabled={busy || !code.trim()}>{busy ? 'Проверяю…' : 'Привязать'}</button>
      </form>
      {error && <p className="status err" role="alert">{error}</p>}
      <p className="alert-note">Список токенов хранится в боте. Здесь он только показывается; в браузере сохраняется ключ, который можно отозвать кнопкой «Отвязать».</p>
    </section>
  );
}

function List({ items, onRefresh, onUnlink, loading }) {
  const s = summarize(items);
  const sorted = sortItems(items);
  return (
    <section className="result">
      <h2>{headline(items)}</h2>
      {s.total > 0 && (
        <p className="meta">🔴 высокий: {s.high} · 🟡 средний: {s.medium} · 🟢 низкий: {s.low}{s.unknown > 0 && <> · ⚪ ждут проверки: {s.unknown}</>}</p>
      )}
      {s.total === 0 ? (
        <p>Пока ни за чем не следите. Проверьте токен и нажмите «🔔 Следить в Telegram».</p>
      ) : (
        <ul className="pf-list">
          {sorted.map((i) => {
            const info = levelInfo(i.level);
            return (
              <li key={`${i.chain}:${i.address}`} className={`pf-item risk-${i.level}`}>
                <span className="pf-light" aria-hidden="true">{info.emoji}</span>
                <div className="pf-main">
                  <Link to={`/check/${i.chain}/${i.address}`} title={i.address}>{shortAddr(i.address)}</Link>
                  <span className="meta"> · {chainLabel(i.chain)}</span>
                  {i.level !== 'low' && i.level !== 'unknown' && i.bad && i.bad.length > 0 && <div className="pf-why">{i.bad[0].title}</div>}
                </div>
                <div className="pf-side">
                  <div>{i.score === null ? '—' : `${i.score}/100`}</div>
                  <div className="meta">{ago(i.checkedAt)}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="actions">
        <button onClick={onRefresh} disabled={loading}>{loading ? 'Обновляю…' : 'Обновить'}</button>
        <button onClick={onUnlink}>Отвязать Telegram</button>
      </div>
      <p className="alert-note">Оценка по последней проверке бота (спокойные токены он перепроверяет реже). Подробности — по клику на адрес.</p>
    </section>
  );
}

export default function PortfolioPage() {
  const [token, setToken] = useState(() => getToken());
  const [items, setItems] = useState(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async (t) => {
    setLoading(true);
    try {
      setItems(await fetchPortfolio(t));
      setNotice('');
    } catch (err) {
      if (err.kind === 'unauthorized') {
        clearToken();
        setToken('');
        setItems(null);
        setNotice(err.message);
      } else {
        setNotice(err.message || 'Не удалось загрузить список.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (token) load(token); }, [token, load]);

  async function doUnlink() {
    await unlink(token);
    setToken('');
    setItems(null);
    setNotice('');
  }

  return (
    <>
      <h1>Мои токены</h1>
      <p className="lead">Токены, за которыми вы следите в Telegram-боте, с актуальной оценкой риска.</p>
      {!token && <LinkForm onLinked={(t) => { setNotice(''); setToken(t); }} notice={notice} />}
      {token && items === null && !notice && <p className="status">Загружаю список…</p>}
      {token && items === null && notice && (
        <p className="status err" role="alert">{notice} <button className="link" onClick={() => load(token)}>Повторить</button></p>
      )}
      {token && items !== null && <List items={items} onRefresh={() => load(token)} onUnlink={doUnlink} loading={loading} />}
      <Disclaimer />
    </>
  );
}
