// ReportBox — жалобы на токен: счётчик и ссылка «Пожаловаться» (жалоба отправляется через бота, чтобы человек был настоящим).
import { useEffect, useState } from 'react';
import { BOT_USERNAME } from '../lib/config.js';
import { getReportCount } from '../lib/extra.js';

export default function ReportBox({ chain, address }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    getReportCount(chain, address, { signal: ctl.signal }).then(setCount, () => {});
    return () => ctl.abort();
  }, [chain, address]);
  return (
    <p className="report-box">
      {count > 0 && <strong>🚩 Жалоб от пользователей: {count}. </strong>}
      <a href={`https://t.me/${BOT_USERNAME}?start=rp_${chain}_${address}`} target="_blank" rel="noopener noreferrer">
        Пожаловаться на этот токен
      </a>
    </p>
  );
}
