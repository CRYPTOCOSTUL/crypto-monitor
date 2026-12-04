// DemoSettings — поля демо-счёта: плечо, спред и форма открытия нового счёта.
import { useState } from 'react';
import { LEVERAGES, SPREAD_MAX, SPREAD_PRESETS, START_BALANCES, createAccount } from '../lib/demoTrading.js';

export const usd = (v, opts = {}) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const r = Math.round(v * 100) / 100; // суммы денег — до цента
  const a = Math.abs(r);
  const d = opts.d ?? 2;
  return `${opts.sign && r > 0 ? '+' : r < 0 ? '−' : ''}$${a.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
// Цена инструмента: у дешёвых монет больше знаков
export const priceText = (v) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const d = v >= 1000 ? 2 : v >= 1 ? 4 : 6;
  return v.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
};
export const spreadText = (v) => `${String(v).replace('.', ',')}%`;

export function LeverageSelect({ value, onChange, max = 100, label = 'Кредитное плечо', id }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select id={id} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {LEVERAGES.filter((l) => l <= max).map((l) => (
          <option key={l} value={l}>{l === 1 ? '1× — без плеча' : `${l}×`}</option>
        ))}
      </select>
    </label>
  );
}

export function LeverageHint({ leverage }) {
  const move = 100 / leverage;
  return (
    <p className="tool-hint">
      {leverage === 1
        ? 'Позиция равна залогу: цена −10% — вы теряете 10% залога.'
        : <>Залог $100 открывает позицию на ${(100 * leverage).toLocaleString('ru-RU')}. Цена против вас на {move.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}% — залог потерян, а стоп-аут закроет позицию ещё раньше, на половине этого пути.</>}
    </p>
  );
}

export function SpreadField({ value, onChange }) {
  const [text, setText] = useState(String(value).replace('.', ','));
  const preset = SPREAD_PRESETS.find((p) => p.v === value);
  function setNum(raw) {
    setText(raw);
    const n = Number(String(raw).replace(',', '.'));
    if (raw !== '' && Number.isFinite(n) && n >= 0 && n <= SPREAD_MAX) onChange(n);
  }
  return (
    <div className="field">
      <span>Спред</span>
      <span className="tabs spread-presets" role="group" aria-label="Готовые варианты спреда">
        {SPREAD_PRESETS.map((p) => (
          <button type="button" key={p.v} className={p.v === value ? 'on' : ''} aria-pressed={p.v === value}
            onClick={() => { onChange(p.v); setText(String(p.v).replace('.', ',')); }}>
            {p.label} · {spreadText(p.v)}
          </button>
        ))}
      </span>
      <label className="num-field">
        <span>Свой, %</span>
        <input type="text" inputMode="decimal" value={text} aria-label="Спред в процентах"
          onChange={(e) => setNum(e.target.value)}
          onBlur={() => setText(String(value).replace('.', ','))} />
      </label>
      <p className="tool-hint">
        {preset ? `${preset.hint[0].toUpperCase()}${preset.hint.slice(1)}. ` : ''}
        Спред — разница между ценой покупки и продажи. При BTC за $100 000 и спреде {spreadText(value)} купить можно
        за ${(100000 * (1 + value / 200)).toLocaleString('ru-RU')}, продать — за ${(100000 * (1 - value / 200)).toLocaleString('ru-RU')}:
        сделка сразу начинается с небольшого минуса. Можно от 0 до {SPREAD_MAX}%.
      </p>
    </div>
  );
}

export function NewAccountForm({ onCreate, onCancel, count = 0 }) {
  const [name, setName] = useState(`Демо-счёт ${count + 1}`);
  const [start, setStart] = useState(10000);
  const [custom, setCustom] = useState('');
  const [leverage, setLeverage] = useState(10);
  const [spread, setSpread] = useState(0.1);
  const [error, setError] = useState(null);

  const [sending, setSending] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (sending) return;
    setError(null);
    try {
      const amount = custom !== '' ? Number(custom.replace(',', '.').replace(/\s/g, '')) : start;
      // проверяем на месте, на сервер уходят только настройки
      const a = createAccount({ name, start: amount, leverage, spread });
      setSending(true);
      await onCreate({ name: a.name, start: a.start, leverage: a.leverage, spread: a.spread });
    } catch (err) { setError(err.message); setSending(false); }
  }

  return (
    <form className="demo-form" onSubmit={submit}>
      <h2>Новый демо-счёт</h2>
      <label className="field">
        <span>Название</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
      </label>
      <div className="field">
        <span>Стартовый баланс</span>
        <span className="tabs" role="group" aria-label="Стартовый баланс">
          {START_BALANCES.map((b) => (
            <button type="button" key={b} className={custom === '' && start === b ? 'on' : ''} aria-pressed={custom === '' && start === b}
              onClick={() => { setStart(b); setCustom(''); }}>
              ${b.toLocaleString('ru-RU')}
            </button>
          ))}
          <input className="custom-amount" inputMode="decimal" placeholder="Своя сумма" value={custom}
            onChange={(e) => setCustom(e.target.value)} aria-label="Своя сумма, $" />
        </span>
      </div>
      <LeverageSelect value={leverage} onChange={setLeverage} label="Кредитное плечо (наибольшее для сделок)" />
      <LeverageHint leverage={leverage} />
      <SpreadField value={spread} onChange={setSpread} />
      {error && <p className="status err" role="alert">{error}</p>}
      <div className="row">
        <button type="submit" className="primary" disabled={sending}>{sending ? 'Открываем…' : 'Открыть счёт'}</button>
        {onCancel && <button type="button" onClick={onCancel}>Отмена</button>}
      </div>
    </form>
  );
}
