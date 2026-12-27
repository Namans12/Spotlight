import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Credits from './Credits';

describe('credits page', () => {
  it('carries the logo, notice and sources TMDB and JustWatch require', () => {
    render(<Credits />);
    expect(screen.getByRole('img', { name: 'TMDB' })).toHaveAttribute('src', '/tmdb-logo.svg');
    expect(screen.getByText('This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'JustWatch' })).toHaveAttribute('href', 'https://www.justwatch.com');
  });
});
