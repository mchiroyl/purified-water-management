import { apiRequest } from '../services/apiClient';
import { getMobileDatabase } from './SyncContext';
import { replaceRoutePackage, type MobileDatabase, type RoutePackage } from './mobileDatabase';
import { mergeCachedCompanyPhotoFlag } from '../features/company/companyConfigQuery';
import { precacheRouteHousePhotos } from '../features/routes/housePhotoHelper';

export type RoutePackageStatus = {
  isLoaded: boolean;
  routeId: string | null;
  customerCount: number;
  productCount: number;
  specialPriceCount: number;
  downloadedAt: string | null;
};

export async function downloadAndSaveRoutePackage(routeId: string): Promise<RoutePackage> {
  const data = await apiRequest<RoutePackage>(`/sync/route-package/${routeId}`, { timeoutMs: 20_000 });
  const db = await getMobileDatabase();
  await replaceRoutePackage(db, data);
  if (typeof data.companyConfiguration?.allowSellerHousePhotoRegistration === 'boolean') {
    mergeCachedCompanyPhotoFlag(data.companyConfiguration.allowSellerHousePhotoRegistration);
  }
  await precacheRouteHousePhotos(data.customers);

  const statusInfo = {
    routeId,
    customerCount: data.customers?.length ?? 0,
    productCount: data.products?.length ?? 0,
    specialPriceCount: data.specialPrices?.length ?? 0,
    downloadedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(`route_package_status_${routeId}`, JSON.stringify(statusInfo));
    localStorage.setItem('route_package_active_route', routeId);
  } catch {
    // localStorage full or restricted
  }

  return data;
}

export async function getStoredRoutePackageStatus(routeId?: string): Promise<RoutePackageStatus> {
  try {
    const activeRouteId = routeId || localStorage.getItem('route_package_active_route');
    if (!activeRouteId) {
      return { isLoaded: false, routeId: null, customerCount: 0, productCount: 0, specialPriceCount: 0, downloadedAt: null };
    }

    const raw = localStorage.getItem(`route_package_status_${activeRouteId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        isLoaded: true,
        routeId: activeRouteId,
        customerCount: parsed.customerCount || 0,
        productCount: parsed.productCount || 0,
        specialPriceCount: parsed.specialPriceCount ?? 0,
        downloadedAt: parsed.downloadedAt || null,
      };
    }

    const db = await getMobileDatabase();
    const [customers, products, specialPrices] = await Promise.all([
      db.getAll('customers'),
      db.getAll('products'),
      db.getAll('specialPrices'),
    ]);

    if (customers.length > 0 || products.length > 0) {
      return {
        isLoaded: true,
        routeId: activeRouteId,
        customerCount: customers.length,
        productCount: products.length,
        specialPriceCount: specialPrices.length,
        downloadedAt: null,
      };
    }

    return { isLoaded: false, routeId: activeRouteId, customerCount: 0, productCount: 0, specialPriceCount: 0, downloadedAt: null };
  } catch {
    return { isLoaded: false, routeId: null, customerCount: 0, productCount: 0, specialPriceCount: 0, downloadedAt: null };
  }
}

export type OfflinePriceDecision = {
  unitPrice: number;
  source: 'CUSTOMER_SPECIAL_PRICE' | 'GENERAL_LIST' | 'FALLBACK';
  isSpecial: boolean;
  specialPriceId?: string | null;
  priceVersionId?: string | null;
  priceTierId?: string | null;
};

export async function resolveOfflinePrice(
  customerId?: string,
  presentationId?: string,
  quantity = 1,
  database?: MobileDatabase,
): Promise<OfflinePriceDecision | null> {
  if (!presentationId) return null;
  try {
    const db = database ?? (await getMobileDatabase());

    const normCustId = customerId?.trim().toLowerCase();
    const normPresId = presentationId?.trim().toLowerCase();
    const now = new Date();

    // 1. Revisar si el cliente tiene precio especial activo y vigente (más reciente primero)
    if (normCustId) {
      const specialPrices = await db.getAll('specialPrices');
      const special = specialPrices
        .filter(sp => {
          const matchCustomer = sp.customerId?.trim().toLowerCase() === normCustId;
          const matchPres = sp.presentationId?.trim().toLowerCase() === normPresId;
          const matchStatus = (sp.status || 'ACTIVE').toUpperCase() === 'ACTIVE';
          const matchValidFrom = !sp.validFrom || new Date(sp.validFrom) <= now;
          const matchValidTo = !sp.validTo || new Date(sp.validTo) >= now;
          return matchCustomer && matchPres && matchStatus && matchValidFrom && matchValidTo;
        })
        .sort((a, b) => new Date(b.validFrom || 0).getTime() - new Date(a.validFrom || 0).getTime())[0];

      if (special && Number(special.unitPrice) > 0) {
        return {
          unitPrice: Number(special.unitPrice),
          source: 'CUSTOMER_SPECIAL_PRICE',
          isSpecial: true,
          specialPriceId: special.id,
        };
      }
    }

    // 2. Revisar escalas de precios por volumen convirtiendo a unidades base
    const [tiers, presentations] = await Promise.all([
      db.getAll('priceTiers'),
      db.getAll('presentations'),
    ]);
    const presentation = presentations.find(p => p.id?.trim().toLowerCase() === normPresId);
    const unitsPerPres = Number(presentation?.unitsPerPresentation || 1) || 1;
    const quantityBaseUnits = quantity * unitsPerPres;

    const matchingTiers = tiers
      .filter(t => t.presentationId?.trim().toLowerCase() === normPresId)
      .sort((a, b) => Number(b.minBaseUnits) - Number(a.minBaseUnits));

    const matchedTier = matchingTiers.find(
      t => quantityBaseUnits >= Number(t.minBaseUnits) && (!t.maxBaseUnits || quantityBaseUnits <= Number(t.maxBaseUnits))
    );

    if (matchedTier && Number(matchedTier.unitPrice) > 0) {
      return {
        unitPrice: Number(matchedTier.unitPrice),
        source: 'GENERAL_LIST',
        isSpecial: false,
        priceTierId: matchedTier.id,
        priceVersionId: matchedTier.priceVersionId,
      };
    }

    // 3. Fallback al tier base si no cuadró en rango exacto
    if (matchingTiers.length > 0 && Number(matchingTiers[matchingTiers.length - 1].unitPrice) > 0) {
      const baseTier = matchingTiers[matchingTiers.length - 1];
      return {
        unitPrice: Number(baseTier.unitPrice),
        source: 'GENERAL_LIST',
        isSpecial: false,
        priceTierId: baseTier.id,
        priceVersionId: baseTier.priceVersionId,
      };
    }

    return null;
  } catch (err) {
    console.warn('Error resolviendo precio offline en IndexedDB:', err);
    return null;
  }
}

export async function getOfflineCustomers(routeId?: string) {
  try {
    const db = await getMobileDatabase();
    const all = await db.getAll('customers');
    if (!routeId) return all;
    return all.filter(c => c.routeRunId === routeId || (c as any).routeId === routeId);
  } catch {
    return [];
  }
}

