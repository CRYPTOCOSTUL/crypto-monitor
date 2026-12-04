import { describe, it, expect, vi, afterEach } from 'vitest';
import { analyze7d, dailyVolatility, pivotLevels, swings, trendFit } from './coinAnalysis.js';
import { niceTicks, axisNum } from '../components/PriceChart.jsx';
import { parsePrice, roundPrice, loadLevels, saveLevels } from './priceLevels.js';
import { fromGeckoChart, fromKlines, fromGeckoCoin, isGeckoId, isPaprikaId, plainParagraphs, volumeSummary } from './coinApi.js';

const H = 3600_000;
const T0 = Date.UTC(2026, 10, 27, 0);
// 7 дней почасовых цен по формуле
const series = (f, n = 169) => Array.from({ length: n }, (_, i) => [T0 + i * H, f(i)]);
const fmt = (v) => `$${Math.round(v * 100) / 100}`;

describe('analyze7d', () => {
  it('мало точек — разбора нет', () => {
    expect(analyze7d(series(() => 1, 10))).toBeNull();
    expect(analyze7d(null)).toBeNull();
  });

  it('ровный рост: устойчивый рост, цена у верхней границы', () => {
    const a = analyze7d(series((i) => 100 * 1.001 ** i), { fmt });
    expect(a.tone).toBe('up');
    expect(a.trend.key).toBe('up');
    expect(a.facts.change).toBeCloseTo(1.001 ** 168 - 1, 5);
    expect(a.facts.position).toBeGreaterThan(0.99);
    expect(a.paragraphs[0]).toMatch(/выросла на 18%/);
    expect(a.paragraphs[0]).toMatch(/устойчивый рост/);
    expect(a.paragraphs[1]).toMatch(/у верхней границы/);
  });

  it('ровное снижение', () => {
    const a = analyze7d(series((i) => 100 * 0.999 ** i), { fmt });
    expect(a.tone).toBe('down');
    expect(a.trend.key).toBe('down');
    expect(a.paragraphs[0]).toMatch(/снизилась на/);
  });

  it('стейблкоин: почти стоит на месте, без уровней', () => {
    const a = analyze7d(series((i) => 1 + 0.0005 * Math.sin(i)), { fmt });
    expect(a.trend.key).toBe('flat');
    expect(a.paragraphs.join(' ')).toMatch(/не шире 1,5%/);
    expect(a.paragraphs.join(' ')).not.toMatch(/Уровни по графику/);
  });

  it('боковик с отскоками от 95 и 105: находит поддержку и сопротивление', () => {
    // синус с периодом 24 часа: развороты у 95 и 105 каждый день
    const a = analyze7d(series((i) => 100 + 5 * Math.sin((i / 24) * 2 * Math.PI)), { fmt });
    expect(a.trend.key).toBe('range');
    expect(a.levels.support[0].price).toBeCloseTo(95, 0);
    expect(a.levels.support[0].touches).toBeGreaterThanOrEqual(5);
    expect(a.levels.resistance[0].price).toBeCloseTo(105, 0);
    expect(a.paragraphs.join(' ')).toMatch(/поддержка около \$95/);
    expect(a.paragraphs.join(' ')).toMatch(/разворачивалась здесь \d+ раз/);
  });

  it('последние сутки против недели: отскок', () => {
    const a = analyze7d(series((i) => (i < 144 ? 100 - i * 0.1 : 85.6 + (i - 144) * 0.2)), { fmt });
    expect(a.facts.change).toBeLessThan(0);
    expect(a.facts.change24).toBeGreaterThan(0);
    expect(a.paragraphs.join(' ')).toMatch(/отскок против недельного снижения/);
  });

  it('объём выше среднего и уровни пользователя', () => {
    const a = analyze7d(series((i) => 100 + i * 0.05), { fmt, volume: { last: 150, avg: 100 }, userLevels: [120, 102, 90] });
    const text = a.paragraphs.join(' ');
    expect(a.facts.volumeRatio).toBeCloseTo(1.5);
    expect(text).toMatch(/выше среднего за неделю на 50%/);
    expect(text).toMatch(/до ближайшего сверху \$120/);
    expect(text).toMatch(/до ближайшего снизу \$102/);
    expect(text).toMatch(/доходила до уровня \$102/);
  });

  it('не даёт советов купить или продать', () => {
    for (const f of [(i) => 100 * 1.002 ** i, (i) => 100 * 0.998 ** i, (i) => 100 + 5 * Math.sin(i / 4)]) {
      const text = analyze7d(series(f), { fmt }).paragraphs.join(' ').toLowerCase();
      expect(text).not.toMatch(/покупа|продава|купите|продайте|рекоменд/);
    }
  });
});

describe('расчёты', () => {
  it('тренд: наклон в день и R²', () => {
    const fit = trendFit(series((i) => 100 * 1.01 ** (i / 24)));
    expect(fit.perDay).toBeCloseTo(0.01, 4);
    expect(fit.r2).toBeCloseTo(1, 5);
  });
  it('волатильность: постоянная цена — ноль', () => {
    expect(dailyVolatility(series(() => 5))).toBe(0);
  });
  it('просадка и подъём', () => {
    const s = swings([[0, 100], [1, 120], [2, 90], [3, 110]]);
    expect(s.drawdown).toBeCloseTo(0.25);
    expect(s.rally).toBeCloseTo(20 / 90); // от минимума 90 до 110
  });
  it('развороты рядом объединяются', () => {
    const pts = series((i) => 100 + 5 * Math.sin((i / 24) * 2 * Math.PI));
    const { lows } = pivotLevels(pts);
    expect(lows).toHaveLength(1);
  });
});

describe('график: деления шкалы', () => {
  it('круглые шаги', () => {
    expect(niceTicks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(61234, 67890, 5)).toEqual([62000, 63000, 64000, 65000, 66000, 67000]);
    expect(niceTicks(0.00012, 0.00019, 4)).toEqual([0.00012, 0.00014, 0.00016, 0.00018]);
  });
  it('подписи', () => {
    expect(axisNum(65432.1)).toBe('65 432');
    expect(axisNum(1.2345)).toBe('1,23');
    expect(axisNum(0.000123456)).toBe('0,0001235');
  });
});

describe('уровни пользователя', () => {
  it('разбор цены и округление', () => {
    expect(parsePrice('69 500')).toBe(69500);
    expect(parsePrice('0,0012')).toBe(0.0012);
    expect(parsePrice('$1.5')).toBe(1.5);
    expect(parsePrice('abc')).toBeNull();
    expect(parsePrice('-5')).toBeNull();
    expect(roundPrice(69432.1789)).toBe(69432);
  });
  afterEach(() => vi.unstubAllGlobals());
  it('хранятся отдельно по монете и валюте', () => {
    const mem = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) });
    saveLevels('bitcoin', 'usd', [{ id: 'a', price: 70000 }]);
    expect(loadLevels('bitcoin', 'usd')).toEqual([{ id: 'a', price: 70000 }]);
    expect(loadLevels('bitcoin', 'eur')).toEqual([]);
    saveLevels('bitcoin', 'usd', []);
    expect(loadLevels('bitcoin', 'usd')).toEqual([]);
  });
});

describe('coinApi: разбор ответов', () => {
  it('какой источник у идентификатора', () => {
    expect(isGeckoId('bitcoin', 'BTC')).toBe(true);
    expect(isGeckoId('usd-coin', 'USDC')).toBe(true);
    expect(isGeckoId('btc-bitcoin', 'BTC')).toBe(false);
    expect(isPaprikaId('btc-bitcoin', 'BTC')).toBe(true);
    expect(isGeckoId('BTC', 'BTC')).toBe(false);
  });

  it('CoinGecko: монета', () => {
    const c = fromGeckoCoin({
      id: 'chainlink', name: 'Chainlink', symbol: 'link', market_cap_rank: 12,
      description: { en: 'Line <a href="x">one</a>.\r\n\r\nLine two.', ru: '' },
      categories: ['Oracle', null], platforms: { ethereum: '0x5149', 'xdc-network': '0xe27d', '': '' },
      links: { homepage: ['', 'https://chain.link/'], blockchain_site: ['https://etherscan.io/x', ''], twitter_screen_name: 'chainlink', repos_url: { github: ['https://github.com/smartcontractkit'] } },
      market_data: { current_price: { usd: 15.5 }, max_supply: 1e9, circulating_supply: 6e8, price_change_percentage_7d_in_currency: { usd: -3.2 }, ath_date: { usd: '2021-05-10T00:00:00Z' } },
    }, 'usd');
    expect(c.symbol).toBe('LINK');
    expect(c.description).toEqual(['Line one.', 'Line two.']);
    expect(c.descriptionLang).toBe('en');
    expect(c.categories).toEqual(['Oracle']);
    expect(c.platforms).toEqual([{ platform: 'ethereum', address: '0x5149', chain: 'eth' }, { platform: 'xdc-network', address: '0xe27d', chain: null }]);
    expect(c.links.homepage).toBe('https://chain.link/');
    expect(c.links.twitter).toBe('https://x.com/chainlink');
    expect(c.market.price).toBe(15.5);
    expect(c.market.change.d7).toBe(-3.2);
    expect(c.market.athDate).toBe('2021-05-10T00:00:00Z');
  });

  it('HTML в описании не исполняется, остаётся текст', () => {
    expect(plainParagraphs('<img src=x onerror="alert(1)">Hi<script>alert(2)</script>')).toEqual(['Hialert(2)']);
  });

  it('график CoinGecko и свечи Binance', () => {
    const g = fromGeckoChart({ prices: [[1, 10], [2, 11]], total_volumes: [[1, 5], [2, 5], [3, 5], [4, 9]] });
    expect(g.points).toEqual([[1, 10], [2, 11]]);
    expect(g.volume.last).toBe(9);
    const rows = Array.from({ length: 168 }, (_, i) => [i * H, '1', '1', '1', String(100 + i), '1', 0, i >= 144 ? '20' : '10']);
    const k = fromKlines(rows, 7);
    expect(k.points[0]).toEqual([0, 100]);
    expect(k.volume.last).toBe(480);
    expect(k.volume.avg).toBeCloseTo(((144 * 10 + 24 * 20) / 168) * 24);
  });

  it('объём: мало данных — нет сводки', () => {
    expect(volumeSummary([[1, 1]], 'rolling24')).toBeNull();
  });
});

describe('coinApi: CoinPaprika', () => {
  it('контракты переводятся в наши сети, «None» в алгоритме не показываем', async () => {
    const { fromPaprikaCoin } = await import('./coinApi.js');
    const c = fromPaprikaCoin({
      id: 'link-chainlink', name: 'Chainlink', symbol: 'LINK', rank: 12, hash_algorithm: 'None',
      contracts: [{ contract: '0x5149', platform: 'eth-ethereum' }, { contract: 'x', platform: 'trx-tron' }],
      links: { website: ['https://chain.link'] },
    }, { quotes: { USD: { price: 15, percent_change_24h: 1 } }, circulating_supply: 0 }, 'usd');
    expect(c.hashing).toBeNull();
    expect(c.platforms).toEqual([{ platform: 'eth-ethereum', address: '0x5149', chain: 'eth' }, { platform: 'trx-tron', address: 'x', chain: null }]);
    expect(c.market.price).toBe(15);
    expect(c.links.homepage).toBe('https://chain.link');
  });
});
