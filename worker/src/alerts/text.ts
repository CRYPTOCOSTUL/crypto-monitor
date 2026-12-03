// text.ts — тексты и ссылки для сообщений бота.
import type { Chain, CheckResponse } from '../types';
import type { Snapshot } from './diff';
import type { Sub } from './store';
import type { SiteRisk, WalletRisk } from '../sources/threats';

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
  '/portfolio — сводка по риску всех токенов из списка',
  '/whatif 100 0x… — сколько получите и вернёте, если вложить $100',
  '/settings — тихие часы и «только критичное»',
  'В любом чате можно написать @имя_бота и адрес токена: я предложу вставить светофор.',
  '/guide — справка на сайте: что умеет бот и как им пользоваться',
  '/pro — Pro-подписка: больше токенов в слежении',
  '/ref — пригласить друзей: за каждого лимит слежения растёт',
  '/report 0x… — пожаловаться на скам-токен',
  '/top — рейтинг недели: самые проверяемые токены и скам недели',
  '/compare A B — сравнить два токена: у кого риск ниже',
  '/wallet 0x… — проверить кошелёк: не связан ли со скамом',
  '/site ссылка — проверить сайт на фишинг',
  '/link — код, чтобы увидеть свой список на сайте',
  '/stop 2 — перестать следить за токеном №2 из списка',
  '/stop all — отписаться от всего',
  '/help — эта подсказка',
  '',
  'Добавьте меня в крипто-чат: я сам отвечу светофором, когда кто-то кинет адрес контракта.',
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

// ---- Сводка по списку слежения (/portfolio) ----
function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}
const ago = (iso: string, now: number): string => {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  return min < 60 ? `${min} мин назад` : min < 48 * 60 ? `${Math.round(min / 60)} ч назад` : `${Math.round(min / 1440)} дн. назад`;
};
const ORDER: Record<string, number> = { high: 0, medium: 1, low: 2, unknown: 3 };

export function portfolioMessage(items: { sub: Sub; snap: Snapshot | null }[], now = Date.now()): string {
  if (!items.length) return 'Список пуст. Пришлите адрес токена и нажмите «Следить», и я соберу по нему сводку.';
  const lvl = (i: { snap: Snapshot | null }) => (i.snap ? i.snap.level : 'unknown');
  const count = (l: string) => items.filter((i) => lvl(i) === l).length;
  const high = count('high'), medium = count('medium'), low = count('low'), wait = count('unknown');

  const out: string[] = [];
  out.push(high > 0
    ? `⚠️ В вашем списке ${high} ${plural(high, 'токен', 'токена', 'токенов')} высокого риска из ${items.length}`
    : `📊 В вашем списке ${items.length} ${plural(items.length, 'токен', 'токена', 'токенов')}, высокого риска нет`);
  const parts = [`🔴 высокий: ${high}`, `🟡 средний: ${medium}`, `🟢 низкий: ${low}`];
  if (wait) parts.push(`⚪ ждут проверки: ${wait}`);
  out.push(parts.join(' · '), '');

  const sorted = [...items].sort((a, b) => ORDER[lvl(a)] - ORDER[lvl(b)] || (b.snap?.score ?? 0) - (a.snap?.score ?? 0));
  sorted.forEach((i, n) => {
    const l = lvl(i);
    const name = `${shortAddr(i.sub.address)} (${chainName(i.sub.chain)})`;
    if (!i.snap) { out.push(`${n + 1}. ⚪ ${name} — ещё не проверен, проверю в ближайшие 30 минут`); return; }
    const emoji = l === 'high' ? '🔴' : l === 'medium' ? '🟡' : l === 'low' ? '🟢' : '⚪';
    const why = l !== 'low' && i.snap.bad.length ? ` · ${i.snap.bad[0].title}` : '';
    out.push(`${n + 1}. ${emoji} ${name} — ${i.snap.score}/100${why} (${ago(i.snap.checkedAt, now)})`);
  });
  out.push('', 'Оценка по последней проверке. Подробности: пришлите адрес токена.', DISCLAIMER);
  return out.join('\n');
}

// ---- Ссылки: разбор и безопасный показ ----
// Ссылки на эти сайты — не повод для проверки на фишинг: из них просто достаём адрес токена
const KNOWN_HOSTS = /(^|\.)(etherscan\.io|bscscan\.com|basescan\.org|arbiscan\.io|polygonscan\.com|snowtrace\.io|solscan\.io|dexscreener\.com|geckoterminal\.com|birdeye\.so|dextools\.io|gmgn\.ai|pump\.fun|coingecko\.com|coinmarketcap\.com)$/i;
export const isKnownHost = (host: string) => KNOWN_HOSTS.test(host);

// Первая ссылка в тексте: с http(s):// или сообщение, состоящее только из домена
export function extractUrl(text: string): string | null {
  const t = text.trim();
  const full = /https?:\/\/[^\s<>"']+/i.exec(t);
  if (full) return full[0];
  if (!/\s/.test(t) && /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i.test(t)) return t;
  return null;
}

// Сайт показываем «обезвреженным» (точки в скобках), чтобы Telegram не делал ссылку и превью опасной страницы
export const defang = (host: string) => host.replace(/\./g, '[.]');

const CAUTION_TAIL = 'Это не гарантия: новый мошеннический адрес или сайт в базах может появиться не сразу.';

export function walletMessage(address: string, r: WalletRisk): string {
  const who = shortAddr(address);
  if (r.level === 'high') {
    return [`🔴 Опасный адрес · ${who}`, '', ...r.reasons.map((x) => `• ${x}`), '',
      'Не отправляйте на него деньги и не принимайте от него токены и приглашения.',
      r.source ? `Источник: ${r.source}` : ''].filter((l, i, a) => !(l === '' && (a[i - 1] === '' || i === a.length - 1))).join('\n');
  }
  if (r.level === 'medium') {
    return [`🟡 Адрес с оговорками · ${who}`, '', ...r.reasons.map((x) => `• ${x}`), '', CAUTION_TAIL].join('\n');
  }
  if (r.level === 'low') return [`🟢 Адрес ${who} не найден в базах вредоносных (GoPlus).`, CAUTION_TAIL].join('\n');
  return `⚪ Не удалось проверить адрес ${who}. Попробуйте чуть позже.`;
}

export function siteMessage(r: SiteRisk): string {
  const h = defang(r.host);
  if (r.level === 'high') return [`🔴 Фишинговый сайт: ${h}`, '', 'Не открывайте его, не подключайте кошелёк и не подписывайте ничего.', r.source ? `Источник: ${r.source}` : ''].filter(Boolean).join('\n');
  if (r.level === 'low') return [`🟢 Сайт ${h} не найден в базах фишинга (GoPlus, OpenPhish, Phishing.Database).`, CAUTION_TAIL, 'Подключая кошелёк, проверяйте адрес сайта сами.'].join('\n');
  return `⚪ Не удалось проверить сайт ${h}. Попробуйте чуть позже.`;
}

// ---- Сравнение двух токенов (/compare) ----
const DOT: Record<string, string> = { low: '🟢', medium: '🟡', high: '🔴', unknown: '⚪' };
const WORD: Record<string, string> = { low: 'низкий', medium: 'средний', high: 'высокий', unknown: 'нет данных' };
const val = (v: number | null, f: (n: number) => string) => (v === null ? '?' : f(v));

// Меньше риска — тот, у кого ниже оценка; при разнице меньше 5 баллов считаем, что примерно одинаково
export function compareWinner(a: CheckResponse, b: CheckResponse): 'a' | 'b' | 'tie' | null {
  if (a.level === 'unknown' || b.level === 'unknown') return null;
  if (Math.abs(a.score - b.score) < 5) return 'tie';
  return a.score < b.score ? 'a' : 'b';
}

export function compareMessage(a: CheckResponse, b: CheckResponse): string {
  const side = (tag: string, r: CheckResponse) => {
    const d = r.details;
    const head = `${tag} · ${shortAddr(r.address)} · ${chainName(r.chain)}`;
    const score = r.level === 'unknown' ? WORD.unknown : `${WORD[r.level]}, ${r.score} из 100`;
    return [`${DOT[r.level]} ${head}`, `   Риск: ${score}`,
      `   Пул: ${val(d.liquidityUsd, money)} · налог ${val(d.buyTax, pct)}/${val(d.sellTax, pct)} · владельцев ${val(d.holders, (n) => Math.round(n).toLocaleString('en-US'))}`];
  };
  const w = compareWinner(a, b);
  const verdict = w === 'a' ? '✅ Риск ниже у токена A.' : w === 'b' ? '✅ Риск ниже у токена B.'
    : w === 'tie' ? '⚖️ Риск примерно одинаковый.' : '⚪ По одному из токенов данных мало, честно сравнить нельзя.';
  const rows: string[] = [];
  for (const ca of a.categories ?? []) {
    const cb = (b.categories ?? []).find((x) => x.id === ca.id);
    if (!cb) continue;
    rows.push(`• ${ca.title}: A — ${catWord(ca.level, ca.score)}, B — ${catWord(cb.level, cb.score)}`);
  }
  return ['⚖️ Сравнение', '', ...side('A', a), '', ...side('B', b), '', verdict,
    ...(rows.length ? ['', 'По категориям:', ...rows] : []), '', 'Это не гарантия и не совет по инвестициям.'].join('\n');
}

// ---- «Что это значит?»: объяснение флагов простыми словами ----
const SEV_DOT: Record<string, string> = { critical: '🔴', serious: '🔴', medium: '🟡', info: '⚪' };
export function explainMessage(r: CheckResponse): string {
  const flags = r.flags.filter((f) => f.severity !== 'positive' && f.help).slice(0, 6);
  if (!flags.length) return 'Тревожных признаков у этого токена не нашли, объяснять нечего.';
  return ['❓ Что это значит', `${shortAddr(r.address)} · ${chainName(r.chain)}`, '',
    ...flags.flatMap((f) => [`${SEV_DOT[f.severity] ?? '•'} ${f.title}`, f.help as string, '']),
    'Это не совет по инвестициям: решение всегда за вами.'].join('\n');
}
