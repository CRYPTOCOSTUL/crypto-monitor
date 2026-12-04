// ChartColors — тема сайта и свои цвета графика: готовые наборы, палитра и выбор любого цвета.
// Цвета сохраняются в браузере и сразу применяются ко всем графикам сайта.
import { useState } from 'react';
import { CHART_COLORS, CHART_PRESETS, SWATCHES, THEMES, saveChartColors, setTheme } from '../lib/theme.js';
import { useChartColors, useTheme } from '../hooks/useTheme.js';

export default function ChartColors() {
  const over = useChartColors();
  const theme = useTheme();
  const [target, setTarget] = useState('up');
  const def = (c) => c[theme.shown] || c.dark;
  const value = (c) => over[c.key] || def(c);
  const set = (key, v) => saveChartColors({ ...over, [key]: v });
  const reset = (key) => { const n = { ...over }; delete n[key]; saveChartColors(n); };
  const cur = CHART_COLORS.find((c) => c.key === target);

  return (
    <section className="chart-colors" id="chart-colors" aria-label="Тема и цвета графика">
      <div className="presets" role="group" aria-label="Тема сайта">
        <span className="mute small">Тема:</span>
        {THEMES.map((t) => (
          <button key={t.key} type="button" className={theme.choice === t.key ? 'primary' : ''} aria-pressed={theme.choice === t.key} onClick={() => setTheme(t.key)}>{t.label}</button>
        ))}
      </div>
      <div className="presets" role="group" aria-label="Готовые наборы цветов">
        <span className="mute small">Наборы:</span>
        {CHART_PRESETS.map((p) => (
          <button key={p.key} type="button" onClick={() => saveChartColors(p.colors)}>{p.label}</button>
        ))}
        {Object.keys(over).length > 0 && <button type="button" className="link" onClick={() => saveChartColors({})}>Сбросить все цвета</button>}
      </div>
      <div className="presets" role="group" aria-label="Палитра">
        <span className="cc-target">Палитра → <b>{cur.label}</b>:</span>
        <span className="cc-swatches">
          {SWATCHES.map((c) => (
            <button key={c} type="button" style={{ background: c }} className={value(cur) === c ? 'on' : ''} aria-label={`Цвет ${c} для «${cur.label}»`} onClick={() => set(target, c)} />
          ))}
        </span>
      </div>
      <ul className="cc-list">
        {CHART_COLORS.map((c) => (
          <li key={c.key} className={`cc-item${over[c.key] ? ' changed' : ''}`}>
            <input type="color" value={value(c)} onChange={(e) => { setTarget(c.key); set(c.key, e.target.value); }} aria-label={`Цвет: ${c.label}`} />
            <button type="button" className={`link cc-name${target === c.key ? ' on' : ''}`} aria-pressed={target === c.key} onClick={() => setTarget(c.key)}>{c.label}</button>
            {over[c.key] && <button type="button" className="x" aria-label={`Вернуть цвет по умолчанию: ${c.label}`} onClick={() => reset(c.key)}>×</button>}
          </li>
        ))}
      </ul>
      <p className="mute small">Нажмите на название элемента, затем на цвет в палитре — или выберите любой цвет в квадратике. Цвета сохраняются в этом браузере и действуют на всех графиках сайта.</p>
    </section>
  );
}
