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

  it('muestra presentaciones activas al abrir, filtra en memoria sin reconsultar y permite seleccionar múltiples para guardar', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.endsWith('/presentation-catalog')) {
        return Promise.resolve(new Response(JSON.stringify([
          {
            id: 'pres-1', code: 'PRE-0001', name: 'BOTELLA 600 ML',
            presentationType: 'BOTELLA', contentQuantity: 600, contentUnit: 'ML',
            unitCode: 'BOTELLA', conversionFactor: 1, active: true,
          },
          {
            id: 'pres-2', code: 'PRE-0002', name: 'GARRAFON 20 L',
            presentationType: 'GARRAFON', contentQuantity: 20, contentUnit: 'L',
            unitCode: 'GARRAFON', conversionFactor: 1, active: true,
          },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.endsWith('/products') && init?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({
          id: 'prod-new', code: 'PRD-0005', name: 'Agua Pura', description: '',
          baseUnitCode: 'BOTELLA', active: true, controlsInventory: true, presentations: [],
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

    // Ambas presentaciones deben mostrarse sin haber escrito nada en el buscador
    const botellaOption = await screen.findByRole('option', { name: /BOTELLA 600 ML/i });
    const garrafonOption = screen.getByRole('option', { name: /GARRAFON 20 L/i });
    expect(botellaOption).toBeInTheDocument();
    expect(garrafonOption).toBeInTheDocument();

    const initialCatalogCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('/presentation-catalog')).length;
    expect(initialCatalogCalls).toBe(1);

    // Filtrar en memoria por "garrafon" sin volver a consultar al backend
    const searchInput = screen.getByRole('combobox', { name: /Buscar y seleccionar presentación/i });
    fireEvent.change(searchInput, { target: { value: 'garrafon' } });
    expect(screen.queryByRole('option', { name: /BOTELLA 600 ML/i })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /GARRAFON 20 L/i })).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/presentation-catalog')).length).toBe(1);

    // Limpiar filtro y seleccionar ambas presentaciones
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('option', { name: /BOTELLA 600 ML/i }));
    fireEvent.click(screen.getByRole('option', { name: /GARRAFON 20 L/i }));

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
        baseUnitCode: 'BOTELLA',
        controlsInventory: true,
        presentationIds: ['pres-1', 'pres-2'],
      });
    });

    expect(await screen.findByText(/Producto "Agua Pura" \(PRD-0005\) registrado exitosamente\./i)).toBeInTheDocument();
  });
});
