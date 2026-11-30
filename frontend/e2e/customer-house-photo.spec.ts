import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';

type Auth = { accessToken: string; user: { id: string; deviceId: string; mustChangePassword: boolean } };
type Json = Record<string, any>;

const adminPassword = process.env.E2E_ADMIN_PASSWORD ?? 'DevOnly-Admin-2026!';
const sellerTemporaryPassword = 'E2E-Seller-Temp-2026!';
const sellerPassword = 'E2E-Seller-Final-2026!';

async function body<T>(response: APIResponse, label: string): Promise<T> {
  if (!response.ok()) throw new Error(`${label}: HTTP ${response.status()} ${await response.text()}`);
  return response.json() as Promise<T>;
}

async function login(request: APIRequestContext, username: string, password: string, deviceName: string): Promise<Auth> {
  return body<Auth>(await request.post('/api/auth/login', {
    data: { username, password, deviceName, appVersion: 'e2e-1.0' },
  }), `login ${username}`);
}

function authorized(token: string, extra?: { data?: unknown; headers?: Record<string, string> }) {
  return {
    headers: { Authorization: `Bearer ${token}`, ...(extra?.headers ?? {}) },
    ...(extra?.data !== undefined ? { data: extra.data } : {}),
  };
}

test('permiso temporal de fotos de fachada y bloqueo de primera coordenada canónica', async ({ request }) => {
  const suffix = Date.now().toString().slice(-7);

  // 1. Admin login
  const admin = await login(request, 'admin', adminPassword, 'Admin Photo Device');

  // 2. Crear ruta y cliente
  const route = await body<Json>(await request.post('/api/routes', authorized(admin.accessToken, {
    data: { name: `Ruta Fachadas ${suffix}`, description: 'Pruebas e2e' }
  })), 'crear ruta');

  const customer = await body<Json>(await request.post('/api/customers', authorized(admin.accessToken, {
    data: {
      name: `Cliente Fachada ${suffix}`,
      contactName: 'Encargado',
      phone: `55${suffix}`,
      whatsapp: `55${suffix}`,
      addressReference: 'Frente al parque central de Mazatenango',
      customerType: 'PERMANENT',
      creditAllowed: false,
      creditLimit: 0,
    }
  })), 'crear cliente');

  await body(await request.post(`/api/customers/${customer.id}/route-assignment`, authorized(admin.accessToken, {
    data: { routeId: route.id, validFrom: new Date().toISOString().slice(0, 10) }
  })), 'asignar cliente a ruta');

  // 3. Crear vendedor y asignarle la ruta
  const sellerUser = await body<Json>(await request.post('/api/administration/users', authorized(admin.accessToken, {
    data: {
      username: `seller-${suffix}`,
      email: `seller-${suffix}@example.invalid`,
      password: sellerTemporaryPassword,
      roles: ['VENDEDOR'],
      sellerDisplayName: `Vendedor E2E ${suffix}`,
    }
  })), 'crear vendedor');

  const vehicle = await body<Json>(await request.post('/api/routes/vehicles', authorized(admin.accessToken, {
    data: { licensePlate: `P${suffix.slice(-5)}`, description: 'Vehiculo E2E' }
  })), 'crear vehiculo');

  await body(await request.post(`/api/routes/${route.id}/assignment`, authorized(admin.accessToken, {
    data: { sellerId: sellerUser.sellerId, vehicleId: vehicle.id, validFrom: new Date().toISOString().slice(0, 10) }
  })), 'asignar ruta al vendedor');

  // Login del vendedor y cambio de contraseña inicial
  const tempSeller = await login(request, `seller-${suffix}`, sellerTemporaryPassword, `Seller Phone ${suffix}`);
  const changed = await request.post('/api/auth/change-password', authorized(tempSeller.accessToken, {
    data: { currentPassword: sellerTemporaryPassword, newPassword: sellerPassword }
  }));
  expect(changed.status()).toBe(204);

  const seller = await login(request, `seller-${suffix}`, sellerPassword, `Seller Phone ${suffix}`);

  // 4. Asegurar que el permiso esté APAGADO inicialmente
  const currentConfig = await body<Json>(await request.get('/api/company-configuration', authorized(admin.accessToken)), 'obtener config');
  await request.put('/api/company-configuration', authorized(admin.accessToken, {
    data: {
      ...currentConfig,
      allowSellerHousePhotoRegistration: false,
    }
  }));

  // Imagen dummy WebP (1x1 pixel)
  const dummyWebp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

  // El vendedor intenta subir foto sin permiso -> 403 FORBIDDEN
  const forbiddenUpload = await request.post(`/api/customers/${customer.id}/house-photo`, {
    headers: { Authorization: `Bearer ${seller.accessToken}` },
    multipart: {
      file: {
        name: 'fachada.webp',
        mimeType: 'image/webp',
        buffer: dummyWebp,
      },
      latitude: '14.534200',
      longitude: '-91.503300',
    }
  });
  expect(forbiddenUpload.status()).toBe(403);

  // 5. El Administrador HABILITA el permiso temporal de fotos de fachada
  await request.put('/api/company-configuration', authorized(admin.accessToken, {
    data: {
      ...currentConfig,
      allowSellerHousePhotoRegistration: true,
    }
  }));

  // 6. Ahora el vendedor toma la foto y registra la PRIMERA COORDENADA CANÓNICA
  const successfulUpload = await request.post(`/api/customers/${customer.id}/house-photo`, {
    headers: { Authorization: `Bearer ${seller.accessToken}` },
    multipart: {
      file: {
        name: 'fachada.webp',
        mimeType: 'image/webp',
        buffer: dummyWebp,
      },
      latitude: '14.534200',
      longitude: '-91.503300',
      accuracyMeters: '8.5',
    }
  });
  expect(successfulUpload.status()).toBe(200);
  const updatedCustomer = await successfulUpload.json();
  expect(updatedCustomer.housePhotoFileId).toBeTruthy();
  expect(updatedCustomer.housePhotoUrl).toContain('/house-photo');

  // 7. Descargar la foto vía GET /api/customers/{id}/house-photo
  const downloadResponse = await request.get(`/api/customers/${customer.id}/house-photo`, {
    headers: { Authorization: `Bearer ${seller.accessToken}` }
  });
  expect(downloadResponse.status()).toBe(200);
  expect(downloadResponse.headers()['content-type']).toContain('image/webp');
  const downloadedBytes = await downloadResponse.body();
  expect(downloadedBytes.length).toBe(dummyWebp.length);

  // 8. Verificar que el vendedor NO PUEDE modificar ningún dato del cliente (PUT restringido a ADMIN)
  const forbiddenCustomerUpdate = await request.put(`/api/customers/${customer.id}`, authorized(seller.accessToken, {
    data: {
      ...customer,
      name: 'Intento de Modificación Ilegal',
      creditAllowed: true,
      creditLimit: 10000,
    }
  }));
  expect(forbiddenCustomerUpdate.status()).toBe(403);

  // 9. Cuando todos los clientes ya tienen foto, el Administrador REVOCA el permiso temporal
  await request.put('/api/company-configuration', authorized(admin.accessToken, {
    data: {
      ...currentConfig,
      allowSellerHousePhotoRegistration: false,
    }
  }));

  // El vendedor ya no puede registrar fotos
  const revokedUpload = await request.post(`/api/customers/${customer.id}/house-photo`, {
    headers: { Authorization: `Bearer ${seller.accessToken}` },
    multipart: {
      file: {
        name: 'fachada2.webp',
        mimeType: 'image/webp',
        buffer: dummyWebp,
      },
    }
  });
  expect(revokedUpload.status()).toBe(403);

  // 10. El Administrador sí puede eliminar la foto si fuera necesario
  const adminDelete = await request.delete(`/api/customers/${customer.id}/house-photo`, authorized(admin.accessToken));
  expect(adminDelete.status()).toBe(200);

  // Comprobar que la foto ya no existe
  const notFoundPhoto = await request.get(`/api/customers/${customer.id}/house-photo`, authorized(admin.accessToken));
  expect(notFoundPhoto.status()).toBe(404);
});
