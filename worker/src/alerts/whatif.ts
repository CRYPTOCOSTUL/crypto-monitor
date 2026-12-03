// whatif.ts — «что если вложить $N»: сколько реально получите и вернёте, с учётом налогов и проскальзывания.
// Модель простая: пул «x·y=k» с комиссией 0,3%, ликвидность делится пополам между токеном и деньгами.
// У пулов с концентрированной ликвидностью (Uniswap V3) проскальзывание обычно меньше, поэтому расчёт — осторожная оценка.
import type { CheckResponse } from '../types';

const FEE = 0.003;
export const MIN_AMOUNT = 1;
export const MAX_AMOUNT = 1_000_000;
export const DEFAULT_AMOUNT = 100;

export interface Sim {
  amount: number;
  buyTax: number | null;
  sellTax: number | null;
  liquidityUsd: number | null;
  impactPct: number | null;   // на сколько ваша покупка двигает цену
  holdingUsd: number;         // стоимость токенов после покупки (после налога и проскальзывания)
  backUsd: number;            // сколько вернётся, если продать при прежней цене рынка
  lossPct: number;
  cannotSell: boolean;        // продать не получится или заберут почти всё
  ownerCanBlock: boolean;     // владелец может запретить продажу
  safeAmountUsd: number | null; // сумма, при которой цена сдвигается примерно на 1%
  bigTrade: boolean;
}

export function simulate(amount: number, r: CheckResponse): Sim {
  const bt = (r.details.buyTax ?? 0) / 100, st = (r.details.sellTax ?? 0) / 100;
  const L = r.details.liquidityUsd;
  const ids = new Set(r.flags.map((f) => f.id));
  const cannotSell = ids.has('honeypot') || ids.has('sell-tax-critical') || st >= 0.9;
  const ownerCanBlock = r.flags.some((f) => f.id === 'blockable-sells' && f.severity === 'critical');

  let impact: number | null = null, holding: number, back: number, safe: number | null = null;
  if (L !== null && L > 0) {
    const R = L / 2, xf = amount * (1 - FEE);
    const tokens = (R * xf) / (R + xf);                 // цена до сделки принята за 1
    impact = xf / (R + xf);
    const net = tokens * (1 - bt);
    holding = net;
    const m = net * (1 - st) * (1 - FEE);
    // Продажа позже при прежней цене рынка: проскальзывание платится и при покупке, и при продаже
    back = (R * m) / (R + m);
    safe = (R * 0.01) / 0.99;
  } else {
    holding = amount * (1 - bt);
    back = holding * (1 - st);
  }
  if (cannotSell) back = 0;
  return {
    amount, buyTax: r.details.buyTax, sellTax: r.details.sellTax, liquidityUsd: L,
    impactPct: impact === null ? null : impact * 100, holdingUsd: holding, backUsd: back,
    lossPct: Math.max(0, ((amount - back) / amount) * 100), cannotSell, ownerCanBlock, safeAmountUsd: safe,
    bigTrade: impact !== null && impact > 0.05,
  };
}

// Разбор аргумента: сумма в любом месте, остальное — адрес
export function parseAmount(token: string): number | null {
  const m = /^\$?(\d[\d\s]*(?:[.,]\d+)?)\$?$/.exec(token.trim());
  if (!m) return null;
  const n = Number(m[1].replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const usd = (v: number) => '$' + (v >= 100 ? Math.round(v).toLocaleString('en-US') : (Math.round(v * 100) / 100).toLocaleString('en-US'));
const p1 = (v: number) => `${Math.round(v * 10) / 10}%`.replace(/^0%$/, '0%');

export function whatifMessage(r: CheckResponse, s: Sim, who: string): string {
  const out: string[] = [`💭 Что если вложить ${usd(s.amount)}`, who, ''];
  const impact = s.impactPct !== null ? ` · ваша покупка сдвигает цену на ${p1(s.impactPct)}` : '';
  out.push(`Покупка: налог ${s.buyTax !== null ? p1(s.buyTax) : '?'}${impact}`);
  out.push(`В токенах окажется примерно на ${usd(s.holdingUsd)}`);
  out.push('');
  if (s.cannotSell) {
    out.push('🚫 Продать обратно, скорее всего, не получится (или заберут почти всю сумму).');
    out.push(`Вложенные ${usd(s.amount)} можно считать потерянными.`);
  } else {
    out.push(`Продажа обратно по той же цене рынка: налог ${s.sellTax !== null ? p1(s.sellTax) : '?'}`);
    out.push(`Вернётся примерно ${usd(s.backUsd)} (потеря около ${p1(s.lossPct)})`);
  }
  const warn: string[] = [];
  if (s.ownerCanBlock && !s.cannotSell) warn.push('⚠️ Владелец может запретить продажу.');
  if (s.bigTrade) warn.push('⚠️ Сумма большая для этого пула: цена заметно сдвинется, а потери вырастут.');
  if (s.liquidityUsd === null) warn.push('⚠️ Данных о пуле нет, учтены только налоги. Проскальзывание не посчитано.');
  if (r.level === 'high') warn.push('⚠️ У токена высокий риск: расчёт не учитывает, что цена может резко упасть.');
  if (warn.length) out.push('', ...warn);
  if (s.safeAmountUsd !== null && !s.cannotSell) out.push('', `Чтобы цена сдвигалась не больше чем на 1%, вкладывайте до ${usd(s.safeAmountUsd)}.`);
  out.push('', 'Это грубая оценка, не гарантия: реальная цена зависит от сети, комиссий и момента сделки.');
  return out.join('\n');
}
