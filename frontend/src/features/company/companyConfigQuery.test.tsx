import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  COMPANY_CONFIG_CACHE_KEY,
  companyConfigQueryOptions,
} from './companyConfigQuery';

function TestConsumer() {
  const { data } = useQuery(companyConfigQueryOptions);
  return <div>{data?.allowSellerHousePhotoRegistration ? 'ENABLED' : 'DISABLED'}</div>;
}

describe('companyConfigQueryOptions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('marca initialDataUpdatedAt en 0 para revalidar cache obsoleta de localStorage', () => {
    expect(companyConfigQueryOptions.initialDataUpdatedAt).toBe(0);
  });

  it('revalida inmediatamente aunque exista cache stale en localStorage y actualiza el flag', async () => {
    localStorage.setItem(
      COMPANY_CONFIG_CACHE_KEY,
      JSON.stringify({
        commercialName: 'Purificadora',
        version: 1,
        allowSellerHousePhotoRegistration: false,
      }),
    );

    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('/company-configuration')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 'comp-1',
              commercialName: 'Purificadora',
              legalName: 'Purificadora S.A.',
              taxId: '123456-7',
              address: 'Zona 1',
              phone: '',
              whatsapp: '',
              email: '',
              currencyCode: 'GTQ',
              timezone: 'America/Guatemala',
              receiptPrefix: 'V',
              nextReceiptNumber: 1,
              documentLegend: '',
              version: 2,
              allowSellerHousePhotoRegistration: true,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response('Not found', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <TestConsumer />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('ENABLED')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const updatedCache = JSON.parse(localStorage.getItem(COMPANY_CONFIG_CACHE_KEY) || '{}');
    expect(updatedCache.allowSellerHousePhotoRegistration).toBe(true);
  });
});
