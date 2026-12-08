// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EnginePickerMenuContent, EnginePicker } from '../../../src/renderer/hub/EnginePicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderPicker(value: string, onChange = vi.fn()): { container: HTMLDivElement; root: Root; onChange: ReturnType<typeof vi.fn> } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<EnginePickerMenuContent value={value} onChange={onChange} />);
  });
  return { container, root, onChange };
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function getMenuItemButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector('.engine-picker__menu button');
  if (!(button instanceof HTMLButtonElement)) throw new Error('Missing menu item');
  return button;
}

describe('EnginePicker', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('renders MyPilot Agent as the sole engine', async () => {
    const { container, root } = renderPicker('browser-use-agent');
    await flush();
    const buttons = Array.from(container.querySelectorAll('.engine-picker__menu button'));
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toContain('MyPilot Agent');
    expect(buttons[0].className).toContain('engine-picker__item--active');
    act(() => root.unmount());
  });

  it('selects browser-use-agent when clicked', async () => {
    const { container, root, onChange } = renderPicker('');
    await flush();
    const button = getMenuItemButton(container);
    act(() => { button.click(); });
    await flush();
    expect(onChange).toHaveBeenCalledWith('browser-use-agent');
    act(() => root.unmount());
  });

  it('shows active check when browser-use-agent is selected', async () => {
    const { container, root } = renderPicker('browser-use-agent');
    await flush();
    expect(container.querySelector('.engine-picker__check')?.textContent).toBe('✓');
    act(() => root.unmount());
  });

  it('toggle button emits browser-use-agent', async () => {
    const onChange = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(<EnginePicker value="" onChange={onChange} />);
    });
    await flush();
    const toggle = container.querySelector('.engine-picker__toggle');
    expect(toggle?.textContent).toContain('MyPilot Agent');
    act(() => { (toggle as HTMLButtonElement).click(); });
    expect(onChange).toHaveBeenCalledWith('browser-use-agent');
    act(() => root.unmount());
  });
});