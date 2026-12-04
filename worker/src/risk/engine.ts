// engine.ts — оценка риска токена. Чистая функция: данные на входе, вердикт на выходе.
//
// Как считается оценка:
//  • каждый сигнал даёт «долю риска» p от 0 до 1; у числовых сигналов она плавно растёт
//    по кривой из rules.json (например, чем меньше денег в пуле, тем больше p);
//  • риски складываются «вероятностно»: итог = 1 − (1−p1)·(1−p2)·…, поэтому несколько
//    умеренных проблем вместе дают больше, чем одна, но 100 просто так не набирается;
//  • у крупных, давно работающих токенов (или признанных GoPlus) обычные для них сигналы
//    ослабляются, а ловушки и скрытый выпуск не ослабляются никогда;
//  • критичный признак поднимает оценку не ниже 90.
import rulesJson from './rules.json';
import type { CategoryId, CategoryScore, Flag, Level, RiskInput, RiskResult, Severity } from '../types';

export type Rules = typeof rulesJson;
type Curve = number[][];

const usd = (v: number) => '$' + Math.round(v).toLocaleString('en-US');
const pctText = (v: number) => (Math.round(v * 10) / 10).toString() + '%';

const CAT_TITLES: Record<CategoryId, string> = {
  contract: 'Контракт', liquidity: 'Ликвидность', holders: 'Держатели', trading: 'Торговля и налоги', history: 'История',
};
const CAT_FIELDS: Record<CategoryId, (keyof RiskInput)[]> = {
  contract: ['ownerRenounced', 'canMint', 'hiddenMint', 'verified', 'isProxy', 'slippageModifiable', 'canTakeBackOwnership', 'ownerChangeBalance'],
  liquidity: ['liquidityUsd', 'liquidityLocked', 'fdvUsd'],
  holders: ['holders', 'top10Percent', 'creatorPercent', 'ownerPercent'],
  trading: ['isHoneypot', 'buyTax', 'sellTax', 'canBlockSells', 'sellFailRatio'],
  history: ['pairAgeHours', 'volume24hUsd', 'priceChange24h'],
};
// Ключевые проверки: по ним считаем «сколько удалось проверить»
const KEY_FIELDS: (keyof RiskInput)[] = [
  'isHoneypot', 'sellTax', 'buyTax', 'liquidityUsd', 'liquidityLocked', 'ownerRenounced',
  'canBlockSells', 'canMint', 'verified', 'holders', 'top10Percent', 'pairAgeHours',
];

// Плавная кривая: значение между опорными точками считается линейно (на логарифмической шкале для log=true)
export function interp(pts: Curve, x: number, log = false): number {
  const f = (v: number) => (log ? Math.log10(Math.max(v, 1e-9)) : v);
  const X = f(x);
  if (X <= f(pts[0][0])) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (X <= f(pts[i][0])) {
      const [x0, y0] = [f(pts[i - 1][0]), pts[i - 1][1]];
      const [x1, y1] = [f(pts[i][0]), pts[i][1]];
      return y0 + ((y1 - y0) * (X - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

interface Sig {
  id: string; cat: CategoryId; p: number; title: string; explanation: string;
  critical: boolean; scalable: boolean;
}

const levelOf = (score: number, t: { lowMax: number; mediumMax: number }): Level =>
  score <= t.lowMax ? 'low' : score <= t.mediumMax ? 'medium' : 'high';

const noisyOr = (ps: number[]) => 1 - ps.reduce((acc, p) => acc * (1 - Math.min(0.999, Math.max(0, p))), 1);

export function assess(input: RiskInput, rules: Rules = rulesJson): RiskResult {
  const { thresholds: t, weights: w, levels, curves: c } = rules;
  const g = <K extends keyof RiskInput>(k: K): NonNullable<RiskInput[K]> | null => (input[k] ?? null) as NonNullable<RiskInput[K]> | null;

  // В Solana нет пробной покупки и продажи, «открытого кода» и блокировки пула в нашем понимании:
  // эти показатели проверить нельзя в принципе, поэтому в «сколько проверено» их не считаем
  const noSim = input.tradeSimulated === false;
  const NA_ON_SOL = ['isHoneypot', 'sellTax', 'buyTax', 'verified', 'liquidityLocked'];
  const keyFields = noSim ? KEY_FIELDS.filter((k) => !NA_ON_SOL.includes(k as string)) : KEY_FIELDS;
  const known = keyFields.filter((k) => input[k] !== null && input[k] !== undefined).length;
  const confidence = { known, total: keyFields.length };
  const noCats: CategoryScore[] = (Object.keys(CAT_TITLES) as CategoryId[]).map((id) => ({ id, title: CAT_TITLES[id], score: 0, level: 'unknown' }));

  if (input.sourcesOk === 0) {
    return {
      score: 50, level: 'unknown', categories: noCats, confidence,
      flags: [{ id: 'sources-down', severity: 'info', title: 'Сервисы проверки сейчас недоступны',
        explanation: 'Мы не смогли получить данные о токене. Попробуйте чуть позже. Это не значит, что токен безопасен.' }],
    };
  }
  if (!input.tokenFound) {
    return {
      score: 50, level: 'unknown', categories: noCats, confidence,
      flags: [{ id: 'not-found', severity: 'info', title: 'Токен не найден или слишком новый',
        explanation: 'Про этот токен пока нет данных. Так бывает с очень свежими токенами. Это не значит, что он безопасен.' }],
    };
  }

  // «Крупный и проверенный временем» токен: ожидаемые для него сигналы ослабляются
  const trust = g('trustList') === true && input.isHoneypot !== true && input.hiddenMint !== true;
  const bigAndOld =
    input.isHoneypot === false && input.hiddenMint !== true &&
    input.liquidityUsd !== null && input.liquidityUsd >= t.establishedLiquidityUsd &&
    // Возраст берём у самого крупного пула, а не у токена. Пул на десятки миллионов долларов, проживший
    // несколько месяцев, мошенники не держат — для таких хватает 90 дней вместо года.
    input.pairAgeHours !== null &&
    input.pairAgeHours >= ((input.liquidityUsd ?? 0) >= t.establishedHugeLiquidityUsd ? t.establishedHugePairDays : t.establishedPairDays) * 24 &&
    input.sellTax !== null && input.sellTax <= t.establishedMaxTax &&
    (input.buyTax ?? 0) <= t.establishedMaxTax &&
    input.verified !== false &&
    (input.holders === null || input.holders >= t.establishedMinHolders);
  const established = bigAndOld || trust;
  // Гигант: есть в списке доверенных у GoPlus или пул от $5 млн и 100 тыс. владельцев (USDT, USDC и подобные).
  // У таких токенов централизованное управление балансами — часть устройства, а не признак мошенничества.
  const major = trust || (bigAndOld && (input.liquidityUsd ?? 0) >= 5_000_000 && (input.holders ?? 0) >= 100_000);
  const soft = established ? ' У крупных, давно работающих токенов это обычное дело.' : '';

  const sigs: Sig[] = [];
  const add = (id: string, cat: CategoryId, p: number, title: string, explanation: string,
    o: { critical?: boolean; scalable?: boolean } = {}) => {
    if (o.critical || p >= t.minShownRisk) {
      sigs.push({ id, cat, p, title, explanation, critical: o.critical === true, scalable: o.scalable !== false });
    }
  };

  // ---------- Торговля и налоги ----------
  if (input.isHoneypot === true) {
    add('honeypot', 'trading', 0.97, 'Токен нельзя продать',
      'Это «ловушка»: купить можно, а продать нет. Не покупайте.', { critical: true });
  }
  const sell = g('sellTax');
  if (sell !== null && sell > t.sellTaxCritical) {
    add('sell-tax-critical', 'trading', 0.95, `Огромный налог на продажу: ${pctText(sell)}`,
      'При продаже у вас заберут почти всю сумму в виде комиссии.', { critical: true });
  } else if (sell !== null) {
    add('high-tax', 'trading', interp(c.sellTax, sell), `Налог на продажу: ${pctText(sell)}`,
      'С каждой продажи берётся комиссия, поэтому выйти в плюс сложнее.');
  }
  const buy = g('buyTax');
  if (buy !== null) {
    add('high-buy-tax', 'trading', interp(c.buyTax, buy), `Налог на покупку: ${pctText(buy)}`,
      'С каждой покупки берётся комиссия, поэтому выйти в плюс сложнее.');
  }
  if (input.canBlockSells === true) {
    if (established) {
      add('blockable-sells', 'trading', 0.08, 'Владелец может заморозить отдельные адреса',
        'В коде есть блокировка или пауза. У крупных токенов (например, стейблкоинов) это обычная практика, но помните об этом.');
    } else {
      add('blockable-sells', 'trading', 0.92, 'Владелец может запретить продажу',
        'В коде токена есть возможность заблокировать продажи или заморозить ваши токены.', { critical: true });
    }
  }
  const fail = g('sellFailRatio');
  if (fail !== null) {
    add('holders-cannot-sell', 'trading', interp(c.sellFailRatio, fail), `Часть владельцев не смогла продать: ${Math.round(fail * 100)}%`,
      'В пробных продажах реальных держателей у многих сделка не прошла. Это признак ловушки.', { scalable: false });
  }
  if (input.cannotBuy === true) {
    add('cannot-buy', 'trading', 0.5, 'Покупку ограничили', 'Купить токен сейчас нельзя или это разрешено не всем.', { scalable: false });
  }

  // ---------- Контракт ----------
  if (input.hiddenMint === true) {
    add('hidden-mint', 'contract', 0.92, 'Скрытая возможность выпускать новые токены',
      'Создатель может незаметно напечатать любое количество токенов, и ваши обесценятся.', { critical: true });
  }
  if (input.ownerChangeBalance === true) {
    if (major) {
      add('owner-change-balance', 'contract', 0.12, 'Эмитент может менять балансы',
        'У крупных централизованных токенов (например, стейблкоинов) эмитент может заморозить или изъять средства по требованию закона. Для большинства людей это обычная практика, но помните об этом.');
    } else {
      add('owner-change-balance', 'contract', 0.9, 'Владелец может менять чужие балансы',
        'Создатель способен списать или изменить количество токенов у любого кошелька.', { critical: true });
    }
  }
  if (input.fakeToken === true) {
    add('fake-token', 'contract', 0.9, 'Подделка известного токена',
      'Этот токен выдаёт себя за другой, настоящий. Проверьте адрес на официальном сайте проекта.', { critical: true });
  }
  if (input.isAirdropScam === true) {
    add('airdrop-scam', 'contract', 0.7, 'Раздача токенов-приманок', 'Такие токены рассылают на кошельки, чтобы заманить на мошеннический сайт.', { scalable: false });
  }
  if (input.honeypotSameCreator === true) {
    add('creator-honeypots', 'contract', 0.5, 'Создатель уже выпускал ловушки', 'У этого же автора раньше были токены, которые нельзя продать.', { scalable: false });
  }
  if (input.selfdestruct === true) {
    add('selfdestruct', 'contract', 0.5, 'Контракт можно уничтожить', 'Владелец может удалить контракт вместе с токеном.', { scalable: false });
  }
  if (input.ownerRenounced === false) {
    add('owner-active', 'contract', 0.12, 'У владельца остались особые права',
      'Владелец может менять правила токена после вашей покупки.' + soft);
  }
  if (input.canTakeBackOwnership === true) {
    add('owner-takeback', 'contract', 0.35, 'Владелец может вернуть себе права', 'Даже если права «отданы», их можно забрать обратно.' + soft);
  }
  if (input.slippageModifiable === true) {
    add('tax-changeable', 'contract', 0.3, 'Владелец может менять налоги', 'Налог можно поднять уже после вашей покупки.' + soft);
  }
  if (input.canMint === true && input.hiddenMint !== true) {
    add('mintable', 'contract', input.ownerRenounced === true ? 0.03 : 0.15, 'Можно выпускать новые токены',
      'Создатель может увеличить количество токенов, и от этого цена упадёт.' + soft);
  }
  if (input.isProxy === true) {
    add('proxy', 'contract', 0.12, 'Код контракта можно подменить', 'Это «прокси»: владелец может заменить логику токена на другую.' + soft);
  }
  if (input.antiWhaleModifiable === true) {
    add('limits-changeable', 'contract', 0.1, 'Владелец может менять лимиты сделок', 'Лимиты на размер покупки или продажи можно менять.' + soft);
  }
  if (input.verified === false) {
    add('unverified', 'contract', 0.15, 'Код контракта закрыт', 'Исходный код не опубликован, поэтому его нельзя проверить.');
  }

  // ---------- Ликвидность ----------
  const liq = g('liquidityUsd');
  if (liq !== null) {
    add('low-liquidity', 'liquidity', interp(c.liquidityUsd, liq, true), `Денег в пуле: ${usd(liq)}`,
      'Когда в пуле мало денег, цена легко обваливается, а продать по хорошей цене трудно.');
  }
  if (input.liquidityLocked === false) {
    const many = (g('lpHolderCount') ?? 0) >= t.manyLpHolders;
    add('liquidity-unlocked', 'liquidity', many ? 0.04 : 0.22, 'Деньги в пуле не заблокированы',
      many ? 'Деньги в пуле принадлежат многим участникам, поэтому забрать их разом сложнее.'
           : 'Создатель может в любой момент забрать деньги из пула, и токен обесценится.');
  }
  const fdv = g('fdvUsd');
  if (liq !== null && fdv !== null && fdv > 0 && liq < t.establishedLiquidityUsd && !established && (input.holders ?? 0) < 100_000) {
    add('thin-vs-value', 'liquidity', interp(c.liquidityToFdv, liq / fdv, true), 'Денег в пуле мало по сравнению с ценой токена',
      'Токен оценён намного дороже, чем денег в пуле: большой продавец может сильно обрушить цену.');
  }

  // ---------- Держатели ----------
  const holders = g('holders');
  if (holders !== null) {
    add('few-holders', 'holders', interp(c.holders, holders, true), `Владельцев токена: ${Math.round(holders).toLocaleString('en-US')}`,
      'Чем меньше держателей, тем легче двигать цену.');
  }
  const top10 = g('top10Percent');
  if (top10 !== null) {
    // В Solana среди «крупных кошельков» часто служебные счета пулов и бирж, поэтому цифра завышена
    add('concentrated', 'holders', interp(c.top10Percent, top10) * (noSim ? 0.5 : 1), `Крупные кошельки держат ${pctText(top10)}`,
      'Несколько кошельков владеют большей частью токенов и могут обвалить цену, продав всё сразу.'
      + (noSim ? ' В Solana сюда часто входят служебные счета бирж и пулов, поэтому цифра может быть завышена.' : ''));
  }
  const mine = Math.max(g('creatorPercent') ?? 0, g('ownerPercent') ?? 0);
  if (g('creatorPercent') !== null || g('ownerPercent') !== null) {
    add('creator-holds', 'holders', interp(c.creatorPercent, mine), `Создатель держит ${pctText(mine)} токенов`,
      'Если создатель продаст свою долю, цена может резко упасть.' + soft);
  }

  // ---------- История ----------
  const age = g('pairAgeHours');
  if (age !== null) {
    add('new-pair', 'history', interp(c.pairAgeHours, age, true),
      age < 24 ? 'Токен торгуется меньше суток' : `Токен торгуется ${Math.max(1, Math.round(age / 24))} дн.`,
      'Чем моложе токен, тем меньше о нём известно, и тем выше риск.');
  }
  const change = g('priceChange24h');
  if (change !== null && change < 0) {
    add('price-crash', 'history', interp(c.priceDrop, -change), `Цена упала на ${Math.round(-change)}% за сутки`,
      'Резкое падение может быть началом обвала.', { scalable: false });
  } else if (change !== null && change > 0) {
    add('price-pump', 'history', interp(c.pricePump, change), `Цена выросла на ${Math.round(change)}% за сутки`,
      'Такой скачок часто бывает перед обвалом: не гонитесь за ростом.');
  }
  const vol = g('volume24hUsd');
  if (vol !== null && liq !== null && liq > 0) {
    add('abnormal-volume', 'history', interp(c.volumeToLiquidity, vol / liq), 'Необычно большие обороты по сравнению с пулом',
      'Оборот за сутки намного больше денег в пуле. Так бывает при накрутке или ажиотаже.');
  }

  // ---------- Итог ----------
  const factor = established ? w.trustFactor : 1;
  const eff = (s: Sig) => (s.critical || !s.scalable ? s.p : s.p * factor);
  const critical = sigs.some((s) => s.critical);
  let score = Math.round(noisyOr(sigs.map(eff)) * 100);
  if (critical) score = Math.max(score, w.criticalFloor);

  const flags: Flag[] = [];
  const sevOf = (s: Sig): Severity => {
    const p = eff(s); // у крупных токенов обычные признаки показываем мягче
    return s.critical ? 'critical' : p >= t.seriousRisk ? 'serious' : p >= t.mediumRisk ? 'medium' : 'info';
  };
  const order: Severity[] = ['critical', 'serious', 'medium', 'info', 'positive'];
  [...sigs].sort((a, b) => order.indexOf(sevOf(a)) - order.indexOf(sevOf(b)) || b.p - a.p)
    .forEach((s) => flags.push({ id: s.id, severity: sevOf(s), title: s.title, explanation: s.explanation }));

  // Плюсы
  const plus = (id: string, title: string, explanation: string) => flags.push({ id, severity: 'positive', title, explanation });
  if (established) plus('established', 'Крупный токен с долгой историей', trust && !bigAndOld
    ? 'GoPlus относит этот токен к известным и проверенным.' : 'В пуле миллионы долларов, токен торгуется больше года и у него много владельцев.');
  if (input.isHoneypot === false && input.sellTax !== null) plus('sell-ok', 'Продать токен можно', 'Пробная продажа прошла успешно.');
  if (input.liquidityLocked === true) plus('liquidity-locked', 'Деньги в пуле заблокированы', 'Забрать деньги из пула быстро не получится.');
  if (input.ownerRenounced === true) plus('owner-renounced', 'Владелец отказался от прав', 'Менять правила токена уже никто не может.');
  if (input.verified === true) plus('verified', 'Код контракта открыт', 'Любой может проверить, как устроен токен.');
  if (input.pairAgeHours !== null && input.pairAgeHours > t.oldPairDays * 24) {
    plus('old-pair', 'Токен торгуется больше месяца', 'Он уже какое-то время на рынке, и это немного снижает риск.');
  }

  // Нет ключевых данных — «низкий риск» ставить нельзя.
  // GoPlus считаем «молчащим», только если от него нет вообще ни одного из его полей
  // (у прокси-контрактов вроде USDC часть полей пустая, но остальные приходят).
  const goplusSilent = [input.canBlockSells, input.ownerRenounced, input.hiddenMint, input.canMint,
    input.liquidityLocked, input.top10Percent].every((x) => x === null);
  const keyUnknown =
    (input.tradeSimulated !== false && (input.isHoneypot === null || input.sellTax === null)) ||
    input.liquidityUsd === null || goplusSilent;

  let level: Level = critical ? 'high' : levelOf(score, levels);
  if (keyUnknown) {
    const forced = level === 'low';
    if (forced) { level = 'medium'; score = Math.max(score, levels.lowMax + 1); }
    flags.push({ id: 'incomplete-data', severity: forced ? 'medium' : 'info', title: 'Данных недостаточно',
      explanation: 'Часть проверок выполнить не удалось, поэтому оценка может быть неполной.' });
  }

  const categories: CategoryScore[] = (Object.keys(CAT_TITLES) as CategoryId[]).map((id) => {
    const has = CAT_FIELDS[id].some((k) => input[k] !== null && input[k] !== undefined);
    const mine = sigs.filter((s) => s.cat === id);
    const sc = Math.round(noisyOr(mine.map(eff)) * 100);
    const lv: Level = !has ? 'unknown' : mine.some((s) => s.critical) ? 'high' : levelOf(sc, rules.categoryLevels);
    return { id, title: CAT_TITLES[id], score: mine.some((s) => s.critical) ? Math.max(sc, w.criticalFloor) : sc, level: lv };
  });

  return { score, level, flags, categories, confidence };
}
