/**
 * Formatea cantidades discretas de inventario (garrafones, botellas, fardos) sin decimales.
 */
export function formatWholeUnits(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '0';
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return '0';
  const rounded = Math.round(numeric);
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return normalized.toLocaleString('es-GT', { maximumFractionDigits: 0 });
}

/**
 * Convierte un valor de entrada numérica a entero discreto.
 */
export function toWholeInt(value: string | number): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  const truncated = Math.trunc(numeric);
  return Object.is(truncated, -0) ? 0 : truncated;
}
