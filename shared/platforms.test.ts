import { describe, expect, it } from 'vitest';
import { normalizePlatforms } from './platforms';

// tests/test_buy_rent.py holds the Python twin to the same answers.
describe('normalizePlatforms', () => {
  it('names a service once when its channel add-on is listed too', () => {
    expect(normalizePlatforms(['SonyLIV', 'Sonyliv Amazon Channel'])).toEqual(['SonyLIV']);
    expect(normalizePlatforms(['Sonyliv Amazon Channel', 'Sony Liv'])).toEqual(['SonyLIV']);
  });

  it('keeps an add-on that is the only way to watch', () => {
    expect(normalizePlatforms(['Netflix', 'Sonyliv Amazon Channel'])).toEqual(['Netflix', 'Sonyliv Amazon Channel']);
  });
});
