import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Package, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '../../app/PageHeader';
import { apiRequest } from '../../services/apiClient';

type Presentation = {
  id: string;
  code: string;
  name: string;
  presentationType?: string;
  contentQuantity?: number;
  contentUnit?: string;
  unitCode: string;
  conversionFactor: number;
  active: boolean;
};

type Product = {
  id: string;
  code: string;
  name: string;
  description: string;
  baseUnitCode: string;
  active: boolean;
  controlsInventory: boolean;
  presentations: Presentation[];
};

function normalizeText(value?: string): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
}

export function ProductCatalogPage({ view = 'create' }: { view?: 'create' | 'list' }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const products = useQuery({ queryKey: ['products'], queryFn: () => apiRequest<Product[]>('/products') });
  const presentations = useQuery({
    queryKey: ['presentation-catalog'],
    queryFn: () => apiRequest<Presentation[]>('/presentation-catalog'),
    staleTime: 60_000,
  });

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [baseUnitCode, setBaseUnitCode] = useState('');
  const [controlsInventory, setControlsInventory] = useState(true);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [selectionAttempted, setSelectionAttempted] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [feedback, setFeedback] = useState('');
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEditing(null);
    setFeedback('');
    setIsPickerOpen(false);
    setSelectionAttempted(false);
  }, [view]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setIsPickerOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const activePresentations = useMemo(() => {
    return (presentations.data ?? [])
      .filter(item => item.active !== false)
      .slice()
      .sort((a, b) => (a.name || a.code).localeCompare(b.name || b.code, 'es', { sensitivity: 'base' }));
  }, [presentations.data]);

  const presentationLabel = (item: Presentation) => {
    const detailed = `${item.presentationType ?? ''} ${item.contentQuantity ?? ''} ${item.contentUnit ?? ''}`.trim();
    return detailed || item.name || item.code;
  };

  const presentationDisplay = (item: Presentation) => `${presentationLabel(item)} · ${item.code}`;

  const selectedPresentation = useMemo(
    () => (selectedId ? activePresentations.find(item => item.id === selectedId) ?? null : null),
    [selectedId, activePresentations]
  );

  const filteredPresentations = useMemo(() => {
    const term = normalizeText(query);
    if (!term) return activePresentations;
    if (selectedPresentation && normalizeText(presentationDisplay(selectedPresentation)) === term) {
      return activePresentations;
    }
    return activePresentations.filter(item => {
      const searchable = normalizeText(
        `${item.code} ${item.name} ${item.presentationType ?? ''} ${item.contentQuantity ?? ''} ${item.contentUnit ?? ''} ${item.unitCode}`
      );
      return searchable.includes(term);
    });
  }, [activePresentations, query, selectedPresentation]);

  const reset = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setBaseUnitCode('');
    setControlsInventory(true);
    setSelectedId(null);
    setQuery('');
    setIsPickerOpen(false);
    setSelectionAttempted(false);
  };

  const selectPresentation = (item: Presentation) => {
    setSelectedId(item.id);
    setBaseUnitCode(item.unitCode);
    setQuery(presentationDisplay(item));
    setIsPickerOpen(false);
    setSelectionAttempted(false);
  };

  const clearPresentation = () => {
    setSelectedId(null);
    setBaseUnitCode('');
    setQuery('');
    setIsPickerOpen(true);
  };

  const save = useMutation({
    mutationFn: () => {
      if (editing) {
        return apiRequest<Product>(`/products/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name, description, baseUnitCode, controlsInventory }),
        });
      }
      const effectiveBaseUnit = baseUnitCode || selectedPresentation?.unitCode || '';
      return apiRequest<Product>('/products', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          baseUnitCode: effectiveBaseUnit,
          controlsInventory,
          presentationIds: selectedId ? [selectedId] : [],
        }),
      });
    },
    onSuccess: async (saved) => {
      const wasEditing = Boolean(editing);
      reset();
      setFeedback(
        wasEditing
          ? `Producto "${saved.name}" (${saved.code}) actualizado exitosamente.`
          : `Producto "${saved.name}" (${saved.code}) registrado exitosamente.`
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['products'] }),
        queryClient.invalidateQueries({ queryKey: ['pricing'] }),
      ]);
    },
  });

  const status = useMutation({
    mutationFn: (product: Product) => apiRequest<Product>(`/products/${product.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ active: !product.active }),
    }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products'] }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiRequest<void>(`/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products'] }),
  });

  const edit = (product: Product) => {
    setFeedback('');
    setEditing(product);
    setName(product.name);
    setDescription(product.description);
    setBaseUnitCode(product.baseUnitCode);
    setControlsInventory(product.controlsInventory);
    setSelectedId(product.presentations[0]?.id ?? null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (editing) {
      save.mutate();
      return;
    }
    if (!selectedId) {
      setSelectionAttempted(true);
      setIsPickerOpen(true);
      return;
    }
    save.mutate();
  };

  const effectiveBaseUnit = baseUnitCode || selectedPresentation?.unitCode || '';
  const hasDraftInput = Boolean(name || description || selectedId || query);

  return (
    <main className={`product-page ${view}`}>
      <PageHeader
        eyebrow="Catálogo"
        title="Productos"
        description="Registre el producto y seleccione las presentaciones ya creadas en su catálogo."
        actions={
          <button
            type="button"
            className="secondary"
            onClick={() => navigate(view === 'create' ? '/products/list' : '/products')}
          >
            {view === 'create' ? 'Ver productos registrados' : 'Nuevo producto'}
          </button>
        }
      />

      {view === 'create' && (
        <form className="panel catalog-form product-form" onSubmit={submit}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
            <h2 style={{ margin: 0 }}>Nuevo producto</h2>
            <span
              style={{
                fontSize: '0.78rem',
                fontWeight: 600,
                color: '#0369a1',
                background: '#f0f9ff',
                border: '1px solid #bae6fd',
                borderRadius: '999px',
                padding: '0.25rem 0.7rem',
              }}
            >
              Código automático al guardar
            </span>
          </div>

          {feedback && (
            <div className="alert success" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                <CheckCircle2 size={17} />
                {feedback}
              </span>
              <button type="button" className="secondary" onClick={() => navigate('/products/list')}>
                Ver productos registrados
              </button>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '1rem',
              alignItems: 'start',
            }}
          >
            <label>
              Nombre del producto
              <input
                required
                value={name}
                placeholder="Ej.: Agua pura"
                onChange={event => {
                  setName(event.target.value);
                  if (feedback) setFeedback('');
                }}
              />
            </label>

            <div className="searchable-customer-field" ref={pickerRef}>
              <label htmlFor="product-presentation-input">Presentación del producto</label>
              <div className="searchable-customer-input-wrap">
                <span className="search-icon" aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <Search size={15} />
                </span>
                <input
                  id="product-presentation-input"
                  type="text"
                  role="combobox"
                  aria-expanded={isPickerOpen}
                  aria-controls="presentation-suggestions"
                  aria-autocomplete="list"
                  autoComplete="off"
                  value={query}
                  placeholder="Buscar o seleccionar presentación..."
                  onFocus={() => setIsPickerOpen(true)}
                  onClick={() => setIsPickerOpen(true)}
                  onChange={event => {
                    const val = event.target.value;
                    setQuery(val);
                    setIsPickerOpen(true);
                    if (feedback) setFeedback('');
                    if (!val) {
                      setSelectedId(null);
                      setBaseUnitCode('');
                    } else if (selectedPresentation && presentationDisplay(selectedPresentation) !== val) {
                      setSelectedId(null);
                      setBaseUnitCode('');
                    }
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      setIsPickerOpen(false);
                    }
                  }}
                />
                {(query || selectedId) && (
                  <button
                    type="button"
                    className="clear-btn"
                    title="Limpiar presentación"
                    aria-label="Limpiar presentación"
                    onClick={clearPresentation}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {isPickerOpen && (
                <div id="presentation-suggestions" className="customer-matches-dropdown" role="listbox">
                  <div className="customer-matches-header">
                    <span>Presentaciones disponibles</span>
                    <span>{filteredPresentations.length}</span>
                  </div>
                  {presentations.isLoading && <p className="muted" style={{ padding: '0.5rem' }}>Cargando presentaciones…</p>}
                  {presentations.error && <div className="alert error" style={{ margin: '0.35rem' }}>{presentations.error.message}</div>}
                  {!presentations.isLoading && !presentations.error && activePresentations.length === 0 && (
                    <div style={{ padding: '0.65rem', display: 'grid', gap: '0.5rem' }}>
                      <span className="muted">Aún no hay presentaciones creadas. Cree una en Presentaciones primero.</span>
                      <button type="button" className="secondary" onClick={() => navigate('/presentations')}>
                        Ir a Presentaciones
                      </button>
                    </div>
                  )}
                  {!presentations.isLoading && !presentations.error && activePresentations.length > 0 && filteredPresentations.length === 0 && (
                    <p className="muted" style={{ padding: '0.5rem', margin: 0 }}>No hay coincidencias para &quot;{query}&quot;.</p>
                  )}
                  {filteredPresentations.map(item => {
                    const isSelected = selectedId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`customer-match-item ${isSelected ? 'selected' : ''}`}
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => selectPresentation(item)}
                      >
                        <span style={{ display: 'grid', gap: '0.1rem' }}>
                          <span style={{ fontWeight: 700 }}>{presentationLabel(item)}</span>
                          <small style={{ color: 'var(--muted)' }}>
                            {item.code} · Inventario: {item.unitCode} · Factor: {item.conversionFactor}
                          </small>
                        </span>
                        {isSelected && <Check size={16} strokeWidth={2.5} style={{ color: 'var(--primary-dark)', flexShrink: 0 }} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div
            style={{
              marginTop: '1rem',
              padding: '0.75rem 1rem',
              borderRadius: '10px',
              background: '#f8fafc',
              border: '1px solid var(--line)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              <Package size={17} style={{ color: '#0369a1' }} />
              <span style={{ fontSize: '0.88rem', color: 'var(--muted)' }}>Unidad de inventario:</span>
              {effectiveBaseUnit ? (
                <span
                  style={{
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    color: '#0369a1',
                    background: '#e0f2fe',
                    padding: '0.18rem 0.6rem',
                    borderRadius: '6px',
                  }}
                >
                  {effectiveBaseUnit}
                </span>
              ) : (
                <span style={{ fontSize: '0.85rem', color: 'var(--muted)', fontWeight: 500 }}>
                  Se asigna al seleccionar presentación
                </span>
              )}
              {selectedPresentation && (
                <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                  · Factor: <strong>{selectedPresentation.conversionFactor}</strong>
                </span>
              )}
            </div>

            <label className="checkbox" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
              <input
                type="checkbox"
                checked={controlsInventory}
                onChange={event => setControlsInventory(event.target.checked)}
              />
              <span>Controla inventario</span>
            </label>
          </div>

          <label className="wide" style={{ marginTop: '1rem', display: 'block' }}>
            Descripción (opcional)
            <textarea
              rows={3}
              placeholder="Ej.: Agua purificada para consumo humano."
              value={description}
              onChange={event => setDescription(event.target.value)}
            />
          </label>

          {selectionAttempted && !selectedId && (
            <div className="alert error" style={{ marginTop: '0.85rem' }}>
              Seleccione una presentación de la lista antes de guardar.
            </div>
          )}

          <div className="form-actions" style={{ justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.1rem' }}>
            {hasDraftInput && (
              <button type="button" className="secondary" onClick={reset} disabled={save.isPending}>
                Limpiar
              </button>
            )}
            <button className="primary" disabled={save.isPending || !name.trim() || !selectedId}>
              {save.isPending ? 'Guardando…' : 'Guardar producto'}
            </button>
          </div>
          {save.error && <div className="alert error" style={{ marginTop: '0.75rem' }}>{save.error.message}</div>}
        </form>
      )}

      {view === 'list' && (
        <section className="catalog-list" aria-label="Productos registrados">
          {feedback && <div className="alert success" style={{ marginBottom: '1rem' }}>✅ {feedback}</div>}
          {products.isLoading && <p>Cargando productos…</p>}
          {products.error && <div className="alert error">{products.error.message}</div>}
          {products.data && products.data.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Producto</th>
                    <th>Inventario</th>
                    <th>Presentación</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {products.data.map(product => (
                    <tr key={product.id}>
                      <td>{product.code}</td>
                      <td>{product.name}</td>
                      <td>{product.baseUnitCode}</td>
                      <td>{product.presentations.map(item => item.presentationType ?? item.name).join(', ')}</td>
                      <td>
                        <span className={`status ${product.active ? 'active' : 'inactive'}`}>
                          {product.active ? 'Activo' : 'Inactivo'}
                        </span>
                      </td>
                      <td>
                        <div className="row-actions">
                          <button className="secondary" onClick={() => edit(product)}>Modificar</button>
                          <button className="secondary" onClick={() => status.mutate(product)}>
                            {product.active ? 'Desactivar' : 'Activar'}
                          </button>
                          <button
                            className="secondary danger-button"
                            onClick={() => { if (confirm(`¿Eliminar ${product.name}?`)) remove.mutate(product.id); }}
                          >
                            Eliminar
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {products.data?.length === 0 && <p className="muted">Aún no hay productos registrados.</p>}
        </section>
      )}

      {editing && (
        <div className="modal-backdrop" role="presentation">
          <form className="modal-panel" onSubmit={submit} aria-modal="true" role="dialog" aria-labelledby="modify-product-title">
            <h2 id="modify-product-title">Modificar producto</h2>
            <p className="muted">Código: {editing.code}</p>
            <div className="form-grid compact-grid">
              <label>
                Nombre del producto
                <input required value={name} onChange={event => setName(event.target.value)} />
              </label>
              <p className="field-hint">Unidad de inventario: <strong>{baseUnitCode}</strong></p>
              <label className="wide">
                Descripción (opcional)
                <textarea value={description} onChange={event => setDescription(event.target.value)} />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={controlsInventory}
                  onChange={event => setControlsInventory(event.target.checked)}
                />
                {' '}Controla inventario
              </label>
            </div>
            <div className="form-actions">
              <button type="button" className="secondary" onClick={reset}>Cancelar</button>
              <button className="primary" disabled={save.isPending}>
                {save.isPending ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
            {save.error && <div className="alert error">{save.error.message}</div>}
          </form>
        </div>
      )}
    </main>
  );
}
