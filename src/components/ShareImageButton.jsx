// ShareImageButton — кнопка «Картинка»: делает карточку с результатом и отправляет её или скачивает.
import { useState } from 'react';
import { shareCard } from '../lib/shareCard.js';

// Иконка «поделиться» нарисована линиями и берёт цвет текста, поэтому читается и в тёмной теме
export function ShareIcon() {
  return (
    <svg className="icon" viewBox="0 0 512 512" width="16" height="16" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth="38" strokeLinecap="round">
      <circle cx="393" cy="84" r="62" />
      <circle cx="118" cy="256" r="62" />
      <circle cx="393" cy="428" r="62" />
      <path d="M176 222 L336 118 M176 290 L336 394" />
    </svg>
  );
}

export default function ShareImageButton({ model, text, label = 'Поделиться' }) {
  const [state, setState] = useState('idle');
  async function click() {
    setState('busy');
    try {
      const r = await shareCard(model, text);
      setState(r === 'downloaded' ? 'saved' : 'idle');
    } catch { setState('error'); }
    setTimeout(() => setState('idle'), 2500);
  }
  const caption = { idle: label, busy: 'Готовлю…', saved: 'Сохранено', error: 'Не получилось' }[state];
  return (
    <button type="button" className="with-icon" onClick={click} disabled={state === 'busy'}>
      <ShareIcon /> {caption}
    </button>
  );
}
