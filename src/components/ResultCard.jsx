// ResultCard — результат проверки: светофор, вердикт, главные флаги, подробности.
import { useState } from 'react';
import { chainLabel } from '../lib/chains.js';
import { botLink } from '../lib/alerts.js';
import { tokenCardModel } from '../lib/shareCard.js';
import ShareImageButton from './ShareImageButton.jsx';
import ReportBox from './ReportBox.jsx';
import RiskHistory from './RiskHistory.jsx';
import {
  levelInfo, shortAddr, fmtUsd, fmtPercent, fmtAge, fmtBool, fmtCount, SOURCE_STATUS,
} from '../lib/checkFormat.js';

const MAIN_FLAGS = 5;
const LEVEL_WORD = { low: 'низкий', medium: 'средний', high: 'высокий', unknown: 'нет данных' };
// Вместо числа — слово: понятнее, чем «0» (число видно во всплывающей подсказке)
export function catWord(level, score) {
  if (level === 'unknown') return 'нет данных';
  if (level === 'low') return score <= 5 ? 'без замечаний' : 'небольшие замечания';
  return level === 'medium' ? 'есть замечания' : 'опасно';
}

// Один флаг: заголовок, короткое пояснение и раскрывающееся «Что это значит?» простыми словами
function FlagItem({ flag: f }) {
  return (
    <li className={`flag sev-${f.severity}`}>
      <strong>{f.title}</strong>
      <span>{f.explanation}</span>
      {f.help && f.severity !== 'positive' && (
        <details className="flag-help">
          <summary>Что это значит?</summary>
          <p>{f.help}</p>
        </details>
      )}
    </li>
  );
}

export default function ResultCard({ data, isFav, onToggleFav, extraActions = null }) {
  const [copied, setCopied] = useState(false);
  const info = levelInfo(data.level);
  const d = data.details;
  const main = data.flags.slice(0, MAIN_FLAGS);

  async function share() {
    const link = `${window.location.origin}${window.location.pathname}#/check/${data.chain}/${data.address}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Скопируйте ссылку:', link);
    }
  }

  return (
    <section className={`result risk-${data.level}`}>
      <div className="result-head">
        <div className="light" aria-hidden="true">{info.emoji}</div>
        <div>
          <div className="verdict">{info.verdict}</div>
          <div className="meta">
            {info.label}
            {data.level !== 'unknown' && <> · оценка {data.score} из 100</>}
            {' · '}{chainLabel(data.chain)}
          </div>
        </div>
      </div>

      <div className="addr" title={data.address}>{shortAddr(data.address)}</div>

      {data.level !== 'unknown' && data.categories && data.categories.length > 0 && (
        <div className="cats" aria-label="Оценка по категориям">
          {data.categories.map((c) => (
            <div key={c.id} className={`cat cat-${c.level}`}>
              <span className="cat-title">{c.title}</span>
              <span className="cat-bar" role="img" aria-label={`${c.title}: ${LEVEL_WORD[c.level] ?? c.level}`}>
                <span className="cat-fill" style={{ width: c.level === 'unknown' ? 0 : `${Math.max(3, c.score)}%` }} />
              </span>
              <span className="cat-score" title={c.level === 'unknown' ? undefined : `${c.score} из 100`}>{catWord(c.level, c.score)}</span>
            </div>
          ))}
          {data.confidence && (
            <p className="cats-note">Проверено показателей: {data.confidence.known} из {data.confidence.total}</p>
          )}
        </div>
      )}

      <ul className="flags">
        {main.map((f) => (
          <FlagItem key={f.id} flag={f} />
        ))}
      </ul>

      <details className="more">
        <summary>Подробности</summary>
        <dl>
          <dt>Деньги в пуле</dt><dd>{fmtUsd(d.liquidityUsd)}</dd>
          <dt>Налог на покупку</dt><dd>{fmtPercent(d.buyTax)}</dd>
          <dt>Налог на продажу</dt><dd>{fmtPercent(d.sellTax)}</dd>
          <dt>Возраст торговой пары</dt><dd>{fmtAge(d.pairAgeHours)}</dd>
          <dt>Владельцев токена</dt><dd>{fmtCount(d.holders)}</dd>
          <dt>Доля 10 крупнейших кошельков</dt><dd>{fmtPercent(d.top10Percent)}</dd>
          <dt>Владелец отказался от прав</dt><dd>{fmtBool(d.ownerRenounced)}</dd>
          <dt>Код контракта открыт</dt><dd>{fmtBool(d.verified)}</dd>
          <dt>GoPlus</dt><dd>{SOURCE_STATUS[d.sources.goplus]}</dd>
          <dt>DexScreener</dt><dd>{SOURCE_STATUS[d.sources.dexscreener]}</dd>
          <dt>Honeypot.is</dt><dd>{SOURCE_STATUS[d.sources.honeypot]}</dd>
        </dl>
        {data.flags.length > MAIN_FLAGS && (
          <ul className="flags rest">
            {data.flags.slice(MAIN_FLAGS).map((f) => (
              <FlagItem key={f.id} flag={f} />
            ))}
          </ul>
        )}
      </details>

      <div className="actions">
        <button onClick={share}>{copied ? 'Ссылка скопирована' : 'Копировать ссылку'}</button>
        <ShareImageButton model={tokenCardModel(data)} text={`Проверка токена: ${info.verdict}`} />
        <button onClick={onToggleFav} aria-pressed={isFav}>
          {isFav ? '★ Убрать из избранного' : '☆ В избранное'}
        </button>
        <a className="btn" href={botLink(data.chain, data.address)} target="_blank" rel="noopener noreferrer">
          🔔 Следить в Telegram
        </a>
        {extraActions}
      </div>
      <RiskHistory chain={data.chain} address={data.address} />
      <ReportBox chain={data.chain} address={data.address} />
      <p className="alert-note">Бот напишет, если у токена вырастет риск: упадёт ликвидность, вырастет налог или появится опасный признак.</p>
    </section>
  );
}
