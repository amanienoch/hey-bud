import type { BoardTheme, Settings } from '../settings';
import { THEMES } from '../settings';

type SettingsPanelProps = {
  settings: Settings;
  onChange: (settings: Settings) => void;
  onClose: () => void;
};

export function SettingsPanel({ settings, onChange, onClose }: SettingsPanelProps) {
  return (
    <div className='settings-popover'>
      <div className='settings-head'>
        <span>Settings</span>
        <button className='settings-close' onClick={onClose} aria-label='Close settings'>
          ×
        </button>
      </div>
      <p className='settings-label'>Board theme</p>
      <div className='theme-row'>
        {(Object.keys(THEMES) as BoardTheme[]).map((theme) => (
          <button
            key={theme}
            className={`theme-swatch ${settings.theme === theme ? 'theme-active' : ''}`}
            onClick={() => onChange({ ...settings, theme })}
            title={THEMES[theme].label}
          >
            <span style={{ background: THEMES[theme].dark }} />
            <span style={{ background: THEMES[theme].light }} />
          </button>
        ))}
      </div>
      <label className='toggle-row'>
        <input
          type='checkbox'
          checked={settings.showLegalMoves}
          onChange={(e) => onChange({ ...settings, showLegalMoves: e.target.checked })}
        />
        Show legal moves
      </label>
      <label className='toggle-row'>
        <input
          type='checkbox'
          checked={settings.showNotation}
          onChange={(e) => onChange({ ...settings, showNotation: e.target.checked })}
        />
        Show coordinates
      </label>
      <label className='toggle-row'>
        <input
          type='checkbox'
          checked={!settings.muted}
          onChange={(e) => onChange({ ...settings, muted: !e.target.checked })}
        />
        Sounds
      </label>
    </div>
  );
}
