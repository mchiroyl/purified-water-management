import { apiRequest } from '../../services/apiClient';

export const COMPANY_CONFIG_QUERY_KEY = ['company-configuration'] as const;
export const COMPANY_CONFIG_CACHE_KEY = 'company_config_cache';
const COMPANY_CONFIG_API_PATH = '/company-configuration';
const API_CACHE_COMPANY_KEY = `agua_pura:cache:${COMPANY_CONFIG_API_PATH}`;

export type CompanyConfigurationData = {
  id: string;
  commercialName: string;
  legalName: string;
  taxId: string;
  address: string;
  phone: string;
  whatsapp: string;
  email: string;
  currencyCode: string;
  timezone: string;
  receiptPrefix: string;
  nextReceiptNumber: number;
  logoFileId?: string;
  logoUrl?: string;
  documentLegend: string;
  version: number;
  allowSellerHousePhotoRegistration?: boolean;
};

export function readCachedCompanyConfig(): CompanyConfigurationData | undefined {
  if (typeof window === 'undefined' || !window.localStorage) return undefined;
  try {
    const raw = window.localStorage.getItem(COMPANY_CONFIG_CACHE_KEY);
    if (raw) {
      return JSON.parse(raw) as CompanyConfigurationData;
    }
    const apiRaw = window.localStorage.getItem(API_CACHE_COMPANY_KEY);
    if (apiRaw) {
      return JSON.parse(apiRaw) as CompanyConfigurationData;
    }
  } catch {
    // Ignore storage read/parse errors
  }
  return undefined;
}

export function writeCachedCompanyConfig(data: CompanyConfigurationData): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const serialized = JSON.stringify(data);
    window.localStorage.setItem(COMPANY_CONFIG_CACHE_KEY, serialized);
    window.localStorage.setItem(API_CACHE_COMPANY_KEY, serialized);
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeCachedCompanyPhotoFlag(allowSellerHousePhotoRegistration: boolean): void {
  const existing = readCachedCompanyConfig();
  if (existing) {
    writeCachedCompanyConfig({
      ...existing,
      allowSellerHousePhotoRegistration,
    });
    return;
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        COMPANY_CONFIG_CACHE_KEY,
        JSON.stringify({ allowSellerHousePhotoRegistration }),
      );
    } catch {
      // Ignore storage errors
    }
  }
}

export async function fetchCompanyConfiguration(): Promise<CompanyConfigurationData> {
  const data = await apiRequest<CompanyConfigurationData>(COMPANY_CONFIG_API_PATH);
  writeCachedCompanyConfig(data);
  return data;
}

export const companyConfigQueryOptions = {
  queryKey: COMPANY_CONFIG_QUERY_KEY,
  queryFn: fetchCompanyConfiguration,
  initialData: readCachedCompanyConfig,
  initialDataUpdatedAt: 0,
  staleTime: 15_000,
  refetchOnWindowFocus: true,
};
