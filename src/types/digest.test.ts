import { describe, expect, it } from 'vitest';
import { fromDigestDTO, fromMovie, toMovie } from './digest';
import type { ReleaseItemDTO } from '../../shared/types/release';

describe('digest evidence', () => {
  it('keeps legacy cached records explicitly unverified', () => {
    expect(fromDigestDTO(record).evidence).toEqual({});
  });
});

const record: ReleaseItemDTO = { tmdb_id: 1, title: 'A', media_type: 'movie', language: 'en', release_date: '2026-11-09', rating: null, popularity: 1, overview: '', tmdb_url: '', poster_url: null, providers: [] };

describe('saving a release card', () => {
  it('keeps the language, which taste and the year in review both read', () => {
    expect(toMovie(fromDigestDTO({ ...record, language: 'hi' })).originalLanguage).toBe('hi');
    expect(toMovie(fromMovie(toMovie(fromDigestDTO({ ...record, language: 'ta' })))).originalLanguage).toBe('ta');
  });

  it('saves no language rather than one called "unknown"', () => {
    expect(toMovie(fromDigestDTO({ ...record, language: 'unknown' })).originalLanguage).toBe('');
  });
});
