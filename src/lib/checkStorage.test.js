import { describe, it, expect } from 'vitest';
import { upsertEntry, removeEntry, toggleEntry, hasEntry, refreshEntry } from './checkStorage.js';

const a = { chain: 'bsc', address: '0xAbCdEf0000000000000000000000000000000001', level: 'low', score: 10 };
const b = { chain: 'eth', address: '0x0000000000000000000000000000000000000002', level: 'high', score: 95 };

describe('checkStorage', () => {
  it('добавляет запись и не дублирует адрес независимо от регистра', () => {
    let list = upsertEntry([], a);
    list = upsertEntry(list, { ...a, address: a.address.toLowerCase(), level: 'medium' });
    expect(list.length).toBe(1);
    expect(list[0].level).toBe('medium');
  });
  it('новая запись идёт первой, длина ограничена', () => {
    let list = upsertEntry([], a);
    list = upsertEntry(list, b);
    expect(list[0].chain).toBe('eth');
    expect(upsertEntry(list, a, 1).length).toBe(1);
  });
  it('удаляет и проверяет наличие', () => {
    const list = upsertEntry(upsertEntry([], a), b);
    expect(hasEntry(list, 'bsc', a.address)).toBe(true);
    expect(hasEntry(removeEntry(list, 'bsc', a.address), 'bsc', a.address)).toBe(false);
  });
  it('toggleEntry добавляет и убирает', () => {
    const on = toggleEntry([], a);
    expect(on.length).toBe(1);
    expect(toggleEntry(on, a).length).toBe(0);
  });
  it('refreshEntry обновляет уровень риска', () => {
    const list = refreshEntry([a], { ...a, level: 'high', score: 99 });
    expect(list[0].level).toBe('high');
  });
});
