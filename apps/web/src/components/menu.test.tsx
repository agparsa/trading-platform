// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Dropdown, MenuItem } from './menu';

afterEach(() => cleanup());

function Studies({ onPick }: { onPick: (id: string) => void }) {
  return (
    <Dropdown label="Indicators" testId="studies">
      {(close) => (
        <>
          <MenuItem kind="checkbox" checked onSelect={() => onPick('ma')}>
            MA
          </MenuItem>
          <MenuItem kind="checkbox" checked={false} onSelect={() => onPick('ema')}>
            EMA
          </MenuItem>
          <MenuItem
            onSelect={() => {
              onPick('done');
              close();
            }}
          >
            Done
          </MenuItem>
        </>
      )}
    </Dropdown>
  );
}

/** The menu takes focus on the next frame; run it. */
async function frame() {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
}

describe('a dropdown menu', () => {
  it('opens from its button, says what it is, and focuses its first item', async () => {
    render(<Studies onPick={() => undefined} />);
    const button = screen.getByTestId('studies');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    await frame();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(document.activeElement).toBe(items[0]);
  });

  it('moves with the arrows, wraps, and closes on Escape with the focus back on its button', async () => {
    render(<Studies onPick={() => undefined} />);
    const button = screen.getByTestId('studies');
    fireEvent.click(button);
    await frame();
    const menu = screen.getByRole('menu');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('EMA');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('MA');
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement?.textContent).toBe('Done');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('keeps a checkbox menu open for the next choice, and lets an item close it', async () => {
    const onPick = vi.fn();
    render(<Studies onPick={onPick} />);
    fireEvent.click(screen.getByTestId('studies'));
    await frame();
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'EMA' }));
    expect(onPick).toHaveBeenLastCalledWith('ema');
    expect(screen.queryByRole('menu')).not.toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Done' }));
    expect(onPick).toHaveBeenLastCalledWith('done');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes when the pointer goes down anywhere else', async () => {
    render(
      <>
        <Studies onPick={() => undefined} />
        <p>elsewhere</p>
      </>,
    );
    fireEvent.click(screen.getByTestId('studies'));
    await frame();
    fireEvent.pointerDown(screen.getByText('elsewhere'));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
