import { describe, expect, it } from 'vitest';
import { LevelKind } from './chart-levels';
import { DARK_FALLBACK, chartPalette, levelColour, withAlpha } from './chart-theme';

describe('the chart palette', () => {
  it('takes every colour from the theme', () => {
    const light: Record<string, string> = {
      '--color-terminal-muted': ' #62656f',
      '--tp-chart-grid': '#f0f3fa',
      '--color-terminal-border': '#e0e3eb',
      '--color-terminal-candle-up': '#089981',
      '--color-terminal-candle-down': '#f23645',
      '--color-terminal-short': '#c8243a',
      '--color-terminal-warning': '#a64a00',
      '--color-terminal-profit': '#007a5e',
      '--color-terminal-accent': '#2457e6',
      '--color-terminal-surface': '#ffffff',
      '--color-terminal-text': '#131722',
    };
    expect(chartPalette((name) => light[name] ?? '')).toEqual({
      text: '#62656f',
      grid: '#f0f3fa',
      border: '#e0e3eb',
      up: '#089981',
      down: '#f23645',
      stop: '#c8243a',
      pending: '#a64a00',
      entry: '#62656f',
      profit: '#007a5e',
      accent: '#2457e6',
      surface: '#ffffff',
      ink: '#131722',
    });
  });

  it('is the dark theme when there is no stylesheet to read', () => {
    expect(chartPalette(() => '')).toEqual(DARK_FALLBACK);
  });

  it('colours each kind of line', () => {
    expect(levelColour(LevelKind.STOP_LOSS, DARK_FALLBACK)).toBe(DARK_FALLBACK.stop);
    expect(levelColour(LevelKind.TAKE_PROFIT, DARK_FALLBACK)).toBe(DARK_FALLBACK.profit);
    expect(levelColour(LevelKind.PENDING, DARK_FALLBACK)).toBe(DARK_FALLBACK.pending);
    expect(levelColour(LevelKind.ENTRY, DARK_FALLBACK)).toBe(DARK_FALLBACK.entry);
  });

  it('gives a hex colour an alpha for the canvas, and leaves anything else alone', () => {
    expect(withAlpha('#22ab94', 0.2)).toBe('rgba(34, 171, 148, 0.2)');
    expect(withAlpha(' #FFFFFF', 1)).toBe('rgba(255, 255, 255, 1)');
    expect(withAlpha('rgb(1, 2, 3)', 0.5)).toBe('rgb(1, 2, 3)');
  });
});
