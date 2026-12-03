// util.ts — разбор «сырых» значений из внешних API.

export function num(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// "1" -> true, "0" -> false, нет значения -> null
export function flag(v: unknown): boolean | null {
  if (v === undefined || v === null || v === '') return null;
  return String(v) === '1' || v === true;
}

export function isDead(addr: unknown): boolean {
  const a = String(addr ?? '').toLowerCase();
  return /^0x0+$/.test(a) || a.endsWith('dead');
}
