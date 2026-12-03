// RiskHistory — как менялся риск токена: полоска по дням и фраза про последнее изменение.
import { useEffect, useState } from 'react';
import { getHistory } from '../lib/extra.js';
import { describeHistory } from '../lib/riskHistory.js';
import { LEVELS } from '../lib/checkFormat.js';

export default function RiskHistory({ chain, address }) {
  const [points, setPoints] = useState([]);
  useEffect(() => {
    const ctl = new AbortController();
    getHistory(chain, address, { signal: ctl.signal }).then(setPoints, () => {});
    return () => ctl.abort();
  }, [chain, address]);

  const text = describeHistory(points);
  if (!text) return null;
  return (
    <section className="risk-history" aria-label="История риска">
      <h2>История риска</h2>
      <p>{text}</p>
      <ul className="hist-strip">
        {points.map((p) => (
          <li key={p.d} className={`hist-dot risk-${p.l}`} title={`${p.d}: ${(LEVELS[p.l] || LEVELS.unknown).label}, оценка ${p.s}`}>
            <span className="sr-only">{p.d}: {(LEVELS[p.l] || LEVELS.unknown).label}</span>
            <span aria-hidden="true" style={{ height: `${Math.max(8, Math.min(100, p.s))}%` }} />
          </li>
        ))}
      </ul>
      <p className="cats-note">Столбик — оценка риска за день (выше = опаснее). История копится с момента первой проверки.</p>
    </section>
  );
}
