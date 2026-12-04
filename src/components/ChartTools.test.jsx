import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { autoFib, bollinger, computeIndicators, ema, extremes, fibLevels, macd, rsi, rsiZone, sma } from '../lib/indicators.js';
import { DEFAULT_TOOLS, activeCount, clampParam, loadFib, loadTools, normalizeTools, saveFib, saveTools } from '../lib/chartTools.js';
import PriceChart, { spanText } from './PriceChart.jsx';
import ChartTools from './ChartTools.jsx';

const H = 3600_000;
const T0 = Date.UTC(2026, 10, 27, 0);
const series = (f, n = 169) => Array.from({ length: n }, (_, i) => [T0 + i * H, f(i)]);
const tools = (patch = {}) => normalizeTools({ ...JSON.parse(JSON.stringify(DEFAULT_TOOLS)), ...patch });

describe('скользящие средние', () => {
  it('SMA', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
  it('EMA: старт с SMA, дальше сглаживание 2/(n+1)', () => {
    expect(ema([1, 2, 3, 4, 5, 6], 3)).toEqual([null, null, 2, 3, 4, 5]);
  });
  it('EMA пропускает пустое начало', () => {
    expect(ema([null, null, 2, 4], 2)).toEqual([null, null, null, 3]);
  });
  it('данных меньше периода — всё пусто', () => {
    expect(sma([1, 2], 5)).toEqual([null, null]);
  });
});

describe('RSI', () => {
  it('Уайлдер: качели ±1 дают 50, затем рост — 75', () => {
    const r = rsi([1, 2, 1, 2], 2);
    expect(r[0]).toBeNull();
    expect(r[2]).toBe(50);
    expect(r[3]).toBeCloseTo(75);
  });
  it('только рост — 100, без движения — 50', () => {
    expect(rsi([1, 2, 3, 4], 2)[3]).toBe(100);
    expect(rsi([5, 5, 5, 5], 2)[3]).toBe(50);
  });
  it('зоны', () => {
    expect(rsiZone(75, 70, 30)).toBe('перекупленность');
    expect(rsiZone(25, 70, 30)).toBe('перепроданность');
    expect(rsiZone(50, 70, 30)).toBe('нейтрально');
  });
});

describe('Боллинджер и MACD', () => {
  it('полосы: средняя ± k·σ', () => {
    const b = bollinger([1, 2, 3], 3, 2);
    expect(b.mid[2]).toBe(2);
    expect(b.upper[2]).toBeCloseTo(2 + 2 * Math.sqrt(2 / 3));
    expect(b.lower[2]).toBeCloseTo(2 - 2 * Math.sqrt(2 / 3));
  });
  it('MACD на ровной цене — ноль; на росте линия выше нуля', () => {
    const flat = macd(Array(60).fill(10), 12, 26, 9);
    expect(flat.line[59]).toBeCloseTo(0);
    expect(flat.hist[59]).toBeCloseTo(0);
    expect(flat.line[24]).toBeNull();
    expect(flat.signal[33]).not.toBeNull();
    const up = macd(Array.from({ length: 60 }, (_, i) => 10 * 1.01 ** i), 12, 26, 9);
    expect(up.line[59]).toBeGreaterThan(0);
  });
});

describe('Фибоначчи', () => {
  it('уровни: 0 — конец движения, 1 — начало', () => {
    const l = fibLevels(100, 200);
    expect(l[0]).toEqual({ ratio: 0, price: 200 });
    expect(l.find((x) => x.ratio === 0.618).price).toBeCloseTo(138.2);
    expect(l[l.length - 1].price).toBe(100);
  });
  it('по периоду: в порядке времени минимума и максимума', () => {
    const up = autoFib(series((i) => 100 + i));
    expect([up.p1, up.p2]).toEqual([100, 268]);
    const down = autoFib(series((i) => 300 - i));
    expect([down.p1, down.p2]).toEqual([300, 132]);
    expect(autoFib(series(() => 5))).toBeNull();
  });
  it('максимум и минимум', () => {
    const e = extremes([[1, 5], [2, 9], [3, 2]]);
    expect(e).toEqual({ hi: { t: 2, p: 9 }, lo: { t: 3, p: 2 } });
  });
});

describe('computeIndicators', () => {
  it('считает только включённое', () => {
    expect(computeIndicators(series((i) => i + 1), tools())).toEqual({ ma: [], bb: null, rsi: null, macd: null, fib: null, extremes: null, zigzag: null });
  });
  it('линии MA: подписи, цвет по месту в настройках, «мало точек»', () => {
    const t = tools({ ma: { on: true, lines: [{ on: true, type: 'ema', period: 20 }, { on: false, type: 'sma', period: 50 }, { on: true, type: 'sma', period: 200 }] } });
    const r = computeIndicators(series((i) => i + 1), t);
    expect(r.ma.map((m) => [m.label, m.color, m.empty])).toEqual([['EMA 20', 0, false], ['SMA 200', 2, true]]);
  });
  it('Фибоначчи по точкам берёт сохранённые точки', () => {
    const t = tools({ fib: { on: true, mode: 'manual' } });
    expect(computeIndicators(series((i) => i + 1), t).fib).toBeNull();
    const f = computeIndicators(series((i) => i + 1), t, { t1: T0, p1: 10, t2: T0 + H, p2: 20 }).fib;
    expect(f.auto).toBe(false);
    expect(f.levels.find((l) => l.ratio === 0.5).price).toBe(15);
  });
});

describe('настройки инструментов', () => {
  afterEach(() => vi.unstubAllGlobals());
  const memStorage = () => {
    const mem = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) });
  };

  it('мусор из хранилища — значения по умолчанию', () => {
    expect(normalizeTools('x')).toEqual(DEFAULT_TOOLS);
    expect(normalizeTools({ rsi: { on: 'yes', period: -4 } }).rsi).toEqual({ on: false, period: 2, upper: 70, lower: 30 });
  });
  it('границы параметров и медленная MACD длиннее быстрой', () => {
    expect(clampParam('period', 999, 14)).toBe(300);
    expect(clampParam('mult', 2.3, 2)).toBe(2.5);
    expect(clampParam('period', 'abc', 14)).toBe(14);
    expect(normalizeTools({ macd: { fast: 30, slow: 20 } }).macd).toMatchObject({ fast: 30, slow: 31 });
  });
  it('сохраняются и читаются', () => {
    memStorage();
    const t = tools({ rsi: { on: true, period: 21, upper: 80, lower: 20 } });
    saveTools(t);
    expect(loadTools().rsi).toEqual({ on: true, period: 21, upper: 80, lower: 20 });
    expect(activeCount(loadTools())).toBe(1);
  });
  it('ручной Фибоначчи — отдельно по монете и валюте', () => {
    memStorage();
    saveFib('bitcoin', 'usd', { t1: 1, p1: 100, t2: 2, p2: 200 });
    expect(loadFib('bitcoin', 'usd')).toEqual({ t1: 1, p1: 100, t2: 2, p2: 200 });
    expect(loadFib('bitcoin', 'eur')).toBeNull();
    saveFib('bitcoin', 'usd', null);
    expect(loadFib('bitcoin', 'usd')).toBeNull();
  });
});

describe('график с индикаторами', () => {
  it('длительность для линейки', () => {
    expect(spanText(45 * 60000)).toBe('45 мин');
    expect(spanText(5.5 * H)).toBe('5 ч 30 мин');
    expect(spanText(76 * H)).toBe('3 д 4 ч');
    expect(spanText(-2 * H)).toBe('2 ч');
  });

  it('легенда с последними значениями и панели RSI и MACD', () => {
    const pts = series((i) => 100 + 5 * Math.sin(i / 6) + i * 0.1);
    const t = tools({ ma: { on: true, lines: DEFAULT_TOOLS.ma.lines }, rsi: { on: true, period: 14, upper: 70, lower: 30 }, macd: { on: true, fast: 12, slow: 26, signal: 9 }, bb: { on: true, period: 20, mult: 2 } });
    const ind = computeIndicators(pts, t);
    const { container } = render(<PriceChart points={pts} days={7} fmt={String} ind={ind} />);
    expect(screen.getByText(/^EMA 20 \d/)).toBeTruthy();
    expect(screen.getByText(/^BB 20, 2 /)).toBeTruthy();
    expect(screen.getByText(/^RSI 14 \d+,\d · (нейтрально|перекупленность|перепроданность)/)).toBeTruthy();
    expect(screen.getByText(/^MACD 12 26 9 .* (выше|ниже) сигнальной/)).toBeTruthy();
    expect(container.querySelectorAll('.pc-ma')).toHaveLength(2);
    // панели добавляют высоту: 14 + 280 + (14 + 90) + (14 + 100) + 26
    expect(container.querySelector('svg').getAttribute('height')).toBe('538');
  });

  it('Фибоначчи: два клика в режиме fib отдают точки по порядку времени', () => {
    const pts = series((i) => 100 + i);
    const onFib = vi.fn();
    const { container } = render(<PriceChart points={pts} days={7} fmt={String} mode="fib" onFib={onFib} />);
    const svg = container.querySelector('svg');
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 320 });
    fireEvent.click(svg, { clientX: 400, clientY: 50 });
    expect(onFib).not.toHaveBeenCalled();
    fireEvent.click(svg, { clientX: 100, clientY: 250 });
    const f = onFib.mock.calls[0][0];
    expect(f.t1).toBeLessThan(f.t2);
    expect(f.p1).toBeLessThan(f.p2); // первая по времени точка ниже — движение вверх
  });
});

describe('панель «Инструменты анализа»', () => {
  function renderTools(over = {}) {
    const props = {
      tools: tools(), onChange: vi.fn(), mode: null, setMode: vi.fn(),
      levelText: '', setLevelText: vi.fn(), onSubmitLevel: vi.fn(), canDraw: true,
      fibManual: null, onFibClear: vi.fn(), srAvailable: true, ...over,
    };
    render(<ChartTools {...props} />);
    return props;
  }

  it('включение RSI', () => {
    const p = renderTools();
    fireEvent.click(screen.getByLabelText('RSI'));
    expect(p.onChange.mock.calls[0][0].rsi.on).toBe(true);
  });

  it('параметры видны у включённого инструмента и меняются', () => {
    const p = renderTools({ tools: tools({ rsi: { on: true, period: 14, upper: 70, lower: 30 } }) });
    const input = screen.getByLabelText('Верхняя граница');
    fireEvent.change(input, { target: { value: '80' } });
    expect(p.onChange.mock.calls.at(-1)[0].rsi.upper).toBe(80);
    fireEvent.change(input, { target: { value: '120' } });
    fireEvent.blur(input);
    expect(p.onChange.mock.calls.at(-1)[0].rsi.upper).toBe(95); // за границей — ближайшее допустимое
  });

  it('линейка и уровень включают режим рисования', () => {
    const p = renderTools();
    fireEvent.click(screen.getByText('📏 Измерить'));
    expect(p.setMode).toHaveBeenCalledWith('ruler');
    fireEvent.click(screen.getByText('＋ Уровень на графике'));
    expect(p.setMode).toHaveBeenCalledWith('level');
  });

  it('сброс возвращает классические параметры', () => {
    const p = renderTools({ tools: tools({ rsi: { on: true, period: 5, upper: 90, lower: 10 } }) });
    fireEvent.click(screen.getByText('Сбросить настройки'));
    expect(p.onChange.mock.calls[0][0]).toEqual(DEFAULT_TOOLS);
  });
});
