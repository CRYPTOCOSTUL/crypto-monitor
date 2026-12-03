import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import GuidePage, { COMMANDS } from './GuidePage.jsx';

describe('GuidePage', () => {
  it('показывает заголовок, команды и ссылку на бота', () => {
    render(<GuidePage />);
    expect(screen.getByText('Справка по боту')).toBeTruthy();
    expect(COMMANDS.length > 10).toBe(true);
    expect(screen.getByText('/compare')).toBeTruthy();
    expect(document.querySelector('a[href^="https://t.me/"]')).toBeTruthy();
  });
});
