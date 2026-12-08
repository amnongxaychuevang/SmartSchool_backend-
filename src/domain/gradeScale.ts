/**
 * Lao schools mark out of 10: every grade is a score from 1 to 10 (halves and
 * decimals allowed, e.g. 7.5), and the full mark is always 10.
 */
export const GRADE_MAX = 10;
export const GRADE_MIN = 1;

/** True for a score the school's scale allows. */
export const isValidScore = (score: number) => Number.isFinite(score) && score >= GRADE_MIN && score <= GRADE_MAX;
