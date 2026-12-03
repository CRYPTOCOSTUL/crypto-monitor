// shareCard.js — картинка-карточка с результатом проверки: модель, рисование, отправка.
import { chainLabel } from './chains.js';
import { levelInfo, shortAddr } from './checkFormat.js';

export const COLORS = { low: '#3ccf91', medium: '#f0c040', high: '#ff6b6b', unknown: '#8b98a5' };
const CAT_WORD = { low: 'без замечаний', medium: 'есть замечания', high: 'опасно', unknown: 'нет данных' };

// ---- Модели: что именно напишем на картинке ----
export function tokenCardModel(data) {
  const info = levelInfo(data.level);
  const lines = [];
  for (const c of data.categories || []) {
    const w = c.level === 'low' && c.score > 5 ? 'небольшие замечания' : CAT_WORD[c.level] || '';
    lines.push(`${c.title}: ${w}`);
  }
  const bad = (data.flags || []).filter((f) => f.severity === 'critical' || f.severity === 'serious').slice(0, 3);
  return {
    level: data.level,
    emoji: info.emoji,
    kicker: 'Проверка токена',
    headline: info.verdict,
    subject: `${shortAddr(data.address)} · ${chainLabel(data.chain)}`,
    badge: data.level === 'unknown' ? '' : `${data.score} / 100`,
    lines: bad.length ? bad.map((f) => `• ${f.title}`) : lines.slice(0, 5),
  };
}

export function threatCardModel(view, kicker) {
  return {
    level: view.level, emoji: view.emoji, kicker, headline: view.headline, subject: view.subject, badge: '',
    lines: [...view.lines.map((l) => `• ${l}`), ...(view.source ? [`Источник: ${view.source}`] : [])].slice(0, 6),
  };
}

// ---- Разбивка текста на строки по ширине (measure передаётся снаружи, чтобы проверять без canvas) ----
export function wrapText(text, maxWidth, measure) {
  const out = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const test = line ? `${line} ${word}` : word;
    if (line && measure(test) > maxWidth) { out.push(line); line = word; } else line = test;
  }
  if (line) out.push(line);
  return out;
}

// ---- Рисование ----
const W = 1080, H = 1080, PAD = 72;
export function drawCard(model, canvas) {
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const color = COLORS[model.level] || COLORS.unknown;
  g.fillStyle = '#0e1419'; g.fillRect(0, 0, W, H);
  g.fillStyle = color; g.fillRect(0, 0, 24, H);

  const font = (size, weight = 400) => { g.font = `${weight} ${size}px "IBM Plex Sans", system-ui, sans-serif`; };
  g.textBaseline = 'top';
  let y = PAD;

  font(34, 500); g.fillStyle = '#8b98a5'; g.fillText(model.kicker.toUpperCase(), PAD + 24, y); y += 90;

  font(120); g.fillStyle = '#e6ecf1'; g.fillText(model.emoji, PAD + 24, y);
  if (model.badge) { font(84, 700); g.fillStyle = color; g.textAlign = 'right'; g.fillText(model.badge, W - PAD, y + 20); g.textAlign = 'left'; }
  y += 170;

  font(64, 700); g.fillStyle = '#e6ecf1';
  for (const l of wrapText(model.headline, W - PAD * 2 - 24, (t) => g.measureText(t).width).slice(0, 3)) { g.fillText(l, PAD + 24, y); y += 78; }
  y += 8;
  font(40); g.fillStyle = '#8b98a5'; g.fillText(model.subject, PAD + 24, y); y += 90;

  font(38); g.fillStyle = '#e6ecf1';
  for (const raw of model.lines) {
    if (y > H - 220) break;
    for (const l of wrapText(raw, W - PAD * 2 - 24, (t) => g.measureText(t).width).slice(0, 2)) { g.fillText(l, PAD + 24, y); y += 52; }
    y += 10;
  }

  font(30); g.fillStyle = '#8b98a5';
  g.fillText('Это не гарантия и не совет по инвестициям.', PAD + 24, H - 130);
  font(34, 500); g.fillStyle = '#6aa5ff';
  g.fillText(footerText(), PAD + 24, H - 80);
  return canvas;
}

export function footerText() {
  try { return `${window.location.host}${window.location.pathname}`.replace(/\/$/, ''); } catch { return ''; }
}

// ---- Отправка: меню «Поделиться» на телефоне, иначе скачивание файла ----
export async function shareCard(model, text = '') {
  const canvas = document.createElement('canvas');
  drawCard(model, canvas);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('Не удалось создать картинку.');
  const file = new File([blob], 'check.png', { type: 'image/png' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text });
      return 'shared';
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return 'cancelled';   // человек закрыл меню
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'check.png';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
