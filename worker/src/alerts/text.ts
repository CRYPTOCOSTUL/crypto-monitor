// text.ts — тексты и ссылки для сообщений бота.
import type { Chain, CheckResponse } from '../types';

const NAMES: Record<Chain, string> = {
  eth: 'Ethereum', bsc: 'BNB Chain', base: 'Base', arb: 'Arbitrum', poly: 'Polygon', op: 'Optimism', avax: 'Avalanche', sol: 'Solana',
};
export const EVM_CHAINS: Chain[] = ['eth', 'bsc', 'base', 'arb', 'poly', 'op', 'avax'];
export const chainName = (c: Chain) => NAMES[c] ?? c;

export const shortAddr = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

export function siteLink(siteUrl: string | undefined, chain: Chain, address: string): string {
  const base = (siteUrl || '').replace(/\/$/, '');
  return base ? `${base}/#/check/${chain}/${address}` : '';
}

export const DISCLAIMER = 'Автоматическая проверка, а не гарантия. Не вкладывайте больше, чем готовы потерять.';

export function alertMessage(chain: Chain, address: string, changes: string[], siteUrl?: string): string {
  const link = siteLink(siteUrl, chain, address);
  return [
    `⚠️ Изменение по токену ${shortAddr(address)} (${chainName(chain)})`,
    '',
    ...changes.map((c) => `• ${c}`),
    '',
    link ? `Открыть проверку: ${link}` : '',
    DISCLAIMER,
  ].filter((l, i, arr) => !(l === '' && arr[i - 1] === '')).join('\n').trim();
}

export const HELP = [
  'Пришлите мне адрес токена, и я проверю его: безопасно ли покупать. Сеть определю сам.',
  'Если нажмёте «Следить», буду писать, когда риск вырастет: ликвидность упала, налог подскочил или появился опасный признак.',
  '',
  'Команды:',
  '/list — за чем я слежу',
  '/stop 2 — перестать следить за токеном №2 из списка',
  '/stop all — отписаться от всего',
  '/help — эта подсказка',
  '',
  DISCLAIMER,
].join('\n');

// ---- Ответ бота с результатом проверки ----
const LEVEL: Record<string, string> = { low: '🟢 Низкий риск', medium: '🟡 Средний риск', high: '🔴 Высокий риск', unknown: '⚪ Данных мало' };
const SEV: Record<string, string> = { critical: '🔴', serious: '🟠', medium: '🟡', info: 'ℹ️', positive: '🟢' };
const money = (v: number) => '$' + Math.round(v).toLocaleString('en-US');
const pct = (v: number) => `${Math.round(v * 10) / 10}%`;

const CAT_EMOJI: Record<string, string> = { low: '🟢', medium: '🟡', high: '🔴', unknown: '⚪' };
// Вместо числа — слово: так понятнее, чем «0» (число видно на сайте)
export function catWord(level: string, score: number): string {
  if (level === 'unknown') return 'нет данных';
  if (level === 'low') return score <= 5 ? 'без замечаний' : 'небольшие замечания';
  return level === 'medium' ? 'есть замечания' : 'опасно';
}

export function verdictMessage(r: CheckResponse, others: Chain[] = []): string {
  const d = r.details;
  const head = r.level === 'unknown' ? LEVEL.unknown : `${LEVEL[r.level]} · оценка ${r.score} из 100`;
  const facts: string[] = [];
  if (d.liquidityUsd !== null) facts.push(`Деньги в пуле: ${money(d.liquidityUsd)}`);
  if (d.buyTax !== null || d.sellTax !== null) {
    facts.push(`Налог на покупку / продажу: ${d.buyTax !== null ? pct(d.buyTax) : '?'} / ${d.sellTax !== null ? pct(d.sellTax) : '?'}`);
  }
  if (d.holders !== null) facts.push(`Владельцев токена: ${Math.round(d.holders).toLocaleString('en-US')}`);
  if (d.top10Percent !== null) facts.push(`Доля 10 крупнейших кошельков: ${pct(d.top10Percent)}`);
  const failed = Object.values(d.sources).includes('fail');

  const out: string[] = [head, `${shortAddr(r.address)} · ${chainName(r.chain)}`, ''];
  if (r.level !== 'unknown' && r.categories?.length) {
    out.push('По категориям:');
    for (const c of r.categories) out.push(`${CAT_EMOJI[c.level] ?? '⚪'} ${c.title} — ${catWord(c.level, c.score)}`);
    if (r.confidence) out.push(`Проверено показателей: ${r.confidence.known} из ${r.confidence.total}`);
    out.push('');
  }
  for (const f of r.flags.slice(0, 5)) out.push(`${SEV[f.severity] ?? '•'} ${f.title}`);
  if (facts.length) out.push('', ...facts);
  if (failed) out.push('', '⚠️ Часть данных получить не удалось, оценка может быть неполной.');
  if (others.length) out.push('', `Токен также торгуется в: ${others.map(chainName).join(', ')}.`);
  out.push('', DISCLAIMER);
  return out.join('\n');
}

// ---- Поиск адреса в тексте (в том числе внутри ссылки) ----
const EVM_IN_TEXT = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/;
const SOL_IN_TEXT = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/;

export function extractAddress(text: string): { kind: 'evm' | 'sol'; address: string } | null {
  const e = EVM_IN_TEXT.exec(text);
  if (e) return { kind: 'evm', address: e[0] };
  const s = SOL_IN_TEXT.exec(text);
  if (s) return { kind: 'sol', address: s[0] };
  return null;
}
