import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ActionButton } from './ActionButton';

const renderButton = (onClick: () => boolean | Promise<boolean>, ariaLabel?: string) =>
  render(<ActionButton onClick={onClick} icon={null} label="Watchlist" ariaLabel={ariaLabel} className="" />);

describe('ActionButton', () => {
  it('says "Added" only once the save has gone through', async () => {
    let finish!: (ok: boolean) => void;
    const onClick = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    renderButton(onClick);

    await user.click(screen.getByRole('button'));
    expect(screen.queryByText('Added')).not.toBeInTheDocument();
    // A second tap while the first is on its way must not save twice.
    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);

    finish(true);
    expect(await screen.findByText('Added')).toBeInTheDocument();
  });

  it.each([
    ['refused', () => false],
    ['failed', () => Promise.resolve(false)],
  ])('stays as it was when the save is %s, ready to try again', async (_name, onClick) => {
    const spy = vi.fn(onClick);
    const user = userEvent.setup();
    renderButton(spy);
    await user.click(screen.getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Watchlist' }));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Added')).not.toBeInTheDocument();
  });

  it('tells a screen reader too, icon-only buttons included', async () => {
    const user = userEvent.setup();
    renderButton(async () => true, 'Add to Watch Later');
    const button = screen.getByRole('button', { name: 'Add to Watch Later' });
    await user.click(button);
    await waitFor(() => expect(button).toHaveAccessibleName('Added: Add to Watch Later'));
  });
});
