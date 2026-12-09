import React from 'react';

export interface EngineInfo {
  id: string;
  displayName: string;
  binaryName: string;
}

export interface EngineStatus {
  id: string;
  displayName: string;
  installed: { installed: boolean; version?: string; error?: string };
  authed: { authed: boolean; error?: string };
}

const MY_PILOT_AGENT: EngineInfo = {
  id: 'browser-use-agent',
  displayName: 'MyPilot Agent',
  binaryName: 'bu-sidecar',
};

async function fetchEngines(): Promise<EngineInfo[]> {
  return (await window.electronAPI?.sessions?.listEngines?.()) ?? [MY_PILOT_AGENT];
}

export function EngineLogo(): React.ReactElement {
  return (
    <span className="engine-logo">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
        <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    </span>
  );
}

export function EnginePicker({ value, onChange }: { value: string; onChange: (engineId: string) => void }): React.ReactElement {
  const displayName = 'MyPilot Agent';
  return (
    <div className="engine-picker">
      <button
        type="button"
        className="engine-picker__toggle"
        onClick={() => onChange(MY_PILOT_AGENT.id)}
        title={value === MY_PILOT_AGENT.id ? `Engine: ${displayName}` : 'Use MyPilot Agent'}
      >
        <EngineLogo />
        <span className="engine-picker__name">{displayName}</span>
      </button>
    </div>
  );
}

interface EnginePickerMenuContentProps {
  value: string;
  onChange: (engineId: string) => void;
  onClose?: () => void;
}

export function EnginePickerMenuContent({ value, onChange, onClose }: EnginePickerMenuContentProps): React.ReactElement {
  const selectEngine = (): void => {
    onChange(MY_PILOT_AGENT.id);
    onClose?.();
  };

  return (
    <div className="engine-picker__menu" role="menu">
      <button
        type="button"
        className={`engine-picker__item${value === MY_PILOT_AGENT.id ? ' engine-picker__item--active' : ''}`}
        onClick={selectEngine}
        title="Use MyPilot Agent"
        role="menuitem"
      >
        <EngineLogo />
        <span className="engine-picker__item-name">{MY_PILOT_AGENT.displayName}</span>
        {value === MY_PILOT_AGENT.id && <span className="engine-picker__check">✓</span>}
      </button>
    </div>
  );
}

void fetchEngines;