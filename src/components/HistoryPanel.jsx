// HistoryPanel — избранное и история проверок с цветовой меткой риска.
import { Link } from 'react-router-dom';
import { chainLabel } from '../lib/chains.js';
import { levelInfo, shortAddr } from '../lib/checkFormat.js';

function List({ title, items, onRemove, onClear }) {
  if (items.length === 0) return null;
  return (
    <div className="saved">
      <div className="saved-head">
        <h2>{title}</h2>
        {onClear && <button className="link" onClick={onClear}>Очистить</button>}
      </div>
      <ul>
        {items.map((e) => (
          <li key={`${e.chain}:${e.address}`}>
            <Link to={`/check/${e.chain}/${e.address}`} className="saved-link">
              <span aria-hidden="true">{levelInfo(e.level).emoji}</span>
              <span className="mono">{shortAddr(e.address)}</span>
              <span className="meta">{chainLabel(e.chain)} · {levelInfo(e.level).label}</span>
            </Link>
            <button className="x" aria-label="Удалить" onClick={() => onRemove(e.chain, e.address)}>×</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function HistoryPanel({ favs, history, onRemoveFav, onRemoveHistory, onClearHistory }) {
  return (
    <>
      <List title="Избранное" items={favs} onRemove={onRemoveFav} />
      <List title="История" items={history} onRemove={onRemoveHistory} onClear={onClearHistory} />
    </>
  );
}
