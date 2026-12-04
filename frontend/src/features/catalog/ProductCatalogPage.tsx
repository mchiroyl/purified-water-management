import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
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
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionTouched, setSelectionTouched] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    setEditing(null);
    setFeedback('');
    setSelectionTouched(false);
  }, [view]);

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

  const filteredPresentations = useMemo(() => {
    const term = normalizeText(query);
    if (!term) return activePresentations;
    return activePresentations.filter(item => {
      const searchable = normalizeText(
        `${item.code} ${item.name} ${item.presentationType ?? ''} ${item.contentQuantity ?? ''} ${item.contentUnit ?? ''} ${item.unitCode}`
      );
      return searchable.includes(term);
    });
  }, [activePresentations, query]);

  const selectedPresentations = useMemo(
    () => selectedIds
      .map(id => activePresentations.find(item => item.id === id))
      .filter((item): item is Presentation => Boolean(item)),
    [selectedIds, activePresentations]
  );

  const reset = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setBaseUnitCode('');
    setControlsInventory(true);
    setSelectedIds([]);
    setSelectionTouched(false);
    setQuery('');
  };

  const togglePresentation = (item: Presentation) => {
    setSelectionTouched(true);
    setSelectedIds(current => {
      const exists = current.includes(item.id);
      const next = exists ? current.filter(id => id !== item.id) : [...current, item.id];
      const firstSelected = activePresentations.find(pres => pres.id === next[0]);
      setBaseUnitCode(firstSelected?.unitCode ?? '');
      return next;
    });
  };

  const save = useMutation({
    mutationFn: () => {
      if (editing) {
        return apiRequest<Product>(`/products/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name, description, baseUnitCode, controlsInventory }),
        });
      }
      const effectiveBaseUnit = baseUnitCode || selectedPresentations[0]?.unitCode || '';
      return apiRequest<Product>('/products', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          baseUnitCode: effectiveBaseUnit,
          controlsInventory,
          presentationIds: selectedIds,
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
    setSelectedIds(product.presentations.map(item => item.id));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (editing) {
      save.mutate();
      return;
    }
    setSelectionTouched(true);
    if (selectedIds.length === 0) return;
    save.mutate();
  };

  const effectiveBaseUnit = baseUnitCode || selectedPresentations[0]?.unitCode || '';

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
          <h2>Nuevo producto</h2>
          {feedback && (
            <div className="alert success" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
              <span>✅ {feedback}</span>
              <button type="button" className="secondary" onClick={() => navigate('/products/list')}>
                Ver productos registrados
              </button>
            </div>
          )}

          <div className="form-grid compact-grid">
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
            <p className="field-hint">Código: se asigna automáticamente al guardar.</p>
            <p className="field-hint">
              Unidad de inventario: <strong>{effectiveBaseUnit || 'se asigna al seleccionar'}</strong>.
            </p>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={controlsInventory}
                onChange={event => setControlsInventory(event.target.checked)}
              />
              {' '}Controla inventario
            </label>
            <label className="wide">
              Descripción (opcional)
              <textarea
                placeholder="Ej.: Agua purificada para consumo humano."
                value={description}
                onChange={event => setDescription(event.target.value)}
              />
            </label>
          </div>

          <h3>Presentación del producto</h3>

          {selectedPresentations.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', marginBottom: '0.75rem' }}>
              {selectedPresentations.map(item => (
                <span
                  key={item.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    padding: '0.3rem 0.65rem',
                    borderRadius: '999px',
                    background: '#e0f2fe',
                    color: '#0369a1',
                    border: '1px solid #bae6fd',
                    fontSize: '0.84rem',
                    fontWeight: 600,
                  }}
                >
                  <span>✓ {presentationLabel(item)} ({item.code})</span>
                  <button
                    type="button"
                    aria-label={`Quitar ${presentationLabel(item)}`}
                    onClick={() => togglePresentation(item)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: '#0369a1',
                      cursor: 'pointer',
                      fontWeight: 700,
                      padding: 0,
                      lineHeight: 1,
                    }}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}

          <label>
            Buscar y seleccionar presentación
            <input
              role="combobox"
              aria-expanded={filteredPresentations.length > 0}
              aria-controls="presentation-suggestions"
              value={query}
              placeholder="Ej.: botella, garrafón o fardo..."
              onChange={event => setQuery(event.target.value)}
            />
          </label>

          <div id="presentation-suggestions" className="presentation-suggestions" role="listbox">
            {presentations.isLoading && <p className="muted">Cargando presentaciones…</p>}
            {presentations.error && (
              <div className="alert error">
                {presentations.error.message}
              </div>
            )}
            {!presentations.isLoading && !presentations.error && activePresentations.length === 0 && (
              <div className="alert warning" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <span>Aún no hay presentaciones creadas. Cree una en Presentaciones primero.</span>
                <button type="button" className="secondary" onClick={() => navigate('/presentations')}>
                  Ir a Presentaciones
                </button>
              </div>
            )}
            {!presentations.isLoading && !presentations.error && activePresentations.length > 0 && filteredPresentations.length === 0 && (
              <p className="muted">No hay coincidencias para &quot;{query}&quot;.</p>
            )}
            {filteredPresentations.map(item => {
              const isSelected = selectedIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  className="presentation-suggestion"
                  role="option"
                  aria-selected={isSelected}
                  style={isSelected ? { background: '#e0f2fe', borderColor: '#0284c7' } : undefined}
                  onClick={() => togglePresentation(item)}
                >
                  <span>
                    {isSelected ? '✓ ' : ''}{presentationLabel(item)}
                  </span>
                  <small>{item.code} · Inventario: {item.unitCode} · Factor: {item.conversionFactor}</small>
                </button>
              );
            })}
          </div>

          {selectedIds.length === 0 && (
            <p className={selectionTouched ? 'field-error' : 'field-hint'} style={{ marginTop: '0.5rem' }}>
              Seleccione al menos una presentación de la lista.
            </p>
          )}

          <div className="form-actions">
            <button className="primary" disabled={save.isPending || selectedIds.length === 0}>
              {save.isPending ? 'Guardando…' : 'Guardar producto'}
            </button>
          </div>
          {save.error && <div className="alert error">{save.error.message}</div>}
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
