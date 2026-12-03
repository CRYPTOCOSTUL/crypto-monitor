// inline.ts — inline-режим: «@бот адрес» в любом чате выдаёт светофор, который можно отправить в этот чат.
import { isSpecialEvm } from '../validate';
import type { Chain } from '../types';
import type { BotDeps } from './bot';
import type { Markup } from './telegram';
import { groupKeyboard, groupVerdict } from './group';
import { chainName, extractAddress, shortAddr } from './text';

export interface InlineResult {
  type: 'article';
  id: string;
  title: string;
  description?: string;
  input_message_content: { message_text: string; disable_web_page_preview: boolean };
  reply_markup?: Markup;
}

const article = (id: string, title: string, description: string, text: string, markup?: Markup): InlineResult => ({
  type: 'article', id, title, description, input_message_content: { message_text: text, disable_web_page_preview: true }, ...(markup ? { reply_markup: markup } : {}),
});

const LEVEL_TITLE: Record<string, string> = { low: '🟢 Низкий риск', medium: '🟡 Средний риск', high: '🔴 Высокий риск' };

export async function inlineResults(query: string, fromId: number, d: BotDeps): Promise<InlineResult[]> {
  const found = extractAddress(query);
  if (!found || (found.kind === 'evm' && isSpecialEvm(found.address))) {
    return [article('hint', 'Вставьте адрес контракта токена', 'Например: 0x55d3…7955 или адрес токена Solana', 'Чтобы проверить токен, напишите @бот и адрес контракта.')];
  }
  if (d.allow && !d.allow(`i:${fromId}`)) {
    return [article('limit', 'Слишком много запросов', 'Подождите минуту и попробуйте снова', 'Слишком много проверок подряд, попробуйте через минуту.')];
  }
  try {
    let chain: Chain;
    if (found.kind === 'sol') chain = 'sol';
    else {
      const chains = d.detect ? await d.detect(found.address) : null;
      if (!chains || chains.length === 0) {
        return [article('nf', 'Токен не найден', 'Не нашёл на биржах, возможно, он совсем новый', `Я не нашёл токен ${shortAddr(found.address)} на биржах. Если он совсем новый, данных ещё нет.`)];
      }
      chain = chains[0].chain;
    }
    const r = await d.check(chain, found.address);
    if (r.level === 'unknown') {
      return [article('few', 'Данных мало', 'Честная оценка пока невозможна', `По токену ${shortAddr(found.address)} данных пока мало, оценку дать не получится.`)];
    }
    try { await d.record?.(r); } catch { /* рейтинг не важнее ответа */ }
    const botName = d.botName ? await d.botName() : null;
    return [article(
      `v_${chain}_${found.address}`.slice(0, 64),
      `${LEVEL_TITLE[r.level]} · ${r.score} из 100`,
      `${shortAddr(found.address)} · ${chainName(chain)}`,
      groupVerdict(r, await d.store.reportCount(chain, found.address).catch(() => 0)),
      groupKeyboard(chain, found.address, botName, d.siteUrl),
    )];
  } catch {
    return [article('err', 'Не получилось проверить', 'Попробуйте ещё раз чуть позже', 'Не получилось выполнить проверку, попробуйте ещё раз чуть позже.')];
  }
}
