// engine.ts — оценка риска токена. Чистая функция: данные на входе, вердикт на выходе.
// Правила и пороги лежат в rules.json.
import rulesJson from './rules.json';
import type { Flag, Level, RiskInput, RiskResult, Severity } from '../types';

export type Rules = typeof rulesJson;

const ORDER: Severity[] = ['critical', 'serious', 'medium', 'info', 'positive'];
const usd = (v: number) => '$' + Math.round(v).toLocaleString('en-US');
const pctText = (v: number) => (Math.round(v * 10) / 10).toString() + '%';

export function assess(input: RiskInput, rules: Rules = rulesJson): RiskResult {
  const { thresholds: t, weights: w, levels } = rules;

  if (input.sourcesOk === 0) {
    return {
      score: 50, level: 'unknown',
      flags: [{ id: 'sources-down', severity: 'info', title: 'Сервисы проверки сейчас недоступны',
        explanation: 'Мы не смогли получить данные о токене. Попробуйте чуть позже. Это не значит, что токен безопасен.' }],
    };
  }
  if (!input.tokenFound) {
    return {
      score: 50, level: 'unknown',
      flags: [{ id: 'not-found', severity: 'info', title: 'Токен не найден или слишком новый',
        explanation: 'Про этот токен пока нет данных. Так бывает с очень свежими токенами. Это не значит, что он безопасен.' }],
    };
  }

  const flags: Flag[] = [];
  let points = 0;
  let critical = false;
  const add = (f: Flag, pts = 0) => {
    flags.push(f);
    points += pts;
    if (f.severity === 'critical') critical = true;
  };

  // «Крупный и проверенный временем» токен (USDT, LINK, CAKE и т. п.): права владельца у таких
  // токенов ожидаемы, поэтому предупреждения о них мягче. Ловушки и скрытый выпуск это не отменяет.
  const established =
    input.isHoneypot === false && input.hiddenMint !== true &&
    input.liquidityUsd !== null && input.liquidityUsd >= t.establishedLiquidityUsd &&
    input.pairAgeHours !== null && input.pairAgeHours >= t.establishedPairDays * 24 &&
    input.sellTax !== null && input.sellTax <= t.establishedMaxTax &&
    (input.buyTax ?? 0) <= t.establishedMaxTax &&
    input.verified !== false &&
    (input.holders === null || input.holders >= t.establishedMinHolders);

  // Критично
  if (input.isHoneypot === true) {
    add({ id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать',
      explanation: 'Это «ловушка»: купить можно, а продать нет. Не покупайте.' });
  }
  if (input.sellTax !== null && input.sellTax > t.sellTaxCritical) {
    add({ id: 'sell-tax-critical', severity: 'critical', title: `Огромный налог на продажу: ${pctText(input.sellTax)}`,
      explanation: 'При продаже у вас заберут почти всю сумму в виде комиссии.' });
  }
  if (input.canBlockSells === true) {
    if (established) {
      add({ id: 'blockable-sells', severity: 'medium', title: 'Владелец может заморозить отдельные адреса',
        explanation: 'В коде есть блокировка или пауза. У крупных токенов (например, стейблкоинов) это обычная практика, но помните об этом.' }, 5);
    } else {
      add({ id: 'blockable-sells', severity: 'critical', title: 'Владелец может запретить продажу',
        explanation: 'В коде токена есть возможность заблокировать продажи или заморозить ваши токены.' });
    }
  }
  if (input.hiddenMint === true) {
    add({ id: 'hidden-mint', severity: 'critical', title: 'Скрытая возможность выпускать новые токены',
      explanation: 'Создатель может незаметно напечатать любое количество токенов, и ваши обесценятся.' });
  }

  // Серьёзно
  if (input.liquidityUsd !== null && input.liquidityUsd < t.liquidityMinUsd) {
    add({ id: 'low-liquidity', severity: 'serious', title: `Очень мало денег в пуле: ${usd(input.liquidityUsd)}`,
      explanation: 'Когда в пуле мало денег, цена легко обваливается, а продать по хорошей цене трудно.' }, w.serious);
  }
  if (input.liquidityLocked === false) {
    add({ id: 'liquidity-unlocked', severity: 'serious', title: 'Деньги в пуле не заблокированы',
      explanation: 'Создатель может в любой момент забрать деньги из пула, и токен обесценится.' }, w.serious);
  }
  if (input.ownerRenounced === false) {
    if (established) {
      add({ id: 'owner-active', severity: 'medium', title: 'У владельца остались особые права',
        explanation: 'У крупного токена с долгой историей это обычное дело, но владелец всё равно может менять правила.' }, 5);
    } else {
      add({ id: 'owner-active', severity: 'serious', title: 'У владельца остались особые права',
        explanation: 'Владелец может менять правила токена после вашей покупки.' }, w.serious);
    }
  }
  const maxTax = Math.max(input.buyTax ?? 0, input.sellTax ?? 0);
  if (maxTax >= t.taxSerious && !(input.sellTax !== null && input.sellTax > t.sellTaxCritical)) {
    add({ id: 'high-tax', severity: 'serious', title: `Высокий налог на сделки: ${pctText(maxTax)}`,
      explanation: 'С каждой покупки или продажи берётся заметная комиссия, поэтому выйти в плюс сложнее.' }, w.serious);
  }

  // Средне
  if (input.pairAgeHours !== null && input.pairAgeHours < t.newPairHours) {
    add({ id: 'new-pair', severity: 'medium', title: 'Токен торгуется меньше суток',
      explanation: 'Совсем новые токены самые рискованные: о них ещё ничего не известно.' }, w.newPair);
  }
  if (input.holders !== null && input.holders < t.lowHolders) {
    add({ id: 'few-holders', severity: 'medium', title: `Мало владельцев: ${Math.round(input.holders)}`,
      explanation: 'У токена очень мало держателей, поэтому цену легко двигать.' }, w.lowHolders);
  }
  if (input.top10Percent !== null && input.top10Percent > t.top10Percent) {
    add({ id: 'concentrated', severity: 'medium', title: `Крупные кошельки держат ${pctText(input.top10Percent)}`,
      explanation: 'Несколько кошельков владеют большей частью токенов и могут обвалить цену, продав всё сразу.' }, w.top10);
  }
  if (input.verified === false) {
    add({ id: 'unverified', severity: 'medium', title: 'Код контракта закрыт',
      explanation: 'Исходный код не опубликован, поэтому его нельзя проверить.' }, w.unverified);
  }
  if (input.canMint === true && input.hiddenMint !== true) {
    add({ id: 'mintable', severity: 'medium', title: 'Можно выпускать новые токены',
      explanation: 'Создатель может увеличить количество токенов, и от этого цена упадёт.' }, established ? 5 : w.mintable);
  }

  // Плюсы
  let positives = 0;
  const plus = (f: Flag) => { flags.push(f); positives++; };
  if (input.liquidityLocked === true) {
    plus({ id: 'liquidity-locked', severity: 'positive', title: 'Деньги в пуле заблокированы',
      explanation: 'Забрать деньги из пула быстро не получится.' });
  }
  if (input.ownerRenounced === true) {
    plus({ id: 'owner-renounced', severity: 'positive', title: 'Владелец отказался от прав',
      explanation: 'Менять правила токена уже никто не может.' });
  }
  if (input.verified === true) {
    plus({ id: 'verified', severity: 'positive', title: 'Код контракта открыт',
      explanation: 'Любой может проверить, как устроен токен.' });
  }
  if (established) {
    plus({ id: 'established', severity: 'positive', title: 'Крупный токен с долгой историей',
      explanation: 'В пуле миллионы долларов, токен торгуется больше года и у него много владельцев.' });
  }
  if (input.pairAgeHours !== null && input.pairAgeHours > t.oldPairDays * 24) {
    plus({ id: 'old-pair', severity: 'positive', title: 'Токен торгуется больше месяца',
      explanation: 'Он уже какое-то время на рынке, и это немного снижает риск.' });
  }

  let score = points - Math.min(w.maxPositiveBonus, positives * w.positive);
  score = Math.max(0, Math.min(100, score));
  if (critical) score = Math.max(score, w.criticalFloor);

  let level: Level = critical || score > levels.mediumMax ? 'high' : score > levels.lowMax ? 'medium' : 'low';

  // Любой «серьёзный» флаг не позволяет поставить низкий риск, даже если есть плюсы.
  if (level === 'low' && flags.some((f) => f.severity === 'serious')) {
    level = 'medium';
    score = Math.max(score, levels.lowMax + 1);
  }

  // Нет ключевых данных — «низкий риск» ставить нельзя.
  // GoPlus считаем «молчащим», только если от него нет вообще ни одного из его полей
  // (у прокси-контрактов вроде USDC часть полей пустая, но остальные приходят).
  const goplusSilent = [input.canBlockSells, input.ownerRenounced, input.hiddenMint, input.canMint,
    input.liquidityLocked, input.top10Percent].every((x) => x === null);
  const keyUnknown =
    input.isHoneypot === null || input.sellTax === null || input.liquidityUsd === null || goplusSilent;
  if (keyUnknown) {
    const forced = level === 'low';
    if (forced) { level = 'medium'; score = Math.max(score, levels.lowMax + 1); }
    flags.push({ id: 'incomplete-data', severity: forced ? 'medium' : 'info', title: 'Данных недостаточно',
      explanation: 'Часть проверок выполнить не удалось, поэтому оценка может быть неполной.' });
  }

  flags.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
  return { score, level, flags };
}
