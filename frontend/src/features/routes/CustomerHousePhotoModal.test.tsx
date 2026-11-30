import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { deleteDB } from 'idb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomerHousePhotoModal } from './CustomerHousePhotoModal';
import { getMobileDatabase } from '../../offline/SyncContext';
import { cacheSyncedHousePhoto } from './housePhotoHelper';

const dbNames: string[] = [];
afterEach(async () => {
  for (const name of dbNames.splice(0)) {
    await deleteDB(name);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CustomerHousePhotoModal', () => {
  it('muestra aviso si el registro de fotos está cerrado para el usuario', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CustomerHousePhotoModal
          onClose={vi.fn()}
          customerId="cust-1"
          customerName="Abarrotería San José"
          customerCode="C-100"
          currentPhotoUrl={null}
          canCapture={false}
          isAdmin={false}
        />
      </QueryClientProvider>
    );

    expect(screen.getByText(/el registro de fotos está cerrado/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /tomar foto con la cámara/i })).not.toBeInTheDocument();
  });

  it('permite al usuario con permiso seleccionar una foto y enviarla al servidor cuando está online', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.includes('/customers/cust-1/house-photo') && init?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({ id: 'cust-1', name: 'Abarrotería San José' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }));
      }
      return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    vi.stubGlobal('fetch', fetchMock);

    // Mock FileReader
    class MockFileReader {
      onload: ((e: any) => void) | null = null;
      readAsDataURL(_file: any) {
        setTimeout(() => {
          if (this.onload) {
            this.onload({ target: { result: 'data:image/jpeg;base64,mockphoto' } });
          }
        }, 10);
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    // Mock Image
    class MockImage {
      width = 800;
      height = 600;
      onload: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => {
          if (this.onload) this.onload();
        }, 10);
      }
    }
    vi.stubGlobal('Image', MockImage);

    // Mock Canvas toBlob / getContext
    const mockToBlob = vi.fn((callback: (blob: Blob | null) => void) => {
      callback(new Blob(['fake-webp-bytes'], { type: 'image/webp' }));
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as any);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(mockToBlob);

    const onClose = vi.fn();
    const onSuccess = vi.fn();

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CustomerHousePhotoModal
          onClose={onClose}
          customerId="cust-1"
          customerName="Abarrotería San José"
          customerCode="C-100"
          currentPhotoUrl={null}
          canCapture={true}
          isAdmin={false}
          onSuccess={onSuccess}
        />
      </QueryClientProvider>
    );

    expect(screen.getByText('Abarrotería San José')).toBeInTheDocument();
    expect(screen.getByText(/c-100/i)).toBeInTheDocument();

    const fileInput = screen.getByLabelText(/subir fotografía de fachada/i);
    const fakeFile = new File(['image-content'], 'house.jpg', { type: 'image/jpeg' });

    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /guardar fachada/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /guardar fachada/i }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([input, init]) =>
        input.toString().includes('/customers/cust-1/house-photo') && init?.method === 'POST'
      );
      expect(call).toBeDefined();
      expect(screen.getByText(/fotografía de fachada guardada exitosamente/i)).toBeInTheDocument();
    });
  });

  it('permite al administrador eliminar la fotografía existente con confirmación', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    window.confirm = vi.fn(() => true);

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.includes('/customers/cust-1/house-photo') && init?.method === 'DELETE') {
        return Promise.resolve(new Response(JSON.stringify({ id: 'cust-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }));
      }
      return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CustomerHousePhotoModal
          onClose={vi.fn()}
          customerId="cust-1"
          customerName="Abarrotería San José"
          customerCode="C-100"
          currentPhotoUrl="/api/customers/cust-1/house-photo"
          canCapture={true}
          isAdmin={true}
        />
      </QueryClientProvider>
    );

    const deleteBtn = screen.getByRole('button', { name: /eliminar fotografía/i });
    expect(deleteBtn).toBeInTheDocument();

    fireEvent.click(deleteBtn);

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([input, init]) =>
        input.toString().includes('/customers/cust-1/house-photo') && init?.method === 'DELETE'
      );
      expect(call).toBeDefined();
      expect(screen.getByText(/fotografía eliminada/i)).toBeInTheDocument();
    });
  });

  it('guarda la foto localmente en IndexedDB sin quedarse en Guardando cuando no hay señal', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    class MockFileReader {
      onload: ((e: any) => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.({ target: { result: 'data:image/jpeg;base64,offlinephoto' } }), 5);
      }
    }
    class MockImage {
      width = 800;
      height = 600;
      onload: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onload?.(), 5);
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);
    vi.stubGlobal('Image', MockImage);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as any);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
      cb(new Blob(['offline-webp'], { type: 'image/webp' }))
    );

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CustomerHousePhotoModal
          onClose={vi.fn()}
          customerId="cust-offline-1"
          customerName="Doña Marta"
          customerCode="O-100"
          currentPhotoUrl={null}
          canCapture={true}
          isAdmin={false}
        />
      </QueryClientProvider>
    );

    const fileInput = screen.getByLabelText(/subir fotografía de fachada/i);
    fireEvent.change(fileInput, { target: { files: [new File(['img'], 'house.jpg', { type: 'image/jpeg' })] } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /guardar fachada/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /guardar fachada/i }));

    await waitFor(() => {
      expect(screen.getByText(/fotografía guardada en tu teléfono/i)).toBeInTheDocument();
    });

    expect(fetchMock).not.toHaveBeenCalled();

    const db = await getMobileDatabase();
    const outbox = await db.getAll('outboxOperations');
    const photoOp = outbox.find((op) => op.entityType === ('CUSTOMER_HOUSE_PHOTO' as any) && op.aggregateLocalId === 'cust-offline-1');
    expect(photoOp).toBeDefined();
  });

  it('muestra la foto en caché de clientes existentes cuando no hay señal sin consultar la red', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const originalCreateObjectUrl = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:cached-offline-photo');

    try {
      await cacheSyncedHousePhoto('cust-existing-1', new Blob(['cached-img'], { type: 'image/webp' }), 'file-v1');

      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <CustomerHousePhotoModal
            onClose={vi.fn()}
            customerId="cust-existing-1"
            customerName="Tienda El Sol"
            customerCode="C-200"
            currentPhotoUrl="/api/customers/cust-existing-1/house-photo?v=file-v1"
            canCapture={false}
            isAdmin={false}
          />
        </QueryClientProvider>
      );

      const img = await screen.findByAltText(/fachada de tienda el sol/i);
      expect(img).toHaveAttribute('src', 'blob:cached-offline-photo');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
    }
  });
});
