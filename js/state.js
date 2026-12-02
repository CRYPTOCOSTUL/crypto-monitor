// state.js — единое состояние приложения.
// Экспорт: state. Другие модули читают и меняют его поля напрямую.
//   data — список монет, cur — валюта (usd/brl/eur), q — строка поиска,
//   fav — показывать только избранное, sort/dir — сортировка, favs — id избранных монет.

import { loadFavs, loadCur } from './storage.js';

export const state = {
  data: [],
  cur: loadCur(),
  q: '',
  fav: false,
  sort: 'market_cap_rank',
  dir: 1,
  favs: loadFavs(),
};
