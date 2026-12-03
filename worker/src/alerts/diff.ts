// diff.ts — сравнение двух проверок одного токена: что изменилось к худшему.
import type { CheckResponse, Level } from '../types';

export const SNAP_VERSION = 3; // версия модели оценки: при смене старые снимки не сравниваем

export interface Snapshot {
  v?: number;
  level: Level;
  score: number;
  liquidityUsd: number | null;
  buyTax: number | null;
  sellTax: number | null;
  bad: { id: string; title: string }[]; // критичные и серьёзные признаки
  checkedAt: string;
  liqSuspect?: boolean; // в прошлую проверку ликвидность резко упала: ждём подтверждения следующей проверкой
  alert?: { sig: string; at: number }; // последнее отправленное оповещение (для защиты от повторов)
}

const RANK: Partial<Record<Level, number>> = { low: 0, medium: 1, high: 2 };
const LEVEL_TEXT: Record<string, string> = { low: '🟢 низкий', medium: '🟡 средний', high: '🔴 высокий' };

export const LIQ_DROP_RATIO = 0.7;  // ликвидность упала больше чем на 30%
export const TAX_JUMP_POINTS = 5;   // налог вырос минимум на 5 процентных пунктов

const usd = (v: number) => '$' + Math.round(v).toLocaleString('en-US');
const pct = (v: number) => `${Math.round(v * 10) / 10}%`;

// Данные полные? Только по полным данным сравниваем, чтобы не пугать зря.
export function isReliable(r: CheckResponse): boolean {
  const s = r.details.sources;
  return r.level !== 'unknown' && s.goplus === 'ok' && s.dexscreener === 'ok'
    && !r.flags.some((f) => f.id === 'incomplete-data');
}

export function toSnapshot(r: CheckResponse): Snapshot {
  return {
    v: SNAP_VERSION,
    level: r.level,
    score: r.score,
    liquidityUsd: r.details.liquidityUsd,
    buyTax: r.details.buyTax,
    sellTax: r.details.sellTax,
    bad: r.flags.filter((f) => f.severity === 'critical' || f.severity === 'serious').map((f) => ({ id: f.id, title: f.title })),
    checkedAt: r.checkedAt,
  };
}

// Возвращает список изменений к худшему (пустой — всё по-прежнему).
export function diffSnapshots(prev: Snapshot, next: Snapshot): string[] {
  const out: string[] = [];

  const a = RANK[prev.level], b = RANK[next.level];
  if (a !== undefined && b !== undefined && b > a) {
    out.push(`Риск вырос: ${LEVEL_TEXT[prev.level]} → ${LEVEL_TEXT[next.level]} (оценка ${prev.score} → ${next.score})`);
  }

  if (prev.liquidityUsd !== null && prev.liquidityUsd > 0 && next.liquidityUsd !== null
      && next.liquidityUsd < prev.liquidityUsd * LIQ_DROP_RATIO) {
    out.push(`Деньги в пуле упали: ${usd(prev.liquidityUsd)} → ${usd(next.liquidityUsd)}. Возможно, ликвидность выводят`);
  }

  if (prev.sellTax !== null && next.sellTax !== null && next.sellTax - prev.sellTax >= TAX_JUMP_POINTS) {
    out.push(`Налог на продажу вырос: ${pct(prev.sellTax)} → ${pct(next.sellTax)}`);
  }
  if (prev.buyTax !== null && next.buyTax !== null && next.buyTax - prev.buyTax >= TAX_JUMP_POINTS) {
    out.push(`Налог на покупку вырос: ${pct(prev.buyTax)} → ${pct(next.buyTax)}`);
  }

  const known = new Set(prev.bad.map((f) => f.id));
  for (const f of next.bad) if (!known.has(f.id)) out.push(`Новый признак риска: ${f.title}`);

  return out;
}

// Критичное изменение: пробивает тихие часы и режим «только критичное».
// Риск стал высоким, пул упал больше чем наполовину или налог на продажу вырос до 30% и выше.
export function isCriticalChange(prev: Snapshot, next: Snapshot): boolean {
  if (prev.level !== 'high' && next.level === 'high') return true;
  if (prev.liquidityUsd !== null && prev.liquidityUsd > 0 && next.liquidityUsd !== null && next.liquidityUsd < prev.liquidityUsd * 0.5) return true;
  if (next.sellTax !== null && next.sellTax >= 30 && (prev.sellTax === null || prev.sellTax < 30)) return true;
  return false;
}

// Резкое падение ликвидности сразу не объявляем: источник данных мог смениться (например, DexScreener ответил 429 и взяли GeckoTerminal,
// который считает пулы иначе). Первое падение запоминаем, оповещаем, только если оно подтвердилось следующей проверкой.
// Меняет next на месте: пока не подтверждено, оставляет в снимке прежнюю ликвидность.
export function confirmLiquidityDrop(prev: Snapshot, next: Snapshot): void {
  const dropped = prev.liquidityUsd !== null && prev.liquidityUsd > 0 && next.liquidityUsd !== null
    && next.liquidityUsd < prev.liquidityUsd * LIQ_DROP_RATIO;
  if (dropped && !prev.liqSuspect) {
    next.liquidityUsd = prev.liquidityUsd;
    next.liqSuspect = true;
  }
}
