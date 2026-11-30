import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '../../app/PageHeader';
import { getMobileDatabase } from '../../offline/SyncContext';
import type { ProvisionalCustomerRecord } from '../../offline/mobileDatabase';
import { apiRequest } from '../../services/apiClient';
import { calendarOnlyProps, currentMonthDateBounds } from '../../utils/dateInput';
import { queueProvisionalCustomer } from './provisionalCustomerOffline';
import { localDate, type Customer, type ProvisionalReview, type Route } from './types';
import {
  MapPin,
  Pencil,
  Trash2,
  CreditCard,
  CheckCircle2,
  Truck,
  AlertTriangle,
  Layers,
  List,
  User,
  Users,
  ChevronDown,
  ChevronUp,
  Camera,
} from 'lucide-react';
import { CustomerLocationModal } from './CustomerLocationModal';
import { CustomerHousePhotoModal } from './CustomerHousePhotoModal';
import { useOptionalSession } from '../auth/SessionContext';
import { companyConfigQueryOptions } from '../company/companyConfigQuery';

type CustomersPageProps = {
  canManage: boolean;
  canCreateRouteCustomer?: boolean;
  canReviewProvisional?: boolean;
  deviceId?: string;
};

const emptyRouteCustomer = { routeId: '', name: '', phone: '', whatsapp: '', addressReference: '' };

export function CustomersPage({ canManage, canCreateRouteCustomer = false,
  canReviewProvisional = false, deviceId = '', view = 'create' }: CustomersPageProps & { view?: 'create' | 'list' }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => apiRequest<Customer[]>('/customers') });
  const routes = useQuery({ queryKey: ['routes'], queryFn: () => apiRequest<Route[]>('/routes'), enabled: canManage || canCreateRouteCustomer });
  const reviews = useQuery({ queryKey: ['customers', 'provisional-reviews'],
    queryFn: () => apiRequest<ProvisionalReview[]>('/customers/provisional-reviews'), enabled: canReviewProvisional });
  const emptyForm = { name: '', contactName: '', phone: '', whatsapp: '', addressReference: '', customerType: 'PERMANENT', creditAllowed: false, creditLimit: 0 };
  const [form, setForm] = useState(emptyForm);
  const [routeCustomer, setRouteCustomer] = useState(emptyRouteCustomer);
  const [localCustomers, setLocalCustomers] = useState<ProvisionalCustomerRecord[]>([]);
  const [localMessage, setLocalMessage] = useState('');
  const [reviewForms, setReviewForms] = useState<Record<string, { targetCustomerId: string; reason: string }>>({});
  const [reviewAction, setReviewAction] = useState<Record<string, 'REJECT' | 'MERGE' | null>>({});
  const [assignments, setAssignments] = useState<Record<string, { routeId: string; validFrom: string }>>({});
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    contactName: '',
    phone: '',
    whatsapp: '',
    addressReference: '',
    creditAllowed: false,
    creditLimit: 0,
    status: 'ACTIVE',
    customerType: 'PERMANENT',
  });
  const [showUpdateSuccessModal, setShowUpdateSuccessModal] = useState(false);
  const [updatedCustomerName, setUpdatedCustomerName] = useState('');
  const [customerToDelete, setCustomerToDelete] = useState<Customer | null>(null);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(null);
  const [showDeleteSuccessModal, setShowDeleteSuccessModal] = useState(false);
  const [deletedCustomerName, setDeletedCustomerName] = useState('');
  const [assignmentSuccess, setAssignmentSuccess] = useState<{
    customerName: string;
    customerCode?: string;
    routeName: string;
    validFrom: string;
  } | null>(null);
  const [locationModalCustomer, setLocationModalCustomer] = useState<Customer | null>(null);
  const [photoModalCustomer, setPhotoModalCustomer] = useState<Customer | null>(null);

  const session = useOptionalSession();
  const companyConfigQuery = useQuery({
    ...companyConfigQueryOptions,
    refetchOnMount: 'always',
  });
  const allowSellerPhoto = companyConfigQuery.data?.allowSellerHousePhotoRegistration ?? false;
  const isAdmin = canManage || Boolean(session?.user?.roles.includes('ADMINISTRADOR'));
  const isSeller = Boolean(session?.user?.roles.includes('VENDEDOR'));
  const canCaptureHousePhoto = isAdmin || (isSeller && allowSellerPhoto) || (!session?.user && allowSellerPhoto);
  const [selectedRouteFilter, setSelectedRouteFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'grouped' | 'flat'>('grouped');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const toggleGroupCollapse = (groupKey: string) => {
    setCollapsedGroups(prev => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };
  const create = useMutation({
    mutationFn: () => apiRequest<Customer>('/customers', { method: 'POST', body: JSON.stringify(form) }),
    onSuccess: () => {
      setForm(emptyForm);
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
    }
  });
  const updateCustomer = useMutation({
    mutationFn: () => {
      if (!editingCustomer) throw new Error('Cliente no seleccionado');
      return apiRequest<Customer>(`/customers/${editingCustomer.id}`, {
        method: 'PUT',
        body: JSON.stringify(editForm),
      });
    },
    onSuccess: (data) => {
      const name = data?.name || editForm.name;
      setEditingCustomer(null);
      setUpdatedCustomerName(name);
      setShowUpdateSuccessModal(true);
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
    }
  });
  const deleteCustomerMutation = useMutation({
    mutationFn: (id: string) => apiRequest<void>(`/customers/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      const name = customerToDelete?.name ?? 'Cliente';
      setCustomerToDelete(null);
      setDeleteErrorMessage(null);
      setDeletedCustomerName(name);
      setShowDeleteSuccessModal(true);
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (err: Error) => {
      setDeleteErrorMessage(err.message || 'No fue posible eliminar el cliente.');
    },
  });
  const inactivateInsteadMutation = useMutation({
    mutationFn: (customer: Customer) =>
      apiRequest<Customer>(`/customers/${customer.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: customer.name,
          contactName: customer.contactName || '',
          phone: customer.phone || '',
          whatsapp: customer.whatsapp || '',
          addressReference: customer.addressReference || '',
          creditAllowed: customer.creditAllowed,
          creditLimit: customer.creditLimit || 0,
          status: 'INACTIVE',
        }),
      }),
    onSuccess: (data) => {
      const name = data?.name || customerToDelete?.name || 'Cliente';
      setCustomerToDelete(null);
      setDeleteErrorMessage(null);
      setUpdatedCustomerName(name);
      setShowUpdateSuccessModal(true);
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
  });
  const assign = useMutation({
    mutationFn: ({ customerId, routeId, validFrom }: { customerId: string; routeId: string; validFrom: string }) =>
      apiRequest<Route>(`/customers/${customerId}/route-assignment`, { method: 'POST', body: JSON.stringify({ routeId, validFrom }) }),
    onSuccess: (data, variables) => {
      const customer = customers.data?.find(c => c.id === variables.customerId);
      const route = routes.data?.find(r => r.id === variables.routeId);
      setAssignmentSuccess({
        customerName: customer?.name ?? 'Cliente',
        customerCode: customer?.code,
        routeName: route ? `${route.code} · ${route.name}` : (data?.name ?? 'Ruta'),
        validFrom: variables.validFrom,
      });
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
    }
  });
  const decideReview = useMutation({
    mutationFn: ({ customerId, decision }: { customerId: string; decision: 'APPROVED' | 'REJECTED' | 'MERGED' }) => {
      const values = reviewForms[customerId] ?? { targetCustomerId: '', reason: '' };
      return apiRequest<Customer>(`/customers/${customerId}/registration-decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, targetCustomerId: decision === 'MERGED' ? values.targetCustomerId : null,
          reason: values.reason }),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      void queryClient.invalidateQueries({ queryKey: ['customers', 'provisional-reviews'] });
      void queryClient.invalidateQueries({ queryKey: ['settlements'] });
    },
  });
  const loadLocalCustomers = useCallback(async () => {
    if (!canCreateRouteCustomer) return;
    const database = await getMobileDatabase();
    const values = await database.getAll('provisionalCustomers');
    setLocalCustomers(values.sort((left, right) => right.createdAtLocal.localeCompare(left.createdAtLocal)));
  }, [canCreateRouteCustomer]);
  useEffect(() => { void loadLocalCustomers(); }, [loadLocalCustomers]);

  const saveProvisional = async () => {
    const selectedRoute = routes.data?.find(route => route.id === routeCustomer.routeId);
    if (!deviceId || !selectedRoute?.sellerId) {
      setLocalMessage('La ruta debe tener vendedor asignado y la sesión debe identificar el dispositivo.');
      return;
    }
    try {
      await queueProvisionalCustomer({ ...routeCustomer, sellerId: selectedRoute.sellerId, deviceId });
      setRouteCustomer(emptyRouteCustomer);
      setLocalMessage('Cliente guardado en el teléfono; se enviará automáticamente al recuperar conexión.');
      await loadLocalCustomers();
    } catch {
      setLocalMessage('No fue posible guardar el cliente en el teléfono.');
    }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); create.mutate(); };
  const orderedCustomers = useMemo(() => [...(customers.data ?? [])].sort((left, right) =>
    new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()), [customers.data]);
  const dateBounds = currentMonthDateBounds();

  type RouteGroup = {
    key: string;
    routeId?: string;
    routeCode?: string;
    routeName: string;
    sellerName?: string;
    customers: Customer[];
  };

  // Filtrar clientes por búsqueda
  const searchFilteredCustomers = useMemo(() => {
    if (!searchQuery.trim()) return orderedCustomers;
    const q = searchQuery.toLowerCase().trim();
    return orderedCustomers.filter(c =>
      c.name?.toLowerCase().includes(q) ||
      c.code?.toLowerCase().includes(q) ||
      c.contactName?.toLowerCase().includes(q) ||
      c.phone?.includes(q) ||
      c.addressReference?.toLowerCase().includes(q) ||
      c.routeName?.toLowerCase().includes(q) ||
      c.sellerName?.toLowerCase().includes(q)
    );
  }, [orderedCustomers, searchQuery]);

  // Agrupar clientes según estén asignados a cada ruta y vendedor
  const routeGroups = useMemo(() => {
    const map = new Map<string, RouteGroup>();

    searchFilteredCustomers.forEach(customer => {
      const key = customer.routeId || 'UNASSIGNED';
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          routeId: customer.routeId,
          routeCode: customer.routeCode,
          routeName: customer.routeName || (customer.routeId ? 'Ruta asignada' : 'Sin ruta asignada'),
          sellerName: customer.sellerName,
          customers: [],
        };
        map.set(key, group);
      } else {
        if (!group.sellerName && customer.sellerName) group.sellerName = customer.sellerName;
        if (!group.routeName && customer.routeName) group.routeName = customer.routeName;
      }
      group.customers.push(customer);
    });

    // Ordenar clientes alfabéticamente dentro de cada grupo
    map.forEach(g => {
      g.customers.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    });

    // Ordenar grupos: Rutas asignadas primero (alfabéticamente por nombre), luego los no asignados
    const result = Array.from(map.values());
    result.sort((a, b) => {
      if (a.key === 'UNASSIGNED') return 1;
      if (b.key === 'UNASSIGNED') return -1;
      return a.routeName.localeCompare(b.routeName, 'es', { sensitivity: 'base' });
    });

    return result;
  }, [searchFilteredCustomers]);

  // Grupos mostrados según el filtro seleccionado
  const displayedGroups = useMemo(() => {
    if (selectedRouteFilter === 'ALL') return routeGroups;
    return routeGroups.filter(g => g.key === selectedRouteFilter);
  }, [routeGroups, selectedRouteFilter]);

  const renderCustomerTable = (customerList: Customer[]) => (
    <div className="table-wrap customer-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Cliente</th>
            <th>Código</th>
            <th>Teléfono</th>
            <th>Dirección o referencia</th>
            <th>Ruta y vendedor</th>
            <th>Estado</th>
            <th>Opciones</th>
          </tr>
        </thead>
        <tbody>
          {customerList.map(customer => {
            const selection = assignments[customer.id] ?? { routeId: customer.routeId ?? '', validFrom: localDate() };
            return (
              <tr key={customer.id}>
                <td>
                  <strong>{customer.name}</strong>
                  <small>{customer.contactName || 'Sin contacto'} · Saldo Q{customer.currentBalance.toFixed(2)}</small>
                </td>
                <td>{customer.code}</td>
                <td>{customer.phone || 'Sin teléfono'}</td>
                <td>{customer.addressReference}</td>
                <td>
                  {customer.routeName ? (
                    <span>
                      <strong>{customer.routeName}</strong>
                      <br />
                      <small style={{ color: 'var(--muted)' }}>👤 {customer.sellerName ?? 'Sin vendedor'}</small>
                    </span>
                  ) : (
                    <span className="badge" style={{ background: '#fef3c7', color: '#92400e', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.8rem' }}>
                      Sin ruta asignada
                    </span>
                  )}
                </td>
                <td>
                  <span className={`status ${customer.status === 'ACTIVE' ? 'active' : 'inactive'}`}>
                    {customer.registrationState === 'PENDING_REVIEW' ? 'Pendiente de revisión' : customer.status === 'ACTIVE' ? 'Activo' : 'Inactivo'}
                  </span>
                </td>
                <td>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    <div className="action-buttons" style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="primary"
                        style={{ padding: '0.2rem 0.6rem', fontSize: '0.85rem' }}
                        title="Iniciar venta para este cliente"
                        onClick={() => navigate(`/sales?customerId=${customer.id}`)}
                      >
                        ⚡ Vender
                      </button>
                      {(canCaptureHousePhoto || Boolean(customer.housePhotoUrl)) && (
                        <button
                          type="button"
                          className="secondary"
                          style={{
                            padding: '0.2rem 0.6rem',
                            fontSize: '0.85rem',
                            color: customer.housePhotoUrl ? '#16a34a' : '#475569',
                            borderColor: customer.housePhotoUrl ? '#bbf7d0' : '#cbd5e1',
                            backgroundColor: customer.housePhotoUrl ? '#f0fdf4' : '#f8fafc',
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                          }}
                          title={customer.housePhotoUrl ? 'Ver o actualizar foto de fachada' : 'Registrar foto de fachada'}
                          onClick={() => setPhotoModalCustomer(customer)}
                        >
                          <Camera size={13} strokeWidth={2} />
                          {customer.housePhotoUrl ? 'Fachada ✓' : 'Fachada'}
                        </button>
                      )}
                      {canManage && (
                        <>
                          <button
                            type="button"
                            className="secondary"
                            style={{ padding: '0.2rem 0.6rem', fontSize: '0.85rem' }}
                            title="Ver y registrar garrafones del cliente"
                            onClick={() => navigate(`/jugs?customerId=${customer.id}`)}
                          >
                            Garrafones
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            style={{ padding: '0.2rem 0.6rem', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                            title="Ver estado de cuenta y abonar a crédito"
                            onClick={() => navigate(`/credit?customerId=${customer.id}`)}
                          >
                            <CreditCard size={13} />
                            Crédito
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            style={{
                              padding: '0.2rem 0.6rem',
                              fontSize: '0.85rem',
                              color: '#0284c7',
                              borderColor: '#bae6fd',
                              backgroundColor: '#f0f9ff',
                              fontWeight: 600,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                            }}
                            title="Auditar o confirmar coordenadas GPS del cliente"
                            onClick={() => setLocationModalCustomer(customer)}
                          >
                            <MapPin size={13} strokeWidth={2} />
                            GPS
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            style={{
                              padding: '0.2rem 0.6rem',
                              fontSize: '0.85rem',
                              color: '#007680',
                              borderColor: '#007680',
                              fontWeight: 600,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                            }}
                            title="Modificar datos, crédito o estado del cliente"
                            onClick={() => {
                              setEditingCustomer(customer);
                              setEditForm({
                                name: customer.name,
                                contactName: customer.contactName || '',
                                phone: customer.phone || '',
                                whatsapp: customer.whatsapp || '',
                                addressReference: customer.addressReference || '',
                                creditAllowed: customer.creditAllowed,
                                creditLimit: customer.creditLimit || 0,
                                status: customer.status,
                                customerType: customer.customerType || 'PERMANENT',
                              });
                            }}
                          >
                            <Pencil size={13} />
                            Modificar
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            style={{
                              padding: '0.2rem 0.6rem',
                              fontSize: '0.85rem',
                              color: '#b91c1c',
                              borderColor: '#fca5a5',
                              backgroundColor: '#fef2f2',
                              fontWeight: 600,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                            }}
                            title="Eliminar cliente del sistema"
                            onClick={() => {
                              setCustomerToDelete(customer);
                              setDeleteErrorMessage(null);
                            }}
                          >
                            <Trash2 size={13} />
                            Eliminar
                          </button>
                        </>
                      )}
                    </div>
                    {canManage && (
                      <div className="inline-assignment">
                        <select
                          aria-label={`Ruta de ${customer.name}`}
                          value={selection.routeId}
                          onChange={e => setAssignments({ ...assignments, [customer.id]: { ...selection, routeId: e.target.value } })}
                        >
                          <option value="">Seleccionar ruta</option>
                          {routes.data?.map(route => <option value={route.id} key={route.id}>{route.code} · {route.name}</option>)}
                        </select>
                        <input
                          aria-label={`Vigencia de ruta de ${customer.name}`}
                          type="date"
                          min={dateBounds.min}
                          max={dateBounds.max}
                          {...calendarOnlyProps()}
                          value={selection.validFrom}
                          onChange={e => setAssignments({ ...assignments, [customer.id]: { ...selection, validFrom: e.target.value } })}
                        />
                        <button
                          className="secondary"
                          disabled={!selection.routeId || assign.isPending}
                          onClick={() => assign.mutate({ customerId: customer.id, ...selection })}
                        >
                          {assign.isPending && assign.variables?.customerId === customer.id ? 'Asignando…' : 'Asignar ruta'}
                        </button>
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <main>
      <PageHeader
        eyebrow="Maestros operativos"
        title="Clientes"
        description="Clientes permanentes, datos de contacto, crédito autorizado y ruta vigente."
        actions={<button type="button" className="secondary" onClick={() => navigate(view === 'create' ? '/customers/list' : '/customers')}>
          {view === 'create' ? 'Ver clientes registrados' : 'Nuevo cliente'}
        </button>}
      />

      {/* ── Formulario nuevo cliente ── */}
      {view === 'create' && canManage && (
        <form className="panel catalog-form" onSubmit={submit}>
          <h2>Nuevo cliente</h2>
          <p className="field-hint">El código de cliente se asigna automáticamente al guardar (CLI-000001).</p>
          <div className="form-grid compact-grid customer-create-grid">
            <label>
              Nombre del cliente
              <input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
            </label>
            <label>
              Teléfono
              <input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
            </label>
            <label className="wide">
              Dirección o referencia
              <textarea required value={form.addressReference} onChange={e => setForm({ ...form, addressReference: e.target.value })} />
            </label>

            <label className="checkbox wide">
              <input
                type="checkbox"
                checked={form.creditAllowed}
                onChange={e => setForm({ ...form, creditAllowed: e.target.checked, creditLimit: e.target.checked ? form.creditLimit : 0 })}
              />
              Permitir crédito
            </label>

            {form.creditAllowed && (
              <label>
                Límite de crédito
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.creditLimit}
                  onChange={e => setForm({ ...form, creditLimit: Number(e.target.value) })}
                />
              </label>
            )}

          </div>

          {create.error && <div className="alert error">{create.error.message}</div>}

          <div className="form-actions customer-form-actions">
            <button className="primary" disabled={create.isPending}>
              {create.isPending ? 'Guardando…' : 'Guardar cliente'}
            </button>
          </div>
        </form>
      )}

      {/* ── Cliente provisional encontrado en ruta ── */}
      {view === 'create' && canCreateRouteCustomer && (
        <section className="panel section-panel">
          <div className="section-heading">
            <div>
              <h2>Cliente encontrado en ruta</h2>
              <span>Cliente provisional</span>
            </div>
          </div>
          <p className="muted">Se guarda primero en este teléfono, queda pendiente de revisión y puede utilizarse en la venta al contado o por transferencia.</p>
          <div className="form-grid compact-form">
            <label>
              Ruta
              <select required value={routeCustomer.routeId} onChange={e => setRouteCustomer({ ...routeCustomer, routeId: e.target.value })}>
                <option value="">Seleccionar ruta</option>
                {routes.data?.map(route => <option value={route.id} key={route.id}>{route.code} · {route.name}</option>)}
              </select>
            </label>
            <label>
              Nombre
              <input required value={routeCustomer.name} onChange={e => setRouteCustomer({ ...routeCustomer, name: e.target.value })} />
            </label>
            <label>
              Teléfono
              <input value={routeCustomer.phone} onChange={e => setRouteCustomer({ ...routeCustomer, phone: e.target.value })} />
            </label>
            <label className="wide">
              Dirección o referencia
              <textarea required value={routeCustomer.addressReference} onChange={e => setRouteCustomer({ ...routeCustomer, addressReference: e.target.value })} />
            </label>
            <div className="row-actions wide">
              <button
                type="button"
                className="primary"
                disabled={!routeCustomer.routeId || !routeCustomer.name.trim() || !routeCustomer.addressReference.trim()}
                onClick={() => void saveProvisional()}
              >
                Guardar cliente provisional offline
              </button>
            </div>
          </div>
          {localMessage && <div className="alert">{localMessage}</div>}
          {localCustomers.length > 0 && (
            <div className="data-list">
              <h3>Provisionales guardados en el teléfono</h3>
              {localCustomers.map(customer => (
                <article className="data-row" key={customer.localCustomerId}>
                  <div>
                    <strong>{customer.name}</strong>
                    <span>{customer.addressReference}</span>
                  </div>
                  <span className={`status ${customer.syncStatus === 'SYNCED' ? 'active' : 'inactive'}`}>
                    {customer.syncStatus === 'SYNCED' ? 'Enviado' : 'Pendiente'}
                  </span>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ── Revisión de provisionales ── */}
      {view === 'list' && canReviewProvisional && reviews.data && reviews.data.length > 0 && (
        <section className="panel section-panel">
          <div className="section-heading">
            <h2>Revisión de clientes provisionales</h2>
            <span>{reviews.data?.length ?? 0} pendientes</span>
          </div>
          {reviews.error && <div className="alert error">{reviews.error.message}</div>}
          <div className="data-list">
            {reviews.data?.map(review => {
              const values = reviewForms[review.customer.id] ?? { targetCustomerId: '', reason: '' };
              const mode = reviewAction[review.customer.id] ?? null;
              const hasDuplicates = (review.duplicateCandidates?.length ?? 0) > 0;
              const permanentCustomers = customers.data?.filter(item => item.customerType === 'PERMANENT' && item.registrationState === 'ACTIVE' && item.id !== review.customer.id) ?? [];

              return (
                <article
                  className="data-row customer-review"
                  key={review.customer.id}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem',
                    background: '#ffffff',
                    border: hasDuplicates ? '1.5px solid #fde68a' : '1px solid #e2e8f0',
                    borderRadius: '10px',
                    padding: '1rem',
                    marginBottom: '0.75rem',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '1rem', color: '#1e293b' }}>{review.customer.name}</strong>
                        {hasDuplicates ? (
                          <span style={{ background: '#fef3c7', color: '#92400e', padding: '0.2rem 0.55rem', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600 }}>
                            ⚠️ Posible duplicado ({review.duplicateCandidates.length})
                          </span>
                        ) : (
                          <span style={{ background: '#ecfdf5', color: '#047857', padding: '0.2rem 0.55rem', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600 }}>
                            ✨ Cliente nuevo en ruta (Sin coincidencias)
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.84rem', color: '#64748b', marginTop: '0.25rem' }}>
                        <span>📞 {review.customer.phone || 'Sin teléfono'}</span>
                        <span style={{ margin: '0 0.4rem' }}>·</span>
                        <span>📍 {review.customer.addressReference || 'Sin referencia'}</span>
                        <span style={{ margin: '0 0.4rem' }}>·</span>
                        <span>🚚 {review.customer.routeName ?? 'Sin ruta'} ({review.customer.sellerName ?? 'Vendedor'})</span>
                      </div>
                      {hasDuplicates && (
                        <div style={{ marginTop: '0.35rem', fontSize: '0.8rem', color: '#b45309', background: '#fffbeb', padding: '0.35rem 0.6rem', borderRadius: '6px' }}>
                          <strong>Coincidencias encontradas:</strong> {review.duplicateCandidates.map(item => `${item.code} · ${item.name} (${item.phone || 'Sin tel'})`).join(', ')}
                        </div>
                      )}
                    </div>

                    {/* BOTONES PRINCIPALES CUANDO NO HAY MODO SECUNDARIO ABIERTO */}
                    {mode === null && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <button
                          className="primary"
                          disabled={decideReview.isPending}
                          onClick={() => decideReview.mutate({ customerId: review.customer.id, decision: 'APPROVED' })}
                          style={{ background: '#0284c7', color: '#ffffff', fontWeight: 600, padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
                          title="Aprobar como cliente permanente de la empresa"
                        >
                          {decideReview.isPending ? 'Aprobando...' : 'Aprobar'}
                        </button>
                        <button
                          className="secondary"
                          disabled={decideReview.isPending}
                          onClick={() => setReviewAction(prev => ({ ...prev, [review.customer.id]: 'REJECT' }))}
                          style={{ fontSize: '0.85rem', padding: '0.45rem 0.8rem' }}
                        >
                          Rechazar
                        </button>
                        <button
                          className="secondary"
                          disabled={decideReview.isPending}
                          onClick={() => setReviewAction(prev => ({ ...prev, [review.customer.id]: 'MERGE' }))}
                          style={{
                            fontSize: '0.82rem',
                            padding: '0.45rem 0.75rem',
                            background: hasDuplicates ? '#fef3c7' : '#f8fafc',
                            color: hasDuplicates ? '#92400e' : '#475569',
                            borderColor: hasDuplicates ? '#fde68a' : '#cbd5e1',
                          }}
                          title={hasDuplicates ? 'Fusionar con un cliente existente sugerido' : 'Buscar manualmente un cliente existente para fusionar'}
                        >
                          {hasDuplicates ? 'Fusionar con existente...' : '¿Ya existía? Fusionar'}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* PANEL DESPLEGABLE DE RECHAZO */}
                  {mode === 'REJECT' && (
                    <div style={{
                      background: '#fff1f2',
                      border: '1px solid #fecdd3',
                      borderRadius: '8px',
                      padding: '0.75rem 1rem',
                      marginTop: '0.5rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.5rem',
                    }}>
                      <strong style={{ color: '#9f1239', fontSize: '0.85rem' }}>
                        Indique el motivo de rechazo (requerido para auditoría):
                      </strong>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <input
                          style={{ flex: '1 1 250px' }}
                          aria-label={`Motivo para ${review.customer.name}`}
                          placeholder="Ej: Registro duplicado por error / cliente inexistente..."
                          value={values.reason}
                          onChange={e => setReviewForms({ ...reviewForms, [review.customer.id]: { ...values, reason: e.target.value } })}
                          autoFocus
                        />
                        <button
                          className="secondary"
                          style={{ background: '#e11d48', color: '#ffffff', borderColor: '#e11d48', fontSize: '0.82rem' }}
                          disabled={!values.reason.trim() || decideReview.isPending}
                          onClick={() => decideReview.mutate({ customerId: review.customer.id, decision: 'REJECTED' })}
                        >
                          {decideReview.isPending ? 'Rechazando...' : 'Confirmar Rechazo'}
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          style={{ fontSize: '0.82rem' }}
                          onClick={() => setReviewAction(prev => ({ ...prev, [review.customer.id]: null }))}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}

                  {/* PANEL DESPLEGABLE DE FUSIÓN */}
                  {mode === 'MERGE' && (
                    <div style={{
                      background: '#f0fdf4',
                      border: '1px solid #bbf7d0',
                      borderRadius: '8px',
                      padding: '0.75rem 1rem',
                      marginTop: '0.5rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.5rem',
                    }}>
                      <strong style={{ color: '#166534', fontSize: '0.85rem' }}>
                        Fusionar cliente provisional con un cliente permanente existente:
                      </strong>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <select
                          aria-label={`Cliente definitivo para ${review.customer.name}`}
                          value={values.targetCustomerId}
                          onChange={e => setReviewForms({ ...reviewForms, [review.customer.id]: { ...values, targetCustomerId: e.target.value } })}
                          style={{ width: '100%' }}
                        >
                          <option value="">-- Seleccionar cliente permanente de destino --</option>
                          {review.duplicateCandidates.length > 0 && (
                            <optgroup label="⭐ Coincidencias sugeridas por el sistema">
                              {review.duplicateCandidates.map(cand => (
                                <option value={cand.id} key={`cand-${cand.id}`}>{cand.code} · {cand.name} {cand.phone ? `(${cand.phone})` : ''}</option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="📋 Todos los clientes permanentes">
                            {permanentCustomers.map(item => (
                              <option value={item.id} key={item.id}>{item.code} · {item.name}</option>
                            ))}
                          </optgroup>
                        </select>
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <input
                            style={{ flex: '1 1 250px' }}
                            aria-label={`Motivo para ${review.customer.name}`}
                            placeholder="Motivo de la fusión (Ej: Mismo cliente registrado con referencia en ruta...)"
                            value={values.reason}
                            onChange={e => setReviewForms({ ...reviewForms, [review.customer.id]: { ...values, reason: e.target.value } })}
                          />
                          <button
                            className="secondary"
                            style={{ background: '#16a34a', color: '#ffffff', borderColor: '#16a34a', fontSize: '0.82rem' }}
                            disabled={!values.targetCustomerId || !values.reason.trim() || decideReview.isPending}
                            onClick={() => decideReview.mutate({ customerId: review.customer.id, decision: 'MERGED' })}
                          >
                            {decideReview.isPending ? 'Fusionando...' : 'Confirmar Fusión'}
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            style={{ fontSize: '0.82rem' }}
                            onClick={() => setReviewAction(prev => ({ ...prev, [review.customer.id]: null }))}
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          {decideReview.error && <div className="alert error">{decideReview.error.message}</div>}
        </section>
      )}

      {/* ── Lista de clientes ── */}
      {view === 'list' && (
        <section className="panel section-panel">
          <div className="section-heading">
            <div>
              <h2>Clientes registrados</h2>
              <span style={{ fontSize: '0.88rem', color: 'var(--muted)' }}>
                Agrupados según su ruta y vendedor asignado
              </span>
            </div>
            <span className="badge" style={{ fontSize: '0.9rem', padding: '0.35rem 0.8rem' }}>
              {customers.data?.length ?? 0} clientes totales
            </span>
          </div>

          {customers.isLoading && <p>Cargando clientes…</p>}
          {customers.error && <div className="alert error">{customers.error.message}</div>}

          {/* Barra de Filtros y Búsqueda */}
          {customers.data && customers.data.length > 0 && (
            <div className="customer-filter-bar">
              <div className="customer-filter-top">
                <input
                  type="search"
                  className="customer-search-input"
                  placeholder="Buscar cliente por nombre, código, teléfono o dirección..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                />
                <div className="customer-view-toggle">
                  <button
                    type="button"
                    className={`customer-view-btn ${viewMode === 'grouped' ? 'active' : ''}`}
                    onClick={() => setViewMode('grouped')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <Layers size={14} />
                    Agrupado por Ruta
                  </button>
                  <button
                    type="button"
                    className={`customer-view-btn ${viewMode === 'flat' ? 'active' : ''}`}
                    onClick={() => setViewMode('flat')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <List size={14} />
                    Lista Plana
                  </button>
                </div>
              </div>

              {/* Píldoras de filtro rápido por ruta */}
              <div className="customer-filter-pills">
                <button
                  type="button"
                  className={`customer-filter-pill ${selectedRouteFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => setSelectedRouteFilter('ALL')}
                >
                  Todas las rutas ({searchFilteredCustomers.length})
                </button>
                {routeGroups.map(grp => (
                  <button
                    type="button"
                    key={grp.key}
                    className={`customer-filter-pill ${selectedRouteFilter === grp.key ? 'active' : ''}`}
                    onClick={() => setSelectedRouteFilter(grp.key)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    {grp.key === 'UNASSIGNED' ? <AlertTriangle size={13} style={{ color: '#b45309' }} /> : <Truck size={13} style={{ color: '#0284c7' }} />} {grp.routeName}{grp.sellerName ? ` (${grp.sellerName})` : ''} · <strong>{grp.customers.length}</strong>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Vista Agrupada por Ruta y Vendedor */}
          {viewMode === 'grouped' && displayedGroups.length > 0 && (
            <div className="customer-groups-container">
              {displayedGroups.map(group => {
                const isCollapsed = Boolean(collapsedGroups[group.key]);
                const isUnassigned = group.key === 'UNASSIGNED';

                return (
                  <article className="route-group-panel" key={group.key}>
                    <div
                      className={`route-group-banner ${isUnassigned ? 'unassigned' : ''}`}
                      onClick={() => toggleGroupCollapse(group.key)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') toggleGroupCollapse(group.key); }}
                    >
                      <div className="route-group-info">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '38px', height: '38px', borderRadius: '8px', backgroundColor: isUnassigned ? '#fef3c7' : '#e0f2fe' }}>
                          {isUnassigned ? <AlertTriangle size={20} style={{ color: '#b45309' }} /> : <Truck size={20} style={{ color: '#0369a1' }} />}
                        </div>
                        <div>
                          <h3 className="route-group-title">
                            {isUnassigned ? 'Clientes Sin Ruta Asignada' : `Ruta ${group.routeName} ${group.routeCode ? `(${group.routeCode})` : ''}`}
                          </h3>
                          <span className="route-group-subtitle" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                            <User size={13} />
                            Vendedor responsable: <strong style={{ color: group.sellerName ? '#0f766e' : '#b45309' }}>
                              {group.sellerName || 'Sin vendedor asignado'}
                            </strong>
                          </span>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <span
                          className="badge"
                          style={{
                            background: isUnassigned ? '#fef3c7' : '#e0f2fe',
                            color: isUnassigned ? '#92400e' : '#0369a1',
                            fontWeight: 600,
                            padding: '0.3rem 0.75rem',
                            borderRadius: '1rem',
                            fontSize: '0.85rem',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                          }}
                        >
                          <Users size={13} />
                          {group.customers.length} {group.customers.length === 1 ? 'cliente' : 'clientes'}
                        </span>
                        <span style={{ fontSize: '0.85rem', color: 'var(--muted)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                          {isCollapsed ? <><ChevronDown size={14} /> Desplegar</> : <><ChevronUp size={14} /> Plegar</>}
                        </span>
                      </div>
                    </div>

                    {!isCollapsed && renderCustomerTable(group.customers)}
                  </article>
                );
              })}
            </div>
          )}

          {/* Vista Plana Corrida */}
          {viewMode === 'flat' && searchFilteredCustomers.length > 0 && (
            renderCustomerTable(searchFilteredCustomers)
          )}

          {customers.data && customers.data.length > 0 && searchFilteredCustomers.length === 0 && (
            <p className="muted" style={{ textAlign: 'center', padding: '2rem' }}>
              No se encontraron clientes que coincidan con la búsqueda "{searchQuery}".
            </p>
          )}

          {customers.data?.length === 0 && <p className="muted">Aún no hay clientes registrados.</p>}
          {assign.error && <div className="alert error">{assign.error.message}</div>}
        </section>
      )}

      {/* ── Modal de modificación de cliente ── */}
      {editingCustomer && (
        <div className="modal-backdrop" role="presentation">
          <form
            className="modal-panel"
            onSubmit={e => {
              e.preventDefault();
              updateCustomer.mutate();
            }}
            aria-modal="true"
            role="dialog"
            style={{ maxWidth: '600px', width: '92%' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <div>
                <h2 style={{ margin: 0 }}>Modificar cliente</h2>
                <span className="muted" style={{ fontSize: '0.88rem' }}>
                  {editingCustomer.code} · {editingCustomer.customerType === 'OCCASIONAL' ? 'Cliente Provisional' : 'Cliente Permanente'}
                </span>
              </div>
              <span className={`status ${editForm.status === 'ACTIVE' ? 'active' : 'inactive'}`}>
                {editForm.status === 'ACTIVE' ? 'Activo' : 'Inactivo'}
              </span>
            </div>

            <div className="form-grid compact-form">
              <label>
                Nombre / Razón Social
                <input
                  required
                  value={editForm.name}
                  onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                />
              </label>
              <label>
                Persona de contacto
                <input
                  placeholder="Opcional"
                  value={editForm.contactName}
                  onChange={e => setEditForm({ ...editForm, contactName: e.target.value })}
                />
              </label>
              <label>
                Teléfono
                <input
                  placeholder="Opcional"
                  value={editForm.phone}
                  onChange={e => setEditForm({ ...editForm, phone: e.target.value })}
                />
              </label>
              <label>
                WhatsApp
                <input
                  placeholder="Opcional"
                  value={editForm.whatsapp}
                  onChange={e => setEditForm({ ...editForm, whatsapp: e.target.value })}
                />
              </label>
              <label className="wide">
                Dirección o referencia
                <textarea
                  required
                  value={editForm.addressReference}
                  onChange={e => setEditForm({ ...editForm, addressReference: e.target.value })}
                />
              </label>

              <label
                className="checkbox wide"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  background: '#f8fafc',
                  padding: '0.6rem 0.8rem',
                  borderRadius: '0.5rem',
                  border: '1px solid #e2e8f0',
                }}
              >
                <input
                  type="checkbox"
                  checked={editForm.creditAllowed}
                  onChange={e =>
                    setEditForm({
                      ...editForm,
                      creditAllowed: e.target.checked,
                      creditLimit: e.target.checked ? (editForm.creditLimit || 500) : 0,
                    })
                  }
                />
                <span><strong>Permitir crédito</strong> (autoriza al cliente para comprar al crédito en ruta)</span>
              </label>

              {editForm.creditAllowed && (
                <label
                  className="wide"
                  style={{
                    background: '#f0fdf4',
                    padding: '0.6rem 0.8rem',
                    borderRadius: '0.5rem',
                    border: '1px solid #bbf7d0',
                  }}
                >
                  <strong>Límite de crédito autorizado (Q)</strong>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={editForm.creditLimit}
                    onChange={e => setEditForm({ ...editForm, creditLimit: Number(e.target.value) })}
                    style={{ marginTop: '0.35rem' }}
                  />
                </label>
              )}

              <label>
                Tipo de cliente
                <select
                  value={editForm.customerType}
                  onChange={e => setEditForm({ ...editForm, customerType: e.target.value })}
                >
                  <option value="PERMANENT">Permanente</option>
                  <option value="OCCASIONAL">Ocasional / Creado en ruta</option>
                  <option value="PROVISIONAL">Provisional</option>
                </select>
              </label>

              <label>
                Estado
                <select
                  value={editForm.status}
                  onChange={e => setEditForm({ ...editForm, status: e.target.value })}
                >
                  <option value="ACTIVE">Activo</option>
                  <option value="INACTIVE">Inactivo</option>
                </select>
              </label>
            </div>

            {updateCustomer.error && (
              <div className="alert error wide" style={{ marginTop: '0.85rem' }}>
                {updateCustomer.error.message}
              </div>
            )}

            <div className="form-actions" style={{ marginTop: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <button
                type="button"
                className="secondary"
                style={{ color: '#b91c1c', borderColor: '#fca5a5', backgroundColor: '#fef2f2', fontWeight: 600 }}
                onClick={() => {
                  const target = editingCustomer;
                  setEditingCustomer(null);
                  setCustomerToDelete(target);
                  setDeleteErrorMessage(null);
                }}
              >
                🗑️ Eliminar cliente
              </button>
              <div style={{ display: 'flex', gap: '0.6rem' }}>
                <button type="button" className="secondary" onClick={() => setEditingCustomer(null)}>
                  Cancelar
                </button>
                <button className="primary" disabled={updateCustomer.isPending || !editForm.name.trim()}>
                  {updateCustomer.isPending ? 'Guardando cambios…' : 'Guardar cambios'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* ── Modal de confirmación / advertencia de eliminación de cliente ── */}
      {customerToDelete && (
        <div className="modal-backdrop" role="presentation">
          <div
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            style={{ maxWidth: '520px', width: '92%' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
              <span style={{ fontSize: '1.75rem' }}>{deleteErrorMessage ? '⚠️' : '🗑️'}</span>
              <div>
                <h2 style={{ margin: 0, fontSize: '1.25rem', color: deleteErrorMessage ? '#b45309' : '#b91c1c' }}>
                  {deleteErrorMessage ? 'No es posible eliminar el cliente' : 'Eliminar cliente'}
                </h2>
                <span className="muted" style={{ fontSize: '0.85rem' }}>
                  {customerToDelete.code} · {customerToDelete.name}
                </span>
              </div>
            </div>

            {deleteErrorMessage ? (
              <div>
                <div className="alert error" style={{ marginBottom: '1rem', fontSize: '0.9rem', lineHeight: '1.4' }}>
                  {deleteErrorMessage}
                </div>
                <p style={{ fontSize: '0.88rem', color: 'var(--muted)', marginBottom: '1.25rem' }}>
                  Para evitar que los vendedores sigan viendo o vendiendo a este cliente en la ruta sin romper el historial contable ni las auditorías, puede <strong>darlo de baja cambiando su estado a Inactivo</strong>.
                </p>
                <div className="form-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setCustomerToDelete(null);
                      setDeleteErrorMessage(null);
                    }}
                  >
                    Cerrar
                  </button>
                  <button
                    type="button"
                    className="primary"
                    style={{ backgroundColor: '#0f766e', borderColor: '#0f766e' }}
                    disabled={inactivateInsteadMutation.isPending}
                    onClick={() => inactivateInsteadMutation.mutate(customerToDelete)}
                  >
                    {inactivateInsteadMutation.isPending ? 'Inactivando…' : '🚫 Dar de baja (Inactivar)'}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <p style={{ fontSize: '0.92rem', marginBottom: '0.75rem' }}>
                  ¿Está seguro de que desea eliminar permanentemente al cliente <strong>{customerToDelete.name}</strong>?
                </p>
                <p className="muted" style={{ fontSize: '0.82rem', background: '#f8fafc', padding: '0.6rem 0.8rem', borderRadius: '0.4rem', border: '1px solid #e2e8f0', marginBottom: '1.25rem' }}>
                  ℹ️ Si el cliente fue registrado por error y <strong>no tiene ventas, pagos ni créditos</strong>, se eliminará por completo junto con su asignación de ruta. Si ya tiene operaciones, el sistema protegerá la contabilidad.
                </p>
                <div className="form-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                  <button
                    type="button"
                    className="secondary"
                    disabled={deleteCustomerMutation.isPending}
                    onClick={() => setCustomerToDelete(null)}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="primary"
                    style={{ backgroundColor: '#dc2626', borderColor: '#dc2626' }}
                    disabled={deleteCustomerMutation.isPending}
                    onClick={() => deleteCustomerMutation.mutate(customerToDelete.id)}
                  >
                    {deleteCustomerMutation.isPending ? 'Eliminando…' : 'Sí, eliminar cliente'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Ventana flotante: Cliente eliminado ── */}
      {showDeleteSuccessModal && (
        <div className="floating-toast-overlay" role="dialog" aria-modal="true">
          <div className="floating-toast-card">
            <div className="floating-toast-icon">
              <Trash2 size={24} style={{ color: '#b91c1c' }} />
            </div>
            <div className="floating-toast-body">
              <h3>Cliente eliminado</h3>
              <p>
                El cliente <strong>{deletedCustomerName}</strong> fue eliminado exitosamente del catálogo y de la ruta.
              </p>
            </div>
            <div className="floating-toast-actions">
              <button
                type="button"
                className="primary"
                onClick={() => setShowDeleteSuccessModal(false)}
                autoFocus
              >
                Aceptar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Ventana flotante: Datos actualizados ── */}
      {showUpdateSuccessModal && (
        <div className="floating-toast-overlay" role="dialog" aria-modal="true">
          <div className="floating-toast-card">
            <div className="floating-toast-icon">
              <CheckCircle2 size={24} style={{ color: '#047857' }} />
            </div>
            <div className="floating-toast-body">
              <h3>Datos actualizados</h3>
              <p>
                Los datos del cliente <strong>{updatedCustomerName}</strong> se actualizaron exitosamente.
              </p>
            </div>
            <div className="floating-toast-actions">
              <button
                type="button"
                className="primary"
                onClick={() => setShowUpdateSuccessModal(false)}
                autoFocus
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Ventana emergente: Asignación de ruta exitosa ── */}
      {assignmentSuccess && (
        <div className="floating-toast-overlay" role="dialog" aria-modal="true" aria-labelledby="assignment-success-title">
          <div className="floating-toast-card">
            <div className="floating-toast-icon">
              <CheckCircle2 size={24} style={{ color: '#047857' }} />
            </div>
            <div className="floating-toast-body">
              <h3 id="assignment-success-title">Ruta asignada exitosamente</h3>
              <p>
                El cliente <strong>{assignmentSuccess.customerCode ? `${assignmentSuccess.customerCode} · ` : ''}{assignmentSuccess.customerName}</strong> fue vinculado con éxito a la ruta:
              </p>
              <div style={{
                margin: '0.75rem 0',
                padding: '0.7rem 1rem',
                background: '#f0fdf4',
                border: '1px solid #86efac',
                borderRadius: '0.65rem',
                color: '#15803d',
                textAlign: 'center',
                boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
              }}>
                <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#166534', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}>
                  <Truck size={18} />
                  <span>{assignmentSuccess.routeName}</span>
                </div>
                <div style={{ marginTop: '0.25rem', fontSize: '0.82rem', color: '#15803d' }}>
                  Vigencia a partir de: <strong>{assignmentSuccess.validFrom}</strong>
                </div>
              </div>
            </div>
            <div className="floating-toast-actions">
              <button
                type="button"
                className="primary"
                onClick={() => setAssignmentSuccess(null)}
                autoFocus
              >
                Aceptar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal de confirmación y auditoría de coordenadas GPS ── */}
      {locationModalCustomer && (
        <CustomerLocationModal
          customerId={locationModalCustomer.id}
          customerName={locationModalCustomer.name}
          onClose={() => setLocationModalCustomer(null)}
        />
      )}

      {/* ── Modal de fotografía de fachada de vivienda ── */}
      {photoModalCustomer && (
        <CustomerHousePhotoModal
          customerId={photoModalCustomer.id}
          customerName={photoModalCustomer.name}
          customerCode={photoModalCustomer.code}
          currentPhotoUrl={photoModalCustomer.housePhotoUrl}
          canCapture={canCaptureHousePhoto}
          isAdmin={isAdmin}
          onClose={() => setPhotoModalCustomer(null)}
          onSuccess={() => void queryClient.invalidateQueries({ queryKey: ['customers'] })}
        />
      )}
    </main>
  );
}
