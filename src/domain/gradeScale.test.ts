import { describe, it, expect } from 'vitest';
import { GRADE_MAX, GRADE_MIN, isValidScore } from './gradeScale';

describe('grade scale', () => {
  it('is 1 to 10', () => {
    expect([GRADE_MIN, GRADE_MAX]).toEqual([1, 10]);
  });
  it('accepts scores from 1 to 10, halves included', () => {
    expect([1, 7.5, 10].every(isValidScore)).toBe(true);
    expect([0, 0.5, 10.5, 100, Number.NaN].some(isValidScore)).toBe(false);
  });
});
