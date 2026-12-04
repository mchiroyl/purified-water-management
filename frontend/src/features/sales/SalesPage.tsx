import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../app/PageHeader';
import { useState, useEffect, useMemo, useRef, Fragment, type FormEvent } from 'react';
import {
  Droplets,
  CreditCard,
  Zap,
  Star,
  Tag,
  MapPin,
  AlertTriangle,
  RotateCcw,
  CheckCircle2,
  FileText,
  Plus,
  Receipt,
  UserPlus,
  Phone,
  Banknote,
  ArrowRightLeft,
  Search,
  Filter,
  ShieldAlert,
  Camera,
  Trash2,
  Clock,
  X,
  ImageIcon,
  Package,
  RefreshCw,
} from 'lucide-react';
import { apiBlob, apiRequest } from '../../services/apiClient';
import { openMobileDatabase, type GeoLocationSnapshot } from '../../offline/mobileDatabase';
import {
  downloadAndSaveRoutePackage,
  getStoredRoutePackageStatus,
  resolveOfflinePrice,
  type RoutePackageStatus,
} from '../../offline/routePackageSync';
import { captureCurrentLocation, getLastKnownLocation } from '../../services/geolocation';
import { cacheReceipt, findCachedReceipt, markReceiptPending } from './receiptOffline';
import { downloadReceiptFile, shareReceiptFile } from './receiptSharing';
import { useOptionalSession } from '../auth/SessionContext';
import { COMPANY_CONFIG_QUERY_KEY, companyConfigQueryOptions } from '../company/companyConfigQuery';
import { queueProvisionalCustomer } from '../routes/provisionalCustomerOffline';
import { CustomerHousePhotoModal } from '../routes/CustomerHousePhotoModal';
import { compressHousePhoto, uploadOrQueueHousePhoto } from '../routes/housePhotoHelper';
import { connectionManager } from '../connectivity/ConnectionManager';
import { queueSale, type SaleOfflineItemInput, type SaleOfflinePaymentInput } from './saleOffline';
import { useConnection } from '../connectivity/ConnectionContext';
import { notifyOutboxChanged } from '../../offline/SyncContext';
import { CustomerCombobox } from './CustomerCombobox';
import type { JugBalanceResponse } from '../jugs/types';
import type { CreditBalanceResponse, CreditPaymentMethod, CreditPaymentResponse } from '../credit/types';
import { fetchAndDownloadCreditVoucher, fetchAndShareCreditVoucher, shareCreditVoucherFile } from '../credit/creditVoucherSharing';
import type { DailyItineraryRunResponse, DailyItineraryStopResponse } from '../routes/types';
import { daysAgoLocalDate } from '../../utils/dateInput';
import { formatWholeUnits, toWholeInt } from '../../utils/formatUnits';

type Route = { id: string; code: string; name: string; status: string };
type Customer = {
  id: string;
  code: string;
  name: string;
  status: string;
  routeId?: string;
  customerType: string;
  creditAllowed: boolean;
  creditLimit: number;
  currentBalance: number;
  registrationState?: string;
  addressReference?: string;
  contactName?: string;
  phone?: string;
  whatsapp?: string;
  confirmedLatitude?: number | null;
  confirmedLongitude?: number | null;
  housePhotoFileId?: string | null;
  housePhotoUrl?: string | null;
};
type Presentation = { id: string; code: string; name: string; active: boolean; productId?: string; conversionFactor?: number };
type Product = { id: string; code: string; name: string; active: boolean; controlsInventory: boolean; presentations: Presentation[] };
type PriceTier = { id: string; presentationId: string; minimumBaseUnits: number; maximumBaseUnits?: number; unitPrice: number };
type PriceVersion = { id: string; versionNumber: number; status: string; tiers: PriceTier[] };
type PriceList = { id: string; code: string; name: string; status: string; currencyCode: string; versions: PriceVersion[] };

function resolveLocalPrice(presentationId?: string, quantity = 1, lists?: PriceList[], conversionFactor = 1): number {
  if (!lists || !presentationId) return 0;
  const baseQty = quantity * (conversionFactor || 1);
  for (const list of lists) {
    if (list.status !== 'ACTIVE') continue;
    for (const version of list.versions || []) {
      if (version.status !== 'ACTIVE') continue;
      const matchingTier = version.tiers
        ?.filter(t => t.presentationId === presentationId)
        ?.sort((a, b) => b.minimumBaseUnits - a.minimumBaseUnits)
        ?.find(t => baseQty >= t.minimumBaseUnits && (!t.maximumBaseUnits || baseQty <= t.maximumBaseUnits));
      if (matchingTier) {
        return Number(matchingTier.unitPrice || 0);
      }
      const baseTier = version.tiers?.find(t => t.presentationId === presentationId);
      if (baseTier) {
        return Number(baseTier.unitPrice || 0);
      }
    }
  }
  return 0;
}
type SaleItem = { id: string; productName: string; presentationName: string; presentationQuantity: number; quantityBaseUnits: number; unitPrice: number; lineTotal: number; priceSource: string };
type Payment = { id: string; method: string; amount: number; status: string; reference: string; bank: string };
type Sale = { id: string; documentNumber: string; routeCode: string; routeName: string; sellerName: string; customerCode: string; customerName: string; status: string; subtotal: number; total: number; currencyCode: string; createdAt: string; items: SaleItem[]; payments?: Payment[]; pendingTransferAmount?: number; rejectedTransferAmount?: number; creditAmount?: number; routeId?: string; customerId?: string; originType?: string };
type ItemForm = { presentationId: string; quantity: number };
type PaymentForm = { method: string; amount: string; reference: string; bank: string; evidenceReference: string };
type LoadItem = { id: string; productId: string; productCode: string; productName: string; baseUnitCode: string; quantityBaseUnits: number };
type RouteLoad = { id: string; loadNumber: string; routeId: string; routeCode: string; routeName: string; status: string; sellerReceivedByUsername?: string; createdByUsername: string; items: LoadItem[] };
type InventoryLocation = { id: string; code: string; name: string; locationType: string; active: boolean };

type SaleGroup = {
  key: string;
  routeCode?: string;
  routeName: string;
  sellerName: string;
  dateKey: string;
  dateFormatted: string;
  totalAmount: number;
  sales: Sale[];
};

function getSaleDateInfo(isoDateStr: string) {
  try {
    const d = new Date(isoDateStr);
    if (isNaN(d.getTime())) {
      return { dateKey: '0000-00-00', dateFormatted: 'Fecha no registrada' };
    }
    const dateKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Guatemala',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);

    const dateFormatted = new Intl.DateTimeFormat('es-GT', {
      timeZone: 'America/Guatemala',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d);

    return { dateKey, dateFormatted };
  } catch {
    return { dateKey: '0000-00-00', dateFormatted: 'Fecha no registrada' };
  }
}

const money = (value: number) => `Q${Number(value).toFixed(2)}`;
const newPayment = (method = 'CASH'): PaymentForm => ({ method, amount: '', reference: '', bank: '', evidenceReference: '' });

type SaleLocation = { latitude: number; longitude: number; accuracyMeters: number | null; capturedAt: string; persistedAt: string };

// ── Banner contextual de cliente ────────────────────────────────────────────
// ── Banner contextual de cliente ────────────────────────────────────────────
function CustomerContextBanner({
  customerId,
  customer,
  jugBalance,
  creditBalance,
  jugLoading,
  creditLoading,
  onToggleJugReturn,
  onToggleAbono,
  isJugReturnOpen,
  isAbonoOpen,
}: {
  customerId: string;
  customer?: Customer;
  jugBalance: JugBalanceResponse | undefined;
  creditBalance: CreditBalanceResponse | undefined;
  jugLoading: boolean;
  creditLoading: boolean;
  onToggleJugReturn: () => void;
  onToggleAbono: () => void;
  isJugReturnOpen: boolean;
  isAbonoOpen: boolean;
}) {
  if (!customerId) return null;
  const isProvisional = (customer?.customerType === 'OCCASIONAL' || customer?.registrationState === 'PROVISIONAL') && !customer?.creditAllowed;
  if (jugLoading || creditLoading) {
    return (
      <div className="customer-context-banner loading">
        <span className="muted" style={{ fontSize: '0.82rem' }}>Consultando situación del cliente…</span>
      </div>
    );
  }
  const hasJugs = (jugBalance?.jugsOutstanding ?? 0) > 0;
  const creditDebt = Number(creditBalance?.currentBalance ?? 0);
  const available = Number(creditBalance?.availableCredit ?? 0);
  const hasDebt = creditDebt > 0;
  const creditExhausted = hasDebt && available <= 0;
  return (
    <div className="customer-context-banner" style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
      {isProvisional && (
        <div className="context-row" style={{ background: '#fefce8', color: '#854d0e', border: '1px solid #fef08a', padding: '0.45rem 0.65rem', borderRadius: '0.45rem', fontSize: '0.84rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <Zap size={15} strokeWidth={2} style={{ color: '#ca8a04', flexShrink: 0 }} />
          <span><strong>Cliente Provisional en Ruta:</strong> Aplica tarifa estándar de lista general. Venta al contado o transferencia (crédito no disponible).</span>
        </div>
      )}
      {hasJugs ? (
        <div className="context-row jug-warning" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem', background: '#fffbeb', border: '1px solid #fde68a', padding: '0.45rem 0.65rem', borderRadius: '0.45rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Droplets size={15} strokeWidth={2} style={{ color: '#d97706' }} />
            <span style={{ fontSize: '0.85rem' }}>Garrafones prestados: <strong>{jugBalance!.jugsOutstanding}</strong> — pendientes de devolver o cobrar.</span>
          </div>
          <button type="button" className="secondary" style={{ fontSize: '0.8rem', padding: '0.2rem 0.55rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }} onClick={onToggleJugReturn}>
            <RotateCcw size={13} strokeWidth={2} />
            {isJugReturnOpen ? 'Cerrar devolución' : 'Devolver garrafones'}
          </button>
        </div>
      ) : (
        <div className="context-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem', background: '#f8fafc', border: '1px solid #e2e8f0', color: '#475569', padding: '0.45rem 0.65rem', borderRadius: '0.45rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Droplets size={15} strokeWidth={2} style={{ color: '#64748b' }} />
            <span style={{ fontSize: '0.85rem' }}>Garrafones prestados: <strong>0</strong> (al día, sin envases pendientes).</span>
          </div>
        </div>
      )}
      {hasDebt && (
        <div className={`context-row ${creditExhausted ? 'credit-blocked' : 'credit-info'}`} style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.4rem',
          padding: '0.45rem 0.65rem',
          borderRadius: '0.45rem',
          background: creditExhausted ? '#fef2f2' : '#eff6ff',
          border: `1px solid ${creditExhausted ? '#fecaca' : '#bfdbfe'}`
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            {creditExhausted ? <ShieldAlert size={15} strokeWidth={2} style={{ color: '#b91c1c' }} /> : <CreditCard size={15} strokeWidth={2} style={{ color: '#1d4ed8' }} />}
            <span style={{ fontSize: '0.85rem' }}>
              {creditExhausted ? <strong>Crédito agotado — </strong> : null}
              Saldo deudor: <strong>Q{creditDebt.toFixed(2)}</strong> · Disponible: <strong>Q{available.toFixed(2)}</strong> de Q{Number(creditBalance?.creditLimit ?? 0).toFixed(2)} límite.
            </span>
          </div>
          <button type="button" className="secondary" style={{ fontSize: '0.8rem', padding: '0.2rem 0.55rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }} onClick={onToggleAbono}>
            <CreditCard size={13} strokeWidth={2} />
            {isAbonoOpen ? 'Cerrar abono' : 'Registrar abono'}
          </button>
        </div>
      )}
    </div>
  );
}

// ── Badge de precio en vivo (Especial vs General) ───────────────────────────
type PriceDecisionResponse = { unitPrice: number; source: string; priceVersionId?: string; priceTierId?: string; specialPriceId?: string };

function ItemPriceBadge({
  customerId,
  presentationId,
  quantity,
  conversionFactor = 1,
  fallbackPrice,
}: {
  customerId?: string;
  presentationId?: string;
  quantity: number;
  conversionFactor?: number;
  fallbackPrice?: number;
}) {
  const [offlinePrice, setOfflinePrice] = useState<{ unitPrice: number; isSpecial: boolean } | null>(null);
  const quantityBaseUnits = quantity * (conversionFactor || 1);

  useEffect(() => {
    let cancelled = false;
    if (!customerId || !presentationId || quantity <= 0) {
      setOfflinePrice(null);
      return;
    }
    void resolveOfflinePrice(customerId, presentationId, quantity).then(res => {
      if (!cancelled) {
        if (res) {
          setOfflinePrice({ unitPrice: res.unitPrice, isSpecial: res.isSpecial });
        } else {
          setOfflinePrice(null);
        }
      }
    });
    return () => { cancelled = true; };
  }, [customerId, presentationId, quantity]);

  const query = useQuery({
    queryKey: ['pricing', 'resolve', customerId, presentationId, quantityBaseUnits],
    enabled: Boolean(customerId && presentationId && quantity > 0 && navigator.onLine),
    queryFn: () => apiRequest<PriceDecisionResponse>('/pricing/resolve', {
      method: 'POST',
      body: JSON.stringify({ customerId, presentationId, quantityBaseUnits })
    }),
    staleTime: 30_000
  });

  if (!customerId || !presentationId || quantity <= 0) return null;

  // Mientras consulta al servidor, si hay precio especial local lo muestra; si no, evita mostrar falsamente Precio General
  if (query.isLoading && !offlinePrice?.isSpecial) {
    return <span className="muted" style={{ fontSize: '0.82rem', padding: '0.2rem 0' }}>Consultando precio autorizado…</span>;
  }

  const unitPrice = query.data ? Number(query.data.unitPrice || 0) : (offlinePrice?.unitPrice || Number(fallbackPrice || 0));
  if (!unitPrice) return null;

  const isSpecial = query.data ? query.data.source === 'CUSTOMER_SPECIAL_PRICE' : (offlinePrice?.isSpecial ?? false);
  const lineTotal = unitPrice * quantity;

  return (
    <div style={{
      display: 'inline-flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: '0.45rem',
      padding: '0.35rem 0.75rem',
      borderRadius: '0.55rem',
      fontSize: '0.84rem',
      fontWeight: 600,
      background: isSpecial ? '#fef9c3' : '#f1f5f9',
      color: isSpecial ? '#854d0e' : '#334155',
      border: `1px solid ${isSpecial ? '#facc15' : '#cbd5e1'}`,
      marginTop: '0.35rem',
      width: 'fit-content'
    }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
        {isSpecial ? <Star size={13} strokeWidth={2.5} style={{ color: '#ca8a04' }} /> : <Tag size={13} strokeWidth={2} />}
        {isSpecial ? 'Precio Especial asignado:' : 'Precio General de lista:'}
      </span>
      <strong>Q{unitPrice.toFixed(2)} c/u</strong>
      <span>· Subtotal: <strong>Q{lineTotal.toFixed(2)}</strong></span>
    </div>
  );
}

// ── Mini-formulario de abono inline ────────────────────────────────────────
function InlineAbonoForm({
  customerId,
  routeId,
  customerName,
  customerPhone,
  onDone,
  onSuccessToast,
}: {
  customerId: string;
  routeId: string;
  customerName?: string;
  customerPhone?: string;
  onDone: () => void;
  onSuccessToast?: (toast: { title: string; message: string; icon?: string }) => void;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<CreditPaymentMethod>('CASH');
  const [reference, setReference] = useState('');
  const [bank, setBank] = useState('');
  const [abonoError, setAbonoError] = useState('');
  const [createdPayment, setCreatedPayment] = useState<CreditPaymentResponse | null>(null);
  const [cachedVoucherBlob, setCachedVoucherBlob] = useState<Blob | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  // Pre-cargar el PDF del comprobante en cuanto se registra el pago para que el toque del usuario sea 100% síncrono
  useEffect(() => {
    if (createdPayment?.id) {
      apiBlob(`/credit/payments/${createdPayment.id}/voucher`)
        .then(setCachedVoucherBlob)
        .catch(err => console.warn('Pre-carga de comprobante:', err));
    }
  }, [createdPayment?.id]);

  const abono = useMutation({
    mutationFn: () =>
      apiRequest<CreditPaymentResponse>('/credit/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId,
          routeId: routeId || undefined,
          amount: Number(amount),
          paymentMethod: method,
          reference: method === 'TRANSFER' ? reference : undefined,
          bank: method === 'TRANSFER' ? bank : undefined,
        }),
      }),
    onSuccess: (res) => {
      setCreatedPayment(res);
      const formattedAmount = `Q${Number(amount).toFixed(2)}`;
      const methodLabel = method === 'CASH' ? 'en efectivo y aplicado al saldo' : 'por transferencia bancaria (pendiente de verificación)';
      const msg = `Abono de ${formattedAmount} ${methodLabel}${customerName ? ` para ${customerName}` : ''} procesado con éxito.`;
      void queryClient.invalidateQueries({ queryKey: ['credit'] });
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      void queryClient.invalidateQueries({ queryKey: ['settlements'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['route-loads'] });
      if (onSuccessToast) {
        onSuccessToast({
          title: 'Abono registrado',
          message: msg,
          icon: '💳',
        });
      }
    },
    onError: (err: Error) => setAbonoError(err.message || 'Error al registrar el abono.'),
  });

  if (createdPayment) {
    const voucherNumber = `AB-${createdPayment.id.slice(0, 8).toUpperCase()}`;
    return (
      <div
        className="inline-abono-form"
        style={{
          marginTop: '0.5rem',
          background: '#f0fdf4',
          border: '1.5px solid #86efac',
          borderRadius: '8px',
          padding: '0.85rem 1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.4rem' }}>
          <span style={{ fontSize: '1.4rem' }}>✅</span>
          <div>
            <strong style={{ fontSize: '0.96rem', color: '#166534', display: 'block' }}>
              ¡Abono registrado exitosamente!
            </strong>
            <span style={{ fontSize: '0.82rem', color: '#15803d' }}>
              Comprobante: <strong>{voucherNumber}</strong> · Monto: <strong>Q{createdPayment.amount.toFixed(2)}</strong> ({createdPayment.paymentMethod === 'CASH' ? 'Efectivo' : 'Transferencia'})
            </span>
          </div>
        </div>

        {customerName && (
          <p style={{ margin: '0.2rem 0 0.6rem 0', fontSize: '0.83rem', color: '#374151' }}>
            Cliente: <strong>{customerName}</strong> {customerPhone ? `· 📞 ${customerPhone}` : ''}
          </p>
        )}

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.5rem' }}>
          <button
            type="button"
            className="primary"
            style={{
              backgroundColor: '#16a34a',
              borderColor: '#15803d',
              fontSize: '0.85rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              fontWeight: 600,
            }}
            disabled={isSharing}
            onClick={async () => {
              try {
                setIsSharing(true);
                const shareDetails = {
                  voucherNumber,
                  customerName: customerName || createdPayment.customerName || 'Cliente',
                  amount: createdPayment.amount,
                  customerPhone,
                };
                if (cachedVoucherBlob) {
                  await shareCreditVoucherFile(cachedVoucherBlob, shareDetails);
                } else {
                  await fetchAndShareCreditVoucher(createdPayment.id, shareDetails);
                }
              } catch (e: any) {
                console.warn('Error al compartir comprobante:', e);
                // Si la API del navegador falla, abrir WhatsApp directamente sin alerta técnica
                const cleanPhone = customerPhone ? customerPhone.replace(/\D/g, '') : '';
                const waTarget = cleanPhone ? (cleanPhone.length === 8 ? `502${cleanPhone}` : cleanPhone) : '';
                const waText = `Hola ${customerName || 'Cliente'}. Adjunto su comprobante de abono ${voucherNumber} por un monto de Q ${createdPayment.amount.toFixed(2)} de la purificadora de agua.`;
                window.open(`https://wa.me/${waTarget}?text=${encodeURIComponent(waText)}`, '_blank', 'noopener,noreferrer');
              } finally {
                setIsSharing(false);
              }
            }}
          >
            <span>📲</span> {isSharing ? 'Preparando…' : 'Enviar por WhatsApp'}
          </button>

          <button
            type="button"
            className="secondary"
            style={{
              fontSize: '0.85rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
            }}
            disabled={isDownloading}
            onClick={async () => {
              try {
                setIsDownloading(true);
                await fetchAndDownloadCreditVoucher(createdPayment.id);
              } catch (e: any) {
                alert('No se pudo descargar el comprobante: ' + (e?.message || 'Error'));
              } finally {
                setIsDownloading(false);
              }
            }}
          >
            <span>📄</span> {isDownloading ? 'Descargando…' : 'Descargar PDF'}
          </button>

          <button
            type="button"
            className="secondary"
            style={{
              fontSize: '0.85rem',
              fontWeight: 600,
              marginLeft: 'auto',
            }}
            onClick={onDone}
          >
            ✓ Listo / Continuar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="inline-abono-form" style={{ marginTop: '0.5rem', background: '#eff6ff', border: '1px solid #bfdbfe' }}>
      <strong style={{ fontSize: '0.88rem', display: 'block', marginBottom: '0.4rem', color: '#1e40af' }}>
        💳 Registrar abono al crédito {customerName ? `de ${customerName}` : ''}
      </strong>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ fontSize: '0.85rem' }}>Monto<input type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} style={{ width: '6rem', marginLeft: '0.3rem' }} /></label>
        <label style={{ fontSize: '0.85rem' }}>Medio<select value={method} onChange={e => setMethod(e.target.value as CreditPaymentMethod)} style={{ marginLeft: '0.3rem' }}><option value="CASH">Efectivo</option><option value="TRANSFER">Transferencia</option></select></label>
        {method === 'TRANSFER' && <><label style={{ fontSize: '0.85rem' }}>Referencia<input value={reference} onChange={e => setReference(e.target.value)} style={{ width: '7rem', marginLeft: '0.3rem' }} /></label><label style={{ fontSize: '0.85rem' }}>Banco<input value={bank} onChange={e => setBank(e.target.value)} style={{ width: '7rem', marginLeft: '0.3rem' }} /></label></>}
        <button type="button" className="primary" style={{ fontSize: '0.85rem' }} disabled={abono.isPending || !amount || Number(amount) <= 0} onClick={() => { setAbonoError(''); abono.mutate(); }}>{abono.isPending ? 'Registrando…' : 'Confirmar abono'}</button>
        <button type="button" className="secondary" style={{ fontSize: '0.85rem' }} onClick={onDone}>Cancelar</button>
      </div>
      {abonoError && <div className="alert error" style={{ marginTop: '0.4rem', fontSize: '0.82rem' }}>{abonoError}</div>}
    </div>
  );
}

// ── Mini-formulario de devolución de garrafones inline ───────────────────────
function InlineJugReturnForm({
  customerId,
  routeId,
  customerName,
  maxReturnable,
  onDone,
  onSuccessToast,
}: {
  customerId: string;
  routeId: string;
  customerName?: string;
  maxReturnable?: number;
  onDone: () => void;
  onSuccessToast?: (toast: { title: string; message: string; icon?: string }) => void;
}) {
  const queryClient = useQueryClient();
  const session = useOptionalSession();
  const [quantity, setQuantity] = useState(maxReturnable && maxReturnable > 0 ? Math.min(maxReturnable, 1) : 1);
  const [notes, setNotes] = useState('');
  const [returnError, setReturnError] = useState('');
  const [returnSuccess, setReturnSuccess] = useState('');

  const returnJug = useMutation({
    mutationFn: async () => {
      const isOfflineMode = typeof navigator !== 'undefined' && !navigator.onLine;

      const saveOffline = async () => {
        const { openMobileDatabase } = await import('../../offline/mobileDatabase');
        const db = await openMobileDatabase();
        const clientOperationId = crypto.randomUUID();
        const effectiveDeviceId = session?.user?.deviceId || 'browser-device';
        await db.put('outboxOperations', {
          clientOperationId,
          deviceId: effectiveDeviceId,
          entityType: 'JUG_EVENT',
          operationType: 'CREATE',
          aggregateLocalId: clientOperationId,
          payload: {
            customerId,
            routeId: routeId || undefined,
            eventType: 'RETURNED',
            quantity: Number(quantity),
            notes: notes.trim() || 'Devolución de garrafones vacíos',
          },
          dependencies: [],
          status: 'PENDING',
          retryCount: 0,
          lastErrorCode: null,
          lastErrorMessage: null,
          nextAttemptAt: null,
          createdAtLocal: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        const { notifyOutboxChanged } = await import('../../offline/SyncContext');
        notifyOutboxChanged();
        return { isOffline: true };
      };

      if (isOfflineMode) {
        return saveOffline();
      }

      try {
        return await apiRequest('/jugs/events', {
          method: 'POST',
          body: JSON.stringify({
            customerId,
            routeId: routeId || undefined,
            eventType: 'RETURNED',
            quantity: Number(quantity),
            notes: notes.trim() || 'Devolución de garrafones vacíos',
          }),
        });
      } catch (err: any) {
        if (
          err instanceof TypeError ||
          (err?.message && (err.message.includes('fetch') || err.message.includes('espera') || err.message.includes('local') || err.message.includes('solicitud')))
        ) {
          return saveOffline();
        }
        throw err;
      }
    },
    onSuccess: (data: any) => {
      const wasOffline = data?.isOffline;
      const msg = wasOffline
        ? `Devolución de ${quantity} garrafón(es) guardada en este dispositivo. Se sincronizará automáticamente al tener señal.`
        : `Se registró exitosamente la devolución de ${quantity} garrafón(es) vacío(s)${customerName ? ` para ${customerName}` : ''}.`;
      setReturnSuccess(wasOffline ? `📦 ${msg}` : `✅ ${msg}`);
      void queryClient.invalidateQueries({ queryKey: ['jugs'] });
      if (onSuccessToast) {
        onSuccessToast({
          title: wasOffline ? 'Devolución guardada localmente' : 'Devolución de garrafones procesada',
          message: msg,
          icon: wasOffline ? '📦' : '🧴',
        });
      }
      setTimeout(onDone, 2000);
    },
    onError: (err: Error) => setReturnError(err.message || 'Error al registrar la devolución.'),
  });

  return (
    <div className="inline-abono-form" style={{ marginTop: '0.5rem', background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
      <strong style={{ fontSize: '0.88rem', display: 'block', marginBottom: '0.4rem', color: '#166534' }}>
        🧴 Registrar devolución de garrafones vacíos {customerName ? `de ${customerName}` : ''}
      </strong>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ fontSize: '0.85rem' }}>
          Cantidad devuelta:
          <input
            type="number"
            min="1"
            max={maxReturnable && maxReturnable > 0 ? maxReturnable : undefined}
            step="1"
            value={quantity}
            onChange={e => setQuantity(Math.max(1, Number(e.target.value)))}
            style={{ width: '5rem', marginLeft: '0.3rem' }}
          />
        </label>
        <label style={{ fontSize: '0.85rem' }}>
          Nota:
          <input
            type="text"
            placeholder="Opcional"
            value={notes}
            onChange={e => setNotes(e.target.value)}
            style={{ width: '9rem', marginLeft: '0.3rem' }}
          />
        </label>
        <button
          type="button"
          className="primary"
          style={{ fontSize: '0.85rem' }}
          disabled={returnJug.isPending || quantity < 1}
          onClick={() => { setReturnError(''); returnJug.mutate(); }}
        >
          {returnJug.isPending ? 'Registrando…' : 'Confirmar devolución'}
        </button>
        <button type="button" className="secondary" style={{ fontSize: '0.85rem' }} onClick={onDone}>
          Cancelar
        </button>
      </div>
      {returnError && <div className="alert error" style={{ marginTop: '0.4rem', fontSize: '0.82rem' }}>{returnError}</div>}
      {returnSuccess && <div className="alert success" style={{ marginTop: '0.4rem', fontSize: '0.82rem' }}>{returnSuccess}</div>}
    </div>
  );
}


export function SalesPage({
  canSell,
  canViewLocation,
  view,
  deviceId,
  sellerId,
}: {
  canSell: boolean;
  canViewLocation: boolean;
  view?: 'create' | 'list';
  deviceId?: string;
  sellerId?: string;
}) {
  const currentView = view ?? (canSell ? 'create' : 'list');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useOptionalSession();
  const { snapshot } = useConnection();
  const user = session?.user;
  const isAdmin = Boolean(user?.roles.includes('ADMINISTRADOR'));
  const isAdminOrSupervisor = Boolean(user?.roles.some(r => r === 'ADMINISTRADOR' || r === 'SUPERVISOR' || r === 'BODEGA'));
  const canDeleteHousePhoto = isAdmin;
  const isCreditAdmin = Boolean(user?.roles.includes('ADMINISTRADOR_CREDITO'));
  const isSeller = Boolean(user?.roles.includes('VENDEDOR') && !isAdminOrSupervisor);

  const companyConfigQuery = useQuery({
    ...companyConfigQueryOptions,
    refetchOnMount: 'always',
  });
  const canCaptureHousePhoto =
    isAdmin ||
    (Boolean(user?.roles.includes('VENDEDOR')) && Boolean(companyConfigQuery.data?.allowSellerHousePhotoRegistration)) ||
    (!user && Boolean(companyConfigQuery.data?.allowSellerHousePhotoRegistration));
  const [photoModalCustomer, setPhotoModalCustomer] = useState<Customer | null>(null);

  // ── Modalidad de Venta: Reparto en Ruta vs Venta Directa en Mostrador / Oficina ──
  const [saleOrigin, setSaleOrigin] = useState<'ROUTE' | 'DIRECT_OFFICE'>('ROUTE');
  const [warehouseLocationId, setWarehouseLocationId] = useState('');
  const [isRetroactive, setIsRetroactive] = useState(false);
  const [retroactiveDate, setRetroactiveDate] = useState('');
  const [selectedRetroactiveLoadId, setSelectedRetroactiveLoadId] = useState('');

  const inventoryLocations = useQuery({
    queryKey: ['inventory', 'locations'],
    queryFn: () => apiRequest<InventoryLocation[]>('/inventory/locations'),
    enabled: isAdminOrSupervisor,
    staleTime: 60_000,
  });

  const warehouseLocations = useMemo(() => {
    return inventoryLocations.data?.filter(l => l.locationType === 'WAREHOUSE' && l.active) ?? [];
  }, [inventoryLocations.data]);

  useEffect(() => {
    if (warehouseLocations.length > 0 && !warehouseLocationId) {
      setWarehouseLocationId(warehouseLocations[0].id);
    }
  }, [warehouseLocations, warehouseLocationId]);
  const effectiveDeviceId = deviceId ?? session?.user?.deviceId ?? 'browser-device';
  const effectiveSellerId = sellerId ?? session?.user?.id ?? '';
  const [salesRange, setSalesRange] = useState<'today' | '7d' | '30d' | 'all'>('7d');
  const salesEndpoint = useMemo(() => {
    const today = daysAgoLocalDate(0);
    if (salesRange === 'today') return `/sales?from=${today}&to=${today}`;
    if (salesRange === '7d') return `/sales?from=${daysAgoLocalDate(7)}&to=${today}`;
    if (salesRange === '30d') return `/sales?from=${daysAgoLocalDate(30)}&to=${today}`;
    return '/sales?limit=1000';
  }, [salesRange]);
  const sales = useQuery({
    queryKey: ['sales', salesRange],
    queryFn: () => apiRequest<Sale[]>(salesEndpoint),
    enabled: currentView === 'list',
    staleTime: 60_000,
  });
  const localSalesQuery = useQuery({
    queryKey: ['localSales', snapshot.state],
    queryFn: async () => {
      try {
        const db = await openMobileDatabase();
        const [localSalesList, provCusts] = await Promise.all([
          db.getAll('localSales'),
          db.getAll('provisionalCustomers'),
        ]);
        const provMap = new Map(provCusts.map(c => [c.localCustomerId, c.name]));
        return localSalesList
          .filter(s => s.syncStatus !== 'SYNCED' && !s.serverSaleId)
          .map(s => ({
            ...s,
            customerName: s.customerName || (s.customerId ? provMap.get(s.customerId) : undefined) || 'Cliente',
          }));
      } catch {
        return [];
      }
    },
    staleTime: 5_000,
  });
  const routes = useQuery({
    queryKey: ['routes'],
    queryFn: async () => {
      try {
        return await apiRequest<Route[]>('/routes');
      } catch (err) {
        try {
          const db = await openMobileDatabase();
          const localLoads = await db.getAll('routeLoads');
          if (localLoads && localLoads.length > 0) {
            const routesMap = new Map<string, Route>();
            for (const l of localLoads) {
              if (l.routeRunId) {
                routesMap.set(l.routeRunId, {
                  id: l.routeRunId,
                  code: 'RUTA',
                  name: `Ruta ${l.routeRunId.slice(0, 8)}`,
                  status: 'ACTIVE'
                });
              }
            }
            if (routesMap.size > 0) return Array.from(routesMap.values());
          }
        } catch {}
        throw err;
      }
    },
    enabled: canSell,
    staleTime: 300_000
  });

  const customers = useQuery({
    queryKey: ['customers'],
    queryFn: async () => {
      try {
        return await apiRequest<Customer[]>('/customers');
      } catch (err) {
        try {
          const db = await openMobileDatabase();
          const localCusts = await db.getAll('customers');
          if (localCusts && localCusts.length > 0) {
            return localCusts.map(c => ({
              id: c.id,
              code: c.code,
              name: c.name,
              status: c.status,
              customerType: c.customerType,
              creditAllowed: c.creditAllowed,
              creditLimit: 0,
              currentBalance: 0,
              routeId: c.routeRunId,
              registrationState: 'CONFIRMED',
              addressReference: c.addressReference,
              phone: c.phone || undefined,
              whatsapp: c.whatsapp || undefined,
              confirmedLatitude: c.confirmedLatitude ? Number(c.confirmedLatitude) : undefined,
              confirmedLongitude: c.confirmedLongitude ? Number(c.confirmedLongitude) : undefined,
              housePhotoUrl: c.housePhotoUrl ?? undefined,
            })) as Customer[];
          }
        } catch {}
        throw err;
      }
    },
    enabled: canSell,
    staleTime: 300_000
  });

  const products = useQuery({
    queryKey: ['products'],
    queryFn: async () => {
      try {
        return await apiRequest<Product[]>('/products');
      } catch (err) {
        try {
          const db = await openMobileDatabase();
          const localProds = await db.getAll('products');
          const localPres = await db.getAll('presentations');
          if (localProds && localProds.length > 0) {
            return localProds.map(p => ({
              id: p.id,
              code: p.code,
              name: p.name,
              active: p.active,
              controlsInventory: p.tracksInventory,
              presentations: localPres.filter(pr => pr.productId === p.id).map(pr => ({
                id: pr.id,
                code: pr.code,
                name: pr.name,
                active: pr.active,
                productId: pr.productId,
                conversionFactor: Number(pr.unitsPerPresentation || 1) || 1,
              }))
            })) as Product[];
          }
        } catch {}
        throw err;
      }
    },
    enabled: canSell,
    staleTime: 300_000
  });

  const loads = useQuery({
    queryKey: ['route-loads', isRetroactive ? 'recent-30d' : 'active'],
    queryFn: async () => {
      try {
        const endpoint = isRetroactive ? `/loads?from=${daysAgoLocalDate(30)}` : '/loads?activeOnly=true';
        return await apiRequest<RouteLoad[]>(endpoint);
      } catch (err) {
        try {
          const db = await openMobileDatabase();
          const localLoads = await db.getAll('routeLoads');
          const localItems = await db.getAll('routeLoadItems');
          if (localLoads && localLoads.length > 0) {
            return localLoads.map(l => ({
              id: l.id,
              loadNumber: l.id.slice(0, 8),
              routeId: l.routeRunId,
              routeCode: 'RUTA',
              routeName: 'Ruta Local',
              status: l.status,
              createdByUsername: '',
              items: localItems.filter(it => it.routeLoadId === l.id).map(it => ({
                id: it.id,
                productId: it.presentationId,
                productCode: '',
                productName: 'Producto',
                baseUnitCode: 'UN',
                quantityBaseUnits: Number(it.quantityBaseUnits || 0),
              }))
            })) as RouteLoad[];
          }
        } catch {}
        throw err;
      }
    },
    enabled: canSell,
    staleTime: 60_000
  });

  const priceLists = useQuery({ queryKey: ['pricing', 'lists'], queryFn: () => apiRequest<PriceList[]>('/pricing/lists'), enabled: canSell, staleTime: 300_000 });
  const [searchParams] = useSearchParams();
  const [routeId, setRouteId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [visitRouteId, setVisitRouteId] = useState('');
  const [visitCustomerId, setVisitCustomerId] = useState('');

  // ── Catálogo de ruta offline y sincronización local ──────────────────────────
  const [routePackageStatus, setRoutePackageStatus] = useState<RoutePackageStatus | null>(null);
  const [isSyncingRoutePackage, setIsSyncingRoutePackage] = useState(false);
  const [routePackageError, setRoutePackageError] = useState('');

  useEffect(() => {
    const preselectCust = searchParams.get('customerId');
    if (preselectCust) {
      setCustomerId(preselectCust);
      setVisitCustomerId(preselectCust);
    }
    const preselectRoute = searchParams.get('routeId');
    if (preselectRoute) {
      setRouteId(preselectRoute);
      setVisitRouteId(preselectRoute);
    }
  }, [searchParams]);

  // Sincronizar automáticamente la selección de cliente y ruta entre Venta y Visita sin compra
  useEffect(() => {
    if (customerId && visitCustomerId !== customerId) {
      setVisitCustomerId(customerId);
    }
  }, [customerId]);

  useEffect(() => {
    if (routeId && visitRouteId !== routeId) {
      setVisitRouteId(routeId);
    }
  }, [routeId]);
  const [items, setItems] = useState<ItemForm[]>([{ presentationId: '', quantity: 1 }]);
  const [payments, setPayments] = useState<PaymentForm[]>([newPayment()]);
  const [receiptError, setReceiptError] = useState('');
  const [receiptMessage, setReceiptMessage] = useState('');
  const [locationError, setLocationError] = useState('');
  const [isCapturingLocation, setIsCapturingLocation] = useState(false);
  const [locationPanelSaleId, setLocationPanelSaleId] = useState<string | null>(null);

  // ── Agrupación y visualización de lista de ventas (Ruta + Vendedor + Fecha) ──
  const [salesSearch, setSalesSearch] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const collapseAllGroups = () => {
    const next: Record<string, boolean> = {};
    for (const g of groupedSales) {
      next[g.key] = true;
    }
    setCollapsedGroups(next);
  };

  const expandAllGroups = () => {
    setCollapsedGroups({});
  };

  const combinedSales = useMemo<Sale[]>(() => {
    const serverSales = sales.data ?? [];
    const localSales = (localSalesQuery.data ?? [])
      .filter(ls => {
        // 1. Si ya fue confirmada/sincronizada en el servidor, NO mostrar como pendiente local
        if (ls.syncStatus === 'SYNCED') return false;

        // 2. Si ya tiene serverSaleId asociado y existe en la lista de ventas del servidor
        if (ls.serverSaleId && serverSales.some(s => s.id === ls.serverSaleId)) return false;

        // 3. Si coincide con una venta del servidor por ID, correlativo local o clientReference
        if (serverSales.some(s => 
          s.id === ls.localSaleId || 
          s.documentNumber === ls.localReference ||
          (s as any).clientReference === ls.localSaleId ||
          (s as any).clientReference === ls.clientOperationId ||
          (s as any).clientReference === ls.localReference
        )) return false;

        // 4. Heurística de respaldo: Si en el servidor ya existe la venta del mismo cliente, mismo monto y fecha/hora cercana
        const lsTime = new Date(ls.occurredAtLocal).getTime();
        const duplicateOnServer = serverSales.some(s => {
          if (Math.abs(Number(s.total) - Number(ls.total)) > 0.01) return false;
          const sTime = new Date(s.createdAt).getTime();
          if (Math.abs(sTime - lsTime) > 15 * 60 * 1000) return false;

          if (s.customerId && ls.customerId && s.customerId === ls.customerId) return true;
          if (s.customerName && ls.customerName && s.customerName.trim().toLowerCase() === ls.customerName.trim().toLowerCase()) return true;
          return false;
        });
        if (duplicateOnServer) return false;

        return true;
      })
      .map(ls => {
        const saleItems: SaleItem[] = (ls.items ?? []).map((it: any, idx: number) => ({
          id: it.id || `local-it-${idx}`,
          productName: it.productName || 'Producto',
          presentationName: it.presentationName || 'Presentación',
          presentationQuantity: Number(it.presentationQuantity ?? it.quantity) || 1,
          quantityBaseUnits: Number(it.quantityBaseUnits ?? it.quantity) || 1,
          unitPrice: Number(it.unitPrice) || 0,
          lineTotal: (Number(it.presentationQuantity ?? it.quantity) || 1) * (Number(it.unitPrice) || 0),
          priceSource: 'LOCAL',
        }));

        return {
          id: ls.localSaleId,
          documentNumber: ls.localReference,
          routeCode: ls.routeCode || 'RUTA-LOC',
          routeName: ls.routeName || 'Ruta Local',
          sellerName: ls.sellerName || session?.user?.displayName || 'Vendedor',
          customerCode: ls.customerCode || 'CLI-LOC',
          customerName: ls.customerName || 'Cliente (Venta local)',
          status: 'LOCAL_PENDING',
          subtotal: Number(ls.subtotal) || Number(ls.total) || 0,
          total: Number(ls.total) || 0,
          currencyCode: ls.currencyCode || 'GTQ',
          createdAt: ls.occurredAtLocal,
          routeId: ls.routeRunId,
          customerId: ls.customerId || '',
          items: saleItems,
          payments: [{
            id: `pay-${ls.localSaleId}`,
            method: 'CASH',
            amount: Number(ls.total) || 0,
            status: 'CONFIRMED',
            reference: '',
            bank: '',
          }],
        };
      });

    return [...localSales, ...serverSales];
  }, [sales.data, localSalesQuery.data, session?.user?.displayName]);

  const groupedSales = useMemo<SaleGroup[]>(() => {
    if (!combinedSales || combinedSales.length === 0) return [];

    const query = salesSearch.trim().toLowerCase();
    const filtered = query
      ? combinedSales.filter(s =>
          (s.documentNumber && s.documentNumber.toLowerCase().includes(query)) ||
          (s.customerName && s.customerName.toLowerCase().includes(query)) ||
          (s.customerCode && s.customerCode.toLowerCase().includes(query)) ||
          (s.routeName && s.routeName.toLowerCase().includes(query)) ||
          (s.routeCode && s.routeCode.toLowerCase().includes(query)) ||
          (s.sellerName && s.sellerName.toLowerCase().includes(query))
        )
      : combinedSales;

    const map = new Map<string, SaleGroup>();

    for (const sale of filtered) {
      const isDirectOffice = sale.originType === 'DIRECT_OFFICE' || (!sale.routeCode && !sale.routeId);
      const routeCode = isDirectOffice ? 'OFICINA' : (sale.routeCode || '');
      const routeName = isDirectOffice ? 'Venta en Mostrador / Oficina' : (sale.routeName || 'Sin Ruta Asignada');
      const sellerName = isDirectOffice ? (sale.sellerName || 'Oficina Central') : (sale.sellerName || 'Sin Vendedor');
      const { dateKey, dateFormatted } = getSaleDateInfo(sale.createdAt);

      const groupKey = `${routeCode || routeName}___${sellerName}___${dateKey}`;

      if (!map.has(groupKey)) {
        map.set(groupKey, {
          key: groupKey,
          routeCode,
          routeName,
          sellerName,
          dateKey,
          dateFormatted,
          totalAmount: 0,
          sales: []
        });
      }

      const group = map.get(groupKey)!;
      group.totalAmount += Number(sale.total) || 0;
      group.sales.push(sale);
    }

    const list = Array.from(map.values()).sort((a, b) => {
      if (b.dateKey !== a.dateKey) {
        return b.dateKey.localeCompare(a.dateKey);
      }
      if (a.routeName !== b.routeName) {
        return a.routeName.localeCompare(b.routeName);
      }
      return a.sellerName.localeCompare(b.sellerName);
    });

    for (const group of list) {
      group.sales.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }

    return list;
  }, [combinedSales, salesSearch]);

  // ── Modal de Venta Confirmada y Préstamo de Garrafón ───────────────────────
  const [confirmedSaleModal, setConfirmedSaleModal] = useState<{
    sale: Sale;
    customerName: string;
    routeId: string;
    customerId: string;
    suggestedJugQty: number;
  } | null>(null);
  const [postSaleJugQty, setPostSaleJugQty] = useState(1);
  const [postSaleJugLentSuccess, setPostSaleJugLentSuccess] = useState(false);
  const [postSaleJugError, setPostSaleJugError] = useState('');

  // ── Notificación flotante de confirmación (Toast modal) ────────────────────
  const [successToast, setSuccessToast] = useState<{ title: string; message: string; icon?: string } | null>(null);

  // ── Formularios contextuales inline en formulario de Venta ─────────────────
  const [showSaleJugReturn, setShowSaleJugReturn] = useState(false);
  const [showSaleAbono, setShowSaleAbono] = useState(false);

  // ── Queries contextuales al seleccionar cliente (ventas) ────────────────────
  const saleJugBalance = useQuery({
    queryKey: ['jugs', 'balance', customerId],
    queryFn: () => apiRequest<JugBalanceResponse>(`/jugs/customers/${customerId}/balance`),
    enabled: !!customerId,
  });
  const saleCreditBalance = useQuery({
    queryKey: ['credit', 'balance', customerId],
    queryFn: () => apiRequest<CreditBalanceResponse>(`/credit/customers/${customerId}/balance`),
    enabled: !!customerId,
  });

  // ── Visita sin compra ──────────────────────────────────────────────────────
  const [visitOpen, setVisitOpen] = useState(false);
  const [visitReason, setVisitReason] = useState('NO_ESTABA');
  const [visitNote, setVisitNote] = useState('');
  const [visitCapturing, setVisitCapturing] = useState(false);
  const [visitError, setVisitError] = useState('');
  const [visitSuccess, setVisitSuccess] = useState('');
  const [showVisitAbono, setShowVisitAbono] = useState(false);
  const [showVisitJugReturn, setShowVisitJugReturn] = useState(false);

  // ── Contexto de sesión y ruta asignada al vendedor ────────────────────────
  const assignedRoute = isSeller
    ? (routes.data?.find(r => r.status === 'ACTIVE') ?? routes.data?.[0] ?? null)
    : null;

  useEffect(() => {
    if (assignedRoute) {
      if (routeId !== assignedRoute.id) {
        setRouteId(assignedRoute.id);
      }
      if (visitRouteId !== assignedRoute.id) {
        setVisitRouteId(assignedRoute.id);
      }
    }
  }, [assignedRoute, routeId, visitRouteId]);

  // ── Verificación de Itinerario Activo y Salto de Paradas ───────────────────
  const effectiveRouteId = routeId || assignedRoute?.id || '';

  useEffect(() => {
    void getStoredRoutePackageStatus(effectiveRouteId).then(setRoutePackageStatus);
  }, [effectiveRouteId]);

  const handleManualSyncCatalog = async () => {
    if (!effectiveRouteId) return;
    setIsSyncingRoutePackage(true);
    setRoutePackageError('');
    try {
      await downloadAndSaveRoutePackage(effectiveRouteId);
      const updated = await getStoredRoutePackageStatus(effectiveRouteId);
      setRoutePackageStatus(updated);
      void Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: ['customers'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
        queryClient.invalidateQueries({ queryKey: ['route-loads'] }),
        queryClient.invalidateQueries({ queryKey: ['pricing'] }),
        queryClient.invalidateQueries({ queryKey: COMPANY_CONFIG_QUERY_KEY }),
      ]);
    } catch (err) {
      setRoutePackageError(err instanceof Error ? err.message : 'Error al sincronizar catálogo offline');
    } finally {
      setIsSyncingRoutePackage(false);
    }
  };

  const hasStartedLoad = useMemo(() => {
    if (saleOrigin === 'DIRECT_OFFICE') return true;
    if (!loads.data || loads.isLoading) return true;
    return loads.data.some(l => l.status === 'STARTED' && (!routeId || l.routeId === routeId));
  }, [loads.data, loads.isLoading, routeId, saleOrigin]);

  const activeItinerary = useQuery({
    queryKey: ['itineraries', 'active', effectiveRouteId],
    queryFn: async () => {
      const url = effectiveRouteId ? `/routes/${effectiveRouteId}/itineraries/active` : '/itineraries/my-active';
      try {
        const res = await apiRequest<DailyItineraryRunResponse>(url);
        return res ?? null;
      } catch {
        return null;
      }
    },
    enabled: canSell && Boolean(effectiveRouteId || isSeller),
    staleTime: 15_000,
  });

  const currentItineraryStop = useMemo(() => {
    if (!activeItinerary.data?.stops || !customerId) return null;
    return activeItinerary.data.stops.find(s => s.customerId === customerId) || null;
  }, [activeItinerary.data, customerId]);

  const skippedPendingStops = useMemo(() => {
    if (!currentItineraryStop || !activeItinerary.data?.stops) return [];
    const currentOrder = currentItineraryStop.stopOrder || 0;
    return activeItinerary.data.stops
      .filter(s => (s.stopOrder || 0) < currentOrder && s.status === 'PENDING')
      .sort((a, b) => (a.stopOrder || 0) - (b.stopOrder || 0));
  }, [currentItineraryStop, activeItinerary.data]);

  // ── Alta rápida de cliente provisional en ruta ─────────────────────────────
  const [showProvisionalModal, setShowProvisionalModal] = useState(false);
  const [provisionalForm, setProvisionalForm] = useState({ name: '', phone: '', addressReference: '' });
  const [provisionalLoading, setProvisionalLoading] = useState(false);
  const [provisionalError, setProvisionalError] = useState('');
  const [provisionalSuccess, setProvisionalSuccess] = useState('');
  const [provisionalToastClosing, setProvisionalToastClosing] = useState(false);
  const provisionalToastTimersRef = useRef<{ fade?: number; clear?: number }>({});
  const [localProvisionalCustomers, setLocalProvisionalCustomers] = useState<Customer[]>([]);

  const clearProvisionalToastTimers = () => {
    if (provisionalToastTimersRef.current.fade !== undefined) {
      window.clearTimeout(provisionalToastTimersRef.current.fade);
    }
    if (provisionalToastTimersRef.current.clear !== undefined) {
      window.clearTimeout(provisionalToastTimersRef.current.clear);
    }
    provisionalToastTimersRef.current = {};
  };

  const dismissProvisionalToast = () => {
    clearProvisionalToastTimers();
    setProvisionalToastClosing(false);
    setProvisionalSuccess('');
  };

  const showProvisionalToast = (message: string) => {
    clearProvisionalToastTimers();
    setProvisionalToastClosing(false);
    setProvisionalSuccess(message);
    provisionalToastTimersRef.current.fade = window.setTimeout(() => {
      setProvisionalToastClosing(true);
    }, 4500);
    provisionalToastTimersRef.current.clear = window.setTimeout(() => {
      setProvisionalSuccess('');
      setProvisionalToastClosing(false);
      provisionalToastTimersRef.current = {};
    }, 4800);
  };

  useEffect(() => () => clearProvisionalToastTimers(), []);
  const provisionalPhotoInputRef = useRef<HTMLInputElement>(null);
  const [provisionalPhotoBlob, setProvisionalPhotoBlob] = useState<Blob | null>(null);
  const [provisionalPhotoPreview, setProvisionalPhotoPreview] = useState<string | null>(null);
  const [provisionalPhotoSizeKb, setProvisionalPhotoSizeKb] = useState<number | null>(null);
  const [provisionalPhotoProcessing, setProvisionalPhotoProcessing] = useState(false);

  const resetProvisionalPhoto = (revoke = true) => {
    if (revoke && provisionalPhotoPreview && provisionalPhotoPreview.startsWith('blob:')) {
      URL.revokeObjectURL(provisionalPhotoPreview);
    }
    setProvisionalPhotoBlob(null);
    setProvisionalPhotoPreview(null);
    setProvisionalPhotoSizeKb(null);
    setProvisionalPhotoProcessing(false);
    if (provisionalPhotoInputRef.current) {
      provisionalPhotoInputRef.current.value = '';
    }
  };

  const handleProvisionalPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProvisionalPhotoProcessing(true);
    setProvisionalError('');
    try {
      if (provisionalPhotoPreview && provisionalPhotoPreview.startsWith('blob:')) {
        URL.revokeObjectURL(provisionalPhotoPreview);
      }
      const compressed = await compressHousePhoto(file);
      setProvisionalPhotoBlob(compressed.blob);
      setProvisionalPhotoPreview(compressed.previewUrl);
      setProvisionalPhotoSizeKb(compressed.sizeKb);
    } catch (err) {
      setProvisionalError(err instanceof Error ? err.message : 'No se pudo procesar la fotografía de fachada.');
    } finally {
      setProvisionalPhotoProcessing(false);
    }
  };

  // ── Detección preventiva de duplicados en tiempo real (Offline y Online) ──
  const localDuplicateCandidates = useMemo(() => {
    const trimmedName = provisionalForm.name.trim().toLowerCase();
    const cleanPhone = provisionalForm.phone.replace(/\D/g, '');
    if (trimmedName.length < 3 && cleanPhone.length < 5) return [];

    const allRouteCustomers = [
      ...(customers.data?.filter(c => c.status === 'ACTIVE' && (!routeId || c.routeId === routeId)) ?? []),
      ...localProvisionalCustomers.filter(c => !routeId || c.routeId === routeId),
    ];

    return allRouteCustomers.filter(c => {
      // 1. Coincidencia por teléfono (5 o más dígitos)
      if (cleanPhone.length >= 5) {
        const cPhone = (c.phone || c.whatsapp || '').replace(/\D/g, '');
        if (cPhone.length >= 5 && (cPhone === cleanPhone || cPhone.endsWith(cleanPhone) || cleanPhone.endsWith(cPhone))) {
          return true;
        }
      }
      // 2. Coincidencia por nombre (mismo nombre normalizado o inclusión)
      if (trimmedName.length >= 3) {
        const cName = c.name.toLowerCase().trim();
        if (cName === trimmedName) return true;
        if (trimmedName.length >= 4 && (cName.includes(trimmedName) || trimmedName.includes(cName))) {
          return true;
        }
      }
      return false;
    }).slice(0, 3);
  }, [provisionalForm.name, provisionalForm.phone, customers.data, localProvisionalCustomers, routeId]);

  const handleSaveProvisional = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!routeId) return;
    setProvisionalError('');
    setProvisionalLoading(true);

    try {
      const connSnap = connectionManager.getSnapshot();
      const isOnline =
        (typeof navigator === 'undefined' || navigator.onLine) &&
        connSnap.mode !== 'FORCE_OFFLINE' &&
        connSnap.state !== 'OFFLINE';

      if (isOnline) {
        // Modo Online: registrar en el backend como cliente ocasional/provisional
        const created = await apiRequest<Customer>('/customers/occasional', {
          method: 'POST',
          body: JSON.stringify({
            routeId,
            name: provisionalForm.name.trim(),
            phone: provisionalForm.phone.trim() || undefined,
            whatsapp: provisionalForm.phone.trim() || undefined,
            addressReference: provisionalForm.addressReference.trim(),
          }),
        });

        let customerToCache: Customer = created;
        let photoNote = '';
        let keepPreview = false;

        if (provisionalPhotoBlob) {
          try {
            const photoResult = await uploadOrQueueHousePhoto({
              customerId: created.id,
              blob: provisionalPhotoBlob,
              previewDataUrl: provisionalPhotoPreview,
              deviceId: effectiveDeviceId,
            });
            if (photoResult.offline) {
              customerToCache = { ...created, housePhotoUrl: provisionalPhotoPreview };
              keepPreview = true;
              photoNote = ' Foto guardada en cola offline.';
            } else {
              customerToCache = { ...created, housePhotoUrl: `/customers/${created.id}/house-photo` };
              photoNote = ' Foto de fachada guardada.';
            }
          } catch {
            photoNote = ' Cliente creado, pero no se pudo guardar la foto; puedes subirla desde el botón Fachada.';
          }
        }

        // Actualizar caché de clientes en memoria inmediatamente
        queryClient.setQueryData<Customer[]>(['customers'], (old) => old ? [customerToCache, ...old] : [customerToCache]);
        void queryClient.invalidateQueries({ queryKey: ['customers'] });
        setCustomerId(created.id);
        showProvisionalToast(`Cliente provisional registrado: ${created.name} (${created.code}).${photoNote} Aplicando tarifa general.`);
        setShowProvisionalModal(false);
        setProvisionalForm({ name: '', phone: '', addressReference: '' });
        resetProvisionalPhoto(!keepPreview);
      } else {
        // Modo Offline: guardar en base de datos local del teléfono (IndexedDB)
        const sellerIdValue = user?.id || '';
        const deviceIdValue = user?.deviceId || '';
        const queued = await queueProvisionalCustomer({
          routeId,
          sellerId: sellerIdValue,
          deviceId: deviceIdValue,
          name: provisionalForm.name.trim(),
          phone: provisionalForm.phone.trim(),
          whatsapp: provisionalForm.phone.trim(),
          addressReference: provisionalForm.addressReference.trim(),
        });

        let keepPreview = false;
        let photoNote = '';
        if (provisionalPhotoBlob) {
          await uploadOrQueueHousePhoto({
            customerId: queued.localCustomerId,
            blob: provisionalPhotoBlob,
            previewDataUrl: provisionalPhotoPreview,
            dependencies: [queued.clientOperationId],
            deviceId: deviceIdValue || effectiveDeviceId,
          });
          keepPreview = Boolean(provisionalPhotoPreview);
          photoNote = ' Foto de fachada guardada para sincronizar.';
        }

        const localCustomer: Customer = {
          id: queued.localCustomerId,
          code: 'PROV-LOCAL',
          name: queued.name,
          status: 'ACTIVE',
          customerType: 'OCCASIONAL',
          creditAllowed: false,
          creditLimit: 0,
          currentBalance: 0,
          routeId,
          registrationState: 'PROVISIONAL',
          addressReference: queued.addressReference,
          phone: queued.normalizedPhone || undefined,
          whatsapp: queued.whatsapp ?? undefined,
          housePhotoUrl: keepPreview ? provisionalPhotoPreview : undefined,
        };

        setLocalProvisionalCustomers(prev => [localCustomer, ...prev]);
        setCustomerId(queued.localCustomerId);
        showProvisionalToast(`Cliente provisional guardado en el teléfono: ${queued.name}.${photoNote} Se sincronizará automáticamente al detectar internet.`);
        setShowProvisionalModal(false);
        setProvisionalForm({ name: '', phone: '', addressReference: '' });
        resetProvisionalPhoto(!keepPreview);
      }
    } catch (err) {
      setProvisionalError(err instanceof Error ? err.message : 'Error al registrar cliente provisional.');
    } finally {
      setProvisionalLoading(false);
    }
  };

  // ── Queries contextuales al seleccionar cliente (visita) ───────────────────
  const visitJugBalance = useQuery({
    queryKey: ['jugs', 'balance', visitCustomerId],
    queryFn: () => apiRequest<JugBalanceResponse>(`/jugs/customers/${visitCustomerId}/balance`),
    enabled: !!visitCustomerId,
  });
  const visitCreditBalance = useQuery({
    queryKey: ['credit', 'balance', visitCustomerId],
    queryFn: () => apiRequest<CreditBalanceResponse>(`/credit/customers/${visitCustomerId}/balance`),
    enabled: !!visitCustomerId,
  });

  const locationQuery = useQuery({
    queryKey: ['sale-location', locationPanelSaleId],
    queryFn: () => apiRequest<SaleLocation>(`/sales/${locationPanelSaleId}/location`),
    enabled: locationPanelSaleId !== null,
  });
  const postSaleLendMutation = useMutation({
    mutationFn: () => {
      if (!confirmedSaleModal) throw new Error('No hay venta confirmada');
      return apiRequest('/jugs/events', {
        method: 'POST',
        body: JSON.stringify({
          customerId: confirmedSaleModal.customerId,
          routeId: confirmedSaleModal.routeId,
          saleId: confirmedSaleModal.sale.id,
          eventType: 'LENT',
          quantity: Number(postSaleJugQty),
          notes: `Préstamo automático en venta ${confirmedSaleModal.sale.documentNumber}`,
        }),
      });
    },
    onSuccess: () => {
      setPostSaleJugLentSuccess(true);
      void queryClient.invalidateQueries({ queryKey: ['jugs'] });
    },
    onError: (err: Error) => setPostSaleJugError(err.message || 'Error al registrar el préstamo.'),
  });

  const handleDismissConfirmedSale = () => {
    setConfirmedSaleModal(null);
    setPostSaleJugLentSuccess(false);
    setPostSaleJugError('');
    setPostSaleJugQty(1);
    setCustomerId('');
    setIsRetroactive(false);
    setRetroactiveDate('');
    setSelectedRetroactiveLoadId('');
    setItems([{ presentationId: '', quantity: 1 }]);
    setPayments([newPayment()]);
    setShowSaleJugReturn(false);
    setShowSaleAbono(false);
    navigate('/');
  };

  function isJugPresentation(pres?: { code?: string; name?: string; product?: { code?: string; name?: string } }): boolean {
    if (!pres) return false;
    const target = `${pres.code || ''} ${pres.name || ''} ${pres.product?.code || ''} ${pres.product?.name || ''}`.toLowerCase();
    return target.includes('garraf') || target.includes('gar-') || target.includes('jug') || target.includes('20l') || target.includes('19l');
  }

  // Cargas activas en camión para filtrar las presentaciones que realmente van a bordo
  const loadedStockMap = useMemo(() => {
    if (!loads.data || loads.data.length === 0) return null;

    // Buscar cargas activas para la ruta seleccionada o del vendedor en sesión
    const routeLoads = loads.data.filter(l => 
      ['STARTED', 'RECEIVED'].includes(l.status) &&
      (!routeId || l.routeId === routeId)
    );

    const effectiveLoads = routeLoads.length > 0
      ? routeLoads
      : (isSeller
          ? loads.data.filter(l => 
              ['STARTED', 'RECEIVED'].includes(l.status) &&
              (l.sellerReceivedByUsername === user?.username || l.createdByUsername === user?.username)
            )
          : []);

    if (effectiveLoads.length === 0) {
      return null;
    }

    const map = new Map<string, { quantity: number; unit: string }>();
    for (const load of effectiveLoads) {
      for (const item of load.items || []) {
        const prev = map.get(item.productId) || { quantity: 0, unit: item.baseUnitCode || 'UN' };
        map.set(item.productId, {
          quantity: prev.quantity + Number(item.quantityBaseUnits || 0),
          unit: item.baseUnitCode || 'UN',
        });
        if (item.productCode) {
          map.set(item.productCode, {
            quantity: prev.quantity + Number(item.quantityBaseUnits || 0),
            unit: item.baseUnitCode || 'UN',
          });
        }
      }
    }
    return map;
  }, [loads.data, routeId, isSeller, user?.username]);

  const presentations = useMemo(() => {
    if (!products.data) return [];

    const activeProducts = products.data.filter(product => {
      if (!product.active || !product.controlsInventory) return false;
      // REGLA B2B: En ventas de mostrador / oficina se despacha de bodega central
      if (saleOrigin === 'DIRECT_OFFICE') return true;
      // REGLA B2B: Si hay carga activa en el camión, SOLO mostrar los productos cargados
      if (loadedStockMap !== null && loadedStockMap.size > 0) {
        return loadedStockMap.has(product.id) || loadedStockMap.has(product.code);
      }
      return true;
    });

    return activeProducts.flatMap(product => 
      product.presentations.filter(item => item.active).map(item => ({
        ...item,
        productId: product.id,
        product,
        stockInfo: saleOrigin === 'DIRECT_OFFICE' ? undefined : (loadedStockMap?.get(product.id) || loadedStockMap?.get(product.code)),
      }))
    );
  }, [products.data, loadedStockMap, saleOrigin]);

  const create = useMutation({
    mutationFn: async (location: GeoLocationSnapshot) => {
      const isProvisionalCustomer = customerId.startsWith('P-') ||
        customerId.startsWith('provisional-') ||
        availableCustomers.some(c => c.id === customerId && (c.registrationState === 'PROVISIONAL' || (c as any).isProvisional));

      const isOfflineMode = isProvisionalCustomer ||
        snapshot.mode === 'FORCE_OFFLINE' ||
        snapshot.state === 'OFFLINE' ||
        snapshot.state === 'DEGRADED' ||
        !navigator.onLine;

      const clientReference = crypto.randomUUID();
      const hasSplitPayments = payments.length > 1;
      const payloadItems: SaleOfflineItemInput[] = await Promise.all(items.map(async it => {
        const pres = presentations.find(p => p.id === it.presentationId);
        const factor = Number(pres?.conversionFactor || 1) || 1;
        const quantityBaseUnits = it.quantity * factor;
        // 1. Revisar si la consulta en vivo de React Query ya tiene el precio oficial asignado
        const livePriceData = queryClient.getQueryData<PriceDecisionResponse>([
          'pricing', 'resolve', customerId, it.presentationId, quantityBaseUnits
        ]);
        let resolvedPrice = livePriceData?.unitPrice ? Number(livePriceData.unitPrice) : 0;
        let resolvedSpecialPriceId: string | null = livePriceData?.specialPriceId ?? null;
        let resolvedPriceVersionId: string | undefined = livePriceData?.priceVersionId;
        let resolvedPriceTierId: string | null = livePriceData?.priceTierId ?? null;

        // 2. Si no, consultar el catálogo local (IndexedDB) con precios especiales del cliente
        if (!resolvedPrice) {
          const offlineDecision = await resolveOfflinePrice(customerId, it.presentationId, it.quantity);
          if (offlineDecision && offlineDecision.unitPrice > 0) {
            resolvedPrice = offlineDecision.unitPrice;
            if (offlineDecision.source === 'CUSTOMER_SPECIAL_PRICE') {
              resolvedSpecialPriceId = offlineDecision.specialPriceId ?? null;
            }
            resolvedPriceVersionId = offlineDecision.priceVersionId ?? undefined;
            resolvedPriceTierId = offlineDecision.priceTierId ?? null;
          }
        }

        // 3. Fallback a la lista general de precios
        if (!resolvedPrice) {
          resolvedPrice = resolveLocalPrice(it.presentationId, it.quantity, priceLists.data, factor);
        }

        return {
          presentationId: it.presentationId,
          quantity: it.quantity,
          quantityBaseUnits,
          productId: pres?.productId ?? pres?.product?.id,
          unitPrice: resolvedPrice,
          priceVersionId: resolvedPriceVersionId,
          priceTierId: resolvedPriceTierId,
          specialPriceId: resolvedSpecialPriceId,
        };
      }));

      const calculatedSubtotal = payloadItems.reduce((acc, it) => acc + (it.quantity * (it.unitPrice || 0)), 0);
      const calculatedTotal = calculatedSubtotal;

      // Para almacenamiento offline (queueSale) y venta sintética local
      const payloadPayments: SaleOfflinePaymentInput[] = payments.map(payment => {
        const amt = payment.amount === '' ? calculatedTotal : Number(payment.amount);
        return {
          method: payment.method as 'CASH' | 'TRANSFER' | 'CREDIT',
          amount: amt,
          reference: payment.reference || null,
          bank: payment.bank || null,
          evidenceReference: payment.evidenceReference || null,
        };
      });

      // Para el servidor online (/sales): si payment.amount está vacío (pago completo no dividido),
      // enviamos amount: null para que el backend asigne exactamente el total oficial calculado por su motor,
      // evitando cualquier descalce de centavos o precios. Si fue dividido por el usuario, sí viaja el monto explícito.
      const serverPayments = payments.map(payment => ({
        method: payment.method,
        amount: payment.amount === '' ? null : Number(payment.amount),
        reference: payment.reference || null,
        bank: payment.bank || null,
        evidenceReference: payment.evidenceReference || null,
      }));

      if (isOfflineMode) {
        const isOffice = saleOrigin === 'DIRECT_OFFICE';
        const selectedCust = availableCustomers.find(c => c.id === customerId);
        const selectedRte = routes.data?.find(r => r.id === routeId);

        const localSale = await queueSale({
          clientReference,
          routeId: isOffice ? '' : routeId,
          sellerId: effectiveSellerId,
          deviceId: effectiveDeviceId,
          customerId,
          items: payloadItems,
          payments: payloadPayments,
          hasSplitPayments,
          location,
          total: calculatedTotal,
          subtotal: calculatedSubtotal,
          customerName: selectedCust?.name ?? 'Cliente',
          customerCode: selectedCust?.code ?? 'CLI-LOC',
          sellerName: isOffice ? 'Oficina Central' : (session?.user?.displayName ?? 'Vendedor'),
          routeCode: isOffice ? 'OFICINA' : (selectedRte?.code ?? 'RUTA-LOC'),
          routeName: isOffice ? 'Venta en Mostrador' : (selectedRte?.name ?? 'Ruta Local'),
        });

        const syntheticSale: Sale = {
          id: localSale.localSaleId,
          documentNumber: localSale.localReference,
          routeCode: isOffice ? 'OFICINA' : (selectedRte?.code ?? 'RUTA-LOC'),
          routeName: isOffice ? 'Venta en Mostrador' : (selectedRte?.name ?? 'Ruta Local'),
          sellerName: isOffice ? 'Oficina Central' : (session?.user?.displayName ?? 'Vendedor'),
          customerCode: selectedCust?.code ?? 'CLI-LOC',
          customerName: selectedCust?.name ?? 'Cliente',
          status: 'CONFIRMED',
          subtotal: Number(localSale.subtotal) || calculatedSubtotal,
          total: Number(localSale.total) || calculatedTotal,
          currencyCode: localSale.currencyCode,
          createdAt: localSale.occurredAtLocal,
          routeId: isOffice ? undefined : routeId,
          customerId,
          originType: saleOrigin,
          items: payloadItems.map(it => {
            const pres = presentations.find(p => p.id === it.presentationId);
            const unitPrice = it.unitPrice || 0;
            return {
              id: it.presentationId,
              productName: pres?.product?.name ?? 'Agua Purificada',
              presentationName: pres?.name ?? 'Presentación',
              presentationQuantity: it.quantity,
              quantityBaseUnits: it.quantity,
              unitPrice,
              lineTotal: unitPrice * it.quantity,
              priceSource: 'LOCAL',
            };
          }),
          payments: payloadPayments.map(p => ({
            id: crypto.randomUUID(),
            method: p.method,
            amount: p.amount,
            status: 'CONFIRMED',
            reference: p.reference ?? '',
            bank: p.bank ?? '',
          })),
        };
        return syntheticSale;
      }

      try {
        const timeoutController = new AbortController();
        const timeoutTimer = setTimeout(() => timeoutController.abort(), 10_000);
        try {
          const requestBody: any = {
            clientReference,
            originType: saleOrigin,
            customerId,
            items,
            payments: serverPayments,
            location,
          };
          if (saleOrigin === 'DIRECT_OFFICE') {
            requestBody.warehouseLocationId = warehouseLocationId || undefined;
          } else {
            requestBody.routeId = routeId;
            if (isRetroactive && selectedRetroactiveLoadId) {
              requestBody.routeLoadId = selectedRetroactiveLoadId;
            }
            if (isRetroactive && retroactiveDate) {
              requestBody.occurredAt = new Date(retroactiveDate).toISOString();
            }
          }
          return await apiRequest<Sale>('/sales', {
            method: 'POST',
            timeoutMs: 10_000,
            signal: timeoutController.signal,
            body: JSON.stringify(requestBody),
          });
        } finally {
          clearTimeout(timeoutTimer);
        }
      } catch (err: any) {
        // Si el servidor respondió con un error de negocio (4xx), no enmascarar como offline; mostrar el error al usuario
        if (err?.status && err.status >= 400 && err.status < 500) {
          throw err;
        }

        const isOffice = saleOrigin === 'DIRECT_OFFICE';
        const selectedCust = availableCustomers.find(c => c.id === customerId);
        const selectedRte = routes.data?.find(r => r.id === routeId);

        // Fallback inmediato a IndexedDB si la señal es inestable, lenta o falló la conexión
        const localSale = await queueSale({
          clientReference,
          routeId: isOffice ? '' : routeId,
          sellerId: effectiveSellerId,
          deviceId: effectiveDeviceId,
          customerId,
          items: payloadItems,
          payments: payloadPayments,
          hasSplitPayments,
          location,
          total: calculatedTotal,
          subtotal: calculatedSubtotal,
          customerName: selectedCust?.name ?? 'Cliente',
          customerCode: selectedCust?.code ?? 'CLI-LOC',
          sellerName: isOffice ? 'Oficina Central' : (session?.user?.displayName ?? 'Vendedor'),
          routeCode: isOffice ? 'OFICINA' : (selectedRte?.code ?? 'RUTA-LOC'),
          routeName: isOffice ? 'Venta en Mostrador' : (selectedRte?.name ?? 'Ruta Local'),
        });

        const syntheticSale: Sale = {
          id: localSale.localSaleId,
          documentNumber: localSale.localReference,
          routeCode: isOffice ? 'OFICINA' : (selectedRte?.code ?? 'RUTA-LOC'),
          routeName: isOffice ? 'Venta en Mostrador' : (selectedRte?.name ?? 'Ruta Local'),
          sellerName: isOffice ? 'Oficina Central' : (session?.user?.displayName ?? 'Vendedor'),
          customerCode: selectedCust?.code ?? 'CLI-LOC',
          customerName: selectedCust?.name ?? 'Cliente',
          status: 'CONFIRMED',
          subtotal: Number(localSale.subtotal) || calculatedSubtotal,
          total: Number(localSale.total) || calculatedTotal,
          currencyCode: localSale.currencyCode,
          createdAt: localSale.occurredAtLocal,
          routeId: isOffice ? undefined : routeId,
          customerId,
          originType: saleOrigin,
          items: payloadItems.map(it => {
            const pres = presentations.find(p => p.id === it.presentationId);
            const unitPrice = it.unitPrice || 0;
            return {
              id: it.presentationId,
              productName: pres?.product?.name ?? 'Agua Purificada',
              presentationName: pres?.name ?? 'Presentación',
              presentationQuantity: it.quantity,
              quantityBaseUnits: it.quantity,
              unitPrice,
              lineTotal: unitPrice * it.quantity,
              priceSource: 'LOCAL',
            };
          }),
          payments: payloadPayments.map(p => ({
            id: crypto.randomUUID(),
            method: p.method,
            amount: p.amount,
            status: 'CONFIRMED',
            reference: p.reference ?? '',
            bank: p.bank ?? '',
          })),
        };
        return syntheticSale;
      }
    },
    onSuccess: (sale) => {
      const cust = availableCustomers.find(c => c.id === customerId);
      // Contar únicamente las unidades vendidas de presentaciones que son garrafones
      const jugUnits = items.reduce((acc, it) => {
        const pres = presentations.find(p => p.id === it.presentationId);
        if (pres && isJugPresentation(pres)) {
          return acc + (Number(it.quantity) || 0);
        }
        return acc;
      }, 0);
      const suggestedQty = Math.round(jugUnits);
      setConfirmedSaleModal({
        sale,
        customerName: cust?.name ?? sale.customerName ?? 'Cliente',
        routeId,
        customerId,
        suggestedJugQty: suggestedQty,
      });
      setPostSaleJugQty(0);
      setPostSaleJugLentSuccess(false);
      setPostSaleJugError('');

      // Desencadenar invalidaciones en segundo plano SIN bloquear la interfaz del vendedor
      void Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['route-loads'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory'] }),
        queryClient.invalidateQueries({ queryKey: ['jugs'] }),
        queryClient.invalidateQueries({ queryKey: ['credit'] }),
        queryClient.invalidateQueries({ queryKey: ['settlements'] }),
      ]);
    }
  });

  const registerVisit = useMutation({
    mutationFn: async (location: GeoLocationSnapshot) => {
      const isOfflineMode = snapshot.mode === 'FORCE_OFFLINE' || snapshot.state === 'OFFLINE' || !navigator.onLine;
      if (!isOfflineMode) {
        try {
          return await apiRequest<{ customerName: string; visitReason: string; fullNote: string }>('/sales/no-purchase-visit', {
            method: 'POST',
            body: JSON.stringify({
              routeId: visitRouteId,
              customerId: visitCustomerId,
              visitReason,
              visitNote: visitNote.trim() || null,
              location,
            }),
          });
        } catch {
          // Fallback a outbox si la señal inestable falla
        }
      }

      const db = await openMobileDatabase();
      const clientOperationId = crypto.randomUUID();
      const now = new Date().toISOString();
      const custName = availableCustomers.find(c => c.id === visitCustomerId)?.name ?? 'Cliente';
      await db.put('outboxOperations', {
        clientOperationId,
        deviceId: effectiveDeviceId,
        entityType: 'NO_PURCHASE_VISIT' as any,
        operationType: 'CREATE',
        aggregateLocalId: crypto.randomUUID(),
        payload: {
          routeId: visitRouteId,
          customerId: visitCustomerId,
          visitReason,
          visitNote: visitNote.trim() || null,
          location: {
            latitude: location.latitude,
            longitude: location.longitude,
            accuracyMeters: location.accuracyMeters,
            capturedAt: location.capturedAt,
          },
        },
        dependencies: [],
        status: 'PENDING',
        retryCount: 0,
        lastErrorCode: null,
        lastErrorMessage: null,
        nextAttemptAt: null,
        createdAtLocal: now,
        updatedAt: now,
      });
      notifyOutboxChanged();
      const reasonLabel = visitReason === 'NO_ESTABA' ? 'Cliente no estaba'
        : visitReason === 'NO_NECESITABA' ? 'No necesitaba' : 'Otro motivo';
      return {
        customerName: custName,
        visitReason,
        fullNote: visitNote.trim() ? `${reasonLabel}: ${visitNote.trim()}` : reasonLabel,
      };
    },
    onSuccess: (data) => {
      const reasonLabel = visitReason === 'NO_ESTABA' ? 'Cliente no estaba'
        : visitReason === 'NO_NECESITABA' ? 'No necesitaba' : 'Otro motivo';
      setVisitSuccess(`✅ Visita registrada para ${data.customerName ?? 'el cliente'}. Motivo: ${reasonLabel}. La ubicación GPS quedó almacenada.`);
      setVisitCustomerId('');
      setVisitNote('');
      setVisitReason('NO_ESTABA');
      setTimeout(() => setVisitSuccess(''), 8000);
    },
  });

  const submitVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setVisitError('');
    setVisitSuccess('');
    setVisitCapturing(true);
    const visitCust = visitAvailableCustomers.find(c => c.id === visitCustomerId);
    const vLat = visitCust?.confirmedLatitude
      ?? (visitCust as any)?.latitude
      ?? currentItineraryStop?.targetLatitude
      ?? (currentItineraryStop as any)?.latitude;
    const vLon = visitCust?.confirmedLongitude
      ?? (visitCust as any)?.longitude
      ?? currentItineraryStop?.targetLongitude
      ?? (currentItineraryStop as any)?.longitude;
    const visitFallback = (vLat != null && vLon != null && Number(vLat) !== 0)
      ? {
          latitude: Number(vLat),
          longitude: Number(vLon),
          accuracyMeters: 15,
          capturedAt: new Date().toISOString(),
        }
      : null;

    const buildVisitAdminFallback = (): GeoLocationSnapshot => {
      if (visitFallback) return visitFallback;
      const cached = getLastKnownLocation();
      if (cached) return { ...cached, capturedAt: new Date().toISOString() };
      return {
        latitude: 14.6349,
        longitude: -90.5069,
        accuracyMeters: null,
        capturedAt: new Date().toISOString(),
      };
    };

    // Regla de Primera Coordenada Canónica: Reutilizar de inmediato la primera coordenada registrada
    if (visitFallback) {
      registerVisit.mutate(visitFallback);
      setVisitCapturing(false);
      return;
    }

    try {
      const location = await captureCurrentLocation('registrar la visita sin compra', {
        fallbackLocation: visitFallback,
        maxWaitMs: isAdminOrSupervisor ? 1500 : undefined,
      });
      registerVisit.mutate(location);
    } catch (err) {
      if (isAdminOrSupervisor) {
        registerVisit.mutate(buildVisitAdminFallback());
      } else {
        setVisitError(err instanceof Error ? err.message : 'No fue posible obtener la ubicación.');
      }
    } finally {
      setVisitCapturing(false);
    }
  };

  const availableCustomers = useMemo(() => {
    if (saleOrigin === 'DIRECT_OFFICE') {
      return customers.data?.filter(customer => customer.status === 'ACTIVE') ?? [];
    }
    const serverCustomers = customers.data?.filter(customer => customer.status === 'ACTIVE' && customer.routeId === routeId) ?? [];
    const serverCustomerIds = new Set(serverCustomers.map(c => c.id));
    return [
      ...serverCustomers,
      ...localProvisionalCustomers.filter(c => c.routeId === routeId && !serverCustomerIds.has(c.id)),
    ];
  }, [customers.data, routeId, saleOrigin, localProvisionalCustomers]);

  const visitServerCustomers = customers.data?.filter(customer => customer.status === 'ACTIVE' && customer.routeId === visitRouteId) ?? [];
  const visitServerCustomerIds = new Set(visitServerCustomers.map(c => c.id));
  const visitAvailableCustomers = [
    ...visitServerCustomers,
    ...localProvisionalCustomers.filter(c => c.routeId === visitRouteId && !visitServerCustomerIds.has(c.id)),
  ];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLocationError('');

    if (saleOrigin === 'DIRECT_OFFICE') {
      // Venta directa en planta / mostrador: Ubicación de oficina automática sin depender del sensor GPS del dispositivo
      const officeLocation: GeoLocationSnapshot = {
        latitude: 14.6349,
        longitude: -90.5069,
        accuracyMeters: 5,
        capturedAt: new Date().toISOString(),
      };
      create.mutate(officeLocation);
      return;
    }

    setIsCapturingLocation(true);
    const currentCustomer = availableCustomers.find(customer => customer.id === customerId);
    const lat = currentCustomer?.confirmedLatitude
      ?? (currentCustomer as any)?.latitude
      ?? currentItineraryStop?.targetLatitude
      ?? (currentItineraryStop as any)?.latitude;
    const lon = currentCustomer?.confirmedLongitude
      ?? (currentCustomer as any)?.longitude
      ?? currentItineraryStop?.targetLongitude
      ?? (currentItineraryStop as any)?.longitude;
    const customerFallback = (lat != null && lon != null && Number(lat) !== 0)
      ? {
          latitude: Number(lat),
          longitude: Number(lon),
          accuracyMeters: 15,
          capturedAt: new Date().toISOString(),
        }
      : null;

    const buildAdminFallback = (): GeoLocationSnapshot => {
      if (customerFallback) return customerFallback;
      const cached = getLastKnownLocation();
      if (cached) return { ...cached, capturedAt: new Date().toISOString() };
      return {
        latitude: 14.6349, // Ubicación operativa base
        longitude: -90.5069,
        accuracyMeters: null,
        capturedAt: new Date().toISOString(),
      };
    };

    const isProvisional = customerId.startsWith('P-') ||
      customerId.startsWith('provisional-') ||
      availableCustomers.some(c => c.id === customerId && (c.registrationState === 'PROVISIONAL' || (c as any).isProvisional));
    const isOffline = isProvisional || snapshot.mode === 'FORCE_OFFLINE' || snapshot.state === 'OFFLINE' || snapshot.state === 'DEGRADED' || !navigator.onLine;

    // Regla de Primera Coordenada Canónica: Reutilizar de inmediato la primera coordenada registrada
    if (customerFallback) {
      create.mutate(customerFallback);
      setIsCapturingLocation(false);
      return;
    }

    try {
      const location = await captureCurrentLocation('confirmar la venta', {
        fallbackLocation: customerFallback,
        maxWaitMs: isAdminOrSupervisor ? 1500 : (isOffline ? 2000 : 4000),
      });
      create.mutate(location);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      const isPermissionOrUnsupported = msg.includes('Se requiere permitir el acceso') || msg.includes('Este dispositivo no permite');
      if (isPermissionOrUnsupported && !isAdminOrSupervisor) {
        setLocationError(msg);
      } else {
        // Si la señal satelital tarda o está offline, no bloquear la venta del vendedor: utilizar el mejor respaldo de ubicación
        create.mutate(buildAdminFallback());
      }
    } finally {
      setIsCapturingLocation(false);
    }
  };
  const selectedCustomer = availableCustomers.find(customer => customer.id === customerId);
  const isCreditAuthorized = Boolean(
    isAdminOrSupervisor ||
    isCreditAdmin ||
    selectedCustomer?.creditAllowed ||
    saleCreditBalance.data?.creditAllowed ||
    (saleCreditBalance.data && Number(saleCreditBalance.data.availableCredit ?? 0) > 0) ||
    (saleCreditBalance.data && Number(saleCreditBalance.data.creditLimit ?? 0) > 0)
  );
  const allowedPaymentMethods = ['CASH', 'TRANSFER', ...(isCreditAuthorized ? ['CREDIT'] : [])];
  const nextPaymentMethod = allowedPaymentMethods.find(method => !payments.some(payment => payment.method === method));

  // ── Validación preventiva de crédito ────────────────────────────────────────
  const creditPayment = payments.find(p => p.method === 'CREDIT');
  const creditAmountRequested = creditPayment?.amount !== '' ? Number(creditPayment?.amount ?? 0) : 0;
  const availableCredit = Number(saleCreditBalance.data?.availableCredit
    ?? Math.max(0, (selectedCustomer?.creditLimit ?? 0) - (selectedCustomer?.currentBalance ?? 0)));
  const creditOverLimit = !!creditPayment && creditAmountRequested > 0 && creditAmountRequested > availableCredit;
  const creditExhaustedForSale = saleCreditBalance.data !== undefined
    && Number(saleCreditBalance.data.availableCredit) <= 0
    && Number(saleCreditBalance.data.currentBalance) > 0;
  const creditBlockedByExhaustion = !!creditPayment && creditExhaustedForSale;
  const saleBlocked = !isAdminOrSupervisor && (creditOverLimit || creditBlockedByExhaustion);

  const obtainReceipt = async (sale: Sale) => {
    const database = await openMobileDatabase();
    try {
      if (!navigator.onLine) {
        const cached = await findCachedReceipt(database, sale.id);
        if (cached) return cached.file.content;
        await markReceiptPending(database, sale.id, sale.documentNumber);
        throw new Error('Sin conexión: el comprobante quedó pendiente y podrá obtenerse al recuperar Internet.');
      }
      try {
        const blob = await apiBlob(`/sales/${sale.id}/receipt`);
        await cacheReceipt(database, sale.id, sale.documentNumber, blob);
        return blob;
      } catch (error) {
        const cached = await findCachedReceipt(database, sale.id);
        if (cached) return cached.file.content;
        await markReceiptPending(database, sale.id, sale.documentNumber);
        throw error;
      }
    } finally {
      database.close();
    }
  };
  const downloadReceipt = async (sale: Sale) => {
    setReceiptError('');
    setReceiptMessage('');
    try {
      const blob = await obtainReceipt(sale);
      downloadReceiptFile(blob, sale.documentNumber);
      setReceiptMessage('Comprobante descargado y guardado para uso sin conexión.');
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : 'No fue posible descargar el comprobante.');
    }
  };
  const shareReceipt = async (sale: Sale) => {
    setReceiptError('');
    setReceiptMessage('');
    try {
      const blob = await obtainReceipt(sale);
      const result = await shareReceiptFile(blob, sale);
      if (result === 'SHARED') setReceiptMessage('Comprobante compartido desde el dispositivo.');
      if (result === 'DOWNLOADED_WITH_WHATSAPP') setReceiptMessage('PDF descargado. Adjunte el archivo en el chat de WhatsApp abierto.');
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : 'No fue posible compartir el comprobante.');
    }
  };

  return <main>
    <PageHeader 
      eyebrow="Operación en ruta" 
      title="Ventas" 
      description={
        currentView === 'create' 
          ? 'Los precios, conversiones, totales, correlativos e inventario se calculan y confirman en el servidor.'
          : 'Ventas confirmadas registradas en el sistema.'
      }
      actions={
        canSell && !isSeller ? (
          <button 
            type="button" 
            className="secondary" 
            onClick={() => navigate(currentView === 'create' ? '/sales/list' : '/sales')}
          >
            {currentView === 'create' ? 'Ver ventas registradas' : 'Nueva venta'}
          </button>
        ) : undefined
      }
    />

    {currentView === 'create' && (
      <>

    {/* ── Segmented Control: Modo Reparto en Ruta vs Venta Directa en Mostrador / Oficina ── */}
    {isAdminOrSupervisor && (
      <div
        className="sale-origin-tabs"
        style={{
          display: 'flex',
          background: '#f1f5f9',
          padding: '4px',
          borderRadius: '10px',
          border: '1px solid #e2e8f0',
          margin: '0.5rem 0 1rem 0',
          gap: '6px',
          width: '100%',
          maxWidth: '520px',
        }}
      >
        <button
          type="button"
          onClick={() => {
            setSaleOrigin('ROUTE');
            setCustomerId('');
          }}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: '8px',
            fontSize: '0.9rem',
            fontWeight: saleOrigin === 'ROUTE' ? 700 : 500,
            background: saleOrigin === 'ROUTE' ? '#ffffff' : 'transparent',
            color: saleOrigin === 'ROUTE' ? '#0f172a' : '#64748b',
            boxShadow: saleOrigin === 'ROUTE' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            transition: 'all 0.15s ease',
          }}
        >
          <span style={{ fontSize: '1.2rem' }}>🚚</span>
          <span>Reparto en Ruta</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSaleOrigin('DIRECT_OFFICE');
            setRouteId('');
            const mostradorCust = customers.data?.find(c => c.code === 'CLI-MOSTRADOR');
            if (mostradorCust) {
              setCustomerId(mostradorCust.id);
            }
          }}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: '8px',
            fontSize: '0.9rem',
            fontWeight: saleOrigin === 'DIRECT_OFFICE' ? 700 : 500,
            background: saleOrigin === 'DIRECT_OFFICE' ? '#ffffff' : 'transparent',
            color: saleOrigin === 'DIRECT_OFFICE' ? '#0369a1' : '#64748b',
            boxShadow: saleOrigin === 'DIRECT_OFFICE' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            transition: 'all 0.15s ease',
          }}
        >
          <span style={{ fontSize: '1.2rem' }}>🏬</span>
          <span>Venta Directa / Mostrador</span>
        </button>
      </div>
    )}

    {isSeller && assignedRoute && (
      <div className="assigned-route-card" style={{
        margin: '0.75rem 0 1.25rem 0',
        padding: '0.75rem 1rem',
        background: '#f0fdf4',
        border: '1px solid #86efac',
        borderRadius: '0.5rem',
        display: 'flex',
        alignItems: 'center',
        gap: '0.75rem',
        color: '#166534',
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)'
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '36px',
          height: '36px',
          borderRadius: '0.45rem',
          background: '#dcfce7',
          color: '#15803d'
        }}>
          <MapPin size={20} strokeWidth={2.2} />
        </div>
        <div>
          <span style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#15803d', fontWeight: 700, display: 'block' }}>
            Ruta asignada
          </span>
          <strong style={{ fontSize: '1.05rem', color: '#14532d' }}>
            {assignedRoute.code} · {assignedRoute.name}
          </strong>
        </div>
      </div>
    )}

    {isSeller && !assignedRoute && !routes.isLoading && (
      <div className="alert warning" style={{ margin: '0.75rem 0 1.25rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <AlertTriangle size={18} strokeWidth={2} style={{ color: '#b45309', flexShrink: 0 }} />
        <div>
          <strong>Sin ruta asignada:</strong> No tienes una ruta activa asignada para el día de hoy. Comunícate con administración para que te asignen tu ruta operativa.
        </div>
      </div>
    )}

    {isSeller && assignedRoute && !loads.isLoading && !hasStartedLoad && (
      <div
        style={{
          margin: '0.75rem 0 1.25rem 0',
          backgroundColor: '#fffbeb',
          border: '1.5px solid #fde68a',
          borderRadius: '8px',
          padding: '0.75rem 1rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <span style={{ fontSize: '1.4rem' }}>🚚</span>
          <div>
            <strong style={{ color: '#92400e', fontSize: '0.9rem', display: 'block' }}>
              Carga de camión pendiente de iniciar
            </strong>
            <span style={{ color: '#b45309', fontSize: '0.82rem' }}>
              Para registrar ventas con inventario legal en ruta, primero confirma la recepción de tu carga en <strong>Mi Carga</strong>.
            </span>
          </div>
        </div>
        <button
          type="button"
          className="primary"
          style={{
            backgroundColor: '#d97706',
            borderColor: '#b45309',
            fontSize: '0.82rem',
            padding: '0.4rem 0.8rem',
            fontWeight: 700,
          }}
          onClick={() => navigate('/loads')}
        >
          Ir a Mi Carga →
        </button>
      </div>
    )}

    {/* ── Banner de Catálogo Offline de Ruta (solo en ruta) ── */}
    {saleOrigin === 'ROUTE' && effectiveRouteId && (
      <div
        style={{
          margin: '0.75rem 0 1.25rem 0',
          padding: '0.75rem 1rem',
          borderRadius: '8px',
          border: routePackageStatus?.isLoaded ? '1px solid #86efac' : '1.5px solid #fed7aa',
          background: routePackageStatus?.isLoaded ? '#f0fdf4' : '#fff7ed',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap',
          boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '36px',
              height: '36px',
              borderRadius: '0.45rem',
              background: routePackageStatus?.isLoaded ? '#dcfce7' : '#ffedd5',
              color: routePackageStatus?.isLoaded ? '#15803d' : '#ea580c',
              flexShrink: 0,
            }}
          >
            <Package size={20} strokeWidth={2.2} />
          </div>
          <div>
            <span
              style={{
                fontSize: '0.75rem',
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: routePackageStatus?.isLoaded ? '#15803d' : '#c2410c',
                fontWeight: 700,
                display: 'block',
              }}
            >
              Catálogo de Ruta Offline
            </span>
            <strong style={{ fontSize: '0.98rem', color: routePackageStatus?.isLoaded ? '#14532d' : '#9a3412' }}>
              {routePackageStatus?.isLoaded
                ? `${routePackageStatus.customerCount} clientes, ${routePackageStatus.productCount} productos y ${routePackageStatus.specialPriceCount ?? 0} precios especiales listos`
                : 'Catálogo no guardado para operar sin cobertura'}
            </strong>
            <div style={{ fontSize: '0.76rem', color: routePackageStatus?.isLoaded ? '#166534' : '#9a3412', marginTop: '2px' }}>
              {routePackageStatus?.downloadedAt
                ? `Actualizado: ${new Date(routePackageStatus.downloadedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : 'Descarga el paquete antes de ingresar a áreas rurales o sin señal'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleManualSyncCatalog}
          disabled={isSyncingRoutePackage}
          style={{
            border: 'none',
            background: routePackageStatus?.isLoaded ? '#dcfce7' : '#ea580c',
            color: routePackageStatus?.isLoaded ? '#15803d' : '#ffffff',
            padding: '6px 12px',
            borderRadius: '6px',
            fontWeight: 700,
            fontSize: '0.8rem',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            cursor: 'pointer',
          }}
        >
          <RefreshCw size={13} className={isSyncingRoutePackage ? 'animate-spin' : ''} />
          <span>{isSyncingRoutePackage ? 'Descargando…' : routePackageStatus?.isLoaded ? 'Actualizar Catálogo' : 'Descargar Catálogo'}</span>
        </button>
      </div>
    )}
    {saleOrigin === 'ROUTE' && routePackageError && (
      <div className="alert error" style={{ margin: '-0.5rem 0 1rem 0', fontSize: '0.82rem' }}>
        {routePackageError}
      </div>
    )}

    {canSell && <form className="panel section-panel" onSubmit={submit}>
      <h2>{saleOrigin === 'DIRECT_OFFICE' ? 'Nueva Venta en Mostrador / Oficina' : 'Nueva Venta en Ruta'}</h2>

      {saleOrigin === 'DIRECT_OFFICE' && (
        <div
          style={{
            marginBottom: '1.25rem',
            padding: '0.85rem 1.1rem',
            borderRadius: '8px',
            border: '1.5px solid #bae6fd',
            background: '#f0f9ff',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
          }}
        >
          <span style={{ fontSize: '1.5rem', flexShrink: 0 }}>🏬</span>
          <div>
            <strong style={{ color: '#0369a1', fontSize: '0.94rem', display: 'block' }}>
              Despacho en Planta (Sin Ruta de Camión)
            </strong>
            <span style={{ color: '#0284c7', fontSize: '0.82rem' }}>
              El producto se descuenta de <strong>Bodega Central</strong> y el pago ingresa a caja general sin exigir GPS de ruta ni afectar la liquidación de ningún vendedor.
            </span>
          </div>
        </div>
      )}

      <div className="form-grid compact-grid">
        {saleOrigin === 'DIRECT_OFFICE' ? (
          <label>
            Bodega / Almacén de Despacho *
            <select
              required
              value={warehouseLocationId}
              onChange={event => setWarehouseLocationId(event.target.value)}
            >
              <option value="">Seleccionar bodega</option>
              {warehouseLocations.map(w => (
                <option key={w.id} value={w.id}>
                  {w.code} · {w.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          !isSeller && (
            <label>Ruta<select required value={routeId} onChange={event => { setRouteId(event.target.value); setVisitRouteId(event.target.value); setCustomerId(''); setVisitCustomerId(''); setPayments([newPayment()]); setShowSaleJugReturn(false); setShowSaleAbono(false); }}>
              <option value="">Seleccionar</option>{routes.data?.filter(route => route.status === 'ACTIVE').map(route => <option key={route.id} value={route.id}>{route.code} · {route.name}</option>)}
            </select></label>
          )
        )}
        <div style={(isSeller && saleOrigin === 'ROUTE') ? { gridColumn: '1 / -1' } : undefined}>
          <CustomerCombobox
            id="sale-customer-select"
            label="Cliente"
            required
            disabled={saleOrigin === 'ROUTE' && !routeId}
            customers={availableCustomers}
            selectedId={customerId}
            onSelect={selected => {
              setCustomerId(selected);
              setVisitCustomerId(selected);
              setPayments([newPayment()]);
              setShowSaleJugReturn(false);
              setShowSaleAbono(false);
            }}
          />
          {saleOrigin === 'DIRECT_OFFICE' && (
            <div style={{ marginTop: '0.45rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="secondary"
                style={{
                  fontSize: '0.82rem',
                  padding: '0.35rem 0.75rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  width: 'fit-content',
                  color: '#0369a1',
                  borderColor: '#bae6fd',
                  backgroundColor: '#f0f9ff'
                }}
                onClick={() => {
                  const mostradorCust = customers.data?.find(c => c.code === 'CLI-MOSTRADOR');
                  if (mostradorCust) {
                    setCustomerId(mostradorCust.id);
                    setVisitCustomerId(mostradorCust.id);
                  }
                }}
              >
                <span>⚡</span> Consumidor Final (Mostrador)
              </button>
            </div>
          )}
          {saleOrigin === 'ROUTE' && routeId && (
            <button
              type="button"
              className="secondary"
              style={{
                marginTop: '0.4rem',
                fontSize: '0.82rem',
                padding: '0.35rem 0.75rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                width: 'fit-content'
              }}
              onClick={() => {
                setProvisionalError('');
                setShowProvisionalModal(true);
              }}
            >
              <span>➕</span> Cliente nuevo en ruta (Provisional)
            </button>
          )}

          {/* ── Indicador informativo de parada en recorrido ── */}
          {saleOrigin === 'ROUTE' && currentItineraryStop && (
            <div
              style={{
                marginTop: '0.5rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                fontSize: '0.8rem',
                color: '#0369a1',
                backgroundColor: '#f0f9ff',
                border: '1px solid #bae6fd',
                padding: '0.3rem 0.65rem',
                borderRadius: '6px',
                fontWeight: 600,
              }}
            >
              <span>📍 Parada #{currentItineraryStop.stopOrder} del recorrido</span>
              {skippedPendingStops.length > 0 && (
                <span style={{ color: '#64748b', fontWeight: 500, fontSize: '0.76rem' }}>
                  · {skippedPendingStops.length} previas siguen pendientes para cuando pases
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Panel de venta rezagada o atribución manual de carga para Administradores en Ruta ── */}
      {isAdminOrSupervisor && saleOrigin === 'ROUTE' && routeId && (
        <div
          style={{
            margin: '0.75rem 0 1rem 0',
            padding: '0.75rem 1rem',
            background: isRetroactive ? '#fefce8' : '#f8fafc',
            border: isRetroactive ? '1.5px solid #fde047' : '1px solid #e2e8f0',
            borderRadius: '8px',
            transition: 'all 0.2s ease',
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '0.88rem', color: isRetroactive ? '#854d0e' : '#334155' }}>
            <input
              type="checkbox"
              checked={isRetroactive}
              onChange={e => {
                setIsRetroactive(e.target.checked);
                if (e.target.checked) {
                  if (!retroactiveDate) {
                    const yesterday = new Date(Date.now() - 24 * 3600 * 1000);
                    setRetroactiveDate(yesterday.toISOString().slice(0, 16));
                  }
                  const activeLoadsForRoute = loads.data?.filter(l => l.routeId === routeId && ['STARTED', 'RECEIVED'].includes(l.status)) ?? [];
                  if (activeLoadsForRoute.length > 0 && !selectedRetroactiveLoadId) {
                    setSelectedRetroactiveLoadId(activeLoadsForRoute[0].id);
                  }
                }
              }}
            />
            <span>⏱️ Registrar venta rezagada / Atribución de carga (ej. ventas no ingresadas de ayer)</span>
          </label>

          {isRetroactive && (
            <div className="form-grid compact-grid" style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px dashed #cbd5e1' }}>
              <label>
                Fecha y hora real de la venta
                <input
                  type="datetime-local"
                  required={isRetroactive}
                  value={retroactiveDate}
                  onChange={e => setRetroactiveDate(e.target.value)}
                  max={new Date().toISOString().slice(0, 16)}
                />
                <small style={{ color: '#64748b', fontSize: '0.76rem' }}>
                  Asegura que los reportes históricos reflejen el día exacto sin inflar métricas del día de hoy.
                </small>
              </label>

              <label>
                Carga del camión a descontar
                <select
                  value={selectedRetroactiveLoadId}
                  onChange={e => setSelectedRetroactiveLoadId(e.target.value)}
                >
                  <option value="">Carga activa automática de la ruta</option>
                  {loads.data?.filter(l => l.routeId === routeId).map(l => (
                    <option key={l.id} value={l.id}>
                      Carga #{l.loadNumber} ({l.status === 'STARTED' ? 'En ruta' : l.status === 'RECEIVED' ? 'Entregada' : l.status})
                    </option>
                  ))}
                </select>
                <small style={{ color: '#64748b', fontSize: '0.76rem' }}>
                  El producto se descuenta de esta carga para que cuadre la liquidación física del vendedor.
                </small>
              </label>
            </div>
          )}
        </div>
      )}

      {selectedCustomer && (canCaptureHousePhoto || Boolean(selectedCustomer.housePhotoUrl)) && (
        <div style={{ margin: '0.25rem 0 0.65rem 0', display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="secondary"
            onClick={() => setPhotoModalCustomer(selectedCustomer)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              fontSize: '0.82rem',
              padding: '0.32rem 0.7rem',
              color: selectedCustomer.housePhotoUrl ? '#16a34a' : '#0369a1',
              borderColor: selectedCustomer.housePhotoUrl ? '#bbf7d0' : '#bae6fd',
              backgroundColor: selectedCustomer.housePhotoUrl ? '#f0fdf4' : '#f0f9ff',
              fontWeight: 600,
            }}
            title={selectedCustomer.housePhotoUrl ? 'Ver o actualizar foto de fachada' : 'Registrar foto de fachada'}
          >
            <Camera size={14} strokeWidth={2} />
            <span>{selectedCustomer.housePhotoUrl ? 'Ver Fachada ✓' : '📸 Registrar Fachada'}</span>
          </button>
        </div>
      )}

      {/* ── Banner contextual de garrafones + crédito ───────────────────────── */}
      <CustomerContextBanner
        customerId={customerId}
        customer={selectedCustomer}
        jugBalance={saleJugBalance.data}
        creditBalance={saleCreditBalance.data}
        jugLoading={saleJugBalance.isFetching}
        creditLoading={saleCreditBalance.isFetching}
        onToggleJugReturn={() => { setShowSaleJugReturn(v => !v); setShowSaleAbono(false); }}
        onToggleAbono={() => { setShowSaleAbono(v => !v); setShowSaleJugReturn(false); }}
        isJugReturnOpen={showSaleJugReturn}
        isAbonoOpen={showSaleAbono}
      />

      {showSaleJugReturn && (
        <InlineJugReturnForm
          customerId={customerId}
          routeId={routeId}
          customerName={selectedCustomer?.name}
          maxReturnable={saleJugBalance.data?.jugsOutstanding}
          onDone={() => setShowSaleJugReturn(false)}
          onSuccessToast={setSuccessToast}
        />
      )}

      {showSaleAbono && (
        <InlineAbonoForm
          customerId={customerId}
          routeId={routeId}
          customerName={selectedCustomer?.name}
          customerPhone={selectedCustomer?.phone || selectedCustomer?.whatsapp}
          onDone={() => setShowSaleAbono(false)}
          onSuccessToast={setSuccessToast}
        />
      )}

      <h3>Productos</h3>
      {loadedStockMap && loadedStockMap.size > 0 && (
        <div style={{
          fontSize: '0.8rem',
          color: '#0369a1',
          background: '#e0f2fe',
          padding: '0.45rem 0.75rem',
          borderRadius: '6px',
          marginBottom: '0.65rem',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontWeight: 500
        }}>
          <span>🚚</span>
          <span>Mostrando únicamente los <strong>{presentations.length} productos</strong> cargados en el camión.</span>
        </div>
      )}
      <div className="data-list">{items.map((item, index) => {
        const selectedPres = presentations.find(p => p.id === item.presentationId);
        const conversionFactor = Number(selectedPres?.conversionFactor || 1) || 1;
        return <div className="sale-item-editor" key={index}>
        <label>Presentación<select required value={item.presentationId} onChange={event => setItems(current => current.map((row, position) => position === index ? { ...row, presentationId: event.target.value } : row))}>
          <option value="">Seleccionar</option>
          {presentations.map(presentation => (
            <option key={presentation.id} value={presentation.id}>
              {presentation.product.code} · {presentation.product.name} · {presentation.name}
              {presentation.stockInfo ? ` (En camión: ${formatWholeUnits(presentation.stockInfo.quantity)} ${presentation.stockInfo.unit})` : ''}
            </option>
          ))}
        </select></label>
        <label>Cantidad<input required type="number" min="1" step="1" inputMode="numeric" value={item.quantity} onChange={event => setItems(current => current.map((row, position) => position === index ? { ...row, quantity: toWholeInt(event.target.value) } : row))} /></label>
        <ItemPriceBadge customerId={customerId} presentationId={item.presentationId} quantity={item.quantity} conversionFactor={conversionFactor} fallbackPrice={resolveLocalPrice(item.presentationId, item.quantity, priceLists.data, conversionFactor)} />
        {items.length > 1 && <button type="button" className="secondary" onClick={() => setItems(current => current.filter((_row, position) => position !== index))}>Quitar</button>}
      </div>;
      })}</div>
      <h3>Forma de pago</h3>
      {payments.length > 1 && <p className="muted">Dividió el pago: especifique el monto para cada medio.</p>}
      <div className="data-list">{payments.map((payment, index) => <div className="payment-editor" key={index}>
        <label style={payments.length === 1 ? { gridColumn: '1 / -1' } : undefined}>Medio<select value={payment.method} onChange={event => setPayments(current => current.map((row, position) => position === index ? { ...row, method: event.target.value, reference: '', bank: '', evidenceReference: '' } : row))}>
          <option value="CASH" disabled={payments.some((row, position) => position !== index && row.method === 'CASH')}>Efectivo</option><option value="TRANSFER" disabled={payments.some((row, position) => position !== index && row.method === 'TRANSFER')}>Transferencia</option>{isCreditAuthorized && <option value="CREDIT" disabled={payments.some((row, position) => position !== index && row.method === 'CREDIT')}>Crédito</option>}
        </select></label>
        {payments.length > 1 && (
          <label>Monto<input required type="number" min="0.01" step="0.01" value={payment.amount} onChange={event => setPayments(current => current.map((row, position) => position === index ? { ...row, amount: event.target.value } : row))} /></label>
        )}
        {payment.method === 'TRANSFER' && <><label>Referencia<input required value={payment.reference} onChange={event => setPayments(current => current.map((row, position) => position === index ? { ...row, reference: event.target.value } : row))} /></label><label>Banco<input value={payment.bank} onChange={event => setPayments(current => current.map((row, position) => position === index ? { ...row, bank: event.target.value } : row))} /></label><label>Evidencia opcional<input value={payment.evidenceReference} onChange={event => setPayments(current => current.map((row, position) => position === index ? { ...row, evidenceReference: event.target.value } : row))} /></label></>}
        {payment.method === 'CREDIT' && selectedCustomer && (
          <div>
            <p className="credit-available">Disponible: Q{availableCredit.toFixed(2)}</p>
            {creditOverLimit && !isAdminOrSupervisor && (
              <p className="alert error" style={{ fontSize: '0.83rem', margin: '0.25rem 0 0' }}>
                El monto supera el crédito disponible (Q{availableCredit.toFixed(2)}). Reduzca el monto o registre un abono en Créditos.
              </p>
            )}
            {creditOverLimit && isAdminOrSupervisor && (
              <p className="alert warning" style={{ fontSize: '0.83rem', margin: '0.25rem 0 0', background: '#fffbeb', color: '#92400e', border: '1px solid #fde68a' }}>
                ⚠️ Nota administrativa: El monto excede el saldo habitual (Q{availableCredit.toFixed(2)}), pero se permite el registro por digitación de ruta en papel.
              </p>
            )}
            {creditBlockedByExhaustion && !creditOverLimit && !isAdminOrSupervisor && (
              <p className="alert error" style={{ fontSize: '0.83rem', margin: '0.25rem 0 0' }}>
                🛑 El cliente no tiene crédito disponible. Debe abonar antes de continuar.
              </p>
            )}
            {creditBlockedByExhaustion && !creditOverLimit && isAdminOrSupervisor && (
              <p className="alert warning" style={{ fontSize: '0.83rem', margin: '0.25rem 0 0', background: '#fffbeb', color: '#92400e', border: '1px solid #fde68a' }}>
                ⚠️ Nota administrativa: El cliente tiene el crédito agotado, pero se autoriza el registro por digitación de ruta en papel.
              </p>
            )}
          </div>
        )}
        {payments.length > 1 && <button type="button" className="secondary" onClick={() => setPayments(current => {
          const next = current.filter((_row, position) => position !== index);
          return next.length === 1 ? [{ ...next[0], amount: '' }] : next;
        })}>Quitar pago</button>}
      </div>)}</div>
      <button type="button" className="secondary add-payment" disabled={!nextPaymentMethod} onClick={() => nextPaymentMethod && setPayments(current => [...current, newPayment(nextPaymentMethod)])}>Dividir pago</button>
      <div className="form-actions"><button type="button" className="secondary" onClick={() => setItems(current => [...current, { presentationId: '', quantity: 1 }])}>Agregar producto</button><button className="primary" disabled={isCapturingLocation || create.isPending || saleBlocked}>{isCapturingLocation ? 'Refinando precisión GPS…' : create.isPending ? 'Confirmando…' : 'Confirmar venta'}</button></div>
      {isCapturingLocation && <p className="muted" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>Buscando señal GPS de alta precisión. Puede tomar hasta 30 segundos.</p>}
      {locationError && (
        <div style={{ marginTop: '0.6rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <div className="alert error" style={{ margin: 0 }}>{locationError}</div>
          <div
            style={{
              backgroundColor: '#eff6ff',
              border: '1.5px solid #93c5fd',
              borderRadius: '8px',
              padding: '0.7rem 0.9rem',
              fontSize: '0.83rem',
              color: '#1e3a8a',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.55rem',
              lineHeight: 1.45,
            }}
          >
            <span style={{ fontSize: '1.2rem', flexShrink: 0, marginTop: '-2px' }}>💡</span>
            <div>
              <strong style={{ color: '#1d4ed8', display: 'block', marginBottom: '0.15rem' }}>
                Consejo práctico para activar el GPS:
              </strong>
              Si estás bajo techo o la señal satelital tardó en responder, abre la app de <strong>Google Maps</strong> por 3 a 5 segundos para que el teléfono calibre la antena GPS; luego regresa aquí y vuelve a presionar <strong>Confirmar venta</strong>.
            </div>
          </div>
        </div>
      )}

      {!locationError && create.error && (
        <div style={{ marginTop: '0.6rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <div className="alert error" style={{ margin: 0 }}>{create.error.message}</div>
          {(create.error.message.includes('carga') ||
            create.error.message.includes('inventario') ||
            create.error.message.includes('La ruta, el cliente o el inventario')) && (
            <div
              style={{
                backgroundColor: '#fffbeb',
                border: '1.5px solid #fde68a',
                borderRadius: '8px',
                padding: '0.7rem 0.9rem',
                fontSize: '0.83rem',
                color: '#92400e',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.4rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
                <span style={{ fontSize: '1.2rem', flexShrink: 0 }}>🚚</span>
                <div>
                  <strong>¿Falta iniciar la carga de hoy?</strong>
                  <p style={{ margin: '0.2rem 0 0', lineHeight: 1.4 }}>
                    Para que la venta sea válida y ética, debes confirmar primero la recepción del producto asignado al camión.
                  </p>
                </div>
              </div>
              <div style={{ alignSelf: 'flex-end', marginTop: '0.2rem' }}>
                <button
                  type="button"
                  className="primary"
                  style={{
                    backgroundColor: '#d97706',
                    borderColor: '#b45309',
                    fontSize: '0.82rem',
                    padding: '0.35rem 0.75rem',
                    fontWeight: 700,
                  }}
                  onClick={() => navigate('/loads')}
                >
                  Ir a "Mi Carga" para confirmar recepción →
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </form>}

    {/* ── Visita sin compra ─────────────────────────────────────────────── */}
    {canSell && saleOrigin === 'ROUTE' && (
      <section className="panel section-panel">
        <div className="section-heading">
          <h2>🚶 Visita sin compra</h2>
          <button type="button" className="secondary" onClick={() => { setVisitOpen(v => !v); setVisitError(''); setVisitSuccess(''); setShowVisitAbono(false); setShowVisitJugReturn(false); }}>
            {visitOpen ? '▲ Ocultar' : '▼ Registrar'}
          </button>
        </div>
        <p className="muted" style={{ fontSize: '0.88rem' }}>
          Registra cuando visitaste a un cliente pero no realizó compra hoy. El sistema capturará las coordenadas GPS como respaldo ético y auditable.
        </p>
        {visitOpen && (
          <form onSubmit={e => void submitVisit(e)} className="form-grid compact-grid" style={{ marginTop: '1rem' }}>
            {!isSeller && (
              <label>Ruta
                <select required value={visitRouteId} onChange={e => { setVisitRouteId(e.target.value); setRouteId(e.target.value); setVisitCustomerId(''); setCustomerId(''); setShowVisitAbono(false); setShowVisitJugReturn(false); }}>
                  <option value="">Seleccionar</option>
                  {routes.data?.filter(r => r.status === 'ACTIVE').map(r => (
                    <option key={r.id} value={r.id}>{r.code} · {r.name}</option>
                  ))}
                </select>
              </label>
            )}
            <div style={isSeller ? { gridColumn: '1 / -1' } : undefined}>
              <CustomerCombobox
                id="visit-customer-select"
                label="Cliente"
                required
                disabled={!visitRouteId}
                customers={visitAvailableCustomers}
                selectedId={visitCustomerId}
                placeholder="Buscar cliente visitado por nombre, dirección o código..."
                onSelect={selected => {
                  setVisitCustomerId(selected);
                  setCustomerId(selected);
                  setShowVisitAbono(false);
                  setShowVisitJugReturn(false);
                }}
              />
            </div>

            {/* ── Banner contextual en visita ───────────────────────────────── */}
            {visitCustomerId && (
              <div className="wide">
                {(visitJugBalance.isFetching || visitCreditBalance.isFetching) && (
                  <p className="muted" style={{ fontSize: '0.82rem' }}>Consultando situación del cliente…</p>
                )}
                {!visitJugBalance.isFetching && !visitCreditBalance.isFetching && (
                  <>
                    <div className="customer-context-banner" style={{ marginBottom: '0.5rem' }}>
                      <strong style={{ fontSize: '0.85rem', display: 'block', marginBottom: '0.3rem' }}>📋 Situación del cliente</strong>
                      {(visitJugBalance.data?.jugsOutstanding ?? 0) > 0 ? (
                        <div className="context-row jug-warning">
                          <span>🧴</span>
                          <span>Garrafones prestados: <strong>{visitJugBalance.data!.jugsOutstanding}</strong> — pendientes de devolver.</span>
                          {!showVisitJugReturn && (
                            <button
                              type="button"
                              className="secondary"
                              style={{ fontSize: '0.8rem', padding: '0.15rem 0.5rem', marginLeft: '0.5rem' }}
                              onClick={() => setShowVisitJugReturn(true)}
                            >
                              + Registrar devolución
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="context-row" style={{ color: 'var(--muted)', fontSize: '0.82rem' }}>
                          <span>🧴</span>
                          <span>Sin garrafones pendientes.</span>
                          {!showVisitJugReturn && (
                            <button
                              type="button"
                              className="link-button"
                              style={{ fontSize: '0.78rem', padding: '0 0.3rem', marginLeft: '0.4rem' }}
                              onClick={() => setShowVisitJugReturn(true)}
                            >
                              + Recibir vacíos
                            </button>
                          )}
                        </div>
                      )}
                      {Number(visitCreditBalance.data?.currentBalance ?? 0) > 0 && (
                        <div className="context-row credit-info">
                          <span>💳</span>
                          <span>Saldo deudor: <strong>Q{Number(visitCreditBalance.data!.currentBalance).toFixed(2)}</strong></span>
                          {!showVisitAbono && (
                            <button
                              type="button"
                              className="secondary"
                              style={{ fontSize: '0.8rem', padding: '0.15rem 0.5rem', marginLeft: '0.5rem' }}
                              onClick={() => setShowVisitAbono(true)}
                            >
                              + Registrar abono
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {showVisitJugReturn && (
                      <InlineJugReturnForm
                        customerId={visitCustomerId}
                        routeId={visitRouteId}
                        customerName={visitAvailableCustomers.find(c => c.id === visitCustomerId)?.name}
                        maxReturnable={visitJugBalance.data?.jugsOutstanding}
                        onDone={() => setShowVisitJugReturn(false)}
                        onSuccessToast={setSuccessToast}
                      />
                    )}
                    {showVisitAbono && (
                      <InlineAbonoForm
                        customerId={visitCustomerId}
                        routeId={visitRouteId}
                        customerName={visitAvailableCustomers.find(c => c.id === visitCustomerId)?.name}
                        customerPhone={visitAvailableCustomers.find(c => c.id === visitCustomerId)?.phone || visitAvailableCustomers.find(c => c.id === visitCustomerId)?.whatsapp}
                        onDone={() => setShowVisitAbono(false)}
                        onSuccessToast={setSuccessToast}
                      />
                    )}
                  </>
                )}
              </div>
            )}
            <label>Motivo de visita
              <select value={visitReason} onChange={e => setVisitReason(e.target.value)}>
                <option value="NO_ESTABA">Cliente no estaba</option>
                <option value="NO_NECESITABA">No necesitaba</option>
                <option value="OTRO">Otro motivo</option>
              </select>
            </label>
            <label className="wide">Nota adicional (opcional)
              <textarea
                value={visitNote}
                maxLength={300}
                placeholder="Detalles adicionales…"
                onChange={e => setVisitNote(e.target.value)}
              />
            </label>
            <div className="form-actions wide">
              <button
                type="submit"
                className="primary"
                disabled={visitCapturing || registerVisit.isPending || !visitRouteId || !visitCustomerId}
              >
                {visitCapturing ? 'Obteniendo GPS…' : registerVisit.isPending ? 'Registrando…' : '📍 Registrar visita'}
              </button>
            </div>
            {visitCapturing && (
              <p className="muted wide" style={{ fontSize: '0.85rem' }}>Buscando señal GPS de alta precisión. Puede tomar hasta 30 segundos.</p>
            )}
            {visitError && (
              <div className="wide" style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                <div className="alert error" style={{ margin: 0 }}>{visitError}</div>
                <div
                  style={{
                    backgroundColor: '#eff6ff',
                    border: '1.5px solid #93c5fd',
                    borderRadius: '8px',
                    padding: '0.65rem 0.85rem',
                    fontSize: '0.82rem',
                    color: '#1e3a8a',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.5rem',
                  }}
                >
                  <span style={{ fontSize: '1.15rem', flexShrink: 0 }}>💡</span>
                  <div>
                    <strong>Consejo para el GPS:</strong> Si la señal satelital no responde, abre <strong>Google Maps</strong> por unos segundos para calibrar la antena y vuelve a intentar.
                  </div>
                </div>
              </div>
            )}
            {registerVisit.error && <div className="alert error wide">{(registerVisit.error as Error).message}</div>}
            {visitSuccess && <div className="alert success wide">{visitSuccess}</div>}
          </form>
        )}
      </section>
    )}
    </>
    )}

    {/* ── Vista de Lista de Ventas (Agrupada por Ruta, Vendedor y Fecha) ── */}
    {currentView === 'list' && (
      <section className="panel section-panel">
        <div className="section-heading">
          <div>
            <h2>Ventas confirmadas</h2>
            <p className="muted" style={{ margin: '0.2rem 0 0 0', fontSize: '0.88rem' }}>
              Listado estructurado y agrupado por ruta, vendedor responsable y fecha de emisión.
            </p>
          </div>
          <span className="badge" style={{ background: '#e0f2fe', color: '#0369a1', fontWeight: 700, padding: '0.35rem 0.8rem', borderRadius: '1rem', fontSize: '0.9rem' }}>
            {combinedSales.length} ventas registradas
          </span>
        </div>

        {receiptError && <div className="alert error">{receiptError}</div>}
        {receiptMessage && <div className="alert success">{receiptMessage}</div>}
        {sales.isLoading && <p>Cargando ventas…</p>}
        {sales.error && <div className="alert error">{sales.error.message}</div>}

        {/* Barra de búsqueda y controles de plegado */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', margin: '1rem 0 1.25rem 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', flex: 1, maxWidth: '460px' }}>
            <input
              type="search"
              placeholder="🔍 Buscar por cliente, código, documento, ruta o vendedor…"
              value={salesSearch}
              onChange={e => setSalesSearch(e.target.value)}
              style={{ width: '100%' }}
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            {([
              { id: 'today', label: 'Hoy' },
              { id: '7d', label: '7 días' },
              { id: '30d', label: '30 días' },
              { id: 'all', label: 'Todo' },
            ] as const).map(opt => (
              <button
                key={opt.id}
                type="button"
                className={salesRange === opt.id ? 'primary' : 'secondary'}
                style={{ fontSize: '0.8rem', padding: '0.35rem 0.65rem' }}
                onClick={() => setSalesRange(opt.id)}
              >
                {opt.label}
              </button>
            ))}
            {salesSearch && (
              <button 
                type="button" 
                className="secondary" 
                style={{ fontSize: '0.8rem', padding: '0.35rem 0.65rem' }} 
                onClick={() => setSalesSearch('')}
              >
                Limpiar filtro
              </button>
            )}
            <button 
              type="button" 
              className="secondary" 
              style={{ fontSize: '0.8rem', padding: '0.35rem 0.65rem' }} 
              onClick={expandAllGroups}
            >
              ▲ Desplegar todas
            </button>
            <button 
              type="button" 
              className="secondary" 
              style={{ fontSize: '0.8rem', padding: '0.35rem 0.65rem' }} 
              onClick={collapseAllGroups}
            >
              ▼ Plegar todas
            </button>
          </div>
        </div>

        {/* Listado agrupado por Ruta, Vendedor y Fecha */}
        {groupedSales.length > 0 ? (
          <div className="customer-groups-container">
            {groupedSales.map(group => {
              const isCollapsed = Boolean(collapsedGroups[group.key]);

              return (
                <article className="route-group-panel" key={group.key} style={{ marginBottom: '1.25rem' }}>
                  <div
                    className="route-group-banner"
                    onClick={() => toggleGroupCollapse(group.key)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') toggleGroupCollapse(group.key); }}
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', cursor: 'pointer' }}
                  >
                    <div className="route-group-info" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                      <span style={{ fontSize: '1.4rem' }}>{group.routeCode === 'OFICINA' ? '🏬' : '🚚'}</span>
                      <div>
                        <h3 className="route-group-title" style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>
                          {group.routeCode ? `${group.routeCode} — ` : ''}{group.routeName}
                        </h3>
                        <div className="route-group-subtitle" style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: '0.2rem', display: 'flex', gap: '0.85rem', flexWrap: 'wrap' }}>
                          <span>{group.routeCode === 'OFICINA' ? '🏢 Despacho:' : '👤 Vendedor:'} <strong style={{ color: '#0f766e' }}>{group.sellerName}</strong></span>
                          <span>📅 Fecha: <strong style={{ color: '#334155' }}>{group.dateFormatted}</strong></span>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          background: '#dcfce7',
                          color: '#15803d',
                          fontWeight: 700,
                          padding: '0.25rem 0.65rem',
                          borderRadius: '9999px',
                          fontSize: '0.88rem',
                          border: '1px solid #bbf7d0',
                        }}
                      >
                        Total: {money(group.totalAmount)}
                      </span>
                      <span
                        className="badge"
                        style={{
                          background: '#e0f2fe',
                          color: '#0369a1',
                          fontWeight: 600,
                          padding: '0.25rem 0.65rem',
                          borderRadius: '9999px',
                          fontSize: '0.82rem',
                          border: '1px solid #bae6fd',
                        }}
                      >
                        🧾 {group.sales.length} {group.sales.length === 1 ? 'venta' : 'ventas'}
                      </span>
                      <span style={{ fontSize: '0.82rem', color: 'var(--muted)', fontWeight: 600, marginLeft: '0.25rem' }}>
                        {isCollapsed ? '▼ Desplegar' : '▲ Plegar'}
                      </span>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="table-wrap sales-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th style={{ width: '135px' }}>Documento / Hora</th>
                            <th>Cliente</th>
                            <th>Productos Vendidos</th>
                            <th>Forma de Pago</th>
                            <th style={{ width: '95px' }}>Total</th>
                            <th style={{ textAlign: 'right', minWidth: '220px' }}>Opciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.sales.map(sale => {
                            const saleTime = (() => {
                              try {
                                const d = new Date(sale.createdAt);
                                return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es-GT', { hour: '2-digit', minute: '2-digit', hour12: true });
                              } catch {
                                return '';
                              }
                            })();

                            return (
                              <Fragment key={sale.id}>
                                <tr>
                                  <td>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                                      <strong className="document-number" style={{ color: '#0f766e', fontSize: '0.92rem' }}>
                                        {sale.documentNumber}
                                      </strong>
                                      {sale.originType === 'DIRECT_OFFICE' && (
                                        <span style={{ fontSize: '0.65rem', background: '#e0f2fe', color: '#0369a1', padding: '0.1rem 0.35rem', borderRadius: '4px', fontWeight: 800, border: '1px solid #bae6fd' }}>
                                          🏬 Mostrador
                                        </span>
                                      )}
                                      {(sale.status === 'LOCAL_PENDING' || sale.documentNumber.startsWith('LOC-')) && (
                                        <span style={{ fontSize: '0.65rem', background: '#fef3c7', color: '#92400e', padding: '0.1rem 0.35rem', borderRadius: '4px', fontWeight: 800 }}>
                                          📱 En teléfono
                                        </span>
                                      )}
                                    </div>
                                    {saleTime && (
                                      <small style={{ color: 'var(--muted)', fontSize: '0.78rem', display: 'block', marginTop: '2px' }}>
                                        🕒 {saleTime}
                                      </small>
                                    )}
                                  </td>

                                  <td>
                                    <strong>{sale.customerName}</strong>
                                    <small style={{ display: 'block', color: 'var(--muted)', fontSize: '0.78rem' }}>
                                      <code>{sale.customerCode}</code>
                                    </small>
                                  </td>

                                  <td>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                                      {sale.items.map(item => (
                                        <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', fontSize: '0.82rem' }}>
                                          <span>{item.presentationName} <span style={{ color: 'var(--muted)' }}>({Number(item.presentationQuantity)} × {money(item.unitPrice)})</span></span>
                                          <strong>{money(item.lineTotal)}</strong>
                                        </div>
                                      ))}
                                    </div>
                                  </td>

                                  <td>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                                      {sale.payments?.map(payment => (
                                        <span
                                          key={payment.id}
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '0.25rem',
                                            background: payment.method === 'CASH' ? '#f0fdf4' : payment.method === 'TRANSFER' ? '#eff6ff' : '#fef3c7',
                                            color: payment.method === 'CASH' ? '#166534' : payment.method === 'TRANSFER' ? '#1e40af' : '#92400e',
                                            padding: '0.15rem 0.45rem',
                                            borderRadius: '0.35rem',
                                            fontSize: '0.78rem',
                                            fontWeight: 600,
                                            width: 'fit-content',
                                          }}
                                        >
                                          {payment.method === 'CASH' ? '💵 Efectivo' : payment.method === 'TRANSFER' ? '🏦 Transferencia' : '💳 Crédito'}: {money(payment.amount)}
                                        </span>
                                      ))}
                                      {Number(sale.pendingTransferAmount) > 0 && (
                                        <span style={{ color: '#b45309', fontSize: '0.75rem', fontWeight: 600 }}>
                                          ⚠️ Transf. pend: {money(Number(sale.pendingTransferAmount))}
                                        </span>
                                      )}
                                      {Number(sale.rejectedTransferAmount) > 0 && (
                                        <span style={{ color: '#dc2626', fontSize: '0.75rem', fontWeight: 600 }}>
                                          ❌ Rechazada: {money(Number(sale.rejectedTransferAmount))}
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  <td>
                                    <strong style={{ fontSize: '1rem', color: '#0f766e' }}>
                                      {money(sale.total)}
                                    </strong>
                                    <small style={{ display: 'block', color: 'var(--muted)', fontSize: '0.75rem' }}>
                                      {sale.currencyCode || 'GTQ'}
                                    </small>
                                  </td>

                                  <td>
                                    <div style={{ display: 'flex', gap: '0.35rem', justifyContent: 'flex-end', flexWrap: 'wrap', alignItems: 'center' }}>
                                      <button
                                        type="button"
                                        className="secondary"
                                        style={{ fontSize: '0.78rem', padding: '0.3rem 0.55rem', whiteSpace: 'nowrap' }}
                                        title="Descargar comprobante en PDF"
                                        onClick={() => void downloadReceipt(sale)}
                                      >
                                        📄 Descargar PDF
                                      </button>
                                      <button
                                        type="button"
                                        className="primary"
                                        style={{ fontSize: '0.78rem', padding: '0.3rem 0.55rem', background: '#059669', borderColor: '#059669', whiteSpace: 'nowrap' }}
                                        title="Compartir comprobante por WhatsApp"
                                        onClick={() => void shareReceipt(sale)}
                                      >
                                        📲 WhatsApp
                                      </button>
                                      {canViewLocation && (
                                        <button
                                          type="button"
                                          className="secondary"
                                          style={{ fontSize: '0.78rem', padding: '0.3rem 0.55rem', whiteSpace: 'nowrap' }}
                                          title="Ver coordenadas GPS de la venta"
                                          onClick={() => setLocationPanelSaleId(prev => prev === sale.id ? null : sale.id)}
                                        >
                                          {locationPanelSaleId === sale.id ? '📍 Ocultar GPS' : '📍 Ver ubicación'}
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>

                                {canViewLocation && locationPanelSaleId === sale.id && (
                                  <tr key={`${sale.id}-loc`} style={{ background: '#f8fafc' }}>
                                    <td colSpan={6} style={{ padding: '0.6rem 1rem' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '0.5rem 0.75rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', fontSize: '0.84rem' }}>
                                          <span>📍 <strong>Ubicación registrada:</strong></span>
                                          {locationQuery.isLoading && <span className="muted">Cargando coordenadas…</span>}
                                          {locationQuery.error && <span className="alert error" style={{ padding: '0.2rem 0.5rem', margin: 0 }}>{(locationQuery.error as Error).message}</span>}
                                          {locationQuery.data && (
                                            <span>
                                              Lat: <strong>{Number(locationQuery.data.latitude).toFixed(7)}</strong>, Lon: <strong>{Number(locationQuery.data.longitude).toFixed(7)}</strong>
                                              {locationQuery.data.accuracyMeters != null && <> · Precisión: ±{Number(locationQuery.data.accuracyMeters).toFixed(1)}m</>}
                                              {locationQuery.data.capturedAt && <> · {new Date(locationQuery.data.capturedAt).toLocaleTimeString('es-GT')}</>}
                                            </span>
                                          )}
                                        </div>
                                        {locationQuery.data && (
                                          <a
                                            href={`https://www.google.com/maps?q=${Number(locationQuery.data.latitude).toFixed(8)},${Number(locationQuery.data.longitude).toFixed(8)}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="secondary"
                                            style={{ fontSize: '0.8rem', padding: '0.25rem 0.65rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                                          >
                                            🗺️ Abrir en Google Maps
                                          </a>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          !sales.isLoading && (
            <div style={{ textAlign: 'center', padding: '2.5rem 1rem', background: '#f8fafc', borderRadius: '0.75rem', border: '1px dashed #cbd5e1' }}>
              <p style={{ fontSize: '1.05rem', margin: 0, color: '#64748b' }}>
                {salesSearch ? `No se encontraron ventas que coincidan con "${salesSearch}".` : 'No hay ventas confirmadas registradas en el sistema.'}
              </p>
            </div>
          )
        )}
      </section>
    )}

    {/* ── Modal de Alta Rápida de Cliente Provisional en Ruta ── */}
    {showProvisionalModal && (
      <div className="modal-backdrop" onClick={() => !provisionalLoading && setShowProvisionalModal(false)}>
        <div className="modal-panel" style={{ maxWidth: '500px' }} onClick={e => e.stopPropagation()}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.2rem' }}>➕ Cliente nuevo en ruta</h3>
            <button 
              type="button" 
              className="secondary" 
              style={{ border: 'none', background: 'transparent', fontSize: '1.2rem', cursor: 'pointer', padding: '0.2rem' }}
              onClick={() => setShowProvisionalModal(false)}
              disabled={provisionalLoading}
            >
              ✕
            </button>
          </div>
          <p className="muted" style={{ fontSize: '0.86rem', marginTop: '-0.5rem', marginBottom: '1rem' }}>
            Para clientes ocasionales que compran por primera vez en la ruta. Se aplicará automáticamente precio general de lista y pago al contado o transferencia.
          </p>

          <form onSubmit={handleSaveProvisional} className="form-grid compact-grid">
            <label className="wide">
              Nombre del cliente o negocio *
              <input 
                required 
                autoFocus
                placeholder="Ej. Tienda Doña Marta / Don Carlos" 
                value={provisionalForm.name} 
                onChange={e => setProvisionalForm({ ...provisionalForm, name: e.target.value })} 
              />
            </label>

            <label className="wide">
              Dirección o punto de referencia *
              <input 
                required 
                placeholder="Ej. Frente al parque central / Casa verde" 
                value={provisionalForm.addressReference} 
                onChange={e => setProvisionalForm({ ...provisionalForm, addressReference: e.target.value })} 
              />
            </label>

            <label className="wide">
              Teléfono de contacto (opcional)
              <input 
                type="tel" 
                placeholder="Ej. 5555-1234" 
                value={provisionalForm.phone} 
                onChange={e => setProvisionalForm({ ...provisionalForm, phone: e.target.value })} 
              />
            </label>

            {canCaptureHousePhoto && (
              <div
                className="wide"
                style={{
                  border: '1px dashed #94a3b8',
                  borderRadius: '8px',
                  padding: '0.65rem 0.75rem',
                  background: '#f8fafc',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.84rem', fontWeight: 600, color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                    <Camera size={15} /> Foto de fachada (opcional)
                  </span>
                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <input
                      ref={provisionalPhotoInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      style={{ display: 'none' }}
                      onChange={handleProvisionalPhotoChange}
                    />
                    <button
                      type="button"
                      className="secondary"
                      style={{ fontSize: '0.78rem', padding: '0.3rem 0.65rem' }}
                      disabled={provisionalLoading || provisionalPhotoProcessing}
                      onClick={() => provisionalPhotoInputRef.current?.click()}
                    >
                      {provisionalPhotoProcessing
                        ? 'Procesando…'
                        : provisionalPhotoPreview
                          ? 'Cambiar foto'
                          : '📸 Tomar / elegir foto'}
                    </button>
                    {provisionalPhotoPreview && (
                      <button
                        type="button"
                        className="secondary"
                        style={{ fontSize: '0.78rem', padding: '0.3rem 0.6rem', color: '#b91c1c', borderColor: '#fca5a5' }}
                        disabled={provisionalLoading}
                        onClick={() => resetProvisionalPhoto(true)}
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                </div>
                {provisionalPhotoPreview && (
                  <div style={{ marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <img
                      src={provisionalPhotoPreview}
                      alt="Vista previa de fachada"
                      style={{ width: '72px', height: '54px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                    />
                    <small style={{ color: '#475569', fontSize: '0.76rem' }}>
                      Lista para guardar ({provisionalPhotoSizeKb ?? 0} KB)
                    </small>
                  </div>
                )}
              </div>
            )}

            {/* Detección y sugerencia de clientes duplicados en tiempo real */}
            {localDuplicateCandidates.length > 0 && (
              <div
                className="wide"
                style={{
                  background: '#fffbeb',
                  border: '1.5px solid #fde68a',
                  borderRadius: '8px',
                  padding: '0.75rem',
                  marginTop: '0.25rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#92400e', fontWeight: 600, fontSize: '0.85rem' }}>
                  <span>⚠️</span>
                  <span>Posible cliente ya existente en esta ruta ({localDuplicateCandidates.length}):</span>
                </div>
                <div style={{ marginTop: '0.4rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  {localDuplicateCandidates.map(candidate => (
                    <div
                      key={candidate.id}
                      style={{
                        background: '#ffffff',
                        border: '1px solid #fcd34d',
                        borderRadius: '6px',
                        padding: '0.5rem 0.65rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.5rem',
                      }}
                    >
                      <div style={{ fontSize: '0.82rem', color: '#1e293b' }}>
                        <strong>{candidate.name}</strong> ({candidate.code || 'CLI'})
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                          📞 {candidate.phone || candidate.whatsapp || 'Sin teléfono'} · 📍 {candidate.addressReference || 'Sin ref'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="secondary"
                        style={{
                          fontSize: '0.75rem',
                          padding: '0.25rem 0.6rem',
                          background: '#0284c7',
                          color: '#ffffff',
                          borderColor: '#0284c7',
                          fontWeight: 600,
                        }}
                        onClick={() => {
                          setCustomerId(candidate.id);
                          setShowProvisionalModal(false);
                          setProvisionalForm({ name: '', phone: '', addressReference: '' });
                          resetProvisionalPhoto(true);
                          showProvisionalToast(`Seleccionado cliente existente: ${candidate.name} (${candidate.code || 'CLI'})`);
                        }}
                      >
                        👉 Usar este cliente
                      </button>
                    </div>
                  ))}
                </div>
                <small style={{ display: 'block', color: '#b45309', fontSize: '0.74rem', marginTop: '0.4rem' }}>
                  Si se trata de otra persona con nombre similar, puedes ignorar esta advertencia y pulsar <strong>"Guardar y Vender Ahora"</strong>.
                </small>
              </div>
            )}

            {provisionalError && (
              <div className="alert error wide" style={{ fontSize: '0.85rem' }}>
                {provisionalError}
              </div>
            )}

            <div className="form-actions wide" style={{ marginTop: '0.75rem', display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button 
                type="button" 
                className="secondary" 
                onClick={() => {
                  setShowProvisionalModal(false);
                  resetProvisionalPhoto(true);
                }}
                disabled={provisionalLoading}
              >
                Cancelar
              </button>
              <button 
                type="submit" 
                className="primary" 
                disabled={provisionalLoading || !provisionalForm.name.trim() || !provisionalForm.addressReference.trim()}
              >
                {provisionalLoading ? 'Guardando…' : 'Guardar y Vender Ahora'}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}

    {/* ── Modal Flotante: Venta Confirmada + Control de Garrafones ── */}
    {confirmedSaleModal && (
      <div className="floating-toast-overlay" role="dialog" aria-modal="true">
        <div className="floating-toast-card" style={{ maxWidth: '520px', textAlign: 'left', alignItems: 'stretch' }}>
          <div style={{ textAlign: 'center' }}>
            <div className="floating-toast-icon" style={{ margin: '0 auto 0.75rem' }}>✅</div>
            <h3 style={{ margin: 0, fontSize: '1.35rem' }}>¡Venta confirmada exitosamente!</h3>
            <p style={{ margin: '0.35rem 0', color: 'var(--muted)', fontSize: '0.95rem' }}>
              Comprobante: <strong style={{ color: 'var(--text)' }}>{confirmedSaleModal.sale.documentNumber}</strong> · Total: <strong style={{ color: 'var(--primary)' }}>Q{Number(confirmedSaleModal.sale.total).toFixed(2)}</strong>
            </p>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text)' }}>
              Cliente: <strong>{confirmedSaleModal.customerName}</strong>
            </p>
          </div>

          {/* Sección de Control de Garrafones en esta Venta */}
          <div style={{
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: '0.75rem',
            padding: '0.85rem',
            margin: '0.75rem 0'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
              <span style={{ fontSize: '1.2rem' }}>🧴</span>
              <strong style={{ fontSize: '0.92rem' }}>Control de Garrafones en esta Venta</strong>
            </div>
            {postSaleJugLentSuccess ? (
              <div className="alert success" style={{ margin: 0, fontSize: '0.85rem' }}>
                ✅ Se registraron {postSaleJugQty} garrafón(es) en préstamo para {confirmedSaleModal.customerName}.
              </div>
            ) : (
              <>
                <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', color: 'var(--muted)' }}>
                  {confirmedSaleModal.suggestedJugQty > 0
                    ? `Se vendieron ${confirmedSaleModal.suggestedJugQty} garrafón(es). Si el cliente quedó debiendo envases vacíos (en préstamo), indique la cantidad:`
                    : 'Si se entregaron envases vacíos o en préstamo al cliente, indique la cantidad:'}
                </p>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <label style={{ fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    Cantidad a prestar:
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={postSaleJugQty === 0 ? '' : postSaleJugQty}
                      placeholder="0"
                      onChange={e => {
                        const val = e.target.value;
                        setPostSaleJugQty(val === '' ? 0 : Math.max(0, parseInt(val, 10) || 0));
                      }}
                      style={{ width: '4.5rem' }}
                    />
                  </label>
                  {confirmedSaleModal.suggestedJugQty > 0 && postSaleJugQty !== confirmedSaleModal.suggestedJugQty && (
                    <button
                      type="button"
                      className="secondary"
                      style={{ fontSize: '0.8rem', padding: '0.25rem 0.5rem' }}
                      onClick={() => setPostSaleJugQty(confirmedSaleModal.suggestedJugQty)}
                    >
                      Debió todos ({confirmedSaleModal.suggestedJugQty})
                    </button>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    style={{ fontSize: '0.85rem', padding: '0.4rem 0.75rem' }}
                    disabled={postSaleLendMutation.isPending || postSaleJugQty <= 0}
                    onClick={() => { setPostSaleJugError(''); postSaleLendMutation.mutate(); }}
                  >
                    {postSaleLendMutation.isPending ? 'Registrando…' : `+ Registrar ${postSaleJugQty || 0} garrafón(es) en préstamo`}
                  </button>
                </div>
                {postSaleJugError && (
                  <div className="alert error" style={{ marginTop: '0.4rem', fontSize: '0.82rem' }}>
                    {postSaleJugError}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Opciones de Comprobante */}
          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center', margin: '0.2rem 0 0.6rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="secondary"
              style={{ fontSize: '0.85rem' }}
              onClick={() => downloadReceipt(confirmedSaleModal.sale)}
            >
              📥 Descargar Comprobante PDF
            </button>
            <button
              type="button"
              className="secondary"
              style={{ fontSize: '0.85rem' }}
              onClick={() => shareReceipt(confirmedSaleModal.sale)}
            >
              📲 Compartir por WhatsApp
            </button>
          </div>

          {/* Botón OK — Ir al Panel Operativo / Registrar otra venta */}
          <div className="floating-toast-actions" style={{ marginTop: '0.4rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {isAdminOrSupervisor && (
              <button
                type="button"
                className="secondary"
                style={{ flex: 1, fontSize: '0.95rem', padding: '0.65rem 0.75rem' }}
                onClick={() => {
                  setConfirmedSaleModal(null);
                  setCustomerId('');
                  setItems([{ presentationId: '', quantity: 1 }]);
                  setPayments([newPayment()]);
                  setShowSaleJugReturn(false);
                  setShowSaleAbono(false);
                }}
              >
                ➕ Registrar otra venta
              </button>
            )}
            <button
              type="button"
              className="primary"
              style={{ flex: 1, fontSize: '1rem', padding: '0.65rem 1.25rem' }}
              onClick={handleDismissConfirmedSale}
              autoFocus
            >
              ✅ OK — Ir al Panel Operativo
            </button>
          </div>
        </div>
      </div>
    )}

    {/* ── Modal Flotante: Confirmación de Transacción Exitosa (Abonos / Devoluciones / Préstamos) ── */}
    {successToast && (
      <div className="floating-toast-overlay" role="dialog" aria-modal="true">
        <div className="floating-toast-card">
          <div className="floating-toast-icon">{successToast.icon ?? '✅'}</div>
          <div className="floating-toast-body">
            <h3>{successToast.title}</h3>
            <p>{successToast.message}</p>
          </div>
          <div className="floating-toast-actions">
            <button
              type="button"
              className="primary"
              onClick={() => setSuccessToast(null)}
              autoFocus
            >
              OK
            </button>
          </div>
        </div>
      </div>
    )}
    {photoModalCustomer && (
      <CustomerHousePhotoModal
        customerId={photoModalCustomer.id}
        customerName={photoModalCustomer.name}
        customerCode={photoModalCustomer.code}
        currentPhotoUrl={photoModalCustomer.housePhotoUrl}
        canCapture={canCaptureHousePhoto}
        isAdmin={canDeleteHousePhoto}
        onClose={() => setPhotoModalCustomer(null)}
        onSuccess={() => {
          void queryClient.invalidateQueries({ queryKey: ['customers'] });
        }}
      />
    )}
    {provisionalSuccess && (
      <div
        className={`status-toast-floating${provisionalToastClosing ? ' closing' : ''}`}
        role="status"
        aria-live="polite"
      >
        <CheckCircle2 size={20} strokeWidth={2.2} className="status-toast-icon" />
        <p className="status-toast-message">{provisionalSuccess}</p>
        <button
          type="button"
          className="status-toast-close"
          onClick={dismissProvisionalToast}
          aria-label="Cerrar aviso"
        >
          <X size={16} strokeWidth={2.2} />
        </button>
      </div>
    )}
  </main>;
}
