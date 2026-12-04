import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, vi } from 'vitest';
import { ProductCatalogPage } from './ProductCatalogPage';

afterEach(() => vi.unstubAllGlobals());

describe('ProductCatalogPage', () => {
  it('muestra productos y sus conversiones obtenidas del servidor', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify([
      {
        id: 'product-1', code: 'AGUA-600', name: 'Agua pura 600 ml', description: '',
        baseUnitCode: 'BOTELLA', active: true, controlsInventory: true,
        presentations: [
          { id: 'presentation-1', code: 'FARDO-12', name: 'Fardo x12', unitCode: 'FARDO', conversionFactor: 12, active: true }
        ]
      }
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <ProductCatalogPage view="list" />
        </QueryClientProvider>
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: 'Productos' })).toBeInTheDocument();
    expect(await screen.findByText('Agua pura 600 ml')).toBeInTheDocument();
    expect(screen.getByText('Fardo x12')).toBeInTheDocument();
    expect(screen.getByText('BOTELLA')).toBeInTheDocument();
  });

  it('muestra presentaciones al enfocar, deja el valor elegido en el campo, cierra el menú y guarda el producto', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.endsWith('/presentation-catalog')) {
        return Promise.resolve(new Response(JSON.stringify([
          {
            id: 'pres-1', code: 'PRE-0001', name: 'FARDO 22 UNIDAD',
            presentationType: 'FARDO', contentQuantity: 22, contentUnit: 'UNIDAD',
            unitCode: 'FARDO', conversionFactor: 1, active: true,
          },
          {
            id: 'pres-2', code: 'PRE-0002', name: 'GARRAFON 18.9 L',
            presentationType: 'GARRAFON', contentQuantity: 18.9, contentUnit: 'L',
            unitCode: 'GARRAFON', conversionFactor: 1, active: true,
          },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.endsWith('/products') && init?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({
          id: 'prod-new', code: 'PRD-0005', name: 'Agua Pura', description: '',
          baseUnitCode: 'FARDO', active: true, controlsInventory: true, presentations: [],
        }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <ProductCatalogPage view="create" />
        </QueryClientProvider>
      </MemoryRouter>
    );

    const searchInput = await screen.findByRole('combobox', { name: /Presentación del producto/i }) as HTMLInputElement;
    // Al iniciar está cerrado para mantener limpio el formulario
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    // Al enfocar abre el dropdown mostrando todas las presentaciones activas
    fireEvent.focus(searchInput);
    expect(await screen.findByRole('option', { name: /FARDO 22 UNIDAD/i })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /GARRAFON 18\.9 L/i })).toBeInTheDocument();

    // Filtrar en memoria sin hacer otra petición HTTP
    fireEvent.change(searchInput, { target: { value: 'fardo' } });
    expect(screen.queryByRole('option', { name: /GARRAFON 18\.9 L/i })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/presentation-catalog')).length).toBe(1);

    // Seleccionar: el valor queda en el campo, se cierra el menú y se asigna la unidad de inventario
    fireEvent.click(screen.getByRole('option', { name: /FARDO 22 UNIDAD/i }));
    expect(searchInput.value).toBe('FARDO 22 UNIDAD · PRE-0001');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByText('FARDO')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Nombre del producto/i), { target: { value: 'Agua Pura' } });
    const saveBtn = screen.getByRole('button', { name: /Guardar producto/i });
    expect(saveBtn).not.toBeDisabled();
    fireEvent.click(saveBtn);

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/products') && init?.method === 'POST');
      expect(postCall).toBeDefined();
      expect(JSON.parse((postCall?.[1] as RequestInit).body as string)).toEqual({
        name: 'Agua Pura',
        description: '',
        baseUnitCode: 'FARDO',
        controlsInventory: true,
        presentationIds: ['pres-1'],
      });
    });

    expect(await screen.findByText(/Producto "Agua Pura" \(PRD-0005\) registrado exitosamente\./i)).toBeInTheDocument();
  });
});
