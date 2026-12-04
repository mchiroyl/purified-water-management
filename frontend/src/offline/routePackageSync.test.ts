import { deleteDB } from 'idb';
import { afterEach, describe, expect, it } from 'vitest';
import { openMobileDatabase, type MobileDatabase } from './mobileDatabase';
import { resolveOfflinePrice } from './routePackageSync';

const openedDatabases: string[] = [];

function databaseName(label: string) {
  const name = `agua-pura-test-pricing-${label}-${crypto.randomUUID()}`;
  openedDatabases.push(name);
  return name;
}

afterEach(async () => {
  await Promise.all(openedDatabases.splice(0).map((name) => deleteDB(name)));
});

describe('routePackageSync - resolveOfflinePrice', () => {
  it('aplica el precio especial autorizado del cliente de forma insensible a mayúsculas y espacios', async () => {
    const db = await openMobileDatabase(databaseName('special-price-match'));

    const customerId = 'c0a80101-1111-2222-3333-444455556666';
    const presentationId = 'd0b90202-aaaa-bbbb-cccc-ddddeeeeffff';

    // Guardar precio especial en minúsculas en IndexedDB
    await db.put('specialPrices', {
      id: 'sp-001',
      customerId: customerId.toLowerCase(),
      presentationId: presentationId.toLowerCase(),
      unitPrice: '12.50',
      validFrom: '2026-01-01T00:00:00Z',
      validTo: null,
      status: 'ACTIVE',
    });

    // Guardar escala de lista general (para verificar que NO se use el precio general)
    await db.put('priceTiers', {
      id: 'tier-general',
      priceVersionId: 'ver-001',
      presentationId: presentationId.toLowerCase(),
      minBaseUnits: '1',
      maxBaseUnits: null,
      unitPrice: '18.00',
    });

    // Consulta con UUID en MAYÚSCULAS y espacios accidentales
    const result = await resolveOfflinePrice(
      `  ${customerId.toUpperCase()}  `,
      ` ${presentationId.toUpperCase()} `,
      1,
      db,
    );

    expect(result).not.toBeNull();
    expect(result?.isSpecial).toBe(true);
    expect(result?.source).toBe('CUSTOMER_SPECIAL_PRICE');
    expect(result?.unitPrice).toBe(12.5);
    expect(result?.specialPriceId).toBe('sp-001');
  });

  it('no aplica precio especial si ya expiró según validTo', async () => {
    const db = await openMobileDatabase(databaseName('special-price-expired'));

    const customerId = 'c0a80101-1111-2222-3333-444455556666';
    const presentationId = 'd0b90202-aaaa-bbbb-cccc-ddddeeeeffff';

    // Precio especial vencido ayer
    await db.put('specialPrices', {
      id: 'sp-expired',
      customerId,
      presentationId,
      unitPrice: '10.00',
      validFrom: '2025-01-01T00:00:00Z',
      validTo: '2025-12-31T23:59:59Z',
      status: 'ACTIVE',
    });

    // Tier general
    await db.put('priceTiers', {
      id: 'tier-general',
      priceVersionId: 'ver-001',
      presentationId,
      minBaseUnits: '1',
      maxBaseUnits: null,
      unitPrice: '18.00',
    });

    const result = await resolveOfflinePrice(customerId, presentationId, 1, db);

    // Debe saltarse el precio especial vencido y usar la lista general
    expect(result).not.toBeNull();
    expect(result?.isSpecial).toBe(false);
    expect(result?.source).toBe('GENERAL_LIST');
    expect(result?.unitPrice).toBe(18.0);
  });

  it('no aplica precio especial si su estado es INACTIVE', async () => {
    const db = await openMobileDatabase(databaseName('special-price-inactive'));

    const customerId = 'c0a80101-1111-2222-3333-444455556666';
    const presentationId = 'd0b90202-aaaa-bbbb-cccc-ddddeeeeffff';

    await db.put('specialPrices', {
      id: 'sp-inactive',
      customerId,
      presentationId,
      unitPrice: '9.00',
      validFrom: '2026-01-01T00:00:00Z',
      validTo: null,
      status: 'INACTIVE',
    });

    await db.put('priceTiers', {
      id: 'tier-general',
      priceVersionId: 'ver-001',
      presentationId,
      minBaseUnits: '1',
      maxBaseUnits: null,
      unitPrice: '18.00',
    });

    const result = await resolveOfflinePrice(customerId, presentationId, 1, db);

    expect(result?.isSpecial).toBe(false);
    expect(result?.unitPrice).toBe(18.0);
  });

  it('resuelve correctamente la escala general por volumen (tier) cuando no hay precio especial', async () => {
    const db = await openMobileDatabase(databaseName('tier-volume'));

    const customerId = 'c0a80101-1111-2222-3333-444455556666';
    const presentationId = 'd0b90202-aaaa-bbbb-cccc-ddddeeeeffff';

    // Escalas: 1 a 9 = Q20, 10 a 49 = Q16, 50 o más = Q13
    await db.put('priceTiers', {
      id: 'tier-1',
      priceVersionId: 'ver-001',
      presentationId,
      minBaseUnits: '1',
      maxBaseUnits: '9',
      unitPrice: '20.00',
    });
    await db.put('priceTiers', {
      id: 'tier-10',
      priceVersionId: 'ver-001',
      presentationId,
      minBaseUnits: '10',
      maxBaseUnits: '49',
      unitPrice: '16.00',
    });
    await db.put('priceTiers', {
      id: 'tier-50',
      priceVersionId: 'ver-001',
      presentationId,
      minBaseUnits: '50',
      maxBaseUnits: null,
      unitPrice: '13.00',
    });

    // Cantidad 25 unidades -> debe aplicar tier-10 (Q16.00)
    const result = await resolveOfflinePrice(customerId, presentationId, 25, db);

    expect(result).not.toBeNull();
    expect(result?.isSpecial).toBe(false);
    expect(result?.source).toBe('GENERAL_LIST');
    expect(result?.unitPrice).toBe(16.0);
    expect(result?.priceTierId).toBe('tier-10');
  });

  it('aplica factor de conversión (unitsPerPresentation) en tramos por volumen offline', async () => {
    const db = await openMobileDatabase(databaseName('tier-conversion-factor'));

    const customerId = 'c0a80101-1111-2222-3333-444455556666';
    const presentationId = 'd0b90202-aaaa-bbbb-cccc-ddddeeeeffff';

    // Fardo de 22 unidades
    await db.put('presentations', {
      id: presentationId,
      productId: 'prod-1',
      code: 'FARDO-22',
      name: 'FARDO 22 UNIDAD',
      unitsPerPresentation: '22',
      active: true,
      activeIndex: 1,
    });

    await db.put('priceTiers', {
      id: 'tier-normal',
      priceVersionId: 'ver-001',
      presentationId,
      minBaseUnits: '1',
      maxBaseUnits: '21',
      unitPrice: '5.00',
    });
    await db.put('priceTiers', {
      id: 'tier-mayorista',
      priceVersionId: 'ver-001',
      presentationId,
      minBaseUnits: '22',
      maxBaseUnits: null,
      unitPrice: '3.50',
    });

    // 1 presentación * 22 unidades base = 22 -> debe coincidir con tier-mayorista (Q3.50)
    const result = await resolveOfflinePrice(customerId, presentationId, 1, db);

    expect(result).not.toBeNull();
    expect(result?.isSpecial).toBe(false);
    expect(result?.unitPrice).toBe(3.5);
    expect(result?.priceTierId).toBe('tier-mayorista');
  });
});
