// types.ts — общие типы воркера.

export type Chain = 'eth' | 'bsc' | 'base' | 'arb' | 'poly' | 'op' | 'avax' | 'sol';
export type Severity = 'critical' | 'serious' | 'medium' | 'info' | 'positive';
export type Level = 'low' | 'medium' | 'high' | 'unknown';
export type SourceStatus = 'ok' | 'fail' | 'n/a';

export interface Flag {
  id: string;
  severity: Severity;
  title: string;
  explanation: string;
  help?: string; // объяснение простыми словами: что это, чем опасно, что делать
}

// Нормализованные данные о токене. null = данных нет.
export interface RiskInput {
  isHoneypot: boolean | null;
  buyTax: number | null;        // в процентах
  sellTax: number | null;       // в процентах
  canBlockSells: boolean | null;
  hiddenMint: boolean | null;
  canMint: boolean | null;
  liquidityUsd: number | null;
  liquidityLocked: boolean | null;
  ownerRenounced: boolean | null;
  pairAgeHours: number | null;
  holders: number | null;
  top10Percent: number | null;  // в процентах
  verified: boolean | null;
  tokenFound: boolean;          // нашёл ли токен хоть один источник
  sourcesOk: number;            // сколько источников ответили
  // Дополнительные сигналы (необязательные: нет значения = данных нет)
  creatorPercent?: number | null;       // доля создателя в токене, %
  ownerPercent?: number | null;         // доля владельца в токене, %
  isProxy?: boolean | null;             // код контракта можно подменить
  canTakeBackOwnership?: boolean | null;
  ownerChangeBalance?: boolean | null;  // владелец может менять чужие балансы
  slippageModifiable?: boolean | null;  // владелец может менять налоги
  selfdestruct?: boolean | null;
  cannotBuy?: boolean | null;
  antiWhaleModifiable?: boolean | null;
  isAirdropScam?: boolean | null;
  honeypotSameCreator?: boolean | null; // создатель уже выпускал ловушки
  fakeToken?: boolean | null;           // подделка известного токена
  trustList?: boolean | null;           // GoPlus считает токен известным и надёжным
  lpHolderCount?: number | null;        // сколько держателей у ликвидности
  lpLockedPercent?: number | null;      // доля заблокированной ликвидности, %
  sellFailRatio?: number | null;        // доля реальных держателей, которые не смогли продать (0..1)
  fdvUsd?: number | null;
  marketCapUsd?: number | null;
  volume24hUsd?: number | null;
  priceChange24h?: number | null;       // изменение цены за сутки, %
  tradeSimulated?: boolean;     // false — в этой сети нет симуляции продажи и налогов (Solana); по умолчанию true
}

// Что возвращает один источник данных.
export type SourceSignals = { found: boolean } & Partial<Omit<RiskInput, 'tokenFound' | 'sourcesOk'>>;

export type CategoryId = 'contract' | 'liquidity' | 'holders' | 'trading' | 'history';

export interface CategoryScore {
  id: CategoryId;
  title: string;
  score: number;      // 0..100, чем больше, тем рискованнее
  level: Level;       // unknown — по этой категории нет данных
}

export interface RiskResult {
  score: number;
  level: Level;
  flags: Flag[];
  categories: CategoryScore[];
  confidence: { known: number; total: number }; // сколько ключевых проверок удалось выполнить
}

export interface CheckResponse {
  chain: Chain;
  address: string;
  checkedAt: string;
  score: number;
  level: Level;
  flags: Flag[];
  categories: CategoryScore[];
  confidence: { known: number; total: number };
  details: {
    liquidityUsd: number | null;
    buyTax: number | null;
    sellTax: number | null;
    pairAgeHours: number | null;
    holders: number | null;
    top10Percent: number | null;
    ownerRenounced: boolean | null;
    verified: boolean | null;
    sources: { goplus: SourceStatus; dexscreener: SourceStatus; honeypot: SourceStatus };
  };
}
