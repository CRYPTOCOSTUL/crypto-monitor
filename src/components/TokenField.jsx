// TokenField — поле адреса токена с автоопределением сети (для страниц «Сравнение» и «Что если»).
import { useEffect, useRef, useState } from 'react';
import { CHAINS, addressKind, chainLabel, suggestChain } from '../lib/chains.js';
import { detectChains } from '../lib/api.js';

export default function TokenField({ label, value, onChange }) {
  const [hint, setHint] = useState('');
  const picked = useRef(false);
  const { chain, address } = value;

  useEffect(() => {
    const a = address.trim();
    if (addressKind(a) !== 'evm') { setHint(''); return undefined; }
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const found = await detectChains(a, { signal: ctl.signal });
        if (ctl.signal.aborted || found === null) return;
        if (found.length === 0) { setHint('Токен не найден ни в одной сети. Выберите сеть вручную.'); return; }
        if (!picked.current) onChange({ chain: found[0].chain, address });
        setHint(`Нашли в сети ${chainLabel(found[0].chain)}.`);
      } catch { /* запрос отменён */ }
    }, 300);
    return () => { clearTimeout(timer); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  return (
    <div className="token-field">
      <label className="field">
        <span>{label}</span>
        <input
          value={address}
          onChange={(e) => { picked.current = false; setHint(''); onChange({ chain: suggestChain(chain, e.target.value.trim()), address: e.target.value }); }}
          placeholder="0x…"
          autoComplete="off" autoCapitalize="off" spellCheck={false}
        />
      </label>
      <select aria-label={`Сеть: ${label}`} value={chain} onChange={(e) => { picked.current = true; onChange({ chain: e.target.value, address }); }}>
        {CHAINS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      {hint && <p className="status hint" role="status">{hint}</p>}
    </div>
  );
}
