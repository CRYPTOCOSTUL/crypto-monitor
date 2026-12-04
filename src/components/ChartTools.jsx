// ChartTools — панель «Инструменты анализа» под графиком монеты.
// Индикаторы (MA, Боллинджер, RSI, MACD) с настройкой параметров, разметка (уровни, Фибоначчи,
// поддержка/сопротивление, максимум/минимум) и линейка. Настройки индикаторов общие для всех монет.
import { useEffect, useState } from 'react';
import { DEFAULT_TOOLS, LIMITS, clampParam } from '../lib/chartTools.js';

// Числовое поле: пока человек печатает, держим текст; в настройки уходит только допустимое значение
function NumField({ label, kind, value, onChange }) {
  const [text, setText] = useState(String(value).replace('.', ','));
  useEffect(() => { setText(String(value).replace('.', ',')); }, [value]);
  const [min, max, step] = LIMITS[kind];
  function commit(raw) {
    const n = Number(String(raw).replace(',', '.'));
    if (raw === '' || !Number.isFinite(n)) { setText(String(value).replace('.', ',')); return; }
    const v = clampParam(kind, n, value);
    setText(String(v).replace('.', ','));
    if (v !== value) onChange(v);
  }
  return (
    <label className="num-field">
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={label}
        title={`от ${min} до ${max}`}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value.replace(',', '.'));
          // сразу применяем, если число уже в границах и попадает в шаг
          if (e.target.value !== '' && Number.isFinite(n) && n >= min && n <= max && Math.abs(n / step - Math.round(n / step)) < 1e-9 && n !== value) onChange(n);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(e.currentTarget.value); } }}
      />
    </label>
  );
}

function Tool({ title, hint, on, onToggle, children }) {
  return (
    <div className={`tool${on ? ' on' : ''}`}>
      <label className="tool-head">
        <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
        <b>{title}</b>
      </label>
      {hint && <p className="tool-hint">{hint}</p>}
      {on && children ? <div className="tool-params">{children}</div> : null}
    </div>
  );
}

export default function ChartTools({
  tools, onChange, mode, setMode,
  levelText, setLevelText, onSubmitLevel, canDraw,
  fibManual, onFibClear, srAvailable, pivotsAvailable = false,
}) {
  const set = (key, patch) => onChange({ ...tools, [key]: { ...tools[key], ...patch } });
  const setLine = (i, patch) => set('ma', { lines: tools.ma.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const toggleMode = (m) => setMode(mode === m ? null : m);

  return (
    <div className="tools-panel" id="chart-tools">
      <div className="tools-group">
        <h3>Индикаторы</h3>

        <Tool
          title="Скользящие средние (MA)"
          hint="Средняя цена за последние N точек графика. EMA быстрее реагирует на свежие цены, SMA — ровнее."
          on={tools.ma.on}
          onToggle={(v) => set('ma', { on: v })}
        >
          {tools.ma.lines.map((l, i) => (
            <div className="ma-line" key={i}>
              <label className="check">
                <input type="checkbox" checked={l.on} onChange={(e) => setLine(i, { on: e.target.checked })} aria-label={`Линия ${i + 1}`} />
                <span className={`swatch c${i}`} aria-hidden="true" />
              </label>
              <select value={l.type} onChange={(e) => setLine(i, { type: e.target.value })} aria-label={`Тип линии ${i + 1}`}>
                <option value="ema">EMA</option>
                <option value="sma">SMA</option>
              </select>
              <NumField label="Период" kind="period" value={l.period} onChange={(v) => setLine(i, { period: v })} />
            </div>
          ))}
        </Tool>

        <Tool
          title="Полосы Боллинджера"
          hint="Коридор вокруг средней: чем сильнее колебания, тем он шире. Выход цены за полосу — необычно сильное движение."
          on={tools.bb.on}
          onToggle={(v) => set('bb', { on: v })}
        >
          <NumField label="Период" kind="period" value={tools.bb.period} onChange={(v) => set('bb', { period: v })} />
          <NumField label="Ширина, σ" kind="mult" value={tools.bb.mult} onChange={(v) => set('bb', { mult: v })} />
        </Tool>

        <Tool
          title="RSI"
          hint="Сила движения от 0 до 100. Выше верхней границы — перекупленность, ниже нижней — перепроданность."
          on={tools.rsi.on}
          onToggle={(v) => set('rsi', { on: v })}
        >
          <NumField label="Период" kind="period" value={tools.rsi.period} onChange={(v) => set('rsi', { period: v })} />
          <NumField label="Верхняя граница" kind="upper" value={tools.rsi.upper} onChange={(v) => set('rsi', { upper: v })} />
          <NumField label="Нижняя граница" kind="lower" value={tools.rsi.lower} onChange={(v) => set('rsi', { lower: v })} />
        </Tool>

        <Tool
          title="MACD"
          hint="Разница быстрой и медленной EMA. Пересечение сигнальной линии показывает смену направления импульса."
          on={tools.macd.on}
          onToggle={(v) => set('macd', { on: v })}
        >
          <NumField label="Быстрая" kind="fast" value={tools.macd.fast} onChange={(v) => set('macd', { fast: v, slow: Math.max(tools.macd.slow, v + 1) })} />
          <NumField label="Медленная" kind="slow" value={tools.macd.slow} onChange={(v) => set('macd', { slow: v, fast: Math.min(tools.macd.fast, v - 1) })} />
          <NumField label="Сигнальная" kind="signal" value={tools.macd.signal} onChange={(v) => set('macd', { signal: v })} />
        </Tool>
      </div>

      <div className="tools-group">
        <h3>Разметка</h3>

        <div className="tool on">
          <div className="tool-head"><b>Ваши уровни цены</b></div>
          <p className="tool-hint">Горизонтальные линии на нужных ценах. Сохраняются в браузере, на графике их можно перетаскивать.</p>
          <div className="tool-params">
            <button className={mode === 'level' ? 'primary' : ''} aria-pressed={mode === 'level'} onClick={() => toggleMode('level')} disabled={!canDraw}>
              {mode === 'level' ? 'Кликните по графику…' : '＋ Уровень на графике'}
            </button>
            <form className="level-form" onSubmit={onSubmitLevel}>
              <input value={levelText} onChange={(e) => setLevelText(e.target.value)} placeholder="Цена уровня" aria-label="Цена уровня" inputMode="decimal" />
              <button type="submit">Добавить</button>
            </form>
          </div>
        </div>

        <Tool
          title="Уровни Фибоначчи"
          hint="Откаты 23,6 · 38,2 · 50 · 61,8 · 78,6% от движения между двумя точками."
          on={tools.fib.on}
          onToggle={(v) => { set('fib', { on: v }); if (!v && mode === 'fib') setMode(null); }}
        >
          <span className="tabs" role="group" aria-label="Как строить Фибоначчи">
            <button className={tools.fib.mode === 'auto' ? 'on' : ''} aria-pressed={tools.fib.mode === 'auto'} onClick={() => { set('fib', { mode: 'auto' }); if (mode === 'fib') setMode(null); }}>
              По максимуму и минимуму
            </button>
            <button className={tools.fib.mode === 'manual' ? 'on' : ''} aria-pressed={tools.fib.mode === 'manual'} onClick={() => set('fib', { mode: 'manual' })}>
              По двум точкам
            </button>
          </span>
          {tools.fib.mode === 'manual' && (
            <>
              <button className={mode === 'fib' ? 'primary' : ''} aria-pressed={mode === 'fib'} onClick={() => toggleMode('fib')} disabled={!canDraw}>
                {mode === 'fib' ? 'Отметьте две точки…' : fibManual ? 'Построить заново' : 'Отметить на графике'}
              </button>
              {fibManual && <button className="link" onClick={onFibClear}>Убрать</button>}
            </>
          )}
        </Tool>

        <Tool
          title="Поддержка и сопротивление"
          hint={srAvailable ? 'Цены, от которых график разворачивался несколько раз за 7 дней.' : 'Считаются по 7 дням — видны на периоде «7 д».'}
          on={tools.sr.on}
          onToggle={(v) => set('sr', { on: v })}
        />

        <Tool
          title="ZigZag"
          hint="Соединяет развороты цены, пропуская колебания меньше заданного процента: видно волны и их размер."
          on={tools.zigzag.on}
          onToggle={(v) => set('zigzag', { on: v })}
        >
          <NumField label="Разворот от, %" kind="dev" value={tools.zigzag.dev} onChange={(v) => set('zigzag', { dev: v })} />
        </Tool>

        {pivotsAvailable && (
          <Tool
            title="Точки разворота (пивоты)"
            hint="Уровни дня по максимуму, минимуму и закрытию вчерашнего дня (UTC): P — центр, R1/R2 — сопротивления, S1/S2 — поддержки."
            on={tools.pivots.on}
            onToggle={(v) => set('pivots', { on: v })}
          />
        )}

        <Tool
          title="Максимум и минимум периода"
          hint="Отметки самой высокой и самой низкой цены на графике."
          on={tools.extremes.on}
          onToggle={(v) => set('extremes', { on: v })}
        />
      </div>

      <div className="tools-group">
        <h3>Измерение</h3>
        <div className="tool on">
          <div className="tool-head"><b>Линейка</b></div>
          <p className="tool-hint">Зажмите и протяните по графику: покажет изменение цены в процентах и сколько прошло времени.</p>
          <div className="tool-params">
            <button className={mode === 'ruler' ? 'primary' : ''} aria-pressed={mode === 'ruler'} onClick={() => toggleMode('ruler')} disabled={!canDraw}>
              {mode === 'ruler' ? 'Выключить линейку' : '📏 Измерить'}
            </button>
          </div>
        </div>
      </div>

      <p className="tools-foot">
        <button className="link" onClick={() => { onChange(JSON.parse(JSON.stringify(DEFAULT_TOOLS))); setMode(null); }}>Сбросить настройки</button>
        <span className="mute small">Параметры по умолчанию — классические: EMA 20 / SMA 50, Боллинджер 20 и 2σ, RSI 14 (70/30), MACD 12/26/9, ZigZag 2%. Индикаторы считаются по точкам графика выбранного периода.</span>
      </p>
    </div>
  );
}
