import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CheckForm from './CheckForm.jsx';

const EVM = '0x55d398326f99059fF775485246999027B3197955';
const SOL = 'So11111111111111111111111111111111111111112';

describe('CheckForm', () => {
  it('не отправляет неверный адрес и показывает подсказку', () => {
    const onSubmit = vi.fn();
    render(<CheckForm onSubmit={onSubmit} />);
    fireEvent.change(screen.getByPlaceholderText('0x…'), { target: { value: '0x123' } });
    fireEvent.click(screen.getByText('Проверить'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('0x');
  });
  it('отправляет верный адрес с выбранной сетью', () => {
    const onSubmit = vi.fn();
    render(<CheckForm onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('Сеть'), { target: { value: 'bsc' } });
    fireEvent.change(screen.getByPlaceholderText('0x…'), { target: { value: EVM } });
    fireEvent.click(screen.getByText('Проверить'));
    expect(onSubmit).toHaveBeenCalledWith('bsc', EVM);
  });
  it('сам выбирает Solana по формату адреса', () => {
    render(<CheckForm onSubmit={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText('0x…'), { target: { value: SOL } });
    expect(screen.getByLabelText('Сеть').value).toBe('sol');
  });
});
