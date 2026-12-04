import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import PriceChart, { tickText, priceTag, niceTicks } from './PriceChart.jsx';
import ChartColors from './ChartColors.jsx';
import { ThemeToggle } from './NavBar.jsx';
import { aggregate, tfInfo, TIMEFRAMES } from '../lib/livePrices.js';
import { loadChartColors, saveChartColors } from '../lib/theme.js';

const H = 3600000;
const T0 = Date.UTC(2026, 0, 1);
const pts = Array.from({ length: 60 }, (_, i) => [T0 + i * H, 100 + (i % 10)]);

beforeEach(() => {
  const mem = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) });
});
afterEach(() => { vi.unstubAllGlobals(); document.documentElement.removeAttribute('data-theme'); });

describe('шкала и таймфреймы', () => {
  it('подписи шкалы — с точностью по шагу', () => {
    expect(tickText(1.605, 0.005)).toBe('1,605');
    expect(tickText(48550, 50).replace(/\s/g, ' ')).toBe('48 550');
    expect(tickText(0.0536, 0.0002)).toBe('0,0536');
    expect(priceTag(48545.36).replace(/\s/g, ' ')).toBe('48 545,36');
  });
  it('на высоком графике делений больше', () => {
    expect(niceTicks(100, 110, 14).length).toBeGreaterThan(niceTicks(100, 110, 5).length);
  });
  it('таймфреймы от минуты до года', () => {
    expect(TIMEFRAMES.map((t) => t.label)).toEqual(['1 мин', '5 мин', '1 ч', '4 ч', '1 д', '7 д', '1 мес', '1 год']);
    expect(tfInfo('нет').key).toBe('5m');
  });
  it('склейка месячных свечей в годовые', () => {
    const m = [
      { t: Date.UTC(2024, 10, 1), o: 10, h: 12, l: 9, c: 11, v: 1 },
      { t: Date.UTC(2024, 11, 1), o: 11, h: 15, l: 10, c: 14, v: 2 },
      { t: Date.UTC(2025, 0, 1), o: 14, h: 14, l: 8, c: 9, v: 3 },
    ];
    expect(aggregate(m, 'year')).toEqual([
      { t: Date.UTC(2024, 10, 1), o: 10, h: 15, l: 9, c: 14, v: 3 },
      { t: Date.UTC(2025, 0, 1), o: 14, h: 14, l: 8, c: 9, v: 3 },
    ]);
  });
});

describe('сделки на графике', () => {
  const marks = () => [
    { key: 'pe', price: 104, kind: 'buy', label: 'покупка', pill: { text: 'Покупка 10× · +$5,00', tone: 'up' },
      actions: [{ id: 'sl', label: '+ SL', title: 'Поставить стоп-лосс' }, { id: 'close', label: '✕', title: 'Закрыть позицию', confirm: 'Закрыть?' }] },
    { key: 'ps', price: 101, kind: 'sl', label: 'стоп-лосс', drag: true, pill: { text: 'SL · −$3,00' }, textAt: (v) => `SL ${v.toFixed(1)}`,
      actions: [{ id: 'rm', label: '✕', title: 'Убрать стоп-лосс' }] },
  ];

  it('кнопки на плашках; закрытие — после подтверждения', () => {
    const onMarkAction = vi.fn();
    render(<PriceChart points={pts} fmt={String} marks={marks()} onMarkAction={onMarkAction} />);
    fireEvent.click(screen.getByRole('button', { name: 'Поставить стоп-лосс' }));
    expect(onMarkAction).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'pe' }), 'sl');
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть позицию' }));
    expect(onMarkAction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть позицию: подтвердить' }));
    expect(onMarkAction).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'pe' }), 'close');
    fireEvent.click(screen.getByRole('button', { name: 'Убрать стоп-лосс' }));
    expect(onMarkAction).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'ps' }), 'rm');
  });

  it('стоп-лосс перетаскивается: новая цена уходит в onMarkMove', async () => {
    let done;
    const onMarkMove = vi.fn(() => new Promise((r) => { done = r; }));
    const { container } = render(<PriceChart points={pts} fmt={String} marks={marks()} onMarkMove={onMarkMove} />);
    const svg = container.querySelector('svg');
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 320 });
    const pill = container.querySelector('[data-mark="ps"]');
    fireEvent.pointerDown(pill, { clientY: 200 });
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientY: 60 })); });
    expect(pill.textContent).toMatch(/^SL 1\d\d\.\d/);
    await act(async () => { window.dispatchEvent(new MouseEvent('pointerup', {})); });
    expect(onMarkMove).toHaveBeenCalledTimes(1);
    const [m, price] = onMarkMove.mock.calls[0];
    expect(m.key).toBe('ps');
    expect(price).toBeGreaterThan(104); // подняли выше входа
    expect(pill.textContent).toMatch(/…/); // ждём ответа сервера
    await act(async () => { done(); });
    expect(pill.textContent).toBe('SL · −$3,00✕');
  });

  it('короткий клик по плашке стопа ничего не двигает', () => {
    const onMarkMove = vi.fn();
    const { container } = render(<PriceChart points={pts} fmt={String} marks={marks()} onMarkMove={onMarkMove} />);
    fireEvent.pointerDown(container.querySelector('[data-mark="ps"]'), { clientY: 200 });
    act(() => { window.dispatchEvent(new MouseEvent('pointerup', {})); });
    expect(onMarkMove).not.toHaveBeenCalled();
  });
});

describe('тема и цвета', () => {
  it('переключатель темы: система → светлая → тёмная', () => {
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole('button', { name: /Тема: Как в системе/ }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    fireEvent.click(screen.getByRole('button', { name: /Тема: Светлая/ }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    fireEvent.click(screen.getByRole('button', { name: /Тема: Тёмная/ }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('свои цвета: палитра, выбор цвета, набор и сброс — график перекрашивается сразу', () => {
    const { container } = render(<><ChartColors /><PriceChart points={pts} fmt={String} /></>);
    const pc = container.querySelector('.pc');
    fireEvent.click(screen.getByRole('button', { name: 'Цвет #2f80ed для «Рост (свеча, покупка)»' }));
    expect(loadChartColors()).toEqual({ up: '#2f80ed' });
    expect(pc.style.getPropertyValue('--up')).toBe('#2f80ed');

    fireEvent.click(screen.getByRole('button', { name: 'Фон графика' }));
    fireEvent.click(screen.getByRole('button', { name: 'Цвет #0b0f14 для «Фон графика»' }));
    fireEvent.change(screen.getByLabelText('Цвет: Сетка'), { target: { value: '#123456' } });
    expect(loadChartColors()).toEqual({ up: '#2f80ed', bg: '#0b0f14', grid: '#123456' });
    expect(pc.style.getPropertyValue('--pc-grid')).toBe('#123456');

    fireEvent.click(screen.getByRole('button', { name: 'Вернуть цвет по умолчанию: Сетка' }));
    expect(loadChartColors().grid).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Ночь' }));
    expect(loadChartColors().up).toBe('#26a69a');
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить все цвета' }));
    expect(loadChartColors()).toEqual({});
    expect(pc.style.getPropertyValue('--up')).toBe('');
  });

  it('мусор в сохранённых цветах отбрасывается', () => {
    saveChartColors({ up: 'red', down: '#ABCDEF', bad: '#000000' });
    expect(loadChartColors()).toEqual({ down: '#abcdef' });
  });
});
