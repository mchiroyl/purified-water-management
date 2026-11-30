import { useMemo, useState, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../services/apiClient';
import { useOptionalSession } from '../features/auth/SessionContext';
import { PageHeader } from './PageHeader';
import { AdminDashboard, type DashboardSummary } from './dashboards/AdminDashboard';
import { SellerDashboard } from './dashboards/SellerDashboard';
import { WarehouseDashboard } from './dashboards/WarehouseDashboard';
import { useDashboardStream } from '../features/dashboard/useDashboardStream';

type DashboardAlert = { code: string; severity: string; title: string; count: number };
type Dashboard = {
  generatedAt: string; timezone: string; currencyCode: string;
  salesToday: number; expectedCash: number; deliveredCash: number; transfers: number; credit: number;
  monetaryDifferences: number; inventoryDifferences: number; approvedWasteUnits: number;
  pendingWastes: number; provisionalCustomers: number; pendingTransfers: number;
  activeRoutes: number; completedRoutes: number; pendingOfflineOperations: number;
  pendingReturns: number; pendingAuthorizations: number; openIncidents: number; alerts: DashboardAlert[];
};

type RouteLoadItem = { id: string; productId: string; productCode: string; productName: string; baseUnitCode: string; quantityBaseUnits: number };
type Correction = { id: string; productId: string; productCode: string; productName: string; quantityDelta: number; reason: string };
type RouteLoad = {
  id: string; loadNumber: string; routeId: string; routeCode: string; routeName: string;
  sourceLocationId: string; sourceLocationName: string; targetLocationId: string; targetLocationName: string;
  plannedDate: string; loadType: 'INITIAL' | 'REPLENISHMENT'; status: string;
  sellerReceivedByUsername?: string; createdByUsername: string; items: RouteLoadItem[];
  corrections?: Correction[];
};

type Balance = { productId: string; productCode: string; productName: string; baseUnitCode: string; quantityBaseUnits: number };
type Location = {
  id: string; code: string; name: string; locationType: string; routeId?: string; routeCode?: string; routeName?: string;
  active: boolean; balances: Balance[];
};

type SaleItem = { id: string; productId?: string; productCode?: string; productName: string; presentationName?: string; presentationQuantity: number; quantityBaseUnits: number; unitPrice: number; lineTotal: number };
type Payment = { id: string; method: string; amount: number; status: string };
type Sale = {
  id: string; documentNumber: string; routeId?: string; routeCode: string; routeName: string;
  sellerName: string; customerName: string; status?: string; total: number; createdAt: string;
  items: SaleItem[]; payments?: Payment[]; createdByUsername?: string; routeLoadId?: string;
};

type SettlementItem = { id: string; productName: string; loadedUnits: number; soldUnits: number; physicalDifference: number };
type Settlement = {
  id: string;
  routeLoadId: string;
  loadNumber: number | string;
  routeId?: string;
  routeCode: string;
  routeName: string;
  sellerName?: string;
  status: string;
  salesTotal?: number;
  salesCash?: number;
  expectedCash?: number;
  deliveredCash?: number;
  monetaryDifference?: number;
  physicalDifferenceTotal?: number;
  items: SettlementItem[];
};

export type DashboardPeriodFilter = 'Día' | 'Ayer' | 'Semana' | 'Mes' | 'Personalizado';

function toLocalDateStr(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function DashboardPage() {
  const client = useQueryClient();
  const session = useOptionalSession();
  const user = session?.user;

  const isAdminOrSupervisor = !user || user.roles.some(r => r === 'ADMINISTRADOR' || r === 'SUPERVISOR');
  const isSeller = Boolean(user && user.roles.includes('VENDEDOR') && !isAdminOrSupervisor);
  const isWarehouse = Boolean(user && user.roles.includes('BODEGA') && !isAdminOrSupervisor && !isSeller);

  const isTest = typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test';
  const focusRefetch = !isTest;

  const { todayStr, yesterdayStr, weekStartStr, monthRangeStartStr } = useMemo(() => {
    const now = new Date();
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    const week = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const monthStart = startOfMonth < thirtyDaysAgo ? startOfMonth : thirtyDaysAgo;
    return {
      todayStr: toLocalDateStr(now),
      yesterdayStr: toLocalDateStr(yest),
      weekStartStr: toLocalDateStr(week),
      monthRangeStartStr: toLocalDateStr(monthStart),
    };
  }, []);

  const [periodFilter, setPeriodFilter] = useState<DashboardPeriodFilter>('Día');
  const [customStartDate, setCustomStartDate] = useState<string>(yesterdayStr);
  const [customEndDate, setCustomEndDate] = useState<string>('');

  const { fromDate, toDate } = useMemo(() => {
    if (periodFilter === 'Ayer') return { fromDate: yesterdayStr, toDate: yesterdayStr };
    if (periodFilter === 'Semana') return { fromDate: weekStartStr, toDate: todayStr };
    if (periodFilter === 'Mes') return { fromDate: monthRangeStartStr, toDate: todayStr };
    if (periodFilter === 'Personalizado') {
      const start = customStartDate || yesterdayStr;
      const end = customEndDate && customEndDate >= start ? customEndDate : start;
      return { fromDate: start, toDate: end };
    }
    return { fromDate: todayStr, toDate: todayStr };
  }, [periodFilter, customStartDate, customEndDate, todayStr, yesterdayStr, weekStartStr, monthRangeStartStr]);

  const dashboardSummary = useQuery({
    queryKey: ['dashboard', 'summary', fromDate, toDate],
    queryFn: () => apiRequest<DashboardSummary>(`/dashboard/summary?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`),
    enabled: isAdminOrSupervisor,
    placeholderData: (previousData) => previousData,
    refetchOnWindowFocus: focusRefetch,
  });

  const dashboard = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiRequest<Dashboard>('/dashboard'),
    enabled: !isAdminOrSupervisor,
    refetchOnWindowFocus: focusRefetch,
  });

  const loads = useQuery({
    queryKey: ['route-loads', isWarehouse ? 'active' : todayStr],
    queryFn: () => apiRequest<RouteLoad[]>(
      isWarehouse ? '/loads?activeOnly=true' : `/loads?from=${encodeURIComponent(todayStr)}&to=${encodeURIComponent(todayStr)}`
    ),
    enabled: isSeller || isWarehouse,
    refetchOnWindowFocus: focusRefetch,
  });

  const locations = useQuery({
    queryKey: ['inventory', 'locations'],
    queryFn: () => apiRequest<Location[]>('/inventory/locations'),
    refetchOnWindowFocus: focusRefetch,
  });

  const sales = useQuery({
    queryKey: ['sales', todayStr],
    queryFn: () => apiRequest<Sale[]>(`/sales?from=${encodeURIComponent(todayStr)}&to=${encodeURIComponent(todayStr)}`),
    enabled: isSeller,
    refetchOnWindowFocus: focusRefetch,
  });

  const settlements = useQuery({
    queryKey: ['settlements', todayStr],
    queryFn: () => apiRequest<Settlement[]>(`/settlements?from=${encodeURIComponent(todayStr)}&to=${encodeURIComponent(todayStr)}`),
    enabled: isSeller,
    refetchOnWindowFocus: focusRefetch,
  });

  const invalidateByScopes = useCallback((scopes: string[]) => {
    const scopeSet = new Set(scopes);
    if (scopeSet.size === 0 || scopeSet.has('dashboard')) {
      void client.invalidateQueries({ queryKey: ['dashboard'] });
    }
    if (scopeSet.has('inventory')) {
      void client.invalidateQueries({ queryKey: ['inventory', 'locations'] });
    }
    if (scopeSet.has('loads')) {
      void client.invalidateQueries({ queryKey: ['route-loads'] });
    }
    if (scopeSet.has('sales')) {
      void client.invalidateQueries({ queryKey: ['sales'] });
    }
    if (scopeSet.has('settlements')) {
      void client.invalidateQueries({ queryKey: ['settlements'] });
    }
  }, [client]);

  const { status: streamStatus } = useDashboardStream({
    enabled: !isTest && !isSeller && Boolean(user),
    onEvent: (evt) => {
      invalidateByScopes(evt.scopes);
    },
    onReconnect: () => {
      invalidateByScopes(['dashboard', 'inventory', 'loads']);
    },
  });

  const handleRefresh = () => {
    if (isAdminOrSupervisor) {
      void client.invalidateQueries({ queryKey: ['dashboard'] });
      void client.invalidateQueries({ queryKey: ['inventory', 'locations'] });
      return;
    }
    void client.invalidateQueries({ queryKey: ['dashboard'] });
    void client.invalidateQueries({ queryKey: ['route-loads'] });
    void client.invalidateQueries({ queryKey: ['inventory', 'locations'] });
    if (isSeller) {
      void client.invalidateQueries({ queryKey: ['sales'] });
      void client.invalidateQueries({ queryKey: ['settlements'] });
    }
  };

  const data = isAdminOrSupervisor ? dashboardSummary.data?.operational : dashboard.data;
  const activeError = isAdminOrSupervisor ? dashboardSummary.error : dashboard.error;
  const isInitialLoading = isAdminOrSupervisor ? (dashboardSummary.isLoading || !data) : (dashboard.isLoading || !data);
  const isRefreshing = isAdminOrSupervisor
    ? (dashboardSummary.isFetching || locations.isFetching)
    : (dashboard.isFetching || loads.isFetching || sales.isFetching || locations.isFetching || settlements.isFetching);

  return (
    <main>
      {activeError && !data && (
        <div className="alert error" style={{ marginBottom: '1.5rem' }}>
          <strong>Error al cargar panel operativo:</strong> {activeError.message}
        </div>
      )}

      {isInitialLoading || !data ? (
        <div>
          <div className="section-heading" style={{ marginBottom: '1rem', flexWrap: 'wrap' }}>
            <PageHeader
              eyebrow="Centro de control"
              title="Panel operativo"
              description="Cargando indicadores de la jornada…"
            />
          </div>
          <div className="panel" style={{ padding: '2.5rem', textAlign: 'center' }}>
            <p className="muted" style={{ fontSize: '1.05rem', margin: 0 }}>Cargando panel operativo...</p>
          </div>
        </div>
      ) : isSeller && user ? (
        <SellerDashboard
          user={user}
          dashboard={data}
          loads={loads.data ?? []}
          locations={locations.data ?? []}
          sales={sales.data ?? []}
          settlements={settlements.data ?? []}
          isRefreshing={isRefreshing}
          onRefresh={handleRefresh}
        />
      ) : isWarehouse && user ? (
        <WarehouseDashboard
          user={user}
          dashboard={data}
          loads={loads.data ?? []}
          locations={locations.data ?? []}
          isRefreshing={isRefreshing}
          onRefresh={handleRefresh}
        />
      ) : (
        <AdminDashboard
          data={data}
          summary={dashboardSummary.data}
          locations={locations.data ?? []}
          periodFilter={periodFilter}
          onPeriodChange={setPeriodFilter}
          customStartDate={customStartDate}
          onCustomStartChange={setCustomStartDate}
          customEndDate={customEndDate}
          onCustomEndChange={setCustomEndDate}
          streamStatus={streamStatus}
          isRefreshing={isRefreshing}
          onRefresh={handleRefresh}
        />
      )}
    </main>
  );
}
