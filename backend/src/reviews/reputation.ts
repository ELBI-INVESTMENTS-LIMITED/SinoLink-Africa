// Pure reputation maths (FR-REV). A provider with one five-star review should not outrank one with fifty
// four-and-a-half-star reviews, so the score starts from a prior and moves toward the real average as reviews arrive.
export const PRIOR_WEIGHT = 5; // reviews' worth of doubt
export const PRIOR_MEAN_X100 = 350; // 3.50 stars
export const MIN_REVIEWS_TO_SHOW = 3;
export const REVIEW_WINDOW_DAYS = 30;

// Integer maths only; result is stars x 100, rounded half up.
export function scoreX100(count: number, sum: number): number {
  if (count < 0 || sum < 0 || sum > count * 5 || sum < count) throw new RangeError('inconsistent rating totals');
  const num = PRIOR_WEIGHT * PRIOR_MEAN_X100 + sum * 100;
  const den = PRIOR_WEIGHT + count;
  return Math.floor((num * 2 + den) / (den * 2));
}

export const isValidRating = (r: unknown): r is 1 | 2 | 3 | 4 | 5 => Number.isInteger(r) && (r as number) >= 1 && (r as number) <= 5;

export function withinReviewWindow(completedAt: Date, now: Date, days = REVIEW_WINDOW_DAYS): boolean {
  return now.getTime() - completedAt.getTime() <= days * 86_400_000;
}

// Shown on profiles: hide the number until there is enough to mean something.
export function displayRating(count: number, score: number): { stars: number | null; count: number } {
  return { stars: count >= MIN_REVIEWS_TO_SHOW ? score / 100 : null, count };
}
