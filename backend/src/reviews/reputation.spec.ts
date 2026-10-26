import { displayRating, isValidRating, scoreX100, withinReviewWindow } from './reputation';

describe('scoreX100', () => {
  it('starts at the prior with no reviews', () => {
    expect(scoreX100(0, 0)).toBe(350);
  });
  it('one perfect review does not beat many good ones', () => {
    expect(scoreX100(1, 5)).toBeLessThan(scoreX100(50, 225)); // 4.5 average over fifty
  });
  it('moves toward the true average as reviews accumulate', () => {
    expect(scoreX100(1000, 5000)).toBeGreaterThan(495);
    expect(scoreX100(1000, 1000)).toBeLessThan(105);
  });
  it('is monotonic in the ratings given', () => {
    expect(scoreX100(10, 40)).toBeGreaterThan(scoreX100(10, 30));
  });
  it('rounds half up', () => {
    expect(scoreX100(1, 5)).toBe(Math.floor((5 * 350 + 500) / 6 + 0.5));
  });
  it('rejects totals that cannot come from 1-5 ratings', () => {
    expect(() => scoreX100(2, 11)).toThrow(RangeError);
    expect(() => scoreX100(2, 1)).toThrow(RangeError);
    expect(() => scoreX100(-1, 0)).toThrow(RangeError);
  });
});

describe('rating helpers', () => {
  it('accepts whole numbers one to five only', () => {
    for (const ok of [1, 2, 3, 4, 5]) expect(isValidRating(ok)).toBe(true);
    for (const bad of [0, 6, 2.5, '5', null, NaN]) expect(isValidRating(bad)).toBe(false);
  });
  it('closes the review window after thirty days', () => {
    const done = new Date('2026-10-01T00:00:00Z');
    expect(withinReviewWindow(done, new Date('2026-10-31T00:00:00Z'))).toBe(true);
    expect(withinReviewWindow(done, new Date('2026-10-31T00:00:01Z'))).toBe(false);
  });
  it('hides the average until there are enough reviews', () => {
    expect(displayRating(2, 480)).toEqual({ stars: null, count: 2 });
    expect(displayRating(3, 410)).toEqual({ stars: 4.1, count: 3 });
  });
});
