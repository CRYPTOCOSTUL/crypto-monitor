// whatifFormat.js — разбор ответа /whatif для экрана: цифры и предупреждения простыми словами.
export const MIN_AMOUNT = 1;
export const MAX_AMOUNT = 1_000_000;

const usd = (v) => '$' + (v >= 100 ? Math.round(v).toLocaleString('ru-RU') : (Math.round(v * 100) / 100).toLocaleString('ru-RU'));
const pct = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',') + '%';

export function parseAmount(text) {
  const m = /^\$?(\d[\d\s]*(?:[.,]\d+)?)\$?$/.exec((text || '').trim());
  if (!m) return null;
  const n = Number(m[1].replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// resp — ответ воркера { level, score, sim }
export function whatifView(resp) {
  if (!resp || resp.level === 'unknown' || !resp.sim) return { unknown: true };
  const s = resp.sim;
  const warnings = [];
  if (s.ownerCanBlock && !s.cannotSell) warnings.push('Владелец может запретить продажу.');
  if (s.bigTrade) warnings.push('Сумма большая для этого пула: цена заметно сдвинется, а потери вырастут.');
  if (s.liquidityUsd === null) warnings.push('Данных о пуле нет, учтены только налоги. Проскальзывание не посчитано.');
  if (resp.level === 'high') warnings.push('У токена высокий риск: расчёт не учитывает, что цена может резко упасть.');
  return {
    unknown: false,
    amount: usd(s.amount),
    buyTax: s.buyTax === null ? 'нет данных' : pct(s.buyTax),
    sellTax: s.sellTax === null ? 'нет данных' : pct(s.sellTax),
    impact: s.impactPct === null ? null : pct(s.impactPct),
    holding: usd(s.holdingUsd),
    back: usd(s.backUsd),
    loss: pct(s.lossPct),
    cannotSell: s.cannotSell,
    safeAmount: s.safeAmountUsd !== null && !s.cannotSell ? usd(s.safeAmountUsd) : null,
    warnings,
  };
}
