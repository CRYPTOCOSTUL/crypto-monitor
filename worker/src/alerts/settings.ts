// settings.ts — настройки оповещений чата: что присылать, тихие часы, часовой пояс.
import type { Markup } from './telegram';

export interface Settings {
  mode: 'all' | 'critical';                 // всё или только критичное
  quiet: { from: number; to: number } | null; // тихие часы, местное время, целые часы
  tz: number;                                // сдвиг от UTC в часах
  digest: 'off' | 'daily' | 'weekly';         // сводка по списку слежения
  newTokens: boolean;                        // оповещения о свежих токенах с высоким риском
}
export const DEFAULT_SETTINGS: Settings = { mode: 'all', quiet: null, tz: 0, digest: 'off', newTokens: false };

export const QUIET_PRESETS: { id: string; from: number; to: number }[] = [
  { id: '23-8', from: 23, to: 8 }, { id: '0-9', from: 0, to: 9 }, { id: '22-7', from: 22, to: 7 },
];
export const TZ_PRESETS: { tz: number; label: string }[] = [
  { tz: -3, label: 'UTC−3 Бразилия' }, { tz: 0, label: 'UTC+0' }, { tz: 3, label: 'UTC+3 Москва' }, { tz: 4, label: 'UTC+4 Грузия' },
];

const isHour = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 23;

export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as any;
  const q = r.quiet && isHour(r.quiet.from) && isHour(r.quiet.to) && r.quiet.from !== r.quiet.to ? { from: r.quiet.from, to: r.quiet.to } : null;
  const tz = typeof r.tz === 'number' && Number.isInteger(r.tz) && r.tz >= -12 && r.tz <= 14 ? r.tz : 0;
  return { mode: r.mode === 'critical' ? 'critical' : 'all', quiet: q, tz, digest: r.digest === 'daily' || r.digest === 'weekly' ? r.digest : 'off', newTokens: r.newTokens === true };
}

export function localHour(tz: number, now: number): number {
  return (((Math.floor(now / 3600_000) + tz) % 24) + 24) % 24;
}

export function inQuiet(s: Settings, now: number): boolean {
  if (!s.quiet) return false;
  const h = localHour(s.tz, now);
  const { from, to } = s.quiet;
  return from < to ? h >= from && h < to : h >= from || h < to;
}

const two = (n: number) => String(n).padStart(2, '0');
export const tzLabel = (tz: number) => `UTC${tz < 0 ? '−' : '+'}${Math.abs(tz)}`;

export function settingsText(s: Settings): string {
  return [
    '⚙️ Настройки оповещений', '',
    `Что присылать: ${s.mode === 'all' ? 'всё' : 'только критичное'}`,
    `Тихие часы: ${s.quiet ? `с ${two(s.quiet.from)}:00 до ${two(s.quiet.to)}:00 по вашему времени` : 'выключены'}`,
    `Дайджест: ${s.digest === 'off' ? 'выключен' : s.digest === 'daily' ? 'каждый день в 09:00' : 'раз в неделю в 09:00'}`,
    `Новые токены: ${s.newTokens ? 'присылать опасные' : 'выключено'}`,
    `Часовой пояс: ${tzLabel(s.tz)}`, '',
    'Критичное придёт всегда, даже в тихие часы: риск вырос до высокого, пул упал больше чем наполовину или налог на продажу стал 30% и выше. Остальное в тихие часы подождёт и придёт одним сообщением, когда они закончатся.',
    'Новые токены: раз в несколько часов бот просматривает свежие запуски в сетях Ethereum, BNB Chain, Base и Solana и присылает только те, у которых высокий риск, чтобы вы знали, что обходить стороной. Не больше 5 в сутки.',
    'Свой часовой пояс можно задать командой /tz 5 или /tz -4.',
  ].join('\n');
}

export function settingsKeyboard(s: Settings): Markup {
  const on = (cond: boolean, t: string) => (cond ? `✓ ${t}` : t);
  return { inline_keyboard: [
    [{ text: on(s.mode === 'all', 'Всё'), callback_data: 's:m:all' }, { text: on(s.mode === 'critical', 'Только критичное'), callback_data: 's:m:crit' }],
    [{ text: on(!s.quiet, 'Выкл'), callback_data: 's:q:off' },
      ...QUIET_PRESETS.map((p) => ({ text: on(!!s.quiet && s.quiet.from === p.from && s.quiet.to === p.to, `${two(p.from)}–${two(p.to)}`), callback_data: `s:q:${p.id}` }))],
    [{ text: on(s.digest === 'off', 'Дайджест: выкл'), callback_data: 's:d:off' }, { text: on(s.digest === 'daily', 'Каждый день'), callback_data: 's:d:day' }, { text: on(s.digest === 'weekly', 'Раз в неделю'), callback_data: 's:d:week' }],
    [{ text: on(!s.newTokens, 'Новые токены: выкл'), callback_data: 's:n:off' }, { text: on(s.newTokens, 'Новые токены: вкл'), callback_data: 's:n:on' }],
    TZ_PRESETS.slice(0, 2).map((z) => ({ text: on(s.tz === z.tz, z.label), callback_data: `s:z:${z.tz}` })),
    TZ_PRESETS.slice(2).map((z) => ({ text: on(s.tz === z.tz, z.label), callback_data: `s:z:${z.tz}` })),
  ] };
}

// Применяет нажатую кнопку; null — кнопка не распознана
export function applySettingsCallback(s: Settings, data: string): Settings | null {
  const m = /^s:([mqzdn]):(-?\w[\w-]*)$/.exec(data);
  if (!m) return null;
  if (m[1] === 'm') return m[2] === 'all' ? { ...s, mode: 'all' } : m[2] === 'crit' ? { ...s, mode: 'critical' } : null;
  if (m[1] === 'q') {
    if (m[2] === 'off') return { ...s, quiet: null };
    const p = QUIET_PRESETS.find((x) => x.id === m[2]);
    return p ? { ...s, quiet: { from: p.from, to: p.to } } : null;
  }
  if (m[1] === 'n') return m[2] === 'on' ? { ...s, newTokens: true } : m[2] === 'off' ? { ...s, newTokens: false } : null;
  if (m[1] === 'd') return m[2] === 'off' ? { ...s, digest: 'off' } : m[2] === 'day' ? { ...s, digest: 'daily' } : m[2] === 'week' ? { ...s, digest: 'weekly' } : null;
  const tz = Number(m[2]);
  return Number.isInteger(tz) && tz >= -12 && tz <= 14 ? { ...s, tz } : null;
}

// /tz 3 или /tz -4 или /tz UTC+5
export function parseTz(text: string): number | null {
  const m = /^\s*(?:utc|gmt)?\s*([+\-−]?)\s*(\d{1,2})\s*$/i.exec(text);
  if (!m) return null;
  const n = (m[1] === '-' || m[1] === '−' ? -1 : 1) * Number(m[2]);
  return n >= -12 && n <= 14 ? n : null;
}
