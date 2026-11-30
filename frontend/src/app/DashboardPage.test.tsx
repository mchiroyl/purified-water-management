import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { DashboardPage } from './DashboardPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DashboardPage', () => {
  it('muestra los indicadores oficiales y los pendientes operativos', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/inventory/locations')) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/dashboard/summary')) {
        return Promise.resolve(new Response(JSON.stringify({
          generatedAt: '2026-08-11T15:00:00Z', timezone: 'America/Guatemala', currencyCode: 'GTQ',
          fromDate: '2026-08-11', toDate: '2026-08-11',
          operational: {
            generatedAt: '2026-08-11T15:00:00Z', timezone: 'America/Guatemala', currencyCode: 'GTQ',
            salesToday: 425.5, expectedCash: 300, deliveredCash: 250, transfers: 75, credit: 50,
            monetaryDifferences: 50, inventoryDifferences: 3, approvedWasteUnits: 2,
            pendingWastes: 1, provisionalCustomers: 2, pendingTransfers: 3,
            activeRoutes: 4, completedRoutes: 5, pendingOfflineOperations: 6,
            pendingReturns: 1, pendingAuthorizations: 2, openIncidents: 1,
            alerts: [{ code: 'CASH_SHORTAGE', severity: 'CRITICAL', title: 'Faltante de efectivo', count: 1 }]
          },
          salesCount: 2, salesTotal: 425.5, avgTicket: 212.75, totalUnits: 20, creditPlaced: 50,
          activeRoutes: 4, completedRoutes: 5, cashRecoveryPct: 83,
          centralWarehouseValue: 0, streetStockValue: 0, companyTotalValue: 0,
          topSellers: [], productMix: [], creditSeriesWeek: [], creditSeriesMonth: [],
          routeSummaries: [], problematicSettlements: [],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <DashboardPage />
        </QueryClientProvider>
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { level: 1, name: /panel operativo/i })).toBeInTheDocument();
    expect(await screen.findByText('Q425.50')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText(/faltante de efectivo/i)).toBeInTheDocument();
    expect(screen.getByText(/6 operaciones offline/i)).toBeInTheDocument();
  });

  it('muestra el monitor de rutas en vivo con lo cargado, vendido y restante del vendedor', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/inventory/locations')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'loc-1', code: 'BOD-01', name: 'Bodega Central', locationType: 'WAREHOUSE', active: true, balances: [{ productId: 'p1', productCode: 'GAR-20', productName: 'Garrafon 20L', baseUnitCode: 'GARRAFON', quantityBaseUnits: 200 }] },
          { id: 'loc-r1', code: 'IR-01', name: 'Inventario Retalhuleu', locationType: 'ROUTE', routeId: 'r1', active: true, balances: [{ productId: 'p1', productCode: 'GAR-20', productName: 'Garrafon 20L', baseUnitCode: 'GARRAFON', quantityBaseUnits: 70 }] }
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/dashboard/summary')) {
        return Promise.resolve(new Response(JSON.stringify({
          generatedAt: '2026-08-11T15:00:00Z', timezone: 'America/Guatemala', currencyCode: 'GTQ',
          fromDate: '2026-08-11', toDate: '2026-08-11',
          operational: {
            generatedAt: '2026-08-11T15:00:00Z', timezone: 'America/Guatemala', currencyCode: 'GTQ',
            salesToday: 600, expectedCash: 600, deliveredCash: 0, transfers: 0, credit: 0,
            monetaryDifferences: 0, inventoryDifferences: 0, approvedWasteUnits: 0,
            pendingWastes: 0, provisionalCustomers: 0, pendingTransfers: 0,
            activeRoutes: 1, completedRoutes: 0, pendingOfflineOperations: 0,
            pendingReturns: 0, pendingAuthorizations: 0, openIncidents: 0, alerts: []
          },
          salesCount: 1, salesTotal: 600, avgTicket: 600, totalUnits: 30, creditPlaced: 0,
          activeRoutes: 1, completedRoutes: 0, cashRecoveryPct: 0,
          centralWarehouseValue: 4000, streetStockValue: 1400, companyTotalValue: 5400,
          topSellers: [{ sellerName: 'amartinez', cashTotal: 600, creditTotal: 0, total: 600 }],
          productMix: [{ productName: 'Garrafon 20L', units: 30, percentage: 100 }],
          creditSeriesWeek: [], creditSeriesMonth: [],
          routeSummaries: [{
            loadId: 'load-1', loadNumber: 'CRG-001', routeId: 'r1', routeCode: 'RUT-01', routeName: 'Ruta Retalhuleu',
            plannedDate: '2026-08-11', loadStatus: 'STARTED', sellerName: 'amartinez',
            totalLoaded: 100, totalSold: 30, remainingOnTruck: 70, unitLabel: 'GARRAFON',
            salesTotal: 600, deliveredCash: 0, monetaryDifference: 600, settlementStatus: null, physicalDifferenceTotal: 0
          }],
          problematicSettlements: [],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <DashboardPage />
        </QueryClientProvider>
      </MemoryRouter>
    );

    expect((await screen.findAllByText('Ruta Retalhuleu'))[0]).toBeInTheDocument();
    expect(screen.getAllByText(/amartinez/i)[0]).toBeInTheDocument();
    expect(screen.getByText('100 GARRAFON')).toBeInTheDocument();
    expect(screen.getByText('30 GARRAFON')).toBeInTheDocument();
    expect(screen.getAllByText('70 GARRAFON')).toHaveLength(2);
    expect(screen.getByText(/top vendedores/i)).toBeInTheDocument();
  });

  it('muestra la cabina especializada y operativa para el rol VENDEDOR', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/loads')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 'load-s1', loadNumber: 'CRG-V01', routeId: 'r1', routeCode: 'RUT-01', routeName: 'Ruta Retalhuleu',
          sourceLocationId: 'loc-1', sourceLocationName: 'Bodega Central', targetLocationId: 'loc-r1', targetLocationName: 'Inventario Ruta',
          plannedDate: '2026-08-11', loadType: 'INITIAL', status: 'STARTED', sellerReceivedByUsername: 'cvendedor',
          createdByUsername: 'admin', items: [{ id: 'it-1', productId: 'p1', productCode: 'GAR-20', productName: 'Garrafon 20L', baseUnitCode: 'GARRAFON', quantityBaseUnits: 50 }]
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/sales')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 's-10', documentNumber: 'FAC-010', routeId: 'r1', routeCode: 'RUT-01', routeName: 'Ruta Retalhuleu',
          sellerName: 'Carlos Vendedor', customerName: 'Restaurante El Mar', total: 400, createdAt: '2026-08-11T11:00:00Z',
          items: [{ id: 'si-1', productName: 'Garrafon 20L', presentationQuantity: 20, quantityBaseUnits: 20, unitPrice: 20, lineTotal: 400 }]
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/inventory/locations')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'loc-r1', code: 'IR-01', name: 'Inventario Retalhuleu', locationType: 'ROUTE', routeId: 'r1', active: true, balances: [{ productId: 'p1', productCode: 'GAR-20', productName: 'Garrafon 20L', baseUnitCode: 'GARRAFON', quantityBaseUnits: 30 }] }
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify({
        generatedAt: '2026-08-11T15:00:00Z', timezone: 'America/Guatemala', currencyCode: 'GTQ',
        salesToday: 400, expectedCash: 400, deliveredCash: 0, transfers: 0, credit: 0,
        monetaryDifferences: 0, inventoryDifferences: 0, approvedWasteUnits: 0,
        pendingWastes: 0, provisionalCustomers: 0, pendingTransfers: 0,
        activeRoutes: 1, completedRoutes: 0, pendingOfflineOperations: 0,
        pendingReturns: 0, pendingAuthorizations: 0, openIncidents: 0, alerts: []
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    const SessionModule = await import('../features/auth/SessionContext');
    vi.spyOn(SessionModule, 'useOptionalSession').mockReturnValue({
      user: { id: 'u-seller', username: 'cvendedor', displayName: 'Carlos Vendedor', deviceId: 'dev-1', roles: ['VENDEDOR'], mustChangePassword: false },
      busy: false,
      initializing: false,
      login: vi.fn(),
      enroll: vi.fn(),
      refresh: vi.fn(),
      changePassword: vi.fn(),
      logout: vi.fn(),
    });

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <DashboardPage />
        </QueryClientProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText(/¡hola, carlos vendedor!/i)).toBeInTheDocument();
    expect(screen.getByText(/vendedor en ruta/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ver cargas/i })).toBeInTheDocument();
    expect(screen.getByText('Efectivo en mano (A entregar)')).toBeInTheDocument();
    expect(screen.getAllByText('Q400.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('30').length).toBeGreaterThan(0);
    expect(screen.getByText('Restaurante El Mar')).toBeInTheDocument();
  });

  it('permite filtrar por Ayer y Personalizado consultando /dashboard/summary con las fechas correspondientes', async () => {
    const SessionModule = await import('../features/auth/SessionContext');
    vi.spyOn(SessionModule, 'useOptionalSession').mockReturnValue({
      user: { id: 'u-admin', username: 'admin', displayName: 'Administrador', deviceId: 'dev-1', roles: ['ADMINISTRADOR'], mustChangePassword: false },
      busy: false,
      initializing: false,
      login: vi.fn(),
      enroll: vi.fn(),
      refresh: vi.fn(),
      changePassword: vi.fn(),
      logout: vi.fn(),
    });

    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;

    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/inventory/locations')) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/dashboard/summary')) {
        const hasYesterday = url.includes(`from=${yStr}`) || url.includes(`to=2030-01-01`);
        return Promise.resolve(new Response(JSON.stringify({
          generatedAt: `${yStr}T23:00:00Z`, timezone: 'America/Guatemala', currencyCode: 'GTQ',
          fromDate: yStr, toDate: yStr,
          operational: {
            generatedAt: `${yStr}T23:00:00Z`, timezone: 'America/Guatemala', currencyCode: 'GTQ',
            salesToday: 50, expectedCash: 50, deliveredCash: 50, transfers: 0, credit: 0,
            monetaryDifferences: 0, inventoryDifferences: 0, approvedWasteUnits: 0,
            pendingWastes: 0, provisionalCustomers: 0, pendingTransfers: 0,
            activeRoutes: 1, completedRoutes: 1, pendingOfflineOperations: 0,
            pendingReturns: 0, pendingAuthorizations: 0, openIncidents: 0, alerts: []
          },
          salesCount: hasYesterday ? 1 : 0,
          salesTotal: hasYesterday ? 1017 : 50,
          avgTicket: hasYesterday ? 1017 : 50,
          totalUnits: hasYesterday ? 56 : 5,
          creditPlaced: 0,
          activeRoutes: 1,
          completedRoutes: 1,
          cashRecoveryPct: 100,
          centralWarehouseValue: 0, streetStockValue: 0, companyTotalValue: 0,
          topSellers: hasYesterday ? [{ sellerName: 'Amilcar Israel Martinez Ageataz', cashTotal: 1017, creditTotal: 0, total: 1017 }] : [],
          productMix: [], creditSeriesWeek: [], creditSeriesMonth: [],
          routeSummaries: hasYesterday ? [{
            loadId: 'load-amilcar-yesterday', loadNumber: 'CARGA-000010', routeId: 'r-retalhuleu',
            routeCode: 'RUT-01', routeName: 'Ruta Retalhuleu', plannedDate: yStr, loadStatus: 'STARTED',
            sellerName: 'Amilcar Israel Martinez Ageataz', totalLoaded: 70, totalSold: 56, remainingOnTruck: 14,
            unitLabel: 'GARRAFON', salesTotal: 1017, deliveredCash: 0, monetaryDifference: 967,
            settlementStatus: 'WITH_DIFFERENCE', physicalDifferenceTotal: 14
          }] : [],
          problematicSettlements: [],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <DashboardPage />
        </QueryClientProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Q50.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ayer/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /personalizado/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /ayer/i }));

    expect(await screen.findByText(/ruta retalhuleu/i)).toBeInTheDocument();
    expect(screen.getAllByText(/amilcar/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Q1,017.00').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: /personalizado/i }));
    const startDateInput = screen.getByLabelText(/desde:/i) as HTMLInputElement;
    const endDateInput = screen.getByLabelText(/hasta:/i) as HTMLInputElement;
    expect(startDateInput).toBeInTheDocument();
    expect(endDateInput).toBeInTheDocument();

    fireEvent.change(startDateInput, { target: { value: yStr } });
    expect(await screen.findByText(/ruta retalhuleu/i)).toBeInTheDocument();

    fireEvent.change(startDateInput, { target: { value: '2020-01-01' } });
    expect(await screen.findByText(/no se encontraron rutas/i)).toBeInTheDocument();
    expect(screen.queryByText(/ruta retalhuleu/i)).not.toBeInTheDocument();

    fireEvent.change(endDateInput, { target: { value: '2030-01-01' } });
    expect(await screen.findByText(/ruta retalhuleu/i)).toBeInTheDocument();
  });
});
