// render.js — отрисовка таблицы и строки статуса.
// Экспорт: render(), setStatus(text, isError)
// Читает state, ничего не меняет в нём.

import { state } from './state.js';
import { money, big, pct, esc } from './format.js';

const rowsEl = document.getElementById('rows');
const statusEl = document.getElementById('status');

function spark(p) {
  if (!p || p.length < 2) return '';
  const min = Math.min(...p), max = Math.max(...p), r = max - min || 1, w = 96, h = 28;
  const pts = p.map((v, i) =>
    `${(i / (p.length - 1) * w).toFixed(1)},${(h - 2 - ((v - min) / r) * (h - 4)).toFixed(1)}`
  ).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.5" points="${pts}"/></svg>`;
}

function visibleList() {
  const q = state.q.trim().toLowerCase();
  const list = state.data.filter((c) => {
    if (state.fav && !state.favs.includes(c.id)) return false;
    return !q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q);
  });
  list.sort((a, b) => {
    const x = a[state.sort], y = b[state.sort];
    if (x == null) return 1;
    if (y == null) return -1;
    return (x - y) * state.dir;
  });
  return list;
}

function rowHtml(c) {
  const ch = c.price_change_percentage_24h_in_currency;
  const on = state.favs.includes(c.id);
  const s = c.sparkline_in_7d && c.sparkline_in_7d.price;
  const sUp = s && s[s.length - 1] >= s[0];
  return `<tr>
    <td><button class="star${on ? ' on' : ''}" data-id="${esc(c.id)}" aria-label="Избранное: ${esc(c.name)}" aria-pressed="${on}">★</button></td>
    <td><div class="coin"><img src="${esc(c.image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span>${esc(c.name)}<span class="sym">${esc(c.symbol.toUpperCase())}</span></span></div></td>
    <td>${money(c.current_price, state.cur)}</td>
    <td class="${ch >= 0 ? 'up' : 'down'}">${pct(ch)}</td>
    <td class="hide-s">${big(c.market_cap, state.cur)}</td>
    <td class="hide-s ${sUp ? 'up' : 'down'}">${spark(s)}</td>
  </tr>`;
}

export function render() {
  const list = visibleList();
  if (!list.length) {
    const msg = state.fav ? 'Нажмите ★ рядом с монетой, чтобы добавить её в избранное.' : 'Ничего не найдено.';
    rowsEl.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--mute);padding:28px">${msg}</td></tr>`;
    return;
  }
  rowsEl.innerHTML = list.map(rowHtml).join('');
}

export function setStatus(text, isError = false) {
  statusEl.className = isError ? 'status err' : 'status';
  statusEl.textContent = text;
}
