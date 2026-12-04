// counters/logic.ts — счётчики на SQLite внутри Durable Object.
//
// Зачем: KV не умеет «прибавить 1» атомарно и разрешает не больше одной записи в секунду в один ключ.
// Рейтинг недели, жалобы и рефералы считались через «прочитал → +1 → записал», и при одновременных
// запросах часть увеличений терялась. Durable Object обрабатывает запросы по одному, а каждая операция
// ниже после переноса старых данных выполняется синхронно, без await — поэтому она атомарна.
//
// Перенос старых данных из KV: при первом обращении к ключу читаем его старое значение из KV и
// ПРИБАВЛЯЕМ (а не записываем поверх), отмечая перенос в таблице imported. Если KV в этот момент
// не ответил, отметку не ставим и пробуем в следующий раз — прибавление от этого не испортится.
import type { TopMap } from '../alerts/top';
import type { Chain, Level } from '../types';

export interface SqlLike {
  all(query: string, ...bindings: unknown[]): Record<string, unknown>[];
  run(query: string, ...bindings: unknown[]): void;
}
export interface LegacyKv { get(key: string): Promise<string | null> }

export interface TopInput { c: Chain; a: string; l: Level; s: number }
export type ReportResult = { result: 'added' | 'dup'; total: number };

export const TOP_LIMIT = 300;               // сколько строк рейтинга отдаём (как MAX_ENTRIES раньше)
const TOP_KEEP_DAYS = 35;                   // недели старше удаляем
const CLEANUP_EVERY_MS = 3600_000;

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS counters (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER)',
  'CREATE TABLE IF NOT EXISTS claims (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS reports (tk TEXT NOT NULL, chat TEXT NOT NULL, PRIMARY KEY (tk, chat))',
  'CREATE TABLE IF NOT EXISTS report_base (tk TEXT PRIMARY KEY, n INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS top (week TEXT NOT NULL, k TEXT NOT NULL, c TEXT NOT NULL, a TEXT NOT NULL, n INTEGER NOT NULL, l TEXT NOT NULL, s INTEGER NOT NULL, PRIMARY KEY (week, k))',
  'CREATE TABLE IF NOT EXISTS imported (k TEXT PRIMARY KEY)',
];

const num = (v: unknown) => Number(v) || 0;

export class CounterLogic {
  private lastCleanup = 0;

  constructor(private sql: SqlLike, private legacy?: LegacyKv) {
    for (const q of SCHEMA) sql.run(q);
  }

  // ---- перенос из KV ----
  private isImported(mark: string): boolean {
    return this.sql.all('SELECT 1 FROM imported WHERE k = ?', mark).length > 0;
  }
  private async importOnce(mark: string, kvKey: string, apply: (raw: string) => void): Promise<void> {
    if (!this.legacy || this.isImported(mark)) return;
    let raw: string | null;
    try { raw = await this.legacy.get(kvKey); } catch { return; }
    // Пока ждали KV, другой запрос мог уже перенести этот ключ
    if (this.isImported(mark)) return;
    if (raw !== null) { try { apply(raw); } catch { /* битая старая запись — пропускаем */ } }
    this.sql.run('INSERT OR IGNORE INTO imported (k) VALUES (?)', mark);
  }

  private cleanup(now: number): void {
    if (now - this.lastCleanup < CLEANUP_EVERY_MS) return;
    this.lastCleanup = now;
    const expired = this.sql.all('SELECT k FROM counters WHERE exp IS NOT NULL AND exp <= ?', now);
    for (const r of expired) {
      this.sql.run('DELETE FROM counters WHERE k = ?', r.k);
      this.sql.run('DELETE FROM imported WHERE k = ?', `c:${r.k}`);
    }
    const cutoff = new Date(now - TOP_KEEP_DAYS * 86400_000).toISOString().slice(0, 10);
    this.sql.run('DELETE FROM top WHERE week < ?', cutoff);
  }

  // ---- простые счётчики (рефералы, дневные лимиты) ----
  private importCounter(key: string) {
    return this.importOnce(`c:${key}`, key, (raw) => {
      const n = Math.max(0, Math.floor(Number(raw) || 0));
      if (n) this.sql.run('INSERT INTO counters (k, n, exp) VALUES (?, ?, NULL) ON CONFLICT(k) DO UPDATE SET n = n + excluded.n', key, n);
    });
  }
  private read(key: string, now: number): number {
    const row = this.sql.all('SELECT n, exp FROM counters WHERE k = ?', key)[0];
    if (!row || (row.exp != null && num(row.exp) <= now)) return 0;
    return num(row.n);
  }

  async get(keys: string[], now = Date.now()): Promise<Record<string, number>> {
    for (const k of keys) await this.importCounter(k);
    const out: Record<string, number> = {};
    for (const k of keys) out[k] = this.read(k, now);
    return out;
  }

  // +1 и новое значение. ttlSec — время жизни счётчика с первого увеличения.
  async incr(key: string, ttlSec?: number, now = Date.now()): Promise<number> {
    await this.importCounter(key);
    this.cleanup(now);
    const row = this.sql.all('SELECT n, exp FROM counters WHERE k = ?', key)[0];
    const live = !!row && (row.exp == null || num(row.exp) > now);
    const n = live ? num(row!.n) + 1 : 1;
    const exp = live && row!.exp != null ? num(row!.exp) : ttlSec ? now + ttlSec * 1000 : null;
    this.sql.run('INSERT INTO counters (k, n, exp) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET n = excluded.n, exp = excluded.exp', key, n, exp);
    return n;
  }

  // Занять ключ один раз: true — занят сейчас, false — уже был занят
  async claim(key: string, value: string): Promise<boolean> {
    await this.importOnce(`k:${key}`, key, (raw) => {
      this.sql.run('INSERT OR IGNORE INTO claims (k, v) VALUES (?, ?)', key, raw);
    });
    if (this.sql.all('SELECT 1 FROM claims WHERE k = ?', key).length) return false;
    this.sql.run('INSERT INTO claims (k, v) VALUES (?, ?)', key, value);
    return true;
  }

  // ---- жалобы ----
  private importReports(tk: string) {
    return this.importOnce(`r:${tk}`, `rep:${tk}`, (raw) => {
      const v = JSON.parse(raw);
      const users: string[] = Array.isArray(v?.u) ? v.u.filter((x: unknown) => typeof x === 'string') : [];
      // В KV хранились только последние 200 жалобщиков, а n — полное число: разницу держим отдельно
      const extra = Math.max(0, (Number(v?.n) || users.length) - users.length);
      for (const u of users) this.sql.run('INSERT OR IGNORE INTO reports (tk, chat) VALUES (?, ?)', tk, u);
      if (extra) this.sql.run('INSERT INTO report_base (tk, n) VALUES (?, ?) ON CONFLICT(tk) DO UPDATE SET n = n + excluded.n', tk, extra);
    });
  }
  private reportTotal(tk: string): number {
    const rows = num(this.sql.all('SELECT COUNT(*) AS n FROM reports WHERE tk = ?', tk)[0]?.n);
    const base = num(this.sql.all('SELECT n FROM report_base WHERE tk = ?', tk)[0]?.n);
    return rows + base;
  }

  async addReport(tk: string, chatId: string): Promise<ReportResult> {
    await this.importReports(tk);
    if (this.sql.all('SELECT 1 FROM reports WHERE tk = ? AND chat = ?', tk, chatId).length) return { result: 'dup', total: this.reportTotal(tk) };
    this.sql.run('INSERT INTO reports (tk, chat) VALUES (?, ?)', tk, chatId);
    return { result: 'added', total: this.reportTotal(tk) };
  }

  async reportCount(tks: string[]): Promise<number> {
    for (const tk of tks) await this.importReports(tk);
    return tks.reduce((sum, tk) => sum + this.reportTotal(tk), 0);
  }

  // ---- рейтинг недели ----
  private importTop(week: string) {
    return this.importOnce(`t:${week}`, `top:${week}`, (raw) => {
      const map = JSON.parse(raw) as TopMap;
      if (!map || typeof map !== 'object') return;
      for (const [k, e] of Object.entries(map)) {
        if (!e || typeof e.a !== 'string') continue;
        this.sql.run(
          'INSERT INTO top (week, k, c, a, n, l, s) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(week, k) DO UPDATE SET n = n + excluded.n',
          week, k, e.c, e.a, Math.max(1, Number(e.n) || 1), e.l, Number(e.s) || 0,
        );
      }
    });
  }

  async recordCheck(week: string, key: string, e: TopInput, now = Date.now()): Promise<void> {
    await this.importTop(week);
    this.cleanup(now);
    this.sql.run(
      'INSERT INTO top (week, k, c, a, n, l, s) VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT(week, k) DO UPDATE SET n = n + 1, l = excluded.l, s = excluded.s',
      week, key, e.c, e.a, e.l, e.s,
    );
  }

  async top(week: string): Promise<TopMap> {
    await this.importTop(week);
    const rows = this.sql.all('SELECT k, c, a, n, l, s FROM top WHERE week = ? ORDER BY n DESC, s DESC LIMIT ?', week, TOP_LIMIT);
    const map: TopMap = {};
    for (const r of rows) map[String(r.k)] = { c: r.c as Chain, a: String(r.a), n: num(r.n), l: r.l as Level, s: num(r.s) };
    return map;
  }
}
