// threatFormat.js — тексты для результата проверки кошелька и сайта.
import { shortAddr } from './checkFormat.js';

const TAIL = 'Это не гарантия: новый мошеннический адрес или сайт в базах может появиться не сразу.';

// Домен «обезвреженный»: точки в скобках, чтобы его нельзя было случайно открыть кликом
export const defang = (host) => String(host || '').replace(/\./g, '[.]');

export function walletView(r) {
  const who = shortAddr(r.address);
  if (r.level === 'high') {
    return { level: 'high', emoji: '🔴', headline: 'Опасный адрес', subject: who, lines: r.reasons || [],
      note: 'Не отправляйте на него деньги и не принимайте от него токены и приглашения.', source: r.source || '' };
  }
  if (r.level === 'medium') {
    return { level: 'medium', emoji: '🟡', headline: 'Адрес с оговорками', subject: who, lines: r.reasons || [], note: TAIL, source: r.source || '' };
  }
  if (r.level === 'low') {
    return { level: 'low', emoji: '🟢', headline: 'Не найден в базах вредоносных', subject: who, lines: [], note: TAIL, source: '' };
  }
  return { level: 'unknown', emoji: '⚪', headline: 'Не удалось проверить адрес', subject: who, lines: [], note: 'Попробуйте чуть позже.', source: '' };
}

export function siteView(r) {
  const host = defang(r.host);
  if (r.level === 'high') {
    return { level: 'high', emoji: '🔴', headline: 'Фишинговый сайт', subject: host, lines: [],
      note: 'Не открывайте его, не подключайте кошелёк и не подписывайте ничего.', source: r.source || '' };
  }
  if (r.level === 'low') {
    return { level: 'low', emoji: '🟢', headline: 'Не найден в базах фишинга', subject: host, lines: [],
      note: `${TAIL} Подключая кошелёк, проверяйте адрес сайта сами.`, source: 'GoPlus, OpenPhish, Phishing.Database' };
  }
  return { level: 'unknown', emoji: '⚪', headline: 'Не удалось проверить сайт', subject: host, lines: [], note: 'Попробуйте чуть позже.', source: '' };
}
