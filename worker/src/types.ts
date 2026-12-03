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
}

// Что возвращает один источник данных.
export type SourceSignals = { found: boolean } & Partial<Omit<RiskInput, 'tokenFound' | 'sourcesOk'>>;

export interface RiskResult {
  score: number;
  level: Level;
  flags: Flag[];
}

export interface CheckResponse {
  chain: Chain;
  address: string;
  checkedAt: string;
  score: number;
  level: Level;
  flags: Flag[];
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
