// theme.js — тема сайта и цвета графика.
//   getTheme() / setTheme('auto'|'light'|'dark') — тема сайта (хранится в браузере, 'auto' — как в системе)
//   effectiveTheme() → 'light' | 'dark' — что видно на экране сейчас
//   CHART_COLORS — элементы графика, которые можно перекрасить; цвета по умолчанию для светлой и тёмной темы
//   loadChartColors() / saveChartColors(over) — свои цвета (только изменённые), CHART_PRESETS — готовые наборы
//   chartStyle(over) — CSS-переменные для обёртки графика
const THEME = 'cm_theme';
const COLORS = 'cm_chart_colors';
export const THEMES = [
  { key: 'auto', label: 'Как в системе' },
  { key: 'light', label: 'Светлая' },
  { key: 'dark', label: 'Тёмная' },
];

export function getTheme() {
  try { const v = localStorage.getItem(THEME); return THEMES.some((t) => t.key === v) ? v : 'auto'; } catch { return 'auto'; }
}
export function applyTheme(v = getTheme()) {
  const el = document.documentElement;
  if (v === 'auto') el.removeAttribute('data-theme'); else el.setAttribute('data-theme', v);
}
export function setTheme(v) {
  try { localStorage.setItem(THEME, v); } catch { /* только на эту вкладку */ }
  applyTheme(v);
  window.dispatchEvent(new Event('cm-theme'));
}
export function effectiveTheme() {
  const v = getTheme();
  if (v !== 'auto') return v;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

// var — CSS-переменная графика; light/dark — цвет по умолчанию
export const CHART_COLORS = [
  { key: 'up', var: '--up', label: 'Рост (свеча, покупка)', light: '#0a8f5b', dark: '#3ccf91' },
  { key: 'down', var: '--down', label: 'Падение (свеча, продажа)', light: '#d03b3b', dark: '#ff6b6b' },
  { key: 'bg', var: '--pc-bg', label: 'Фон графика', light: '#ffffff', dark: '#151c23' },
  { key: 'grid', var: '--pc-grid', label: 'Сетка', light: '#e1e6eb', dark: '#232d37' },
  { key: 'axis', var: '--pc-axis', label: 'Шкала цены и времени', light: '#6b7885', dark: '#8b98a5' },
  { key: 'sl', var: '--pc-sl', label: 'Стоп-лосс', light: '#d03b3b', dark: '#ff6b6b' },
  { key: 'tp', var: '--pc-tp', label: 'Тейк-профит', light: '#0a8f5b', dark: '#3ccf91' },
  { key: 'order', var: '--pc-order', label: 'Заявки', light: '#1f5fbf', dark: '#6aa5ff' },
  { key: 'level', var: '--pc-level', label: 'Ваши уровни', light: '#1f5fbf', dark: '#6aa5ff' },
  { key: 'ma0', var: '--ma0', label: 'Средняя 1', light: '#e08a00', dark: '#e08a00' },
  { key: 'ma1', var: '--ma1', label: 'Средняя 2', light: '#8b5cf6', dark: '#8b5cf6' },
  { key: 'ma2', var: '--ma2', label: 'Средняя 3', light: '#0aa5b8', dark: '#0aa5b8' },
  { key: 'bb', var: '--bb', label: 'Боллинджер', light: '#7d8b99', dark: '#7d8b99' },
  { key: 'fib', var: '--fib', label: 'Фибоначчи', light: '#b07a00', dark: '#b07a00' },
  { key: 'zz', var: '--zz', label: 'ZigZag', light: '#b36ad9', dark: '#b36ad9' },
];

// Готовые наборы — меняют только свечи и фон
export const CHART_PRESETS = [
  { key: 'classic', label: 'Классика', colors: {} },
  { key: 'blue', label: 'Синий / оранжевый', colors: { up: '#2f80ed', down: '#f2994a', tp: '#2f80ed', sl: '#f2994a' } },
  { key: 'mono', label: 'Монохром', colors: { up: '#9aa5b1', down: '#3d4752', tp: '#9aa5b1', sl: '#3d4752' } },
  { key: 'night', label: 'Ночь', colors: { bg: '#0b0f14', grid: '#1a222b', up: '#26a69a', down: '#ef5350', tp: '#26a69a', sl: '#ef5350' } },
  { key: 'paper', label: 'Бумага', colors: { bg: '#fbf8f1', grid: '#ece6d8', axis: '#7a7062', up: '#2e7d32', down: '#c62828', tp: '#2e7d32', sl: '#c62828' } },
];

// Быстрая палитра для выбора цвета
export const SWATCHES = [
  '#26a69a', '#3ccf91', '#0a8f5b', '#2f80ed', '#6aa5ff', '#8b5cf6', '#b36ad9', '#e91e63',
  '#ef5350', '#ff6b6b', '#f2994a', '#e08a00', '#f0c040', '#9aa5b1', '#3d4752', '#ffffff', '#0b0f14',
];

const HEX = /^#[0-9a-f]{6}$/i;
export function cleanColors(v) {
  const out = {};
  for (const c of CHART_COLORS) if (HEX.test(v?.[c.key] || '')) out[c.key] = v[c.key].toLowerCase();
  return out;
}
export function loadChartColors() {
  try { return cleanColors(JSON.parse(localStorage.getItem(COLORS) || '{}')); } catch { return {}; }
}
export function saveChartColors(over) {
  const v = cleanColors(over);
  try { localStorage.setItem(COLORS, JSON.stringify(v)); } catch { /* до перезагрузки */ }
  window.dispatchEvent(new Event('cm-chart-colors'));
  return v;
}
export function chartStyle(over) {
  const st = {};
  for (const c of CHART_COLORS) if (over[c.key]) st[c.var] = over[c.key];
  return st;
}
