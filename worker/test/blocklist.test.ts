import { describe, it, expect } from 'vitest';
import { parseOpenPhish, parseDomains, refreshBlocklists, checkBlocklists, resetBlocklistMemory, META_KEY } from '../src/sources/blocklist';
import type { KvLike } from '../src/env';

function fakeKv(): KvLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async () => ({ keys: [], list_complete: true }) };
}
const OP = 'https://evil-bank.example/\nhttp://www.drain.example/claim/now?x=1\nhttps://sites.google.com/view/fake123\n';
const PD = '# comment\nbad-site.example\nWWW.Other-Bad.example\nnot a domain\n';

describe('списки фишинга', () => {
  it('разбор OpenPhish и Phishing.Database', () => {
    const p = parseOpenPhish(OP);
    expect(p.hosts).toEqual(['evil-bank.example']);
    expect(p.urls.length).toBe(2);
    expect(parseDomains(PD)).toEqual(['bad-site.example', 'other-bad.example']);
  });
  it('поиск: домен, поддомен, точная ссылка; общий хостинг целиком не блокируется', async () => {
    const kv = fakeKv(); resetBlocklistMemory();
    await refreshBlocklists(kv, 100_000_000, async (u) => u.includes('openphish') ? OP : PD);
    expect(await checkBlocklists(kv, 'https://evil-bank.example/login')).toBe('OpenPhish');
    expect(await checkBlocklists(kv, 'https://a.b.evil-bank.example')).toBe('OpenPhish');
    expect(await checkBlocklists(kv, 'http://drain.example/claim/now?x=1')).toBe('OpenPhish');
    expect(await checkBlocklists(kv, 'https://drain.example/')).toBeNull();
    expect(await checkBlocklists(kv, 'https://sites.google.com/view/other')).toBeNull();
    expect(await checkBlocklists(kv, 'bad-site.example')).toBe('Phishing.Database');
    expect(await checkBlocklists(kv, 'https://good.example')).toBeNull();
  });
  it('не обновляет чаще, чем раз в 3 часа; сбой одного списка не ломает другой', async () => {
    const kv = fakeKv(); let n = 0;
    const f = async (u: string) => { n++; if (u.includes('openphish')) throw new Error('HTTP 403'); return PD; };
    await refreshBlocklists(kv, 100_000_000, f);
    expect(n).toBe(2);
    await refreshBlocklists(kv, 100_000_000 + 60_000, f);
    expect(n).toBe(2);                                       // pd свежий, op ждёт 30 минут
    await refreshBlocklists(kv, 100_000_000 + 31 * 60_000, f);
    expect(n).toBe(3);                                       // повтор только op
    expect(JSON.parse(kv.data.get(META_KEY)!).pd).toBe(100_000_000);
  });
});
