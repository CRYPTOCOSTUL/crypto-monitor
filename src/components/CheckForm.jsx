// CheckForm — поле адреса, выбор сети, «Вставить из буфера» и кнопка «Проверить».
import { useEffect, useRef, useState } from 'react';
import { CHAINS, addressKind, chainLabel, isSpecialAddress, isValidAddress, suggestChain } from '../lib/chains.js';
import { detectChains } from '../lib/api.js';

export default function CheckForm({ initialChain, initialAddress, onSubmit }) {
  const [chain, setChain] = useState(initialChain || 'eth');
  const [address, setAddress] = useState(initialAddress || '');
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [detectFor, setDetectFor] = useState(''); // адрес, набранный пользователем, для автоопределения сети
  const picked = useRef(false); // пользователь сам выбрал сеть для текущего адреса

  useEffect(() => {
    if (initialChain) setChain(initialChain);
    if (initialAddress) setAddress(initialAddress);
  }, [initialChain, initialAddress]);

  // Автоопределение сети для EVM-адреса (запрос к воркеру, с небольшой задержкой)
  useEffect(() => {
    if (!detectFor || addressKind(detectFor) !== 'evm') return undefined;
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const found = await detectChains(detectFor, { signal: ctl.signal });
        if (ctl.signal.aborted) return;
        if (found === null) { setHint(''); return; }
        if (found.length === 0) {
          setHint('Этот токен не нашёлся ни в одной из известных сетей. Проверьте адрес или выберите сеть вручную.');
          return;
        }
        if (!picked.current) setChain(found[0].chain);
        const others = found.slice(1).map((f) => chainLabel(f.chain));
        setHint(`Нашли токен в сети ${chainLabel(found[0].chain)}.` +
          (others.length ? ` Также торгуется: ${others.join(', ')}.` : ''));
      } catch { /* запрос отменён */ }
    }, 300);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [detectFor]);

  function changeAddress(value) {
    setAddress(value);
    setError('');
    setHint('');
    picked.current = false;
    const a = value.trim();
    setChain((c) => suggestChain(c, a));
    setDetectFor(addressKind(a) === 'evm' ? a : '');
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      changeAddress(text.trim());
    } catch {
      setError('Не удалось прочитать буфер обмена. Вставьте адрес вручную.');
    }
  }

  function submit(e) {
    e.preventDefault();
    const a = address.trim();
    if (isSpecialAddress(a)) {
      setError('Это служебный адрес (нулевой или «сжигающий»), а не токен. Нужен адрес контракта токена.');
      return;
    }
    if (!isValidAddress(chain, a)) {
      setError(chain === 'sol'
        ? 'Адрес в сети Solana — это 32–44 символа из букв и цифр.'
        : 'Адрес должен начинаться с 0x и содержать ещё 40 символов (цифры и буквы a–f).');
      return;
    }
    onSubmit(chain, a);
  }

  return (
    <form className="check-form" onSubmit={submit}>
      <label className="field">
        <span>Адрес контракта токена</span>
        <input
          value={address}
          onChange={(e) => changeAddress(e.target.value)}
          placeholder="0x…"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
      </label>
      <div className="row">
        <select aria-label="Сеть" value={chain} onChange={(e) => { picked.current = true; setChain(e.target.value); }}>
          {CHAINS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <button type="button" onClick={paste}>Вставить из буфера</button>
        <button type="submit" className="primary">Проверить</button>
      </div>
      {hint && !error && <p className="status hint" role="status">{hint}</p>}
      {error && <p className="status err" role="alert">{error}</p>}
    </form>
  );
}
