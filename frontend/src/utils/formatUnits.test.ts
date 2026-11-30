import { describe, expect, it } from 'vitest';
import { formatWholeUnits, toWholeInt } from './formatUnits';

describe('formatUnits', () => {
  it('formatea cantidades enteras y redondea residuos decimales sin mostrar fracciones', () => {
    expect(formatWholeUnits(14.9999)).toBe('15');
    expect(formatWholeUnits(11.9999)).toBe('12');
    expect(formatWholeUnits(0)).toBe('0');
    expect(formatWholeUnits(-0.0001)).toBe('0');
    expect(formatWholeUnits(null)).toBe('0');
    expect(formatWholeUnits(undefined)).toBe('0');
    expect(formatWholeUnits('1200')).toBe('1,200');
  });

  it('convierte entradas a enteros discretos', () => {
    expect(toWholeInt('15.9')).toBe(15);
    expect(toWholeInt(10)).toBe(10);
    expect(toWholeInt('')).toBe(0);
    expect(toWholeInt('abc')).toBe(0);
    expect(toWholeInt(-5)).toBe(-5);
  });
});
