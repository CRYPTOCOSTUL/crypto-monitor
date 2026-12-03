// text.ts — тексты и ссылки для сообщений бота.
import type { Chain } from '../types';

const NAMES: Record<Chain, string> = { eth: 'Ethereum', bsc: 'BNB Chain', base: 'Base', sol: 'Solana' };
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
  'Я слежу за токенами и пишу, если риск вырос: ликвидность упала, налог подскочил или появился опасный признак.',
  '',
  'Как подписаться: проверьте токен на сайте и нажмите «Следить в Telegram».',
  '',
  'Команды:',
  '/list — за чем я слежу',
  '/stop 2 — перестать следить за токеном №2 из списка',
  '/stop all — отписаться от всего',
  '/help — эта подсказка',
  '',
  DISCLAIMER,
].join('\n');
