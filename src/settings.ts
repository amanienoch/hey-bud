export type BoardTheme = 'green' | 'walnut' | 'blue' | 'gray';

export type Settings = {
  theme: BoardTheme;
  showNotation: boolean;
  showLegalMoves: boolean;
  muted: boolean;
};

export const THEMES: Record<BoardTheme, { label: string; light: string; dark: string }> = {
  green: { label: 'Green', light: '#EBECD0', dark: '#739552' },
  walnut: { label: 'Walnut', light: '#F0D9B5', dark: '#B58863' },
  blue: { label: 'Blue', light: '#DEE3E6', dark: '#8CA2AD' },
  gray: { label: 'Gray', light: '#E8E9EB', dark: '#7E8790' },
};

const SETTINGS_KEY = 'chess.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'green',
  showNotation: true,
  showLegalMoves: true,
  muted: false,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    // ignore malformed settings
  }
  return DEFAULT_SETTINGS;
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // storage unavailable
  }
}
