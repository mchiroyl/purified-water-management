import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, useMemo } from 'react';
import { PageHeader } from '../../app/PageHeader';
import { useSync } from '../../offline/SyncContext';
import { apiRequest } from '../../services/apiClient';
import { daysAgoLocalDate } from '../../utils/dateInput';
import { formatWholeUnits } from '../../utils/formatUnits';

type RouteLoad = { id: string; loadNumber: string; routeCode: string; routeName: string; status: string };
type SettlementItem = { id: string; productName: string; loadedUnits: number; soldUnits: number;
  returnedGoodUnits: number; customerReturnUnits: number; approvedWasteUnits: number; physicalDifference: number };
type SalePriceBreakdown = {
  productId: string;
  productCode: string;
  productName: string;
  presentationName: string;
  unitPrice: number;
  quantitySold: number;
  totalAmount: number;
};
type Settlement = { id: string; routeLoadId: string; loadNumber: number; routeCode: string; routeName: string;
  sellerName: string; loadStatus: string; status: string; salesTotal: number;
  salesCash?: number; creditCollectionsCash?: number; expectedCash: number;
  deliveredCash: number; verifiedTransfers: number; appliedCredit: number; monetaryDifference: number;
  physicalDifferenceTotal: number; blockingReasons: string[]; closeNotes?: string; items: SettlementItem[];
  cashDeliveries: Array<{ id: string; amount: number; notes: string; deliveredAt: string; deliveredByUsername?: string; receivedByUsername?: string }>;
  salesByPrice?: SalePriceBreakdown[];
};

type ToastNotification = {
  title: string;
  message: string;
  type: 'success' | 'error' | 'warning' | 'info';
  icon?: string;
};

const statusLabels: Record<string, string> = {
  PENDING: 'Pendiente', READY: 'Lista', WITH_DIFFERENCE: 'Con diferencia', BALANCED: 'Cuadrada', CLOSED: 'Cerrada',
};
const money = (value: number) => `Q${Number(value).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type ParsedBlocker = {
  code: string;
  count: number;
  icon: string;
  title: string;
  description: string;
  actionText?: string;
  actionPath?: string;
};

function parseBlocker(reason: string): ParsedBlocker {
  const parts = reason.split(':');
  const code = parts[0] || reason;
  const count = parseInt(parts[1], 10) || 1;

  switch (code) {
    case 'CUSTOMER_REVIEW_PENDING':
      return {
        code,
        count,
        icon: '👤',
        title: count === 1 ? '1 cliente nuevo en ruta pendiente de revisión' : `${count} clientes nuevos en ruta pendientes de revisión`,
        description: 'El vendedor registró clientes nuevos durante la jornada. La administración debe aprobarlos o resolverlos antes de cerrar la liquidación.',
        actionText: 'Ir a Clientes ➔',
        actionPath: '/customers/list',
      };
    case 'TRANSFER_PENDING':
      return {
        code,
        count,
        icon: '💳',
        title: count === 1 ? '1 pago por transferencia pendiente de verificación' : `${count} pagos por transferencia pendientes de verificación`,
        description: 'Hay pagos de ventas mediante transferencia bancaria que aún no han sido confirmados por administración.',
        actionText: 'Verificar Pagos ➔',
        actionPath: '/payments',
      };
    case 'CREDIT_PAYMENT_TRANSFER_PENDING':
      return {
        code,
        count,
        icon: '📑',
        title: count === 1 ? '1 abono a crédito por transferencia sin verificar' : `${count} abonos a crédito por transferencia sin verificar`,
        description: 'Se cobraron abonos de saldo por transferencia bancaria que requieren confirmación.',
        actionText: 'Ver Créditos ➔',
        actionPath: '/credit',
      };
    case 'WASTE_PENDING':
      return {
        code,
        count,
        icon: '⚠️',
        title: count === 1 ? '1 reporte de merma pendiente de aprobación' : `${count} reportes de merma pendientes de aprobación`,
        description: 'Hay productos dañados reportados en la ruta que bodega o supervisión debe validar.',
        actionText: 'Revisar Mermas ➔',
        actionPath: '/waste',
      };
    case 'RETURN_PENDING':
      return {
        code,
        count,
        icon: '🔄',
        title: count === 1 ? '1 devolución de cliente pendiente de recepción' : `${count} devoluciones de clientes pendientes de recepción`,
        description: 'Hay garrafones o producto devuelto por clientes pendientes de recepción física.',
        actionText: 'Ver Devoluciones ➔',
        actionPath: '/returns',
      };
    case 'REPLENISHMENT_PENDING':
      return {
        code,
        count,
        icon: '🚚',
        title: count === 1 ? '1 recarga de camión en proceso' : `${count} recargas de camión en proceso`,
        description: 'Existe una recarga de producto que aún no ha sido confirmada o entregada.',
        actionText: 'Ver Cargas ➔',
        actionPath: '/loads/list',
      };
    case 'SYNC_CONFLICT':
      return {
        code,
        count,
        icon: '🔄',
        title: count === 1 ? '1 operación en conflicto de sincronización' : `${count} operaciones en conflicto de sincronización`,
        description: 'Hay registros enviados desde el teléfono que tuvieron conflicto al llegar al servidor.',
        actionText: 'Ver Auditoría ➔',
        actionPath: '/audit',
      };
    default:
      return {
        code,
        count,
        icon: '🚫',
        title: `Pendiente operativo: ${reason}`,
        description: 'Debe resolverse esta condición operativa antes de proceder al cierre definitivo.',
      };
  }
}

export function SettlementPage({ canClose, canReceiveCash }: { canClose: boolean; canReceiveCash: boolean }) {
  const client = useQueryClient();
  const { operations, syncNow } = useSync();
  const pendingLocalOperations = operations.filter(item => item.status !== 'SYNCED').length;
  const [showAllHistory, setShowAllHistory] = useState(false);
  const loads = useQuery({
    queryKey: ['route-loads', showAllHistory ? 'all' : 'recent-30d'],
    queryFn: () => apiRequest<RouteLoad[]>(showAllHistory ? '/loads' : `/loads?from=${daysAgoLocalDate(30)}`),
  });
  const settlements = useQuery({
    queryKey: ['settlements', showAllHistory ? 'all' : 'recent-30d'],
    queryFn: () => apiRequest<Settlement[]>(showAllHistory ? '/settlements' : `/settlements?from=${daysAgoLocalDate(30)}`),
  });

  const [cash, setCash] = useState<Record<string, string>>({});
  const [cashNotes, setCashNotes] = useState<Record<string, string>>({});
  const [closeNotes, setCloseNotes] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<ToastNotification | null>(null);
  const [confirmCloseLoad, setConfirmCloseLoad] = useState<Settlement | null>(null);
  const [calculatingLoadId, setCalculatingLoadId] = useState<string | null>(null);
  const [deliveringLoadId, setDeliveringLoadId] = useState<string | null>(null);
  const [closingLoadId, setClosingLoadId] = useState<string | null>(null);
  const [deletingDeliveryId, setDeletingDeliveryId] = useState<string | null>(null);
  const [cardSuccessMsg, setCardSuccessMsg] = useState<Record<string, string>>({});
  const [showExtraCash, setShowExtraCash] = useState<Record<string, boolean>>({});
  const [collapsedSettlements, setCollapsedSettlements] = useState<Record<string, boolean>>({});

  const sortedSettlements = useMemo(() => {
    if (!settlements.data) return [];
    return [...settlements.data].sort((a, b) => Number(b.loadNumber) - Number(a.loadNumber));
  }, [settlements.data]);

  const toggleSettlementCollapse = (id: string) => {
    setCollapsedSettlements(prev => {
      const current = prev[id];
      const targetSettlement = sortedSettlements.find(s => s.id === id);
      const isClosed = targetSettlement ? (targetSettlement.loadStatus !== 'STARTED' || targetSettlement.status === 'CLOSED') : false;
      const effectiveState = current !== undefined ? current : isClosed;
      return { ...prev, [id]: !effectiveState };
    });
  };

  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    for (const s of sortedSettlements) {
      next[s.id] = true;
    }
    setCollapsedSettlements(next);
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    for (const s of sortedSettlements) {
      next[s.id] = false;
    }
    setCollapsedSettlements(next);
  };

  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['settlements'] });
    await client.invalidateQueries({ queryKey: ['route-loads'] });
  };

  const calculate = useMutation({
    mutationFn: (loadId: string) => apiRequest<Settlement>(`/settlements/${loadId}/calculate`, {
      method: 'POST', body: JSON.stringify({ pendingLocalOperations }),
    }),
    onMutate: (loadId: string) => {
      setCalculatingLoadId(loadId);
    },
    onSuccess: (data) => {
      setToast({
        title: 'Cálculo actualizado',
        message: `Conciliación calculada para la Carga ${data.loadNumber}.`,
        type: 'info',
        icon: '🔄',
      });
      void refresh();
    },
    onError: (err: any) => {
      setToast({
        title: 'Error al calcular',
        message: err?.message || 'No se pudo calcular la liquidación.',
        type: 'error',
        icon: '⚠️',
      });
    },
    onSettled: () => {
      setCalculatingLoadId(null);
    },
  });

  const deliver = useMutation({
    mutationFn: (loadId: string) => {
      const amountVal = Number(cash[loadId]);
      if (!amountVal || amountVal <= 0) {
        throw new Error('Debe ingresar un monto válido de efectivo recibido.');
      }
      return apiRequest<Settlement>(`/settlements/${loadId}/cash-deliveries`, {
        method: 'POST',
        body: JSON.stringify({
          amount: amountVal,
          notes: cashNotes[loadId] || 'Efectivo contado y recibido',
        }),
      });
    },
    onMutate: (loadId: string) => {
      setDeliveringLoadId(loadId);
    },
    onSuccess: (data, loadId) => {
      const formattedAmount = money(Number(cash[loadId]));
      setToast({
        title: '¡Efectivo recibido con éxito!',
        message: `Se registraron ${formattedAmount} para la Carga ${data.loadNumber}. Diferencia actual: ${money(data.monetaryDifference)}.`,
        type: 'success',
        icon: '💵',
      });
      setCardSuccessMsg(current => ({
        ...current,
        [loadId]: `✅ Efectivo de ${formattedAmount} registrado exitosamente a las ${new Date().toLocaleTimeString('es-GT', { hour: '2-digit', minute: '2-digit' })}. Total entregado: ${money(data.deliveredCash)}.`,
      }));
      setCash(current => ({ ...current, [loadId]: '' }));
      setCashNotes(current => ({ ...current, [loadId]: '' }));
      void refresh();
    },
    onError: (err: any) => {
      setToast({
        title: 'Error al registrar efectivo',
        message: err?.message || 'No se pudo registrar la entrega de efectivo.',
        type: 'error',
        icon: '❌',
      });
    },
    onSettled: () => {
      setDeliveringLoadId(null);
    },
  });

  const deleteDelivery = useMutation({
    mutationFn: ({ routeLoadId, deliveryId }: { routeLoadId: string; deliveryId: string }) =>
      apiRequest<Settlement>(`/settlements/${routeLoadId}/cash-deliveries/${deliveryId}`, {
        method: 'DELETE',
      }),
    onMutate: ({ deliveryId }) => {
      setDeletingDeliveryId(deliveryId);
    },
    onSuccess: (data, { routeLoadId }) => {
      setToast({
        title: 'Entrega de efectivo anulada',
        message: `Se anuló la entrega de efectivo de la Carga ${data.loadNumber}. La liquidación fue recalculada.`,
        type: 'success',
        icon: '🗑️',
      });
      setCardSuccessMsg(current => ({
        ...current,
        [routeLoadId]: `🗑️ Entrega anulada exitosamente. Total entregado recalculado a ${money(data.deliveredCash)}.`,
      }));
      void refresh();
    },
    onError: (err: any) => {
      setToast({
        title: 'Error al anular entrega',
        message: err?.message || 'No se pudo anular la entrega de efectivo.',
        type: 'error',
        icon: '❌',
      });
      void refresh();
    },
    onSettled: () => {
      setDeletingDeliveryId(null);
    },
  });

  const close = useMutation({
    mutationFn: (loadId: string) => apiRequest<Settlement>(`/settlements/${loadId}/close`, {
      method: 'POST',
      body: JSON.stringify({
        pendingLocalOperations,
        notes: (closeNotes[loadId] && closeNotes[loadId].trim().length > 0)
          ? closeNotes[loadId].trim()
          : 'Revisado y conforme / Detalle de liquidación',
      }),
    }),
    onMutate: (loadId: string) => {
      setClosingLoadId(loadId);
    },
    onSuccess: (data) => {
      setToast({
        title: 'Liquidación cerrada exitosamente',
        message: `La Carga ${data.loadNumber} · ${data.routeCode} ha sido cerrada oficialmente.`,
        type: 'success',
        icon: '🔒',
      });
      setConfirmCloseLoad(null);
      void refresh();
    },
    onError: (err: any) => {
      setToast({
        title: 'Error al cerrar liquidación',
        message: err?.message || 'No se pudo cerrar la liquidación.',
        type: 'error',
        icon: '⚠️',
      });
    },
    onSettled: () => {
      setClosingLoadId(null);
    },
  });

  const activeLoads = loads.data?.filter(item => item.status === 'STARTED') ?? [];

  const handleRequestClose = (item: Settlement) => {
    if (item.monetaryDifference > 0) {
      setConfirmCloseLoad(item);
    } else {
      close.mutate(item.routeLoadId);
    }
  };

  return <main>
    <PageHeader
      eyebrow="Conciliación independiente"
      title="Liquidaciones"
      description="El servidor calcula todas las fuentes oficiales. El desglose separa claramente las ventas al contado, cobros de crédito anteriores y el dinero físico a entregar."
    />

    {/* Toast Flotante */}
    {toast && (
      <aside
        role="status"
        aria-live="polite"
        style={{
          position: 'fixed',
          top: '20px',
          right: '20px',
          zIndex: 9999,
          maxWidth: '420px',
          backgroundColor: toast.type === 'error' ? '#fef2f2' : toast.type === 'warning' ? '#fffbeb' : toast.type === 'info' ? '#eff6ff' : '#ecfdf5',
          border: `1.5px solid ${toast.type === 'error' ? '#ef4444' : toast.type === 'warning' ? '#f59e0b' : toast.type === 'info' ? '#3b82f6' : '#10b981'}`,
          borderRadius: '10px',
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.2)',
          padding: '1rem 1.25rem',
          display: 'flex',
          gap: '0.75rem',
          alignItems: 'flex-start',
          color: toast.type === 'error' ? '#991b1b' : toast.type === 'warning' ? '#92400e' : toast.type === 'info' ? '#1e40af' : '#065f46',
          animation: 'fadeIn 0.2s ease-out',
        }}
      >
        <span style={{ fontSize: '1.4rem', lineHeight: '1.2' }}>{toast.icon || 'ℹ️'}</span>
        <div style={{ flex: 1 }}>
          <strong style={{ display: 'block', fontSize: '0.95rem', marginBottom: '0.2rem' }}>{toast.title}</strong>
          <p style={{ margin: 0, fontSize: '0.85rem', lineHeight: '1.3' }}>{toast.message}</p>
        </div>
        <button
          type="button"
          onClick={() => setToast(null)}
          aria-label="Cerrar notificación"
          style={{
            background: 'none',
            border: 'none',
            fontSize: '1.1rem',
            cursor: 'pointer',
            padding: '0 0.2rem',
            color: 'inherit',
            opacity: 0.7,
          }}
        >
          ✕
        </button>
      </aside>
    )}

    {/* Modal de Advertencia al cerrar con Faltante */}
    {confirmCloseLoad && (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.6)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          padding: '1rem',
        }}
      >
        <div
          style={{
            backgroundColor: '#ffffff',
            borderRadius: '12px',
            maxWidth: '520px',
            width: '100%',
            padding: '1.5rem',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.3)',
            borderTop: '5px solid #ef4444',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
            <span style={{ fontSize: '1.8rem' }}>⚠️</span>
            <h3 id="confirm-modal-title" style={{ margin: 0, fontSize: '1.25rem', color: '#991b1b' }}>
              ¿Cerrar con faltante de efectivo?
            </h3>
          </div>
          <p style={{ fontSize: '0.95rem', color: '#374151', lineHeight: '1.5', margin: '0 0 1rem 0' }}>
            La <strong>Carga {confirmCloseLoad.loadNumber} ({confirmCloseLoad.routeCode})</strong> tiene un faltante monetario de{' '}
            <strong style={{ color: '#dc2626', fontSize: '1.1rem' }}>{money(confirmCloseLoad.monetaryDifference)}</strong>.
          </p>
          <div
            style={{
              background: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: '8px',
              padding: '0.85rem',
              marginBottom: '1.25rem',
              fontSize: '0.85rem',
              color: '#991b1b',
            }}
          >
            <strong>Efectivo físico esperado:</strong> {money(confirmCloseLoad.expectedCash)}<br />
            <strong>Efectivo registrado recibido:</strong> {money(confirmCloseLoad.deliveredCash)}<br />
            <strong>Diferencia faltante:</strong> {money(confirmCloseLoad.monetaryDifference)}<br />
            <em>Si ya recibió este dinero del vendedor, cancélelo e ingréselo primero en la casilla de efectivo recibido.</em>
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="secondary"
              onClick={() => setConfirmCloseLoad(null)}
              style={{ padding: '0.6rem 1rem' }}
            >
              Cancelar y registrar efectivo
            </button>
            <button
              type="button"
              className="primary"
              disabled={closingLoadId === confirmCloseLoad.routeLoadId || (close.isPending && close.variables === confirmCloseLoad.routeLoadId)}
              onClick={() => close.mutate(confirmCloseLoad.routeLoadId)}
              style={{
                backgroundColor: '#dc2626',
                borderColor: '#dc2626',
                color: '#ffffff',
                padding: '0.6rem 1rem',
              }}
            >
              {closingLoadId === confirmCloseLoad.routeLoadId || (close.isPending && close.variables === confirmCloseLoad.routeLoadId) ? 'Cerrando...' : `Confirmar cierre con faltante (${money(confirmCloseLoad.monetaryDifference)})`}
            </button>
          </div>
        </div>
      </div>
    )}

    {pendingLocalOperations > 0 && (
      <div className="alert error">
        Existen operaciones pendientes de sincronización ({pendingLocalOperations}). La liquidación no puede cerrarse definitivamente.{' '}
        <button className="secondary" onClick={() => void syncNow()}>Sincronizar ahora</button>
      </div>
    )}

    {/* Recorridos activos por liquidar */}
    <section className="panel section-panel">
      <div className="section-heading">
        <h2>Recorridos por liquidar</h2>
        <span>{activeLoads.length}</span>
      </div>
      <div className="data-list">
        {activeLoads.length === 0 && <p className="status-note">No hay recorridos activos pendientes de cálculo inicial.</p>}
        {activeLoads.map(load => {
          const isCalculatingThis = calculatingLoadId === load.id || (calculate.isPending && calculate.variables === load.id);
          return (
            <div className="data-row" key={load.id}>
              <span>Carga {load.loadNumber} · {load.routeCode} · {load.routeName}</span>
              <button className="primary" disabled={isCalculatingThis} onClick={() => calculate.mutate(load.id)}>
                {isCalculatingThis ? 'Calculando...' : 'Calcular con fuentes oficiales'}
              </button>
            </div>
          );
        })}
      </div>
    </section>

    {/* Conciliaciones */}
    <section className="section-panel">
      <div className="section-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ margin: 0, display: 'inline-block', marginRight: '0.5rem' }}>Conciliaciones</h2>
          <span>{sortedSettlements.length}</span>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={showAllHistory ? 'primary' : 'secondary'}
            style={{ fontSize: '0.82rem', padding: '0.35rem 0.75rem' }}
            onClick={() => setShowAllHistory(prev => !prev)}
          >
            {showAllHistory ? 'Mostrar últimos 30 días' : 'Ver historial completo'}
          </button>
          <button
            type="button"
            className="secondary"
            style={{ fontSize: '0.82rem', padding: '0.35rem 0.75rem' }}
            onClick={expandAll}
          >
            ▲ Desplegar todas
          </button>
          <button
            type="button"
            className="secondary"
            style={{ fontSize: '0.82rem', padding: '0.35rem 0.75rem' }}
            onClick={collapseAll}
          >
            ▼ Plegar todas
          </button>
        </div>
      </div>
      {(settlements.error || calculate.error || deliver.error || close.error) && (
        <div className="alert error">
          {(settlements.error ?? calculate.error ?? deliver.error ?? close.error)?.message}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
        {sortedSettlements.map(item => {
          const salesCashValue = item.salesCash ?? (item.expectedCash - (item.creditCollectionsCash ?? 0));
          const creditCollectionsCashValue = item.creditCollectionsCash ?? 0;
          const isClosed = item.loadStatus !== 'STARTED' || item.status === 'CLOSED';
          const isDeliveringThis = deliveringLoadId === item.routeLoadId || (deliver.isPending && deliver.variables === item.routeLoadId);
          const isClosingThis = closingLoadId === item.routeLoadId || (close.isPending && close.variables === item.routeLoadId);
          const isCollapsed = collapsedSettlements[item.id] !== undefined
            ? collapsedSettlements[item.id]
            : isClosed;

          return (
            <article
              className="panel sale-card"
              key={item.id}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: isCollapsed ? '0' : '1rem',
                border: isClosed ? '1px solid #e2e8f0' : '1.5px solid #0284c7',
                borderRadius: '10px',
                padding: '1rem',
                background: '#ffffff',
                boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.05)',
              }}
            >
              <div
                className="section-heading"
                style={{
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.75rem',
                  padding: 0,
                  margin: 0,
                }}
                onClick={() => toggleSettlementCollapse(item.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <span style={{ fontSize: '1.4rem' }}>🚚</span>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '1.05rem', color: '#0f172a' }}>
                        Carga {item.loadNumber} · {item.routeCode} · {item.routeName}
                      </strong>
                    </div>
                    <div style={{ fontSize: '0.84rem', color: '#64748b', marginTop: '0.2rem', display: 'flex', gap: '0.85rem', flexWrap: 'wrap' }}>
                      <span>👤 Vendedor: <strong style={{ color: '#0f766e' }}>{item.sellerName}</strong></span>
                      <span>💰 Ventas: <strong style={{ color: '#0f172a' }}>{money(item.salesTotal)}</strong></span>
                      <span>💵 A entregar: <strong style={{ color: '#0369a1' }}>{money(item.expectedCash)}</strong></span>
                      <span>📥 Entregado: <strong style={{ color: item.deliveredCash > 0 ? '#15803d' : '#64748b' }}>{money(item.deliveredCash)}</strong></span>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                  <span
                    className={`status-pill ${item.status === 'BALANCED' || item.monetaryDifference === 0 ? 'status-ok' : ''}`}
                    style={{ fontSize: '0.82rem' }}
                  >
                    {statusLabels[item.status] ?? item.status}
                  </span>
                  {!isClosed && (
                    <button
                      type="button"
                      className="secondary"
                      style={{
                        fontSize: '0.82rem',
                        padding: '0.35rem 0.65rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.3rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                      disabled={calculate.isPending && calculate.variables === item.routeLoadId}
                      onClick={(e) => {
                        e.stopPropagation();
                        calculate.mutate(item.routeLoadId);
                      }}
                      title="Recalcular liquidación y verificar pendientes resueltos"
                    >
                      {calculate.isPending && calculate.variables === item.routeLoadId ? 'Calculando...' : '🔄 Recalcular'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    style={{
                      fontSize: '0.82rem',
                      padding: '0.35rem 0.75rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSettlementCollapse(item.id);
                    }}
                  >
                    {isCollapsed ? '▼ Desplegar' : '▲ Plegar'}
                  </button>
                </div>
              </div>

              {!isCollapsed && (
                <>

              {/* BLOQUE FINANCIERO COMPACTO: 2 Columnas (Ventas vs Caja en Mano) */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                  gap: '0.75rem',
                }}
              >
                {/* Columna Izquierda: Resumen de Ventas */}
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    padding: '0.65rem 0.85rem',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Resumen de Ventas
                    </span>
                    <strong style={{ fontSize: '1rem', color: '#0f172a' }}>{money(item.salesTotal)}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.3rem 0.6rem', fontSize: '0.8rem', color: '#475569' }}>
                    <div>Contado: <strong style={{ color: '#0f172a' }}>{money(salesCashValue)}</strong></div>
                    <div>Crédito: <strong style={{ color: '#b45309' }}>{money(item.appliedCredit)}</strong></div>
                    <div>Transferencias: <strong style={{ color: '#0369a1' }}>{money(item.verifiedTransfers)}</strong></div>
                    <div>Abonos cobrados: <strong style={{ color: '#0284c7' }}>{money(creditCollectionsCashValue)}</strong></div>
                  </div>
                </div>

                {/* Columna Derecha: Rendición de Caja y Efectivo */}
                <div
                  style={{
                    background: '#f0f9ff',
                    border: '1.5px solid #0284c7',
                    borderRadius: '8px',
                    padding: '0.65rem 0.85rem',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0369a1', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      💵 Efectivo en Mano
                    </span>
                    <span
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        padding: '0.15rem 0.45rem',
                        borderRadius: '4px',
                        background: item.monetaryDifference === 0 ? '#dcfce7' : item.monetaryDifference > 0 ? '#fee2e2' : '#dbeafe',
                        color: item.monetaryDifference === 0 ? '#15803d' : item.monetaryDifference > 0 ? '#dc2626' : '#1d4ed8',
                      }}
                    >
                      {item.monetaryDifference === 0 ? '✓ Cuadrado' : item.monetaryDifference > 0 ? `⚠️ Faltante ${money(item.monetaryDifference)}` : `🔵 Sobrante ${money(Math.abs(item.monetaryDifference))}`}
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.3rem 0.6rem', fontSize: '0.8rem', color: '#0369a1' }}>
                    <div>A entregar: <strong style={{ fontSize: '0.9rem', color: '#0c4a6e' }}>{money(item.expectedCash)}</strong></div>
                    <div>Entregado: <strong style={{ fontSize: '0.9rem', color: item.deliveredCash > 0 ? '#15803d' : '#64748b' }}>{money(item.deliveredCash)}</strong></div>
                  </div>
                </div>
              </div>

              {/* CONCILIACIÓN FÍSICA EN TABLA COMPACTA Y ELEGANTE */}
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', overflow: 'hidden' }}>
                <div style={{ background: '#f8fafc', padding: '0.4rem 0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Conciliación Física de Inventario
                  </span>
                  <small style={{ color: '#64748b', fontSize: '0.72rem' }}>
                    Devoluciones de clientes: {formatWholeUnits(item.items.reduce((sum, row) => sum + Number(row.customerReturnUnits), 0))}
                  </small>
                </div>
                <table style={{ width: '100%', fontSize: '0.8rem', borderCollapse: 'collapse', textAlign: 'center' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', color: '#64748b', fontSize: '0.72rem', borderBottom: '1px solid #e2e8f0' }}>
                      <th style={{ textAlign: 'left', padding: '0.35rem 0.75rem', fontWeight: 600 }}>Producto</th>
                      <th style={{ padding: '0.35rem', fontWeight: 600 }}>Cargado</th>
                      <th style={{ padding: '0.35rem', fontWeight: 600 }}>Vendido</th>
                      <th style={{ padding: '0.35rem', fontWeight: 600 }}>Devuelto</th>
                      <th style={{ padding: '0.35rem', fontWeight: 600 }}>Merma</th>
                      <th style={{ padding: '0.35rem 0.75rem', textAlign: 'right', fontWeight: 700 }}>Sobrante Físico</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.items.map(row => (
                      <tr key={row.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ textAlign: 'left', padding: '0.35rem 0.75rem', fontWeight: 600, color: '#1e293b' }}>{row.productName}</td>
                        <td style={{ padding: '0.35rem', color: '#475569' }}>{formatWholeUnits(row.loadedUnits)}</td>
                        <td style={{ padding: '0.35rem', color: '#0284c7', fontWeight: 600 }}>{formatWholeUnits(row.soldUnits)}</td>
                        <td style={{ padding: '0.35rem', color: '#475569' }}>{formatWholeUnits(row.returnedGoodUnits)}</td>
                        <td style={{ padding: '0.35rem', color: '#475569' }}>{formatWholeUnits(row.approvedWasteUnits)}</td>
                        <td style={{ padding: '0.35rem 0.75rem', textAlign: 'right', fontWeight: 700, color: '#0f766e' }}>
                          {formatWholeUnits(row.physicalDifference)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* BLOQUE: DESGLOSE DE PRODUCTOS VENDIDOS POR PRECIO (COMPACTO Y ORDENADO) */}
              {item.salesByPrice && item.salesByPrice.length > 0 ? (
                <div style={{ border: '1px solid #ccfbf1', background: '#f0fdfa', borderRadius: '8px', padding: '0.65rem 0.85rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0f766e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      🏷️ Productos Vendidos por Precio
                    </span>
                    <small style={{ color: '#0f766e', fontWeight: 600, fontSize: '0.75rem' }}>Tarifas aplicadas en ruta</small>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                    {Object.values(
                      item.salesByPrice.reduce<Record<string, {
                        productName: string;
                        totalQuantity: number;
                        totalAmount: number;
                        prices: Array<{ presentationName: string; unitPrice: number; quantitySold: number; totalAmount: number }>;
                      }>>((acc, row) => {
                        const key = row.productId || row.productName;
                        if (!acc[key]) {
                          acc[key] = {
                            productName: row.productName,
                            totalQuantity: 0,
                            totalAmount: 0,
                            prices: [],
                          };
                        }
                        acc[key].totalQuantity += Number(row.quantitySold);
                        acc[key].totalAmount += Number(row.totalAmount);
                        acc[key].prices.push({
                          presentationName: row.presentationName,
                          unitPrice: Number(row.unitPrice),
                          quantitySold: Number(row.quantitySold),
                          totalAmount: Number(row.totalAmount),
                        });
                        return acc;
                      }, {})
                    ).map((group, groupIndex) => (
                      <div
                        key={groupIndex}
                        style={{
                          background: '#ffffff',
                          border: '1px solid #99f6e4',
                          borderRadius: '6px',
                          padding: '0.45rem 0.7rem',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem' }}>
                          <strong style={{ fontSize: '0.86rem', color: '#134e4a' }}>{group.productName}</strong>
                          <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#0f766e', background: '#ccfbf1', padding: '0.1rem 0.45rem', borderRadius: '4px' }}>
                            Total: {group.totalQuantity} und · {money(group.totalAmount)}
                          </span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem 1rem', fontSize: '0.8rem' }}>
                          {group.prices.map((p, pIndex) => (
                            <span key={pIndex} style={{ color: '#334155' }}>
                              • <strong>{p.quantitySold} und</strong> {p.presentationName ? `(${p.presentationName})` : ''} <span style={{ color: '#0f766e', fontWeight: 600 }}>a {money(p.unitPrice)} c/u</span> = <strong>{money(p.totalAmount)}</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: '0.78rem', color: '#64748b', fontStyle: 'italic', padding: '0.2rem 0.4rem' }}>
                  🏷️ Detalle de tarifas por producto: Se activará con las ventas del recorrido al reiniciar el servicio del backend.
                </div>
              )}

              {/* Historial de entregas de efectivo registradas */}
              {item.cashDeliveries && item.cashDeliveries.length > 0 && (
                <details open style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '0.6rem 0.85rem', fontSize: '0.82rem' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#1e293b' }}>
                    💵 {item.cashDeliveries.length} entrega(s) de efectivo registrada(s) &mdash; Total recibido: {money(item.deliveredCash)}
                  </summary>
                  <ul style={{ margin: '0.5rem 0 0', paddingLeft: 0, listStyle: 'none', color: '#475569' }}>
                    {item.cashDeliveries.map(cd => (
                      <li
                        key={cd.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '0.35rem 0',
                          borderBottom: '1px dashed #e2e8f0',
                          flexWrap: 'wrap',
                          gap: '0.5rem',
                        }}
                      >
                        <div>
                          <strong>{money(cd.amount)}</strong> &mdash; {cd.notes}
                          <span style={{ color: '#64748b', fontSize: '0.75rem' }}>
                            {' '}(Recibido por {cd.receivedByUsername || 'administrador'} a las {new Date(cd.deliveredAt).toLocaleTimeString('es-GT', { hour: '2-digit', minute: '2-digit' })})
                          </span>
                        </div>
                        {!isClosed && canReceiveCash && (
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`¿Desea anular esta entrega de efectivo de ${money(cd.amount)}?\n\nLa liquidación será recalculada automáticamente y el total recibido se actualizará.`)) {
                                deleteDelivery.mutate({ routeLoadId: item.routeLoadId, deliveryId: cd.id });
                              }
                            }}
                            disabled={deletingDeliveryId === cd.id}
                            style={{
                              background: '#fee2e2',
                              color: '#b91c1c',
                              border: '1px solid #fca5a5',
                              borderRadius: '4px',
                              padding: '0.2rem 0.55rem',
                              fontSize: '0.75rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                            title="Anular entrega de efectivo duplicada o errónea"
                          >
                            {deletingDeliveryId === cd.id ? 'Anulando...' : '🗑️ Anular entrega'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {/* Mensaje de confirmación visible en tarjeta */}
              {cardSuccessMsg[item.routeLoadId] && (
                <div
                  style={{
                    background: '#ecfdf5',
                    border: '1.5px solid #10b981',
                    borderRadius: '8px',
                    padding: '0.65rem 0.85rem',
                    color: '#065f46',
                    fontSize: '0.85rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                  }}
                >
                  <span>{cardSuccessMsg[item.routeLoadId]}</span>
                  <button
                    type="button"
                    onClick={() => setCardSuccessMsg(current => ({ ...current, [item.routeLoadId]: '' }))}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#065f46', fontWeight: 'bold', fontSize: '1rem' }}
                  >
                    ✕
                  </button>
                </div>
              )}

              {item.blockingReasons.length > 0 && (
                <div style={{
                  background: '#fef2f2',
                  border: '1.5px solid #f87171',
                  borderRadius: '8px',
                  padding: '0.85rem 1rem',
                  marginBottom: '1rem',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '1.1rem' }}>🚫</span>
                      <strong style={{ color: '#991b1b', fontSize: '0.92rem' }}>
                        Acciones requeridas antes de cerrar ({item.blockingReasons.length})
                      </strong>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      style={{
                        fontSize: '0.78rem',
                        padding: '0.25rem 0.6rem',
                        color: '#0369a1',
                        borderColor: '#bae6fd',
                        background: '#f0f9ff',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.3rem',
                      }}
                      disabled={calculate.isPending && calculate.variables === item.routeLoadId}
                      onClick={() => calculate.mutate(item.routeLoadId)}
                      title="Comprobar si los pendientes ya fueron resueltos"
                    >
                      {calculate.isPending && calculate.variables === item.routeLoadId ? 'Verificando...' : '🔄 Comprobar si ya se resolvió'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    {item.blockingReasons.map(r => {
                      const b = parseBlocker(r);
                      return (
                        <div key={r} style={{
                          background: '#ffffff',
                          border: '1px solid #fecaca',
                          borderRadius: '6px',
                          padding: '0.65rem 0.85rem',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '0.5rem',
                        }}>
                          <div style={{ flex: '1 1 240px' }}>
                            <div style={{ fontWeight: 600, color: '#7f1d1d', fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                              <span>{b.icon}</span>
                              <span>{b.title}</span>
                            </div>
                            <p style={{ margin: '0.2rem 0 0', fontSize: '0.78rem', color: '#6b7280' }}>
                              {b.description}
                            </p>
                          </div>
                          {b.actionPath && (
                            <a
                              href={b.actionPath}
                              className="secondary"
                              style={{
                                fontSize: '0.75rem',
                                padding: '0.3rem 0.6rem',
                                color: '#0369a1',
                                borderColor: '#bae6fd',
                                background: '#f0f9ff',
                                textDecoration: 'none',
                                borderRadius: '4px',
                                display: 'inline-block',
                              }}
                            >
                              {b.actionText}
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ACCIONES PARA CARGAS ACTIVAS (STARTED) */}
              {!isClosed && (
                <>
                  {canReceiveCash && (
                    item.deliveredCash >= item.expectedCash && item.expectedCash > 0 ? (
                      <div
                        style={{
                          background: '#ecfdf5',
                          border: '1.5px solid #10b981',
                          borderRadius: '8px',
                          padding: '0.75rem 1rem',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                          <div>
                            <strong style={{ color: '#065f46', fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                              ✅ Efectivo esperado completamente cubierto
                            </strong>
                            <p style={{ margin: '0.25rem 0 0', fontSize: '0.82rem', color: '#047857' }}>
                              Se ha recibido un total de <strong>{money(item.deliveredCash)}</strong> (Esperado: {money(item.expectedCash)}).{' '}
                              {item.monetaryDifference < 0
                                ? `Hay un sobrante de ${money(Math.abs(item.monetaryDifference))}. Si se duplicó una entrega, puede anularla en la lista arriba.`
                                : 'La carga se encuentra perfectamente cuadrada.'}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="secondary"
                            style={{ fontSize: '0.75rem', padding: '0.25rem 0.55rem' }}
                            onClick={() => setShowExtraCash(prev => ({ ...prev, [item.routeLoadId]: !prev[item.routeLoadId] }))}
                          >
                            {showExtraCash[item.routeLoadId] ? 'Ocultar formulario' : '+ Ingresar efectivo adicional'}
                          </button>
                        </div>

                        {showExtraCash[item.routeLoadId] && (
                          <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid #a7f3d0' }}>
                            <strong style={{ color: '#0369a1', fontSize: '0.85rem', display: 'block', marginBottom: '0.5rem' }}>
                              Registro de efectivo adicional extraordinario
                            </strong>
                            <label>
                              Monto en efectivo adicional (Q)
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                placeholder="0.00"
                                value={cash[item.routeLoadId] ?? ''}
                                onChange={event => setCash(current => ({ ...current, [item.routeLoadId]: event.target.value }))}
                              />
                            </label>
                            <label>
                              Notas de recepción
                              <input
                                placeholder="Motivo de entrega adicional de efectivo..."
                                value={cashNotes[item.routeLoadId] ?? ''}
                                onChange={event => setCashNotes(current => ({ ...current, [item.routeLoadId]: event.target.value }))}
                              />
                            </label>
                            <button
                              className="secondary"
                              disabled={isDeliveringThis || !Number(cash[item.routeLoadId]) || Number(cash[item.routeLoadId]) <= 0}
                              onClick={() => deliver.mutate(item.routeLoadId)}
                              style={{ background: '#0284c7', color: '#ffffff', borderColor: '#0284c7' }}
                            >
                              {isDeliveringThis ? 'Registrando...' : 'Registrar efectivo adicional'}
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="review-box" style={{ background: '#ffffff', border: '1.5px solid #0284c7', borderRadius: '8px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                          <strong style={{ color: '#0369a1', fontSize: '0.9rem' }}>Ingreso de Efectivo Recibido Físicamente</strong>
                          <button
                            type="button"
                            className="secondary"
                            style={{ padding: '0.2rem 0.5rem', fontSize: '0.8rem' }}
                            onClick={() => {
                              const suggested = item.monetaryDifference > 0 ? item.monetaryDifference : item.expectedCash;
                              setCash(current => ({ ...current, [item.routeLoadId]: suggested.toFixed(2) }));
                            }}
                          >
                            Copiar esperado ({money(item.monetaryDifference > 0 ? item.monetaryDifference : item.expectedCash)})
                          </button>
                        </div>
                        <label>
                          Monto en efectivo recibido (Q)
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            placeholder={item.monetaryDifference > 0 ? item.monetaryDifference.toFixed(2) : item.expectedCash.toFixed(2)}
                            value={cash[item.routeLoadId] ?? ''}
                            onChange={event => setCash(current => ({ ...current, [item.routeLoadId]: event.target.value }))}
                          />
                        </label>
                        <label>
                          Notas de recepción
                          <input
                            placeholder="Efectivo contado y recibido"
                            value={cashNotes[item.routeLoadId] ?? ''}
                            onChange={event => setCashNotes(current => ({ ...current, [item.routeLoadId]: event.target.value }))}
                          />
                        </label>
                        <button
                          className="secondary"
                          disabled={isDeliveringThis || !Number(cash[item.routeLoadId]) || Number(cash[item.routeLoadId]) <= 0}
                          onClick={() => deliver.mutate(item.routeLoadId)}
                          style={{ background: '#0284c7', color: '#ffffff', borderColor: '#0284c7' }}
                        >
                          {isDeliveringThis ? 'Registrando...' : 'Registrar efectivo contado'}
                        </button>
                      </div>
                    )
                  )}

                  {canClose && (
                    <div className="review-box" style={{ background: '#ffffff', borderRadius: '8px' }}>
                      <strong style={{ fontSize: '0.9rem', color: '#374151', display: 'block', marginBottom: '0.5rem' }}>
                        Cierre definitivo de liquidación
                      </strong>
                      {item.monetaryDifference > 0 && (
                        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: '0.5rem', borderRadius: '6px', fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                          ⚠️ Hay una diferencia faltante de <strong>{money(item.monetaryDifference)}</strong> sin registrar. Por favor ingrese el efectivo antes de cerrar, o justifique el faltante en las notas.
                        </div>
                      )}
                      {item.monetaryDifference < 0 && (
                        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af', padding: '0.5rem', borderRadius: '6px', fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                          ℹ️ La carga registra un sobrante de <strong>{money(Math.abs(item.monetaryDifference))}</strong>. Si se debió a un doble registro, puede anular la entrega duplicada arriba antes de cerrar.
                        </div>
                      )}
                      {item.blockingReasons.length > 0 && (
                        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', padding: '0.65rem 0.85rem', borderRadius: '6px', fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                          🚫 <strong>Cierre bloqueado:</strong> Debe resolver los {item.blockingReasons.length} pendiente(s) operativos indicados arriba (como revisión de clientes o pagos) para poder cerrar.
                        </div>
                      )}
                      {pendingLocalOperations > 0 && (
                        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: '0.5rem', borderRadius: '6px', fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                          ⏳ <strong>Sincronización pendiente:</strong> Debe sincronizar {pendingLocalOperations} operación(es) local(es) antes de cerrar.
                        </div>
                      )}
                      <label>
                        Notas de cierre
                        <input
                          placeholder="Revisado y conforme / Detalle de liquidación"
                          value={closeNotes[item.routeLoadId] ?? ''}
                          onChange={event => setCloseNotes(current => ({ ...current, [item.routeLoadId]: event.target.value }))}
                        />
                      </label>
                      <button
                        className="primary"
                        disabled={isClosingThis || pendingLocalOperations > 0 || item.blockingReasons.length > 0}
                        onClick={() => handleRequestClose(item)}
                      >
                        {isClosingThis ? 'Cerrando...' : 'Cerrar liquidación'}
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* CORRECCIÓN ADMINISTRATIVA PARA CARGAS YA CERRADAS CON FALTANTE */}
              {isClosed && canReceiveCash && item.monetaryDifference > 0 && (
                <div
                  style={{
                    border: '1.5px solid #f59e0b',
                    background: '#fffbeb',
                    borderRadius: '8px',
                    padding: '1rem',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                    <span style={{ fontSize: '1.2rem' }}>⚠️</span>
                    <strong style={{ color: '#92400e', fontSize: '0.95rem' }}>
                      Liquidación cerrada con faltante de {money(item.monetaryDifference)}
                    </strong>
                  </div>
                  <p style={{ margin: '0 0 0.75rem 0', fontSize: '0.85rem', color: '#78350f', lineHeight: '1.4' }}>
                    Si el efectivo físico fue entregado por el vendedor y no se registró antes de dar clic en cerrar, puede asentar la entrega de efectivo a continuación para cuadrar la liquidación:
                  </p>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div style={{ flex: '1', minWidth: '150px' }}>
                      <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#92400e', marginBottom: '0.2rem' }}>
                        Efectivo entregado a asentar (Q)
                      </label>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        placeholder={item.monetaryDifference.toFixed(2)}
                        value={cash[item.routeLoadId] ?? ''}
                        onChange={e => setCash(prev => ({ ...prev, [item.routeLoadId]: e.target.value }))}
                        style={{ width: '100%', padding: '0.45rem', borderRadius: '4px', border: '1px solid #d97706' }}
                      />
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setCash(prev => ({ ...prev, [item.routeLoadId]: item.monetaryDifference.toFixed(2) }))}
                      style={{ padding: '0.45rem 0.75rem', fontSize: '0.85rem' }}
                    >
                      Copiar faltante ({money(item.monetaryDifference)})
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={isDeliveringThis || !Number(cash[item.routeLoadId])}
                      onClick={() => deliver.mutate(item.routeLoadId)}
                      style={{ padding: '0.45rem 1rem', background: '#059669', borderColor: '#059669', color: '#ffffff' }}
                    >
                      {isDeliveringThis ? 'Asentando...' : 'Asentar efectivo y cuadrar'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </article>
          );
        })}
      </div>
    </section>
  </main>;
}
