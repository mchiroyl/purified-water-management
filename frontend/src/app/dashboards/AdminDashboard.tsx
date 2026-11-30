import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  CreditCard,
  ShieldCheck,
  ShieldAlert,
  Truck,
  Warehouse,
  RefreshCw,
  CheckCircle2,
  DollarSign,
  ArrowRight,
  PlusCircle,
  Droplets,
  Calendar,
  Search,
} from 'lucide-react';
import { PageHeader } from '../PageHeader';
import { DebtorChart, LoanedGarrafonsChart } from './GerentialCharts';
import type { ChartSale, RouteBalance, ChartCredit } from './GerentialCharts';
import type { DashboardStreamStatus } from '../../features/dashboard/useDashboardStream';
import { formatWholeUnits } from '../../utils/formatUnits';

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
type RouteLoad = {
  id: string; loadNumber: string; routeId: string; routeCode: string; routeName: string;
  sourceLocationId: string; sourceLocationName: string; targetLocationId: string; targetLocationName: string;
  plannedDate: string; loadType: 'INITIAL' | 'REPLENISHMENT'; status: string;
  sellerReceivedByUsername?: string; sellerReceivedAt?: string;
  startedByUsername?: string; startedAt?: string;
  createdByUsername: string; createdAt?: string; items: RouteLoadItem[];
};

type Balance = { productId: string; productCode: string; productName: string; baseUnitCode: string; quantityBaseUnits: number };
type Location = {
  id: string; code: string; name: string; locationType: string; routeId?: string; routeCode?: string; routeName?: string;
  active: boolean; balances: Balance[];
};

type SaleItem = { id: string; productName: string; presentationQuantity: number; quantityBaseUnits: number; unitPrice: number; lineTotal: number };
type Payment = { id: string; method: string; amount: number; status: string };
type Sale = {
  id: string; documentNumber: string; routeId?: string; routeCode: string; routeName: string;
  sellerName: string; customerName: string; status?: string; total: number; createdAt: string;
  items: SaleItem[]; payments?: Payment[];
};

type ProductPresentation = { id: string; code: string; name: string; active: boolean };
type Product = { id: string; code: string; name: string; presentations?: ProductPresentation[] };
type PriceTier = { id: string; presentationId: string; minimumBaseUnits: number; unitPrice: number };
type PriceVersion = { id: string; status: string; tiers: PriceTier[] };
type PriceList = { id: string; status: string; versions: PriceVersion[] };

export type SettlementItem = {
  id: string;
  productName: string;
  loadedUnits?: number;
  soldUnits?: number;
  physicalDifference?: number;
};

export type Settlement = {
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
  items?: SettlementItem[];
};

function money(value: number, currency = 'GTQ'): string {
  return `${currency === 'GTQ' ? 'Q' : `${currency} `}${Number(value || 0).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export type DashboardSummary = {
  generatedAt: string;
  timezone: string;
  currencyCode: string;
  fromDate: string;
  toDate: string;
  operational: Dashboard;
  salesCount: number;
  salesTotal: number;
  avgTicket: number;
  totalUnits: number;
  creditPlaced: number;
  activeRoutes: number;
  completedRoutes: number;
  cashRecoveryPct: number;
  centralWarehouseValue: number;
  streetStockValue: number;
  companyTotalValue: number;
  topSellers: { sellerName: string; cashTotal: number; creditTotal: number; total: number }[];
  productMix: { productName: string; units: number; percentage: number }[];
  creditSeriesWeek: ChartCredit[];
  creditSeriesMonth: ChartCredit[];
  routeSummaries: {
    loadId: string;
    loadNumber: string;
    routeId: string;
    routeCode: string;
    routeName: string;
    plannedDate: string;
    loadStatus: string;
    sellerName: string;
    totalLoaded: number;
    totalSold: number;
    remainingOnTruck: number;
    unitLabel: string;
    salesTotal: number;
    deliveredCash: number;
    monetaryDifference: number;
    settlementStatus?: string | null;
    physicalDifferenceTotal: number;
  }[];
  problematicSettlements: {
    id: string;
    routeLoadId: string;
    loadNumber: string;
    routeCode: string;
    routeName: string;
    sellerName: string;
    status: string;
    monetaryDifference: number;
    physicalDifferenceTotal: number;
  }[];
};

type PeriodFilter = 'Día' | 'Ayer' | 'Semana' | 'Mes' | 'Personalizado';

interface AdminDashboardProps {
  data: Dashboard;
  summary?: DashboardSummary;
  loads?: RouteLoad[];
  locations: Location[];
  sales?: Sale[];
  products?: Product[];
  priceLists?: PriceList[];
  settlements?: Settlement[];
  periodFilter?: PeriodFilter;
  onPeriodChange?: (p: PeriodFilter) => void;
  customStartDate?: string;
  onCustomStartChange?: (val: string) => void;
  customEndDate?: string;
  onCustomEndChange?: (val: string) => void;
  streamStatus?: DashboardStreamStatus;
  isRefreshing: boolean;
  onRefresh: () => void;
}

export function AdminDashboard({
  data,
  summary,
  loads = [],
  locations,
  sales = [],
  products = [],
  priceLists = [],
  settlements = [],
  periodFilter: controlledPeriod,
  onPeriodChange,
  customStartDate: controlledCustomStart,
  onCustomStartChange,
  customEndDate: controlledCustomEnd,
  onCustomEndChange,
  streamStatus,
  isRefreshing,
  onRefresh,
}: AdminDashboardProps) {
  // Función para obtener fecha local en formato YYYY-MM-DD
  const toLocalDateStr = (d: Date): string => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const now = new Date();
  const todayStr = toLocalDateStr(now);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayStr = toLocalDateStr(yesterday);

  const [internalPeriod, setInternalPeriod] = useState<PeriodFilter>('Día');
  const [internalCustomStart, setInternalCustomStart] = useState<string>(yesterdayStr);
  const [internalCustomEnd, setInternalCustomEnd] = useState<string>('');
  const [sellerSearch, setSellerSearch] = useState<string>('');

  const periodFilter = controlledPeriod ?? internalPeriod;
  const setPeriodFilter = onPeriodChange ?? setInternalPeriod;
  const customStartDate = controlledCustomStart ?? internalCustomStart;
  const setCustomStartDate = onCustomStartChange ?? setInternalCustomStart;
  const customEndDate = controlledCustomEnd ?? internalCustomEnd;
  const setCustomEndDate = onCustomEndChange ?? setInternalCustomEnd;

  const customRangeLabel = useMemo(() => {
    if (customEndDate && customEndDate !== customStartDate) {
      return `del ${customStartDate} al ${customEndDate}`;
    }
    return `el ${customStartDate}`;
  }, [customStartDate, customEndDate]);

  // 1. Catálogo de precios para valorización de inventarios
  const getProductPrice = (productId: string): number => {
    const prod = products.find(p => p.id === productId);
    if (!prod || !prod.presentations || prod.presentations.length === 0) return 0;
    const presId = prod.presentations[0].id;
    for (const pl of priceLists) {
      if (pl.status === 'ACTIVE') {
        const v = pl.versions?.find(ver => ver.status === 'ACTIVE');
        if (v) {
          const t = v.tiers?.find(tier => tier.presentationId === presId);
          if (t) return Number(t.unitPrice || 0);
        }
      }
    }
    return 0;
  };

  // 2. Inventario valorizado: Bodega vs Calle
  const centralWarehouse = locations.find(l => l.locationType === 'WAREHOUSE');
  const routeLocations = locations.filter(l => l.locationType === 'ROUTE');

  const streetStockMap = new Map<string, { productName: string; baseUnitCode: string; totalQty: number }>();
  for (const loc of routeLocations) {
    for (const b of loc.balances || []) {
      const existing = streetStockMap.get(b.productId);
      if (existing) {
        existing.totalQty += Number(b.quantityBaseUnits || 0);
      } else {
        streetStockMap.set(b.productId, {
          productName: b.productName,
          baseUnitCode: b.baseUnitCode,
          totalQty: Number(b.quantityBaseUnits || 0),
        });
      }
    }
  }

  const centralBalances = centralWarehouse?.balances ?? [];
  const centralWarehouseValue = summary
    ? Number(summary.centralWarehouseValue || 0)
    : centralBalances.reduce((acc, b) => acc + (Number(b.quantityBaseUnits || 0) * getProductPrice(b.productId)), 0);
  const streetStockValue = summary
    ? Number(summary.streetStockValue || 0)
    : Array.from(streetStockMap.entries()).reduce((acc, [productId, item]) => {
        return acc + (Number(item.totalQty || 0) * getProductPrice(productId));
      }, 0);
  const companyTotalValue = summary ? Number(summary.companyTotalValue || 0) : (centralWarehouseValue + streetStockValue);

  // 3. Ventas filtradas dinámicamente por período (Día, Ayer, Semana, Mes, Personalizado)
  const periodFilteredSales = useMemo(() => {
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const startOfWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    startOfWeek.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    thirtyDaysAgo.setHours(0, 0, 0, 0);

    return sales.filter(s => {
      if (!s.createdAt) return false;
      const d = new Date(s.createdAt);
      if (isNaN(d.getTime())) return false;
      const sDateLocal = toLocalDateStr(d);
      const sDateRaw = s.createdAt.slice(0, 10);

      if (periodFilter === 'Día') {
        return d >= startOfToday || sDateLocal === todayStr || sDateRaw === todayStr;
      }
      if (periodFilter === 'Ayer') {
        return sDateLocal === yesterdayStr || sDateRaw === yesterdayStr;
      }
      if (periodFilter === 'Personalizado') {
        const targetDate = sDateLocal || sDateRaw;
        if (customEndDate && customEndDate !== customStartDate) {
          return targetDate >= customStartDate && targetDate <= customEndDate;
        }
        return sDateLocal === customStartDate || sDateRaw === customStartDate;
      }
      if (periodFilter === 'Semana') {
        return d >= startOfWeek;
      }
      if (periodFilter === 'Mes') {
        return d >= startOfMonth || d >= thirtyDaysAgo;
      }
      return true;
    });
  }, [sales, periodFilter, customStartDate, customEndDate, todayStr, yesterdayStr]);

  const periodSalesCount = summary ? Number(summary.salesCount || 0) : periodFilteredSales.length;

  const periodSalesTotal = useMemo(() => {
    if (summary) return Number(summary.salesTotal || 0);
    const sum = periodFilteredSales.reduce((acc, s) => acc + Number(s.total || 0), 0);
    if (periodFilter === 'Día' && sum === 0 && data.salesToday > 0) {
      return data.salesToday;
    }
    return sum;
  }, [summary, periodFilteredSales, periodFilter, data.salesToday]);

  const displaySalesCount = summary
    ? periodSalesCount
    : (periodFilter === 'Día' && periodSalesCount === 0 && data.salesToday > 0 ? 1 : periodSalesCount);

  const avgTicket = summary
    ? Number(summary.avgTicket || 0)
    : (displaySalesCount > 0 ? (periodSalesTotal / displaySalesCount) : 0);

  // Unidades comercializadas en el período
  const periodUnits = useMemo(() => {
    if (summary) return Number(summary.totalUnits || 0);
    const list = periodFilteredSales.length > 0 ? periodFilteredSales : (periodFilter === 'Día' ? sales.slice(0, 1) : []);
    return list.reduce((acc, s) => {
      return acc + (s.items?.reduce((iAcc, item) => iAcc + Number(item.quantityBaseUnits || item.presentationQuantity || 0), 0) ?? 0);
    }, 0);
  }, [summary, periodFilteredSales, periodFilter, sales]);

  // Crédito colocado en el período
  const periodCredit = useMemo(() => {
    if (summary) return Number(summary.creditPlaced || 0);
    return periodFilteredSales.reduce((acc, s) => {
      const cr = s.payments?.filter(p => p.method === 'CREDIT').reduce((pAcc, p) => pAcc + Number(p.amount || 0), 0) ?? 0;
      return acc + cr;
    }, 0);
  }, [summary, periodFilteredSales]);

  // 4. Auditoría de Liquidaciones y Descuadres
  const safeSettlements = Array.isArray(settlements) ? settlements : [];
  const problematicSettlements = useMemo(() => {
    return safeSettlements.filter(s => {
      const monDiff = Number(s.monetaryDifference || 0);
      const physDiff = Number(s.physicalDifferenceTotal || 0);
      return Math.abs(monDiff) > 0.01 || Math.abs(physDiff) > 0.01;
    });
  }, [safeSettlements]);

  // Rutas / Cargas filtradas dinámicamente según el período y búsqueda
  const periodFilteredLoads = useMemo(() => {
    const startOfWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    startOfWeek.setHours(0, 0, 0, 0);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    thirtyDaysAgo.setHours(0, 0, 0, 0);

    let result = loads.filter(l => {
      const planned = l.plannedDate?.slice(0, 10);
      const isActive = l.status === 'STARTED' || l.status === 'RECEIVED' || l.status === 'PREPARED' || l.status === 'WAREHOUSE_CONFIRMED';

      if (periodFilter === 'Día') {
        return planned === todayStr || isActive;
      }
      if (periodFilter === 'Ayer') {
        return planned === yesterdayStr;
      }
      if (periodFilter === 'Personalizado') {
        if (!planned) return false;
        if (customEndDate && customEndDate !== customStartDate) {
          return planned >= customStartDate && planned <= customEndDate;
        }
        return planned === customStartDate;
      }
      if (periodFilter === 'Semana') {
        if (!planned) return isActive;
        const pd = new Date(planned);
        return (!isNaN(pd.getTime()) && pd >= startOfWeek) || isActive;
      }
      if (periodFilter === 'Mes') {
        if (!planned) return isActive;
        const pd = new Date(planned);
        return (!isNaN(pd.getTime()) && pd >= thirtyDaysAgo) || isActive;
      }
      return true;
    });

    if (sellerSearch.trim()) {
      const q = sellerSearch.toLowerCase().trim();
      result = result.filter(l => {
        const seller = (l.sellerReceivedByUsername || l.createdByUsername || '').toLowerCase();
        const route = (l.routeName || l.routeCode || '').toLowerCase();
        const num = String(l.loadNumber).toLowerCase();
        return seller.includes(q) || route.includes(q) || num.includes(q);
      });
    }

    return result;
  }, [loads, periodFilter, customStartDate, customEndDate, sellerSearch, todayStr, yesterdayStr]);

  // Métricas de rutas para el período seleccionado
  const periodActiveRoutes = useMemo(() => {
    if (summary) return Number(summary.activeRoutes || 0);
    if (periodFilter === 'Día' && periodFilteredLoads.length === 0) {
      return data.activeRoutes;
    }
    return periodFilteredLoads.filter(l => l.status !== 'SETTLED' && l.status !== 'CLOSED').length;
  }, [summary, periodFilter, periodFilteredLoads, data.activeRoutes]);

  const periodCompletedRoutes = useMemo(() => {
    if (summary) return Number(summary.completedRoutes || 0);
    if (periodFilter === 'Día' && periodFilteredLoads.length === 0) {
      return data.completedRoutes;
    }
    return periodFilteredLoads.filter(l => l.status === 'SETTLED' || l.status === 'CLOSED').length;
  }, [summary, periodFilter, periodFilteredLoads, data.completedRoutes]);

  const totalPeriodRoutes = periodActiveRoutes + periodCompletedRoutes;

  // 5. Métricas de efectividad de recaudación
  const cashRecPct = data.expectedCash > 0 ? Math.min(100, Math.round((data.deliveredCash / data.expectedCash) * 100)) : 100;

  const periodCashRecPct = useMemo(() => {
    if (summary) return Number(summary.cashRecoveryPct ?? 100);
    if (periodFilter === 'Día' && periodFilteredLoads.length === 0) {
      return cashRecPct;
    }
    let totalExp = 0;
    let totalDel = 0;
    periodFilteredLoads.forEach(load => {
      const loadNumClean = String(load.loadNumber).replace(/\D/g, '');
      const s = safeSettlements.find(sett => sett.routeLoadId === load.id || sett.loadNumber === load.loadNumber || (loadNumClean && String(sett.loadNumber).replace(/\D/g, '') === loadNumClean));
      if (s) {
        totalExp += Number(s.expectedCash || s.salesCash || s.salesTotal || 0);
        totalDel += Number(s.deliveredCash || 0);
      }
    });
    if (totalExp > 0) {
      return Math.min(100, Math.round((totalDel / totalExp) * 100));
    }
    return periodCompletedRoutes > 0 ? 100 : cashRecPct;
  }, [summary, periodFilter, periodFilteredLoads, safeSettlements, cashRecPct, periodCompletedRoutes]);

  // Top vendedores calculados a partir de las ventas reales del período (o preagregados en PostgreSQL)
  const sellerSalesList = useMemo(() => {
    if (summary) {
      return (summary.topSellers ?? []).map(s => ({
        seller: s.sellerName,
        total: Number(s.total || 0),
        cash: Number(s.cashTotal || 0),
        credit: Number(s.creditTotal || 0),
      }));
    }
    const map = new Map<string, { totalCash: number; totalCredit: number }>();
    const targetSales = periodFilteredSales.length > 0 ? periodFilteredSales : (periodFilter === 'Día' && sales.length > 0 ? sales.slice(0, 1) : sales);

    targetSales.forEach(s => {
      const seller = s.sellerName || 'Vendedor';
      const prev = map.get(seller) || { totalCash: 0, totalCredit: 0 };
      const creditPart = s.payments?.filter(p => p.method === 'CREDIT').reduce((a, b) => a + Number(b.amount || 0), 0) ?? 0;
      const cashPart = Math.max(0, Number(s.total || 0) - creditPart);

      map.set(seller, {
        totalCash: prev.totalCash + cashPart,
        totalCredit: prev.totalCredit + creditPart,
      });
    });

    const entries = Array.from(map.entries()).map(([seller, d]) => ({
      seller,
      total: d.totalCash + d.totalCredit,
      cash: d.totalCash,
      credit: d.totalCredit,
    })).sort((a, b) => b.total - a.total);

    return entries;
  }, [summary, periodFilteredSales, periodFilter, sales]);

  const maxSellerTotal = Math.max(...sellerSalesList.map(s => s.total), 1);

  // Mezcla de productos calculada dinámicamente (o preagregada en PostgreSQL)
  const productMix = useMemo(() => {
    const colors = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4'];
    if (summary) {
      if (summary.productMix && summary.productMix.length > 0) {
        return summary.productMix.map((m, i) => ({
          name: m.productName,
          qty: Number(m.units || 0),
          pct: Number(m.percentage || 0),
          color: colors[i % colors.length],
        }));
      }
      const balMap = new Map<string, number>();
      centralBalances.forEach(b => {
        balMap.set(b.productName, (balMap.get(b.productName) || 0) + Number(b.quantityBaseUnits || 0));
      });
      const balTotal = Array.from(balMap.values()).reduce((a, b) => a + b, 0);
      if (balTotal === 0) {
        return [{ name: 'Garrafón 20L', qty: 0, pct: 100, color: '#2563eb' }];
      }
      return Array.from(balMap.entries()).map(([name, qty], i) => ({
        name,
        qty,
        pct: Math.round((qty / balTotal) * 100),
        color: colors[i % colors.length],
      })).sort((a, b) => b.pct - a.pct);
    }

    const map = new Map<string, number>();
    const targetSales = periodFilteredSales.length > 0 ? periodFilteredSales : (periodFilter === 'Día' && sales.length > 0 ? sales.slice(0, 1) : sales);

    targetSales.forEach(s => {
      s.items?.forEach(it => {
        const name = it.productName || 'Producto';
        const qty = Number(it.quantityBaseUnits || it.presentationQuantity || 0);
        map.set(name, (map.get(name) || 0) + qty);
      });
    });

    const totalQty = Array.from(map.values()).reduce((a, b) => a + b, 0);

    if (totalQty === 0) {
      const balMap = new Map<string, number>();
      centralBalances.forEach(b => {
        balMap.set(b.productName, (balMap.get(b.productName) || 0) + Number(b.quantityBaseUnits || 0));
      });
      const balTotal = Array.from(balMap.values()).reduce((a, b) => a + b, 0);
      if (balTotal === 0) {
        return [
          { name: 'Garrafón 20L', qty: 0, pct: 100, color: '#2563eb' }
        ];
      }
      return Array.from(balMap.entries()).map(([name, qty], i) => ({
        name,
        qty,
        pct: Math.round((qty / balTotal) * 100),
        color: colors[i % colors.length],
      })).sort((a, b) => b.pct - a.pct);
    }

    return Array.from(map.entries()).map(([name, qty], i) => ({
      name,
      qty,
      pct: Math.round((qty / totalQty) * 100),
      color: colors[i % colors.length],
    })).sort((a, b) => b.pct - a.pct);
  }, [summary, periodFilteredSales, periodFilter, sales, centralBalances]);

  const filteredSummaryRoutes = useMemo(() => {
    if (!summary) return null;
    const rows = summary.routeSummaries ?? [];
    if (!sellerSearch.trim()) return rows;
    const q = sellerSearch.toLowerCase().trim();
    return rows.filter(r =>
      (r.sellerName || '').toLowerCase().includes(q) ||
      (r.routeName || r.routeCode || '').toLowerCase().includes(q) ||
      String(r.loadNumber).toLowerCase().includes(q)
    );
  }, [summary, sellerSearch]);

  return (
    <div style={{ maxWidth: '1280px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      
      {/* ─── BARRA SUPERIOR: ENCABEZADO Y CONTROLES AQUAFRESH ─── */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '1rem',
        padding: '0.25rem 0',
      }}>
        <div>
          <PageHeader 
            eyebrow="Centro de control gerencial"
            title="Panel operativo" 
            description={`Control Contable, Tesorería, Cartera y Rentabilidad de Operaciones · ${data?.timezone ?? 'America/Guatemala'}`} 
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          {/* Selector de período */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <div style={{
              display: 'inline-flex',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '0.5rem',
              padding: '2px',
              boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
            }}>
              {(['Día', 'Ayer', 'Semana', 'Mes', 'Personalizado'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriodFilter(p)}
                  style={{
                    padding: '0.35rem 0.75rem',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    border: 'none',
                    borderRadius: '0.375rem',
                    cursor: 'pointer',
                    background: periodFilter === p ? '#2563eb' : 'transparent',
                    color: periodFilter === p ? '#ffffff' : '#64748b',
                    transition: 'all 0.15s ease',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.3rem',
                  }}
                >
                  {p === 'Personalizado' && <Calendar size={13} />}
                  {p}
                </button>
              ))}
            </div>

            {/* Selector de fecha para opción Personalizado (Desde y Hasta) */}
            {periodFilter === 'Personalizado' && (
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.55rem',
                background: '#ffffff',
                border: '1px solid #3b82f6',
                borderRadius: '0.5rem',
                padding: '0.25rem 0.65rem',
                boxShadow: '0 0 0 2px rgba(59, 130, 246, 0.1)',
                flexWrap: 'wrap',
              }}>
                <Calendar size={14} color="#2563eb" />
                
                {/* Campo Desde */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                  <label htmlFor="custom-dashboard-date-start" style={{ fontSize: '0.74rem', fontWeight: 600, color: '#475569' }}>
                    Desde:
                  </label>
                  <input
                    id="custom-dashboard-date-start"
                    type="date"
                    value={customStartDate}
                    max={todayStr}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: '0.35rem',
                      padding: '0.15rem 0.35rem',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      color: '#0f172a',
                      outline: 'none',
                      background: '#f8fafc',
                      cursor: 'pointer',
                    }}
                  />
                </div>

                {/* Campo Hasta */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                  <label htmlFor="custom-dashboard-date-end" style={{ fontSize: '0.74rem', fontWeight: 600, color: '#475569' }}>
                    Hasta:
                  </label>
                  <input
                    id="custom-dashboard-date-end"
                    type="date"
                    value={customEndDate}
                    min={customStartDate}
                    max={todayStr}
                    placeholder="Opcional"
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: '0.35rem',
                      padding: '0.15rem 0.35rem',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      color: '#0f172a',
                      outline: 'none',
                      background: '#f8fafc',
                      cursor: 'pointer',
                    }}
                  />
                </div>

                {customEndDate && customEndDate !== customStartDate && (
                  <button
                    type="button"
                    onClick={() => setCustomEndDate('')}
                    title="Buscar solo fecha Desde"
                    style={{
                      border: 'none',
                      background: '#f1f5f9',
                      borderRadius: '0.25rem',
                      cursor: 'pointer',
                      fontSize: '0.7rem',
                      color: '#475569',
                      padding: '0.15rem 0.4rem',
                      fontWeight: 600,
                    }}
                  >
                    ✕ Solo Desde
                  </button>
                )}
              </div>
            )}

            <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
              {periodFilter === 'Día' && `(Hoy: ${todayStr})`}
              {periodFilter === 'Ayer' && `(Ayer: ${yesterdayStr})`}
              {periodFilter === 'Personalizado' && (customEndDate && customEndDate !== customStartDate ? `(Rango: ${customStartDate} al ${customEndDate})` : `(Fecha: ${customStartDate})`)}
            </span>
          </div>

          {/* Indicador SSE en tiempo real */}
          {streamStatus && streamStatus !== 'idle' && (
            <span
              title="Actualización en tiempo real mediante Server-Sent Events"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                fontSize: '0.72rem',
                fontWeight: 600,
                padding: '0.3rem 0.6rem',
                borderRadius: '9999px',
                background: streamStatus === 'connected' ? '#ecfdf5' : '#f1f5f9',
                color: streamStatus === 'connected' ? '#047857' : '#64748b',
                border: `1px solid ${streamStatus === 'connected' ? '#a7f3d0' : '#e2e8f0'}`,
              }}
            >
              <span
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  background: streamStatus === 'connected' ? '#10b981' : '#94a3b8',
                }}
              />
              {streamStatus === 'connected' ? 'En vivo' : streamStatus === 'paused' ? 'En pausa' : 'Reconectando'}
            </span>
          )}

          {/* Botón Sincronizar */}
          <button 
            type="button"
            className="secondary" 
            onClick={onRefresh}
            disabled={isRefreshing}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              fontSize: '0.82rem',
              fontWeight: 600,
              padding: '0.45rem 0.9rem',
              borderRadius: '0.5rem',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              color: '#334155',
            }}
          >
            <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} strokeWidth={2.2} />
            {isRefreshing ? 'Actualizando…' : 'Sincronizar'}
          </button>

          {/* Botón Nuevo Cuadre */}
          <Link
            to="/settlements"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              fontSize: '0.82rem',
              fontWeight: 700,
              padding: '0.5rem 1rem',
              borderRadius: '0.5rem',
              background: '#059669',
              color: '#ffffff',
              textDecoration: 'none',
              boxShadow: '0 2px 4px rgba(5, 150, 105, 0.25)',
              transition: 'background 0.15s ease',
            }}
          >
            <PlusCircle size={15} strokeWidth={2.4} />
            Nuevo Cuadre
          </Link>
        </div>
      </div>

      {/* ─── FILA 1: 4 TARJETAS DE MÉTRICAS PRINCIPALES (KPIS) ─── */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
        gap: '1rem',
      }}>
        {/* KPI 1: VENTAS TOTALES */}
        <div style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          position: 'relative',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div style={{
              width: '42px',
              height: '42px',
              borderRadius: '50%',
              background: '#eff6ff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#2563eb',
            }}>
              <DollarSign size={20} strokeWidth={2.5} />
            </div>
            <span style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              color: '#059669',
              background: '#ecfdf5',
              padding: '0.2rem 0.55rem',
              borderRadius: '9999px',
            }}>
              {displaySalesCount} {displaySalesCount === 1 ? 'venta registrada' : 'ventas registradas'}
            </span>
          </div>

          <div style={{ marginTop: '0.9rem' }}>
            <span style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Ventas Totales
            </span>
            <div style={{
              fontSize: '1.65rem',
              fontWeight: 800,
              color: '#0f172a',
              letterSpacing: '-0.02em',
              fontFeatureSettings: '"tnum"',
              margin: '0.2rem 0 0.1rem',
            }}>
              {money(periodSalesTotal, data.currencyCode)}
            </div>
            <span style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
              Promedio: {money(avgTicket)}
            </span>
          </div>
        </div>

        {/* KPI 2: UNIDADES (GARRAFÓN) */}
        <div style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          position: 'relative',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div style={{
              width: '42px',
              height: '42px',
              borderRadius: '50%',
              background: '#ecfeff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#0891b2',
            }}>
              <Droplets size={20} strokeWidth={2.5} />
            </div>
            <span style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              color: '#0891b2',
              background: '#ecfeff',
              padding: '0.2rem 0.55rem',
              borderRadius: '9999px',
            }}>
              {periodActiveRoutes} {periodActiveRoutes === 1 ? 'ruta en operación' : 'rutas en operación'}
            </span>
          </div>

          <div style={{ marginTop: '0.9rem' }}>
            <span style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Unidades (Garrafón)
            </span>
            <div style={{
              fontSize: '1.65rem',
              fontWeight: 800,
              color: '#0f172a',
              letterSpacing: '-0.02em',
              fontFeatureSettings: '"tnum"',
              margin: '0.2rem 0 0.1rem',
            }}>
              {formatWholeUnits(periodUnits)}
            </div>
            <span style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
              {periodFilter === 'Día' 
                ? 'Unidades comercializadas hoy' 
                : periodFilter === 'Ayer' 
                ? 'Unidades comercializadas ayer' 
                : periodFilter === 'Personalizado' 
                ? `Unidades comercializadas ${customRangeLabel}` 
                : periodFilter === 'Semana' 
                ? 'Unidades comercializadas en la semana' 
                : 'Unidades comercializadas en el mes'}
            </span>
          </div>
        </div>

        {/* KPI 3: CRÉDITOS PENDIENTES */}
        <div style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          position: 'relative',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div style={{
              width: '42px',
              height: '42px',
              borderRadius: '50%',
              background: (periodCredit > 0 || data.credit > 0) ? '#fffbeb' : '#ecfdf5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: (periodCredit > 0 || data.credit > 0) ? '#d97706' : '#059669',
            }}>
              <CreditCard size={20} strokeWidth={2.5} />
            </div>
            <span style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              color: (periodCredit > 0 || data.credit > 0) ? '#b45309' : '#047857',
              background: (periodCredit > 0 || data.credit > 0) ? '#fef3c7' : '#ecfdf5',
              padding: '0.2rem 0.55rem',
              borderRadius: '9999px',
            }}>
              {periodCredit > 0 ? `Colocado (${periodFilter.toLowerCase()})` : (data.credit > 0 ? 'Saldo en cartera' : 'Al día')}
            </span>
          </div>

          <div style={{ marginTop: '0.9rem' }}>
            <span style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Créditos {periodCredit > 0 ? 'Colocados' : 'Pendientes'}
            </span>
            <div style={{
              fontSize: '1.65rem',
              fontWeight: 800,
              color: '#0f172a',
              letterSpacing: '-0.02em',
              fontFeatureSettings: '"tnum"',
              margin: '0.2rem 0 0.1rem',
            }}>
              {money(periodCredit > 0 ? periodCredit : (periodFilter === 'Día' ? data.credit : 0), data.currencyCode)}
            </div>
            <span style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
              {periodFilter === 'Día' 
                ? 'Crédito colocado en la jornada' 
                : periodFilter === 'Ayer' 
                ? 'Crédito colocado ayer' 
                : periodFilter === 'Personalizado' 
                ? `Crédito colocado ${customRangeLabel}` 
                : periodFilter === 'Semana' 
                ? 'Crédito colocado en la semana' 
                : 'Crédito colocado en el mes'}
            </span>
          </div>
        </div>

        {/* KPI 4: RENDIMIENTO RUTAS */}
        <div style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          position: 'relative',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div style={{
              width: '42px',
              height: '42px',
              borderRadius: '50%',
              background: '#f5f3ff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#8b5cf6',
            }}>
              <Truck size={20} strokeWidth={2.5} />
            </div>
            <span style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              color: '#7c3aed',
              background: '#ede9fe',
              padding: '0.2rem 0.55rem',
              borderRadius: '9999px',
            }}>
              {periodCompletedRoutes} de {totalPeriodRoutes} finalizadas
            </span>
          </div>

          <div style={{ marginTop: '0.9rem' }}>
            <span style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Rutas en Operación
            </span>
            <div style={{
              fontSize: '1.65rem',
              fontWeight: 800,
              color: '#0f172a',
              letterSpacing: '-0.02em',
              fontFeatureSettings: '"tnum"',
              margin: '0.2rem 0 0.1rem',
            }}>
              {periodActiveRoutes}
            </div>
            <span style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
              {periodCompletedRoutes} finalizadas · {periodCashRecPct}% recaudado
            </span>
          </div>
        </div>
      </div>

      {/* ─── FILA 2: GRID 65% / 35% (TOP VENDEDORES + MEZCLA DE PRODUCTOS) ─── */}
      <div className="dashboard-split-grid">
        {/* Izquierda (65% en pantallas grandes): Top Vendedores */}
        <section style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1.25rem' }}>
            <div>
              <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>
                Top Vendedores
              </h2>
              <p style={{ fontSize: '0.76rem', color: '#64748b', margin: '2px 0 0' }}>
                Ranking de ventas por vendedor en el período: {periodFilter.toLowerCase()}
              </p>
            </div>

            {/* Leyenda de colores */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', fontSize: '0.75rem', color: '#64748b' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#2563eb' }} />
                Ventas Efectivo
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#93c5fd' }} />
                Créditos
              </span>
            </div>
          </div>

          {/* Lista de barras horizontales */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {sellerSalesList.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2rem 1rem', color: '#64748b', fontSize: '0.85rem' }}>
                No se registran ventas para el período seleccionado ({periodFilter.toLowerCase()}).
              </div>
            ) : (
              sellerSalesList.map((item, idx) => {
              const widthPct = Math.min(100, Math.max(12, Math.round((item.total / maxSellerTotal) * 100)));
              return (
                <div key={item.seller || idx} style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', fontWeight: 600 }}>
                    <span style={{ color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <span style={{
                        width: '20px',
                        height: '20px',
                        borderRadius: '50%',
                        background: idx === 0 ? '#eff6ff' : '#f1f5f9',
                        color: idx === 0 ? '#2563eb' : '#64748b',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '0.7rem',
                        fontWeight: 700,
                      }}>
                        {idx + 1}
                      </span>
                      {item.seller}
                    </span>
                    <strong style={{ color: '#0f172a', fontFeatureSettings: '"tnum"' }}>
                      Q. {item.total.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </strong>
                  </div>

                  <div style={{
                    width: '100%',
                    height: '10px',
                    background: '#f1f5f9',
                    borderRadius: '9999px',
                    overflow: 'hidden',
                    display: 'flex',
                  }}>
                    <div style={{
                      width: `${widthPct}%`,
                      height: '100%',
                      background: 'linear-gradient(90deg, #2563eb 0%, #3b82f6 100%)',
                      borderRadius: '9999px',
                      transition: 'width 0.4s ease',
                    }} />
                  </div>
                </div>
              );
            }))}
          </div>
        </section>

        {/* Derecha (35%): Mezcla de Productos (Donut Chart) */}
        <section style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}>
          <div>
            <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>
              Mezcla de Productos
            </h2>
            <p style={{ fontSize: '0.76rem', color: '#64748b', margin: '2px 0 0' }}>
              Distribución por volumen de ventas ({periodFilter.toLowerCase()})
            </p>

            {/* Donut Chart SVG Dinámico */}
            {(() => {
              const topMix = productMix[0];
              const circumference = 408;
              let accumulatedPct = 0;

              return (
                <div style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '1.5rem 0 1rem',
                  position: 'relative',
                }}>
                  <svg width="170" height="170" viewBox="0 0 170 170" style={{ transform: 'rotate(-90deg)' }}>
                    {/* Background Track */}
                    <circle
                      cx="85"
                      cy="85"
                      r="65"
                      fill="transparent"
                      stroke="#f1f5f9"
                      strokeWidth="18"
                    />
                    {productMix.map((p) => {
                      const dashLength = (p.pct / 100) * circumference;
                      const offset = -((accumulatedPct / 100) * circumference);
                      accumulatedPct += p.pct;
                      return (
                        <circle
                          key={p.name}
                          cx="85"
                          cy="85"
                          r="65"
                          fill="transparent"
                          stroke={p.color}
                          strokeWidth="18"
                          strokeDasharray={`${dashLength} ${circumference}`}
                          strokeDashoffset={offset}
                          strokeLinecap="round"
                        />
                      );
                    })}
                  </svg>

                  {/* Centro de la dona */}
                  <div style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    textAlign: 'center',
                    maxWidth: '100px',
                  }}>
                    <span style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a', display: 'block', lineHeight: 1 }}>
                      {topMix ? `${topMix.pct}%` : '0%'}
                    </span>
                    <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 600, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {topMix ? topMix.name : 'Sin ventas'}
                    </span>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Desglose de productos */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.78rem' }}>
            {productMix.slice(0, 4).map((p) => (
              <div key={p.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', color: '#334155' }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: p.color }} />
                  {p.name}
                </span>
                <strong style={{ color: '#0f172a' }}>{p.pct}%</strong>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* ─── FILA 3: GRID 65% / 35% (CUADRE DIARIO Y LIQUIDACIÓN + BODEGA CENTRAL) ─── */}
      <div className="dashboard-split-grid">
        {/* Izquierda (65%): Cuadre Diario y Liquidación */}
        <section style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
        }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem',
            marginBottom: '1rem',
          }}>
            <div>
              <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>
                Cuadre Diario y Liquidación
              </h2>
              <p style={{ fontSize: '0.76rem', color: '#64748b', margin: '2px 0 0' }}>
                Monitoreo de ingresos de ruta y liquidación de vehículos · {periodFilter === 'Personalizado' ? `Fechas: ${customRangeLabel}` : periodFilter}
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              {/* Buscador rápido por vendedor o ruta */}
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                <Search size={13} style={{ position: 'absolute', left: '0.55rem', color: '#94a3b8' }} />
                <input
                  type="text"
                  placeholder="Buscar vendedor o ruta..."
                  value={sellerSearch}
                  onChange={(e) => setSellerSearch(e.target.value)}
                  style={{
                    padding: '0.35rem 1.6rem 0.35rem 1.7rem',
                    fontSize: '0.78rem',
                    border: '1px solid #cbd5e1',
                    borderRadius: '0.375rem',
                    outline: 'none',
                    minWidth: '210px',
                    background: '#ffffff',
                  }}
                />
                {sellerSearch && (
                  <button
                    type="button"
                    onClick={() => setSellerSearch('')}
                    style={{
                      position: 'absolute',
                      right: '0.4rem',
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      color: '#94a3b8',
                      fontSize: '0.75rem',
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>

              <Link
                to="/settlements"
                style={{
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: '#2563eb',
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.25rem',
                }}
              >
                Ver Historial de Cuadres <ArrowRight size={13} />
              </Link>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#64748b', fontWeight: 700 }}>
                  <th style={{ padding: '0.7rem 0.85rem' }}>Vendedor / Vehículo</th>
                  <th style={{ padding: '0.7rem 0.85rem' }}>Ruta Asignada</th>
                  <th style={{ padding: '0.7rem 0.85rem', textAlign: 'right' }}>Venta Sistema</th>
                  <th style={{ padding: '0.7rem 0.85rem', textAlign: 'right' }}>Efectivo Entregado</th>
                  <th style={{ padding: '0.7rem 0.85rem', textAlign: 'right' }}>Diferencia</th>
                  <th style={{ padding: '0.7rem 0.85rem', textAlign: 'center' }}>Estado</th>
                  <th style={{ padding: '0.7rem 0.85rem', textAlign: 'center' }}>Acción</th>
                </tr>
              </thead>
              <tbody>
                {filteredSummaryRoutes !== null ? (
                  filteredSummaryRoutes.length > 0 ? (
                    filteredSummaryRoutes.map((row, i) => {
                      const isSettled = row.loadStatus === 'SETTLED' || row.loadStatus === 'CLOSED' || row.settlementStatus === 'CLOSED';
                      const isWithDiff = row.settlementStatus === 'WITH_DIFFERENCE' || (row.settlementStatus && Math.abs(row.monetaryDifference) > 0.01);
                      return (
                        <tr key={row.loadId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '0.75rem 0.85rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                              <div style={{
                                width: '32px', height: '32px', borderRadius: '50%', background: '#eff6ff',
                                color: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                fontWeight: 700, fontSize: '0.78rem',
                              }}>
                                {(row.sellerName || 'V').slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <strong style={{ color: '#0f172a', display: 'block' }}>{row.sellerName}</strong>
                                <span style={{ color: '#64748b', fontSize: '0.72rem' }}>
                                  Camión #0{i + 1} · Carga #{row.loadNumber} {row.plannedDate ? `· ${row.plannedDate.slice(0, 10)}` : ''}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: '0.75rem 0.85rem' }}>
                            <span style={{ fontWeight: 600, color: '#1e293b' }}>{row.routeName || row.routeCode}</span>
                            <div style={{ fontSize: '0.74rem', color: '#334155', marginTop: '2px' }}>
                              Cargado: <strong>{formatWholeUnits(row.totalLoaded)} {row.unitLabel}</strong> · Vendido: <strong style={{ color: '#0284c7' }}>{formatWholeUnits(row.totalSold)} {row.unitLabel}</strong>
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '1px' }}>
                              En camión: <strong style={{ color: '#047857' }}>{formatWholeUnits(row.remainingOnTruck)} {row.unitLabel}</strong>
                            </div>
                          </td>
                          <td style={{ padding: '0.75rem 0.85rem', textAlign: 'right', fontFeatureSettings: '"tnum"', fontWeight: 700, color: '#0f172a' }}>
                            {money(row.salesTotal)}
                          </td>
                          <td style={{ padding: '0.75rem 0.85rem', textAlign: 'right', fontFeatureSettings: '"tnum"', fontWeight: 700, color: '#047857' }}>
                            {money(row.deliveredCash)}
                          </td>
                          <td style={{
                            padding: '0.75rem 0.85rem', textAlign: 'right', fontFeatureSettings: '"tnum"', fontWeight: 700,
                            color: Math.abs(row.monetaryDifference) > 0.01 ? '#b91c1c' : '#059669'
                          }}>
                            {money(row.monetaryDifference)}
                          </td>
                          <td style={{ padding: '0.75rem 0.85rem', textAlign: 'center' }}>
                            {isSettled ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.2rem 0.55rem', borderRadius: '9999px', fontSize: '0.72rem', fontWeight: 700, background: '#ecfdf5', color: '#059669' }}>
                                <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#10b981' }} />
                                CERRADA
                              </span>
                            ) : isWithDiff ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.2rem 0.55rem', borderRadius: '9999px', fontSize: '0.72rem', fontWeight: 700, background: '#fffbeb', color: '#d97706' }}>
                                <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#f59e0b' }} />
                                DIFERENCIA
                              </span>
                            ) : row.loadStatus === 'STARTED' ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.2rem 0.55rem', borderRadius: '9999px', fontSize: '0.72rem', fontWeight: 700, background: '#eff6ff', color: '#2563eb' }}>
                                <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#3b82f6' }} />
                                EN RUTA
                              </span>
                            ) : row.loadStatus === 'RECEIVED' ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.2rem 0.55rem', borderRadius: '9999px', fontSize: '0.72rem', fontWeight: 700, background: '#f5f3ff', color: '#7c3aed' }}>
                                <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#8b5cf6' }} />
                                RECIBIDA
                              </span>
                            ) : (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.2rem 0.55rem', borderRadius: '9999px', fontSize: '0.72rem', fontWeight: 700, background: '#f1f5f9', color: '#475569' }}>
                                <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#94a3b8' }} />
                                {row.loadStatus}
                              </span>
                            )}
                          </td>
                          <td style={{ padding: '0.75rem 0.85rem', textAlign: 'center' }}>
                            <Link to="/settlements" style={{ fontSize: '0.75rem', fontWeight: 700, color: '#2563eb', textDecoration: 'none', padding: '0.25rem 0.55rem', borderRadius: '0.375rem', background: '#eff6ff', display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                              Cuadre →
                            </Link>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '2rem 1rem', color: '#64748b' }}>
                        No se encontraron rutas para la fecha o filtro seleccionado ({periodFilter === 'Personalizado' ? customRangeLabel : periodFilter}).
                      </td>
                    </tr>
                  )
                ) : periodFilteredLoads.length > 0 ? (
                  periodFilteredLoads.map((load, i) => {
                    const loadNumClean = String(load.loadNumber).replace(/\D/g, '');
                    const settlement = safeSettlements.find(s => 
                      s.routeLoadId === load.id || 
                      s.loadNumber === load.loadNumber || 
                      (loadNumClean && String(s.loadNumber).replace(/\D/g, '') === loadNumClean)
                    );

                    // Ventas asociadas a la ruta y fecha de la carga
                    const loadDateStr = load.plannedDate?.slice(0, 10);
                    const routeSales = sales.filter(s => {
                      const matchRoute = s.routeId === load.routeId || s.routeCode === load.routeCode;
                      if (!matchRoute) return false;
                      if (!loadDateStr) return true;
                      const sDate = s.createdAt ? toLocalDateStr(new Date(s.createdAt)) : '';
                      const sDateRaw = s.createdAt?.slice(0, 10);
                      return sDate === loadDateStr || sDateRaw === loadDateStr;
                    });

                    // Desglose de unidades
                    let totalLoaded = 0;
                    let totalSold = 0;
                    let remainingOnTruck = 0;
                    let unitLabel = 'u';

                    if (settlement && settlement.items && settlement.items.length > 0) {
                      totalLoaded = settlement.items.reduce((acc, it) => acc + Number(it.loadedUnits || 0), 0);
                      totalSold = settlement.items.reduce((acc, it) => acc + Number(it.soldUnits || 0), 0);
                      remainingOnTruck = settlement.items.reduce((acc, it) => acc + Number(it.physicalDifference != null ? it.physicalDifference : (Number(it.loadedUnits || 0) - Number(it.soldUnits || 0))), 0);
                      unitLabel = settlement.items.length === 1 ? 'Garrafón' : 'unid';
                    } else {
                      const itemsBreakdown = load.items.map(it => {
                        const loaded = Number(it.quantityBaseUnits || 0);
                        const soldForProduct = routeSales.reduce((acc, s) => {
                          const matching = s.items?.filter(si => si.productName?.toLowerCase().trim() === it.productName?.toLowerCase().trim()) ?? [];
                          return acc + matching.reduce((mAcc, mi) => mAcc + Number(mi.quantityBaseUnits || 0), 0);
                        }, 0);
                        const sold = Math.min(loaded, soldForProduct);
                        const remaining = Math.max(0, loaded - sold);
                        return { id: it.id, loaded, sold, remaining, label: it.baseUnitCode || 'GARRAFON' };
                      });
                      totalLoaded = itemsBreakdown.reduce((acc, it) => acc + it.loaded, 0);
                      totalSold = itemsBreakdown.reduce((acc, it) => acc + it.sold, 0);
                      remainingOnTruck = Math.max(0, totalLoaded - totalSold);
                      unitLabel = itemsBreakdown[0]?.label ?? 'GARRAFON';
                    }

                    const seller = settlement?.sellerName || load.sellerReceivedByUsername || load.createdByUsername || 'amartinez';

                    // Valores monetarios
                    const totalSalesQ = settlement?.salesTotal ?? routeSales.reduce((acc, s) => acc + Number(s.total || 0), 0);
                    const totalDeliveredQ = settlement?.deliveredCash ?? 0;
                    const monetaryDiff = settlement?.monetaryDifference ?? (totalSalesQ - totalDeliveredQ);

                    // Estado
                    const isSettled = load.status === 'SETTLED' || load.status === 'CLOSED' || settlement?.status === 'CLOSED';
                    const isWithDiff = settlement?.status === 'WITH_DIFFERENCE' || (settlement && Math.abs(monetaryDiff) > 0.01);

                    return (
                      <tr key={load.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '0.75rem 0.85rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                            <div style={{
                              width: '32px',
                              height: '32px',
                              borderRadius: '50%',
                              background: '#eff6ff',
                              color: '#2563eb',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontWeight: 700,
                              fontSize: '0.78rem',
                            }}>
                              {seller.slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <strong style={{ color: '#0f172a', display: 'block' }}>{seller}</strong>
                              <span style={{ color: '#64748b', fontSize: '0.72rem' }}>
                                Camión #0{i + 1} · Carga #{load.loadNumber} {load.plannedDate ? `· ${load.plannedDate.slice(0, 10)}` : ''}
                              </span>
                            </div>
                          </div>
                        </td>

                        <td style={{ padding: '0.75rem 0.85rem' }}>
                          <span style={{ fontWeight: 600, color: '#1e293b' }}>{load.routeName || load.routeCode}</span>
                          <div style={{ fontSize: '0.74rem', color: '#334155', marginTop: '2px' }}>
                            Cargado: <strong>{formatWholeUnits(totalLoaded)} {unitLabel}</strong> · Vendido: <strong style={{ color: '#0284c7' }}>{formatWholeUnits(totalSold)} {unitLabel}</strong>
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '1px' }}>
                            En camión: <strong style={{ color: '#047857' }}>{formatWholeUnits(remainingOnTruck)} {unitLabel}</strong>
                          </div>
                        </td>

                        <td style={{ padding: '0.75rem 0.85rem', textAlign: 'right', fontFeatureSettings: '"tnum"', fontWeight: 700, color: '#0f172a' }}>
                          {money(totalSalesQ)}
                        </td>

                        <td style={{ padding: '0.75rem 0.85rem', textAlign: 'right', fontFeatureSettings: '"tnum"', fontWeight: 700, color: '#047857' }}>
                          {money(totalDeliveredQ)}
                        </td>

                        <td style={{ 
                          padding: '0.75rem 0.85rem', 
                          textAlign: 'right', 
                          fontFeatureSettings: '"tnum"', 
                          fontWeight: 700, 
                          color: Math.abs(monetaryDiff) > 0.01 ? '#b91c1c' : '#059669' 
                        }}>
                          {money(monetaryDiff)}
                        </td>

                        <td style={{ padding: '0.75rem 0.85rem', textAlign: 'center' }}>
                          {isSettled ? (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              padding: '0.2rem 0.55rem',
                              borderRadius: '9999px',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              background: '#ecfdf5',
                              color: '#059669',
                            }}>
                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#10b981' }} />
                              CERRADA
                            </span>
                          ) : isWithDiff ? (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              padding: '0.2rem 0.55rem',
                              borderRadius: '9999px',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              background: '#fffbeb',
                              color: '#d97706',
                            }}>
                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#f59e0b' }} />
                              DIFERENCIA
                            </span>
                          ) : load.status === 'STARTED' ? (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              padding: '0.2rem 0.55rem',
                              borderRadius: '9999px',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              background: '#eff6ff',
                              color: '#2563eb',
                            }}>
                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#3b82f6' }} />
                              EN RUTA
                            </span>
                          ) : load.status === 'RECEIVED' ? (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              padding: '0.2rem 0.55rem',
                              borderRadius: '9999px',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              background: '#f5f3ff',
                              color: '#7c3aed',
                            }}>
                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#8b5cf6' }} />
                              RECIBIDA
                            </span>
                          ) : (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              padding: '0.2rem 0.55rem',
                              borderRadius: '9999px',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              background: '#f1f5f9',
                              color: '#475569',
                            }}>
                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#94a3b8' }} />
                              {load.status}
                            </span>
                          )}
                        </td>

                        <td style={{ padding: '0.75rem 0.85rem', textAlign: 'center' }}>
                          <Link
                            to="/settlements"
                            style={{
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              color: '#2563eb',
                              textDecoration: 'none',
                              padding: '0.25rem 0.55rem',
                              borderRadius: '0.375rem',
                              background: '#eff6ff',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.2rem',
                            }}
                          >
                            Cuadre →
                          </Link>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '2rem 1rem', color: '#64748b' }}>
                      No se encontraron rutas para la fecha o filtro seleccionado ({periodFilter === 'Personalizado' ? customRangeLabel : periodFilter}).
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Derecha (35%): Bodega Central (Nivel de Stock) */}
        <section style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div>
                <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>
                  Bodega Central
                </h2>
                <p style={{ fontSize: '0.76rem', color: '#64748b', margin: '2px 0 0' }}>
                  Nivel de stock en almacén central
                </p>
              </div>

              <Link to="/inventory" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#2563eb', textDecoration: 'none' }}>
                Detalles →
              </Link>
            </div>

            {/* Existencias reales en almacén central */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', margin: '0.85rem 0' }}>
              {centralBalances.length > 0 ? (
                centralBalances.map(b => (
                  <div
                    key={b.productId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.55rem 0.75rem',
                      background: '#f8fafc',
                      borderRadius: '0.5rem',
                      border: '1px solid #f1f5f9',
                    }}
                  >
                    <div>
                      <span style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: '#0f172a' }}>
                        {b.productName}
                      </span>
                      <span style={{ fontSize: '0.7rem', color: '#64748b' }}>
                        {b.productCode}
                      </span>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <strong style={{ display: 'block', fontSize: '0.9rem', fontWeight: 700, color: '#0f172a' }}>
                        {formatWholeUnits(b.quantityBaseUnits)}
                      </strong>
                      <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#64748b' }}>
                        {b.baseUnitCode}
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                <p style={{ fontSize: '0.8rem', color: '#64748b', textAlign: 'center', padding: '1rem 0', margin: 0 }}>
                  Sin existencias registradas en almacén
                </p>
              )}

              {/* Existencias en consignación rodante / calle */}
              {Array.from(streetStockMap.entries()).length > 0 && (
                <div style={{ marginTop: '0.65rem', paddingTop: '0.75rem', borderTop: '1px solid #f1f5f9' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                    <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                      En Camiones (Rutas)
                    </span>
                    <span style={{ fontSize: '0.68rem', color: '#047857', background: '#ecfdf5', padding: '0.1rem 0.45rem', borderRadius: '0.25rem', fontWeight: 600 }}>
                      En Tránsito
                    </span>
                  </div>
                  {Array.from(streetStockMap.entries()).map(([pid, it]) => (
                    <div key={pid} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginTop: '0.25rem' }}>
                      <span style={{ color: '#475569' }}>{it.productName}:</span>
                      <strong style={{ color: '#047857' }}>{formatWholeUnits(it.totalQty)} {it.baseUnitCode}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Resumen de Valoración Real en Almacén */}
          <div style={{
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: '0.55rem',
            padding: '0.85rem 1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            marginTop: '0.5rem',
          }}>
            <div style={{
              width: '36px',
              height: '36px',
              borderRadius: '0.45rem',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#059669',
            }}>
              <Warehouse size={18} strokeWidth={2.2} />
            </div>
            <div>
              <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>
                Valoración en Almacén
              </span>
              <strong style={{ display: 'block', fontSize: '0.92rem', color: '#0f172a' }}>
                {money(centralWarehouseValue, data.currencyCode)}
              </strong>
              <small style={{ color: '#64748b', fontSize: '0.72rem' }}>
                {centralBalances.length} productos con existencia
              </small>
            </div>
          </div>
        </section>
      </div>

      {/* ─── FILA 4: DASHBOARD GERENCIAL DE GRÁFICAS ADICIONALES ─── */}
      {(() => {
        const routeBalances: RouteBalance[] = routeLocations.map(loc => ({
          routeId: loc.id,
          routeCode: loc.routeCode ?? loc.code,
          routeName: loc.routeName ?? loc.name,
          sellerName: summary
            ? summary.routeSummaries?.find(r => r.routeId === loc.routeId || r.routeCode === loc.routeCode)?.sellerName
            : periodFilteredLoads.find(l => l.routeId === loc.routeId || l.routeCode === loc.routeCode)?.sellerReceivedByUsername,
          products: (loc.balances ?? []).map(b => ({
            productName: b.productName,
            qty: Number(b.quantityBaseUnits || 0),
          })).filter(p => p.qty > 0),
        })).filter(r => r.products.length > 0);

        const targetSalesForCharts = periodFilteredSales.length > 0 ? periodFilteredSales : sales;
        const chartSales: ChartSale[] = targetSalesForCharts.map(s => ({
          id: s.id,
          routeCode: s.routeCode,
          routeName: s.routeName,
          sellerName: s.sellerName,
          total: s.total,
          createdAt: s.createdAt,
        }));

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
              gap: '1rem',
            }}>
              <DebtorChart
                sales={chartSales}
                creditTotal={data.credit}
                precomputedWeek={summary?.creditSeriesWeek}
                precomputedMonth={summary?.creditSeriesMonth}
              />
              <LoanedGarrafonsChart routes={routeBalances} />
            </div>
          </div>
        );
      })()}

      {/* ─── FILA 5: AUDITORÍA DE LIQUIDACIONES Y PENDIENTES DE CIERRE ─── */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
        gap: '1rem',
      }}>
        {/* Resumen de Pendientes Operativos */}
        <section style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
        }}>
          <h2 style={{ margin: '0 0 0.85rem', fontSize: '0.95rem', fontWeight: 700, color: '#0f172a' }}>
            Pendientes de Cierre Contable y Operativo
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
            <span style={{ padding: '0.35rem 0.75rem', borderRadius: '0.4rem', fontSize: '0.78rem', background: '#eff6ff', color: '#1d4ed8', fontWeight: 600 }}>
              {data.pendingOfflineOperations} operaciones offline
            </span>
            <span style={{ padding: '0.35rem 0.75rem', borderRadius: '0.4rem', fontSize: '0.78rem', background: '#f1f5f9', color: '#334155' }}>
              {data.pendingTransfers} transferencias por verificar
            </span>
            <span style={{ padding: '0.35rem 0.75rem', borderRadius: '0.4rem', fontSize: '0.78rem', background: '#f1f5f9', color: '#334155' }}>
              {data.pendingWastes} mermas reportadas
            </span>
            <span style={{ padding: '0.35rem 0.75rem', borderRadius: '0.4rem', fontSize: '0.78rem', background: '#f1f5f9', color: '#334155' }}>
              {data.pendingReturns} devoluciones
            </span>
            <span style={{ padding: '0.35rem 0.75rem', borderRadius: '0.4rem', fontSize: '0.78rem', background: '#f1f5f9', color: '#334155' }}>
              {data.pendingAuthorizations} autorizaciones
            </span>
          </div>

          <div style={{ marginTop: '1.25rem' }}>
            <h3 style={{ fontSize: '0.82rem', margin: '0 0 0.45rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
              Alertas del Sistema
            </h3>
            {data.alerts.length === 0 ? (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.65rem 0.85rem',
                borderRadius: '0.45rem',
                background: '#ecfdf5',
                color: '#047857',
                fontSize: '0.82rem',
                fontWeight: 600,
              }}>
                <CheckCircle2 size={16} strokeWidth={2.2} />
                <span>Todas las operaciones cuadran sin novedades pendientes de cierre.</span>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                {data.alerts.map(alert => (
                  <article key={alert.code} style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '0.6rem 0.85rem',
                    borderRadius: '0.45rem',
                    background: alert.severity === 'CRITICAL' ? '#fef2f2' : '#fffbeb',
                    border: `1px solid ${alert.severity === 'CRITICAL' ? '#fecaca' : '#fde68a'}`,
                    color: alert.severity === 'CRITICAL' ? '#b91c1c' : '#b45309',
                    fontSize: '0.82rem',
                  }}>
                    <strong>{alert.title}</strong>
                    <span style={{ fontWeight: 800, fontFeatureSettings: '"tnum"' }}>{alert.count}</span>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Control de Transparencia y Descuadres de Caja */}
        <section style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '0.75rem',
          padding: '1.25rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {data.monetaryDifferences !== 0 ? (
                <ShieldAlert size={18} color="#b91c1c" strokeWidth={2.5} />
              ) : (
                <ShieldCheck size={18} color="#059669" strokeWidth={2.5} />
              )}
              <h2 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>
                Control Ético y Auditoría de Caja
              </h2>
            </div>
            <Link to="/settlements" style={{ fontSize: '0.78rem', color: '#2563eb', fontWeight: 600, textDecoration: 'none' }}>
              Auditar →
            </Link>
          </div>

          {data.monetaryDifferences !== 0 ? (
            <div style={{
              background: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: '0.55rem',
              padding: '0.85rem',
              color: '#b91c1c',
              fontSize: '0.82rem',
            }}>
              <strong>Diferencia Neta Detectada:</strong> {money(data.monetaryDifferences, data.currencyCode)}
              <p style={{ margin: '4px 0 0', fontSize: '0.75rem', color: '#991b1b' }}>
                Existen discrepancias entre el efectivo facturado y lo rendido en caja.
              </p>
            </div>
          ) : (
            <div style={{
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              borderRadius: '0.55rem',
              padding: '0.85rem',
              color: '#065f46',
              fontSize: '0.82rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
            }}>
              <CheckCircle2 size={16} color="#059669" strokeWidth={2.5} />
              <span>Cero descuadres monetarios: Todas las liquidaciones están cuadradas al 100%.</span>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginTop: '1rem' }}>
            <div style={{ background: '#f8fafc', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid #e2e8f0' }}>
              <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>
                Mermas Físicas
              </span>
              <strong style={{ display: 'block', fontSize: '1.1rem', color: '#0f172a', margin: '2px 0' }}>
                {Number(data.approvedWasteUnits).toFixed(1)} u
              </strong>
            </div>
            <div style={{ background: '#f8fafc', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid #e2e8f0' }}>
              <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>
                Diferencias Camión
              </span>
              <strong style={{ display: 'block', fontSize: '1.1rem', color: data.inventoryDifferences !== 0 ? '#b91c1c' : '#047857', margin: '2px 0' }}>
                {Number(data.inventoryDifferences).toFixed(1)} u
              </strong>
            </div>
          </div>
        </section>
      </div>

    </div>
  );
}
