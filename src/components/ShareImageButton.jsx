// ShareImageButton — кнопка «Картинка»: делает карточку с результатом и отправляет её или скачивает.
import { useState } from 'react';
import { shareCard } from '../lib/shareCard.js';

export default function ShareImageButton({ model, text, label = '🖼 Картинка' }) {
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
  return <button type="button" onClick={click} disabled={state === 'busy'}>{caption}</button>;
}
