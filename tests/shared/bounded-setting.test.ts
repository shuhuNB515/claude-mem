import { describe, expect, it } from 'bun:test';
import { parseBoundedNumber } from '../../src/shared/bounded-setting.js';

describe('parseBoundedNumber', () => {
  const intBounds = { min: 0, max: 100, integer: true };
  const floatBounds = { min: 0, max: 1, integer: false };

  it('parses valid decimal integers and floats within bounds', () => {
    expect(parseBoundedNumber('42', intBounds)).toBe(42);
    expect(parseBoundedNumber(' 42 ', intBounds)).toBe(42);
    expect(parseBoundedNumber(42, intBounds)).toBe(42);
    expect(parseBoundedNumber('0.5', floatBounds)).toBe(0.5);
    expect(parseBoundedNumber('.5', floatBounds)).toBe(0.5);
    expect(parseBoundedNumber('1e-1', floatBounds)).toBe(0.1);
  });

  it('normalizes -0 to +0', () => {
    expect(Object.is(parseBoundedNumber('-0', intBounds), 0)).toBe(true);
    expect(Object.is(parseBoundedNumber(-0, floatBounds), 0)).toBe(true);
  });

  it('rejects non-decimal numeric literals such as hex, binary, and octal', () => {
    expect(parseBoundedNumber('0x10', intBounds)).toBeNull();
    expect(parseBoundedNumber('0X10', intBounds)).toBeNull();
    expect(parseBoundedNumber('0b101', intBounds)).toBeNull();
    expect(parseBoundedNumber('0o10', intBounds)).toBeNull();
  });

  it('rejects out-of-range, non-integer, and non-numeric inputs', () => {
    expect(parseBoundedNumber('-1', intBounds)).toBeNull();
    expect(parseBoundedNumber('101', intBounds)).toBeNull();
    expect(parseBoundedNumber('1.5', intBounds)).toBeNull();
    expect(parseBoundedNumber('10px', intBounds)).toBeNull();
    expect(parseBoundedNumber('Infinity', intBounds)).toBeNull();
    expect(parseBoundedNumber('', intBounds)).toBeNull();
    expect(parseBoundedNumber(null, intBounds)).toBeNull();
    expect(parseBoundedNumber(undefined, intBounds)).toBeNull();
  });
});
