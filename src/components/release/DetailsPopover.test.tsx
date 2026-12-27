import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DetailsPopover } from './DetailsPopover';

describe('DetailsPopover', () => {
  it('opens by click without triggering the card it sits on', async () => {
    const card = vi.fn();
    const user = userEvent.setup();
    render(<div onClick={card}><DetailsPopover label="Release details for Example"><p>Source: TMDB</p></DetailsPopover></div>);
    expect(screen.queryByText('Source: TMDB')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Release details for Example' }));
    await user.click(await screen.findByText('Source: TMDB'));
    expect(card).not.toHaveBeenCalled();
  });

  it('opens by keyboard, and Escape closes it and returns focus', async () => {
    const user = userEvent.setup();
    render(<DetailsPopover label="Release details for Example"><p>Source: TMDB</p></DetailsPopover>);
    const trigger = screen.getByRole('button', { name: 'Release details for Example' });
    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Release details for Example' })).toHaveTextContent('Source: TMDB');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});
