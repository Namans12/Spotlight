import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntroGate } from './IntroGate';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
});
afterEach(() => vi.unstubAllGlobals());

describe('IntroGate', () => {
  it('keeps Tab inside the welcome screen until it is dismissed', async () => {
    const user = userEvent.setup();
    render(<IntroGate><button>behind</button></IntroGate>);
    const enter = screen.getByRole('button', { name: 'Enter Spotlight' });
    expect(enter).toHaveFocus();
    await user.tab();
    expect(enter).toHaveFocus();
    enter.blur();
    await user.tab({ shift: true });
    expect(enter).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(enter).not.toBeInTheDocument();
    await user.tab();
    expect(screen.getByRole('button', { name: 'behind' })).toHaveFocus();
  });
});
