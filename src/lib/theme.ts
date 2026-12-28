import type { AccentColor } from '../types/readspace';

export interface AccentPalette {
  id: AccentColor;
  label: string;
  primary: string;
  hover: string;
  soft: string;
  borderRgb: string;
}

export const ACCENT_PALETTES: Record<AccentColor, AccentPalette> = {
  violet: {
    id: 'violet',
    label: 'Violet',
    primary: '#7c3aed',
    hover: '#8b5cf6',
    soft: '#c4b5fd',
    borderRgb: '124, 58, 237',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    primary: '#10b981',
    hover: '#34d399',
    soft: '#6ee7b7',
    borderRgb: '16, 185, 129',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    primary: '#d97706',
    hover: '#f59e0b',
    soft: '#fcd34d',
    borderRgb: '217, 119, 6',
  },
  rose: {
    id: 'rose',
    label: 'Rose',
    primary: '#e11d48',
    hover: '#f43f5e',
    soft: '#fda4af',
    borderRgb: '225, 29, 72',
  },
  sky: {
    id: 'sky',
    label: 'Sky',
    primary: '#0284c7',
    hover: '#38bdf8',
    soft: '#7dd3fc',
    borderRgb: '2, 132, 199',
  },
  cyan: {
    id: 'cyan',
    label: 'Cyan',
    primary: '#0891b2',
    hover: '#22d3ee',
    soft: '#67e8f9',
    borderRgb: '8, 145, 178',
  },
};

export function isValidAccentColor(raw: unknown): raw is AccentColor {
  return typeof raw === 'string' && raw in ACCENT_PALETTES;
}

export function getAccentPalette(color?: AccentColor | null): AccentPalette {
  if (color && color in ACCENT_PALETTES) return ACCENT_PALETTES[color];
  return ACCENT_PALETTES.violet;
}

export function applyAccentTheme(color?: AccentColor | null): void {
  const palette = getAccentPalette(color);
  const root = document.documentElement;
  root.dataset.accent = palette.id;
  root.style.setProperty('--accent', palette.primary);
  root.style.setProperty('--accent-hover', palette.hover);
  root.style.setProperty('--accent-soft', palette.soft);
  root.style.setProperty('--accent-rgb', palette.borderRgb);
}
