// useTheme / useChartColors — тема сайта и свои цвета графика; меняются сразу во всех открытых графиках.
import { useEffect, useState } from 'react';
import { effectiveTheme, getTheme, loadChartColors } from '../lib/theme.js';

function useEvent(name, read) {
  const [v, setV] = useState(read);
  useEffect(() => {
    const on = () => setV(read());
    window.addEventListener(name, on);
    window.addEventListener('storage', on);
    return () => { window.removeEventListener(name, on); window.removeEventListener('storage', on); };
  }, [name, read]);
  return v;
}

const readTheme = () => ({ choice: getTheme(), shown: effectiveTheme() });
export const useTheme = () => useEvent('cm-theme', readTheme);
export const useChartColors = () => useEvent('cm-chart-colors', loadChartColors);
