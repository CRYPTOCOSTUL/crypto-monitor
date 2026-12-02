// main.js — точка входа: связывает состояние, загрузку данных, отрисовку и события.
// Новые модули (портфель, алерты, графики) подключаются здесь через import.

import { state } from './state.js';
import { fetchMarkets } from './api.js';
import { render, setStatus } from './render.js';
import { saveFavs, saveCur } from './storage.js';

const REFRESH_MS = 60000;
let loading = false;

async function load() {
  if (loading) return;
  loading = true;
  try {
    const { src, list } = await fetchMarkets(state.cur);
    state.data = list;
    const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setStatus(`Источник: ${src} · обновлено в ${time} · автообновление раз в минуту`);
    render();
  } catch (e) {
    setStatus(`Не удалось загрузить данные ни из одного источника (${e.message}). Повтор через минуту.`, true);
  } finally {
    loading = false;
  }
}

const $ = (id) => document.getElementById(id);

$('cur').value = state.cur;

$('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });

$('cur').addEventListener('change', (e) => {
  state.cur = e.target.value;
  saveCur(state.cur);
  load();
});

$('tAll').addEventListener('click', () => {
  state.fav = false;
  $('tAll').classList.add('on'); $('tFav').classList.remove('on');
  render();
});
$('tFav').addEventListener('click', () => {
  state.fav = true;
  $('tFav').classList.add('on'); $('tAll').classList.remove('on');
  render();
});

document.querySelector('thead').addEventListener('click', (e) => {
  const k = e.target.getAttribute('data-k');
  if (!k) return;
  if (state.sort === k) state.dir *= -1;
  else { state.sort = k; state.dir = k === 'market_cap_rank' ? 1 : -1; }
  render();
});

$('rows').addEventListener('click', (e) => {
  const id = e.target.getAttribute('data-id');
  if (!id) return;
  const i = state.favs.indexOf(id);
  if (i >= 0) state.favs.splice(i, 1); else state.favs.push(id);
  saveFavs(state.favs);
  render();
});

load();
setInterval(load, REFRESH_MS);
