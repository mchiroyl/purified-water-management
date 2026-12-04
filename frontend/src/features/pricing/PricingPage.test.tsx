import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, vi } from 'vitest';
import { PricingPage } from './PricingPage';

afterEach(() => vi.unstubAllGlobals());

describe('PricingPage', () => {
  it('muestra versiones y tramos configurados por el servidor', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      const value = url.includes('/pricing/lists') ? [{
        id: 'l1', code: 'GENERAL', name: 'Lista general', status: 'ACTIVE', currencyCode: 'GTQ',
        versions: [{ id: 'v1', versionNumber: 1, validFrom: '2026-08-10T00:00:00Z', status: 'ACTIVE',
          tiers: [{ id: 't1', presentationId: 'p1', presentationCode: 'FARDO-12', presentationName: 'Fardo x12', minimumBaseUnits: 1, maximumBaseUnits: 5, unitPrice: 12 }] }]
      }] : [];
      return Promise.resolve(new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><PricingPage view="list" canManage={false} canApprove={false} canRequestDiscount={false} /></MemoryRouter>
    </QueryClientProvider>);
    expect(screen.getByRole('heading', { name: /precios registrados/i })).toBeInTheDocument();
    expect(await screen.findByText('Lista general')).toBeInTheDocument();
    expect(screen.getByText(/Fardo x12.*1–5.*Q12.00/i)).toBeInTheDocument();
  });

  it('ofrece una vista separada para consultar precios registrados', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify([]), { status: 200 }))));
    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PricingPage view="list" canManage={false} canApprove={false} canRequestDiscount={false} />
    </QueryClientProvider></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Precios registrados' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Registrar nuevos precios' })).toBeInTheDocument();
    expect(screen.getByText('Listas y versiones registradas')).toBeInTheDocument();
  });

  it('mantiene los formularios separados de los precios registrados', () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify([]), { status: 200 }))));
    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PricingPage canManage canApprove canRequestDiscount />
    </QueryClientProvider></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Registrar precios' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Nueva lista' })).toBeInTheDocument();
    expect(screen.queryByText('Resumen de listas')).not.toBeInTheDocument();
    expect(screen.queryByText('Precios especiales registrados')).not.toBeInTheDocument();
    expect(screen.queryByText('Solicitudes de descuento registradas')).not.toBeInTheDocument();
  });

  it('muestra ventana flotante Datos grabados, limpia los campos y permite cerrar con OK', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.includes('/pricing/lists') && !url.includes('/versions')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 'l1', code: 'LST-0001', name: 'General', status: 'ACTIVE', currencyCode: 'GTQ', versions: []
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/products')) {
        return Promise.resolve(new Response(JSON.stringify([{
          id: 'p1', name: 'Garrafon', presentations: [{ id: 'pres1', code: 'G-18', name: 'Garrafón 18.9 L', active: true }]
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/versions') && init?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({
          id: 'l1', code: 'LST-0001', name: 'General', status: 'ACTIVE', currencyCode: 'GTQ',
          versions: [{ id: 'v1', versionNumber: 1, validFrom: '2026-09-24T00:00:00Z', status: 'DRAFT', tiers: [] }]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PricingPage canManage canApprove canRequestDiscount />
    </QueryClientProvider></MemoryRouter>);

    const saveButton = await screen.findByRole('button', { name: 'Guardar versión' });
    fireEvent.submit(saveButton.closest('form')!);

    expect(await screen.findByText('Datos grabados')).toBeInTheDocument();
    expect(screen.getAllByText(/Versión 1 registrada exitosamente/i).length).toBeGreaterThanOrEqual(1);

    const okButton = screen.getByRole('button', { name: 'OK' });
    fireEvent.click(okButton);

    expect(screen.queryByText('Datos grabados')).not.toBeInTheDocument();

    const desdeInput = screen.getByPlaceholderText('1') as HTMLInputElement;
    expect(desdeInput.value).toBe('');
  });

  it('permite buscar cliente por nombre o código con lupa y seleccionar coincidencia en precio especial', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/customers')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'c1', code: 'CLI-001', name: 'Abarrotes La Bendición' },
          { id: 'c2', code: 'CLI-002', name: 'Comedor Doña Mary' }
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/products')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'p1', name: 'Garrafón', presentations: [{ id: 'pres1', code: 'G-18', name: 'Garrafón 18.9 L', active: true }] }
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PricingPage canManage canApprove canRequestDiscount />
    </QueryClientProvider></MemoryRouter>);

    expect(await screen.findByText('Registrar precio especial por cliente')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('Buscar por nombre o código...');
    expect(searchInput).toBeInTheDocument();

    // Escribir para ver coincidencias
    fireEvent.change(searchInput, { target: { value: 'Mary' } });

    // Debe mostrar la coincidencia de Doña Mary como opción en el dropdown y filtrar La Bendición
    const dropdown = await screen.findByRole('listbox');
    expect(dropdown).toBeInTheDocument();

    const maryOption = within(dropdown).getByRole('option', { name: /Comedor Doña Mary/i });
    expect(maryOption).toBeInTheDocument();
    expect(within(dropdown).queryByRole('option', { name: /Abarrotes La Bendición/i })).not.toBeInTheDocument();

    // Seleccionar la coincidencia
    fireEvent.click(maryOption);

    // El input debe reflejar el cliente seleccionado
    expect((searchInput as HTMLInputElement).value).toBe('CLI-002 · Comedor Doña Mary');
  });

  it('muestra etiqueta Creado en ruta y nota explicativa cuando el cliente proviene de ruta', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/customers')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'c-route-1', code: 'O-100', name: 'Tienda Ruta El Carmen', customerType: 'OCCASIONAL', routeName: 'Ruta Sur' }
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PricingPage canManage canApprove canRequestDiscount />
    </QueryClientProvider></MemoryRouter>);

    const searchInput = await screen.findByPlaceholderText('Buscar por nombre o código...');
    fireEvent.focus(searchInput);

    const dropdown = await screen.findByRole('listbox');
    expect(dropdown).toBeInTheDocument();
    expect(within(dropdown).getByText('Creado en ruta')).toBeInTheDocument();
    expect(within(dropdown).getAllByText(/🚚 Ruta Sur/i).length).toBeGreaterThanOrEqual(1);

    const option = within(dropdown).getByRole('option', { name: /Tienda Ruta El Carmen/i });
    fireEvent.click(option);

    expect(await screen.findByText(/Cliente registrado en ruta:/i)).toBeInTheDocument();
    expect(screen.getByText(/Cliente Permanente Activo/i)).toBeInTheDocument();
  });

  it('ordena y agrupa los precios especiales por ruta y permite buscar por cliente', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/pricing/special-prices')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'sp-1', customerId: 'c1', customerName: 'Tienda Angela', presentationName: 'ISOMAX 25 UNIDAD', unitPrice: 28, validFrom: '2026-10-21T09:13:00Z', status: 'ACTIVE', routeId: 'r-norte', routeName: 'Ruta Norte' },
          { id: 'sp-2', customerId: 'c2', customerName: 'Calin central', presentationName: 'FARDO 22 UNIDAD', unitPrice: 3, validFrom: '2026-10-20T11:06:00Z', status: 'ACTIVE', routeId: 'r-sur', routeName: 'Ruta Sur' },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/customers')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'c1', code: 'CLI-001', name: 'Tienda Angela', routeId: 'r-norte', routeName: 'Ruta Norte' },
          { id: 'c2', code: 'CLI-002', name: 'Calin central', routeId: 'r-sur', routeName: 'Ruta Sur' },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <PricingPage view="list" canManage canApprove canRequestDiscount={false} />
        </QueryClientProvider>
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: /precios especiales registrados/i })).toBeInTheDocument();
    expect(await screen.findByText(/Ruta Ruta Norte/i)).toBeInTheDocument();
    expect(screen.getByText(/Ruta Ruta Sur/i)).toBeInTheDocument();
    expect(screen.getByText('Tienda Angela')).toBeInTheDocument();
    expect(screen.getByText('Calin central')).toBeInTheDocument();

    // Probar el buscador en tiempo real
    const searchInput = screen.getByPlaceholderText(/buscar cliente por nombre o presentación/i);
    fireEvent.change(searchInput, { target: { value: 'Angela' } });

    expect(screen.getByText('Tienda Angela')).toBeInTheDocument();
    expect(screen.queryByText('Calin central')).not.toBeInTheDocument();
  });

  it('muestra las opciones separadas con sus rutas cuando un cliente está en múltiples rutas', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/pricing/special-prices')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'sp-1', customerId: 'c1', customerName: 'Tienda Angela', presentationName: 'FARDO 22 UNIDAD', unitPrice: 3.5, validFrom: '2026-10-21T09:12:00Z', status: 'ACTIVE', routeId: 'r1', routeName: 'Ruta Norte' },
          { id: 'sp-2', customerId: 'c2', customerName: 'Tienda Angela', presentationName: 'FARDO 22 UNIDAD', unitPrice: 3.5, validFrom: '2026-10-21T09:12:00Z', status: 'ACTIVE', routeId: 'r2', routeName: 'Ruta Centro' },
          { id: 'sp-3', customerId: 'c3', customerName: 'Tienda Angela', presentationName: 'FARDO 22 UNIDAD', unitPrice: 3.5, validFrom: '2026-10-21T09:12:00Z', status: 'ACTIVE', routeId: 'r3', routeName: 'Ruta Sur' },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/customers')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'c1', code: 'CLI-001', name: 'Tienda Angela', routeId: 'r1', routeName: 'Ruta Norte' },
          { id: 'c2', code: 'CLI-002', name: 'Tienda Angela', routeId: 'r2', routeName: 'Ruta Centro' },
          { id: 'c3', code: 'CLI-003', name: 'Tienda Angela', routeId: 'r3', routeName: 'Ruta Sur' },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <PricingPage view="list" canManage canApprove canRequestDiscount={false} />
        </QueryClientProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText(/Ruta Ruta Norte/i)).toBeInTheDocument();
    const searchInput = screen.getByPlaceholderText(/buscar cliente por nombre o presentación/i);
    fireEvent.change(searchInput, { target: { value: 'Tienda Angela' } });

    // Notificación clara de cliente en 3 rutas
    expect(await screen.findByText(/Coincidencia en 3 rutas:/i)).toBeInTheDocument();

    // Las 3 rutas deben estar presentes de forma separada
    expect(screen.getByText(/Ruta Ruta Centro/i)).toBeInTheDocument();
    expect(screen.getByText(/Ruta Ruta Norte/i)).toBeInTheDocument();
    expect(screen.getByText(/Ruta Ruta Sur/i)).toBeInTheDocument();

    // Y cada opción dentro de su respectivo contenedor
    const routeBadges = screen.getAllByText(/🚚 Ruta/i);
    expect(routeBadges.length).toBeGreaterThanOrEqual(3);
  });

  it('muestra estado real Vencido, filtra historial inactivo y permite editar o reactivar precios especiales', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.endsWith('/pricing/special-prices') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(new Response(JSON.stringify([
          {
            id: 'sp-expired',
            customerId: 'c1',
            customerCode: 'CLI-001',
            customerName: 'Abarrotes Vencido',
            presentationId: 'pres1',
            presentationName: 'FARDO 22 UNIDAD',
            unitPrice: 3.5,
            validFrom: '2026-10-01T10:00:00Z',
            validTo: '2026-11-30T23:59:00Z',
            status: 'ACTIVE',
            routeId: 'r1',
            routeName: 'Ruta Norte',
          },
          {
            id: 'sp-hist',
            customerId: 'c2',
            customerCode: 'CLI-002',
            customerName: 'Historial Inactivo',
            presentationId: 'pres1',
            presentationName: 'FARDO 22 UNIDAD',
            unitPrice: 4.98,
            validFrom: '2026-10-01T10:00:00Z',
            validTo: '2026-10-01T10:05:00Z',
            status: 'INACTIVE',
            routeId: 'r1',
            routeName: 'Ruta Norte',
          },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.endsWith('/pricing/special-prices/sp-expired') && init?.method === 'PUT') {
        return Promise.resolve(new Response(JSON.stringify({
          id: 'sp-expired',
          customerId: 'c1',
          customerName: 'Abarrotes Vencido',
          presentationName: 'FARDO 22 UNIDAD',
          unitPrice: 3.25,
          validFrom: '2026-10-01T10:00:00Z',
          validTo: null,
          status: 'ACTIVE',
          routeId: 'r1',
          routeName: 'Ruta Norte',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <PricingPage view="list" canManage canApprove canRequestDiscount={false} />
        </QueryClientProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Abarrotes Vencido')).toBeInTheDocument();
    expect(screen.getByText('Vencido')).toBeInTheDocument();
    // Por defecto oculta registros INACTIVE históricos
    expect(screen.queryByText('Historial Inactivo')).not.toBeInTheDocument();

    // Abrir historial completo
    fireEvent.click(screen.getByRole('button', { name: /Todos \(incl\. historial\)/i }));
    expect(await screen.findByText('Historial Inactivo')).toBeInTheDocument();
    expect(screen.getByText('Inactivo')).toBeInTheDocument();

    // Volver a vigentes y editar sp-expired quitando vencimiento
    fireEvent.click(screen.getByRole('button', { name: /Solo vigentes/i }));
    fireEvent.click(screen.getByRole('button', { name: /Editar/i }));

    expect(await screen.findByRole('heading', { name: /Editar precio especial/i })).toBeInTheDocument();
    const priceInput = screen.getByLabelText(/Precio unitario/i);
    fireEvent.change(priceInput, { target: { value: '3.25' } });
    fireEvent.click(screen.getByRole('button', { name: /Dejar sin límite/i }));
    fireEvent.click(screen.getByRole('button', { name: /Guardar cambios/i }));

    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find(([input, init]) =>
        input.toString().endsWith('/pricing/special-prices/sp-expired') && init?.method === 'PUT'
      );
      expect(putCall).toBeDefined();
      expect(JSON.parse((putCall?.[1] as RequestInit).body as string)).toEqual({
        unitPrice: 3.25,
        validTo: null,
        status: 'ACTIVE',
      });
    });
  });

  it('permite dejar vacío Hasta (opcional) y aceptar fechas de meses futuros en precios especiales', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes('/customers')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'c1', code: 'CLI-001', name: 'Tienda La Bendición' }
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/products')) {
        return Promise.resolve(new Response(JSON.stringify([
          { id: 'p1', name: 'Garrafón', presentations: [{ id: 'pres1', code: 'F-22', name: 'FARDO 22 UNIDAD', active: true }] }
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }));

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <PricingPage canManage canApprove canRequestDiscount />
        </QueryClientProvider>
      </MemoryRouter>
    );

    const hastaInput = await screen.findByLabelText(/Hasta \(opcional\)/i) as HTMLInputElement;
    expect(hastaInput.max).toBe('');
    fireEvent.change(hastaInput, { target: { value: '2027-06-30T23:59' } });
    expect(hastaInput.value).toBe('2027-06-30T23:59');
  });
});

