import { describe, it, expect } from 'vitest';
import { fetchWalletRisk, fetchSiteRisk, hostOf } from '../src/sources/threats';
import { extractUrl, defang, walletMessage, siteMessage } from '../src/alerts/text';
import { handleMessage, type BotDeps } from '../src/alerts/bot';

const ADDR = '0x55d398326f99059fF775485246999027B3197955';

function mockFetch(routes: (url: string) => unknown) {
  const urls: string[] = [];
  (globalThis as any).fetch = async (u: any) => {
    const url = String(u); urls.push(url);
    return new Response(JSON.stringify(routes(url)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return urls;
}

describe('кошелёк', () => {
  it('опасные признаки дают high', async () => {
    mockFetch(() => ({ code: 1, result: { phishing_activities: '1', mixer: '0', number_of_malicious_contracts_created: '0', data_source: 'GoPlus' } }));
    const r = await fetchWalletRisk(ADDR, 'evm', {});
    expect(r.level).toBe('high');
    expect(r.reasons.length).toBe(1);
    expect(r.source).toBe('GoPlus');
  });
  it('чистый адрес — low, миксер — medium', async () => {
    mockFetch(() => ({ code: 1, result: { phishing_activities: '0', number_of_malicious_contracts_created: '0' } }));
    expect((await fetchWalletRisk(ADDR, 'evm', {})).level).toBe('low');
    mockFetch(() => ({ code: 1, result: { mixer: '1' } }));
    expect((await fetchWalletRisk(ADDR, 'evm', {})).level).toBe('medium');
  });
  it('созданные вредоносные контракты — high', async () => {
    mockFetch(() => ({ code: 1, result: { number_of_malicious_contracts_created: '3' } }));
    expect((await fetchWalletRisk(ADDR, 'evm', {})).level).toBe('high');
  });
  it('если без chain_id ошибка, пробует chain_id=1', async () => {
    const urls = mockFetch((u) => u.includes('chain_id=1') ? { code: 1, result: { stealing_attack: '1' } } : { code: 2004, message: 'x' });
    const r = await fetchWalletRisk(ADDR, 'evm', {});
    expect(r.level).toBe('high');
    expect(urls.some((u) => u.includes('chain_id=1'))).toBe(true);
  });
  it('Solana идёт с chain_id=solana', async () => {
    const urls = mockFetch(() => ({ code: 1, result: {} }));
    await fetchWalletRisk('So11111111111111111111111111111111111111112', 'sol', {});
    expect(urls[0]).toContain('chain_id=solana');
  });
  it('ошибка во всех попытках — исключение', async () => {
    mockFetch(() => ({ code: 4029, message: 'rate' }));
    let failed = false;
    try { await fetchWalletRisk(ADDR, 'evm', {}); } catch { failed = true; }
    expect(failed).toBe(true);
  });
});

describe('сайт', () => {
  it('фишинг найден / не найден', async () => {
    mockFetch(() => ({ code: 1, result: { phishing_site: 1 } }));
    expect((await fetchSiteRisk('https://evil.example/claim', {})).level).toBe('high');
    mockFetch(() => ({ code: 1, result: { phishing_site: 0 } }));
    expect((await fetchSiteRisk('good.example', {})).level).toBe('low');
  });
  it('непонятный ответ — unknown', async () => {
    mockFetch(() => ({ code: 1, result: { something: 'else' } }));
    expect((await fetchSiteRisk('x.example', {})).level).toBe('unknown');
  });
  it('разбор ссылок', () => {
    expect(hostOf('https://Evil.Example/a?b=1')).toBe('evil.example');
    expect(hostOf('evil.example/path')).toBe('evil.example');
    expect(extractUrl('глянь https://a.io/x ок')).toBe('https://a.io/x');
    expect(extractUrl('a.io')).toBe('a.io');
    expect(extractUrl(ADDR)).toBeNull();
    expect(extractUrl('привет как дела')).toBeNull();
    expect(defang('evil.example')).toBe('evil[.]example');
  });
  it('сообщения не содержат кликабельный адрес', () => {
    const t = siteMessage({ level: 'high', host: 'evil.example' });
    expect(t).toContain('evil[.]example');
    expect(t).not.toContain('evil.example');
    expect(walletMessage(ADDR, { level: 'low', reasons: [], source: null })).toContain('🟢');
  });
});

function deps(over: Partial<BotDeps> = {}) {
  const sent: string[] = [];
  const d: BotDeps = {
    store: {} as any, send: async (_c, t) => { sent.push(t); },
    check: async () => { throw new Error('не должен вызываться'); },
    ...over,
  };
  return { d, sent };
}

describe('бот: /wallet и /site', () => {
  it('/wallet проверяет адрес', async () => {
    const { d, sent } = deps({ wallet: async () => ({ level: 'high', reasons: ['замечен в фишинге'], source: null }) });
    await handleMessage('1', `/wallet ${ADDR}`, d);
    expect(sent[0]).toContain('🔴');
  });
  it('/wallet без адреса подсказывает формат', async () => {
    const { d, sent } = deps();
    await handleMessage('1', '/wallet', d);
    expect(sent[0]).toContain('/wallet');
  });
  it('/site и просто ссылка проверяются на фишинг', async () => {
    const { d, sent } = deps({ site: async (u) => ({ level: 'high', host: hostOf(u)! }) });
    await handleMessage('1', '/site https://evil.example/x', d);
    await handleMessage('1', 'https://evil.example/x', d);
    expect(sent.length).toBe(2);
    expect(sent[1]).toContain('🔴');
  });
  it('ссылка на эксплорер не считается сайтом, а разбирается как адрес токена', async () => {
    let siteCalled = false;
    const { d } = deps({ site: async () => { siteCalled = true; return { level: 'low', host: 'x' }; }, check: async () => { throw new Error('check'); }, detect: async () => [] as any });
    try { await handleMessage('1', `https://etherscan.io/token/${ADDR}`, d); } catch { /* check не важен */ }
    expect(siteCalled).toBe(false);
  });
  it('сбой проверки — вежливое сообщение', async () => {
    const { d, sent } = deps({ site: async () => { throw new Error('boom'); } });
    await handleMessage('1', '/site evil.example', d);
    expect(sent[0]).toContain('Не получилось');
  });
});
