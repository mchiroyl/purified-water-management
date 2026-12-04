import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { RouteLoadsPage } from './RouteLoadsPage';

afterEach(() => vi.unstubAllGlobals());

function renderPage() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RouteLoadsPage canPrepare={false} canConfirmWarehouse={false} canReceive={true} canStart={false} canCorrect={false} />
  </QueryClientProvider>);
}

describe('RouteLoadsPage', () => {
  it('muestra estado, artículos y confirmaciones independientes', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const value = input.toString().split('?')[0].endsWith('/loads') ? [{
        id: 'l1', loadNumber: 'CARGA-000001', routeId: 'r1', routeCode: 'R-01', routeName: 'Ruta norte',
        sourceLocationId: 'w1', sourceLocationName: 'Bodega central', targetLocationId: 't1',
        targetLocationName: 'Inventario ruta norte', plannedDate: '2026-08-10', notes: '', status: 'RECEIVED',
        createdByUsername: 'bodega', warehouseConfirmedByUsername: 'bodega', sellerReceivedByUsername: 'vendedor',
        items: [{ id: 'i1', productId: 'p1', productName: 'Agua pura', productCode: 'AGUA',
          baseUnitCode: 'BOTELLA', quantityBaseUnits: 100 }], corrections: []
      }] : [];
      return Promise.resolve(new Response(JSON.stringify(value), {
        status: 200, headers: { 'Content-Type': 'application/json' }
      }));
    }));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouteLoadsPage canPrepare={false} canConfirmWarehouse={false} canReceive={false} canStart={false} canCorrect={false} />
    </QueryClientProvider>);
    expect(screen.getByRole('heading', { name: /cargas de ruta/i })).toBeInTheDocument();
    expect(await screen.findByText('CARGA-000001')).toBeInTheDocument();
    expect(screen.getByText(/100 BOTELLA/i)).toBeInTheDocument();
    expect(screen.getByText(/Entrega: bodega.*Recepción: vendedor/i)).toBeInTheDocument();
  });

  it('envía la ubicación obligatoria al confirmar la recepción de una carga inicial', async () => {
    const watchPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: { latitude: 14.6349, longitude: -90.5069, accuracy: 6 },
      } as GeolocationPosition);
      return 1;
    });
    const clearWatch = vi.fn();
    vi.stubGlobal('navigator', { geolocation: { watchPosition, clearWatch } });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (input.toString().endsWith('/loads/l1/receipt')) {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (input.toString().split('?')[0].endsWith('/loads')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 'l1', loadNumber: 'CARGA-000001', routeId: 'r1', routeCode: 'R-01', routeName: 'Ruta norte',
          sourceLocationId: 'w1', sourceLocationName: 'Bodega central', targetLocationId: 't1', targetLocationName: 'Inventario ruta norte',
          plannedDate: '2026-08-10', loadType: 'INITIAL', notes: '', status: 'WAREHOUSE_CONFIRMED', createdByUsername: 'bodega',
          items: [], corrections: [],
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (input.toString().endsWith('/company-configuration')) {
        return Promise.resolve(new Response(JSON.stringify({ timezone: 'America/Guatemala' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar recepción' }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([input]) => input.toString().endsWith('/loads/l1/receipt'));
      expect(call).toBeDefined();
      expect(JSON.parse((call?.[1] as RequestInit).body as string)).toMatchObject({
        location: { latitude: 14.6349, longitude: -90.5069, accuracyMeters: 6 },
      });
    });
  });

  it('no confirma la recepción si se deniega la ubicación', async () => {
    const watchPosition = vi.fn((_success: PositionCallback, failure?: PositionErrorCallback) => {
      failure?.({ code: 1 } as GeolocationPositionError);
      return 1;
    });
    vi.stubGlobal('navigator', { geolocation: { watchPosition, clearWatch: vi.fn() } });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (input.toString().split('?')[0].endsWith('/loads')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 'l1', loadNumber: 'CARGA-000001', routeId: 'r1', routeCode: 'R-01', routeName: 'Ruta norte',
          sourceLocationId: 'w1', sourceLocationName: 'Bodega central', targetLocationId: 't1', targetLocationName: 'Inventario ruta norte',
          plannedDate: '2026-08-10', loadType: 'INITIAL', notes: '', status: 'WAREHOUSE_CONFIRMED', createdByUsername: 'bodega', items: [], corrections: [],
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (input.toString().endsWith('/company-configuration')) {
        return Promise.resolve(new Response(JSON.stringify({ timezone: 'America/Guatemala' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar recepción' }));

    expect(await screen.findByText(/se requiere permitir el acceso a la ubicación/i)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => input.toString().endsWith('/loads/l1/receipt'))).toBe(false);
  });

  it('confirma una recarga sin solicitar ubicación', async () => {
    const watchPosition = vi.fn();
    vi.stubGlobal('navigator', { geolocation: { watchPosition, clearWatch: vi.fn() } });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (input.toString().endsWith('/loads/l1/receipt')) {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (input.toString().split('?')[0].endsWith('/loads')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 'l1', loadNumber: 'RECARGA-000001', routeId: 'r1', routeCode: 'R-01', routeName: 'Ruta norte',
          sourceLocationId: 'w1', sourceLocationName: 'Bodega central', targetLocationId: 't1', targetLocationName: 'Inventario ruta norte',
          plannedDate: '2026-08-10', loadType: 'REPLENISHMENT', notes: '', status: 'WAREHOUSE_CONFIRMED', createdByUsername: 'bodega', items: [], corrections: [],
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (input.toString().endsWith('/company-configuration')) return Promise.resolve(new Response(JSON.stringify({ timezone: 'America/Guatemala' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar recepción' }));

    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => input.toString().endsWith('/loads/l1/receipt'))).toBe(true));
    expect(watchPosition).not.toHaveBeenCalled();
    const call = fetchMock.mock.calls.find(([input]) => input.toString().endsWith('/loads/l1/receipt'));
    expect(JSON.parse((call?.[1] as RequestInit).body as string)).toEqual({});
  });

  it('permite alternar entre preparar carga y ver cargas registradas mediante el botón principal con estilo primary', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString().split('?')[0];
      if (url.endsWith('/loads')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 'l1', loadNumber: 'CARGA-000001', routeId: 'r1', routeCode: 'R-01', routeName: 'Ruta norte',
          sourceLocationId: 'w1', sourceLocationName: 'Bodega central', targetLocationId: 't1', targetLocationName: 'Inventario ruta norte',
          plannedDate: '2026-08-10', loadType: 'INITIAL', notes: '', status: 'STARTED', createdByUsername: 'bodega', items: [], corrections: [],
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouteLoadsPage canPrepare={true} canConfirmWarehouse={false} canReceive={false} canStart={false} canCorrect={false} view="create" />
      </QueryClientProvider>
    );

    const button = screen.getByRole('button', { name: /ver cargas registradas/i });
    expect(button).toBeInTheDocument();
    expect(button).toHaveClass('primary');
    expect(screen.getByRole('button', { name: /preparar carga/i })).toBeInTheDocument();
  });

  it('descarga el catálogo offline y precios especiales al confirmar recepción de carga', async () => {
    const watchPosition = vi.fn((success: PositionCallback) => {
      success({ coords: { latitude: 14.6349, longitude: -90.5069, accuracy: 5 } } as GeolocationPosition);
      return 1;
    });
    vi.stubGlobal('navigator', { geolocation: { watchPosition, clearWatch: vi.fn() } });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.endsWith('/loads/l1/receipt')) {
        return Promise.resolve(new Response(JSON.stringify({ id: 'l1', routeId: 'r1', status: 'RECEIVED' }), { status: 200 }));
      }
      if (url.endsWith('/sync/route-package/r1')) {
        return Promise.resolve(new Response(JSON.stringify({
          metadata: { key: 'route-package', value: {}, updatedAt: '2026-12-04T10:00:00Z' },
          userContext: { userId: 'u1', username: 'vendedor', roles: ['VENDEDOR'], deviceId: 'd1', cachedAt: '2026-12-04T10:00:00Z' },
          companyConfiguration: { id: 'comp-1', commercialName: 'Agua Pura', legalName: 'Agua Pura', taxId: 'CF', contact: {}, currencyCode: 'GTQ', timezone: 'America/Guatemala', receiptPrefix: 'REC-', serverVersion: 1, cachedAt: '2026-12-04T10:00:00Z', allowSellerHousePhotoRegistration: false },
          routePackage: { routeRunId: 'l1', routeId: 'r1', sellerId: 's1', status: 'ACTIVE', businessDate: '2026-12-04', packageVersion: 'v1', downloadedAt: '2026-12-04T10:00:00Z', expiresAt: '2026-12-05T06:00:00Z' },
          customers: [{ id: 'c1', routeRunId: 'l1', code: 'CLI-1', name: 'Calin', normalizedPhone: '', customerType: 'PERMANENT', status: 'ACTIVE', creditAllowed: false, creditAvailable: '0', cachedAt: '2026-12-04T10:00:00Z' }],
          products: [{ id: 'p1', code: 'F-22', name: 'Fardo', baseUomId: 'UN', active: true, activeIndex: 1, tracksInventory: true, serverVersion: 1 }],
          presentations: [],
          priceVersions: [],
          priceTiers: [],
          specialPrices: [{ id: 'sp-1', customerId: 'c1', presentationId: 'pres-1', unitPrice: '3.00', validFrom: '2026-10-01T00:00:00Z', validTo: null, status: 'ACTIVE' }],
          routeLoads: [],
          routeLoadItems: [],
          routeInventory: [],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.split('?')[0].endsWith('/loads')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 'l1', loadNumber: 'CARGA-000001', routeId: 'r1', routeCode: 'R-01', routeName: 'Ruta norte',
          sourceLocationId: 'w1', sourceLocationName: 'Bodega central', targetLocationId: 't1', targetLocationName: 'Inventario ruta norte',
          plannedDate: '2026-12-04', loadType: 'INITIAL', notes: '', status: 'WAREHOUSE_CONFIRMED', createdByUsername: 'bodega', items: [], corrections: [],
        }]), { status: 200 }));
      }
      if (url.endsWith('/company-configuration')) {
        return Promise.resolve(new Response(JSON.stringify({ timezone: 'America/Guatemala' }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar recepción' }));

    expect(await screen.findByText(/1 clientes, 1 productos y 1 precios especiales descargados/i)).toBeInTheDocument();
  });
});
