import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CheckForm from './CheckForm.jsx';
import * as api from '../lib/api.js';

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

  it('сам выбирает сеть, где найден токен, и показывает подсказку', async () => {
    vi.spyOn(api, 'detectChains').mockResolvedValue([
      { chain: 'bsc', liquidityUsd: 5000 },
      { chain: 'eth', liquidityUsd: 100 },
    ]);
    render(<CheckForm onSubmit={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText('0x…'), { target: { value: EVM } });
    await waitFor(() => expect(screen.getByLabelText('Сеть').value).toBe('bsc'));
    expect(screen.getByRole('status').textContent).toContain('BNB Chain');
    expect(screen.getByRole('status').textContent).toContain('Ethereum');
  });
  it('не перебивает сеть, выбранную вручную после ввода адреса', async () => {
    vi.spyOn(api, 'detectChains').mockImplementation(
      () => new Promise((r) => setTimeout(() => r([{ chain: 'bsc', liquidityUsd: 1 }]), 400)));
    render(<CheckForm onSubmit={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText('0x…'), { target: { value: EVM } });
    fireEvent.change(screen.getByLabelText('Сеть'), { target: { value: 'base' } });
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy(), { timeout: 2000 });
    expect(screen.getByLabelText('Сеть').value).toBe('base');
  });
  it('если токен нигде не найден — предупреждает', async () => {
    vi.spyOn(api, 'detectChains').mockResolvedValue([]);
    render(<CheckForm onSubmit={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText('0x…'), { target: { value: EVM } });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('не нашёлся'));
  });
});
