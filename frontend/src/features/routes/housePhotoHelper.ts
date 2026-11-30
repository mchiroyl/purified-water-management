import { getMobileDatabase, notifyOutboxChanged } from '../../offline/SyncContext';
import { apiFile, apiRequest } from '../../services/apiClient';
import { ApiError } from '../../types/api';
import { connectionManager } from '../connectivity/ConnectionManager';

export type CompressedHousePhoto = {
  blob: Blob;
  previewUrl: string;
  sizeKb: number;
};

export type CachedHousePhoto = {
  blob: Blob;
  version: string;
  cacheKey: string;
};

export function extractPhotoVersion(url?: string | null): string | null {
  if (!url) return null;
  const queryIndex = url.indexOf('?');
  if (queryIndex < 0) return null;
  const params = new URLSearchParams(url.slice(queryIndex + 1));
  const v = params.get('v');
  return v && v.trim() ? v.trim() : null;
}

export function syncedHousePhotoCacheKey(customerId: string): string {
  return `photo-house-${customerId}-synced`;
}

export async function cacheSyncedHousePhoto(
  customerId: string,
  blob: Blob,
  version?: string | null,
): Promise<void> {
  try {
    const db = await getMobileDatabase();
    await db.put('fileCache', {
      cacheKey: syncedHousePhotoCacheKey(customerId),
      content: blob,
      mediaType: blob.type || 'image/webp',
      sizeBytes: blob.size,
      sha256: version || 'cached',
      purpose: 'HOUSE_PHOTO',
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Ignore local cache write failures
  }
}

export async function getCachedHousePhoto(customerId: string): Promise<CachedHousePhoto | null> {
  try {
    const db = await getMobileDatabase();
    const allCached = await db.getAll('fileCache');
    const prefix = `photo-house-${customerId}-`;
    const match = allCached
      .filter((item) => item.cacheKey.startsWith(prefix) && item.content)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

    if (!match?.content) return null;
    const blob = match.content instanceof Blob
      ? match.content
      : new Blob([match.content], { type: match.mediaType || 'image/webp' });
    return {
      blob,
      version: match.sha256,
      cacheKey: match.cacheKey,
    };
  } catch {
    return null;
  }
}

export async function clearCachedHousePhotos(customerId: string): Promise<void> {
  try {
    const db = await getMobileDatabase();
    const allCached = await db.getAll('fileCache');
    const prefix = `photo-house-${customerId}-`;
    for (const item of allCached) {
      if (item.cacheKey.startsWith(prefix)) {
        await db.delete('fileCache', item.cacheKey);
      }
    }
  } catch {
    // Ignore cache cleanup errors
  }
}

export async function precacheRouteHousePhotos(
  customers: Array<{ id: string; housePhotoUrl?: string | null }>,
): Promise<void> {
  const targets = customers.filter((c) => c.id && c.housePhotoUrl && c.housePhotoUrl.startsWith('/api/'));
  if (targets.length === 0) return;

  try {
    const db = await getMobileDatabase();
    let cursor = 0;
    const concurrency = Math.min(3, targets.length);

    const worker = async () => {
      while (cursor < targets.length) {
        const current = targets[cursor++];
        if (!current?.housePhotoUrl) continue;
        try {
          const expectedVersion = extractPhotoVersion(current.housePhotoUrl);
          const existing = await db.get('fileCache', syncedHousePhotoCacheKey(current.id));
          if (existing && expectedVersion && existing.sha256 === expectedVersion) {
            continue;
          }
          const apiPath = current.housePhotoUrl.startsWith('/api/')
            ? current.housePhotoUrl.slice(4)
            : current.housePhotoUrl;
          const blob = await apiFile(apiPath, 'image/*');
          await cacheSyncedHousePhoto(current.id, blob, expectedVersion);
        } catch {
          // Non-blocking precache: never fail route package download on single photo error
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } catch {
    // Never break route package caching
  }
}

/**
 * Redimensiona a máximo 1024px y comprime a WebP (o JPEG si el navegador no soporta WebP).
 */
export function compressHousePhoto(file: File): Promise<CompressedHousePhoto> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.onload = (event) => {
      const result = event.target?.result;
      if (typeof result !== 'string') {
        reject(new Error('Formato de imagen inválido.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('No se pudo procesar la fotografía.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 1024;
        let width = img.width;
        let height = img.height;

        if (width > height && width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else if (height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo inicializar el lienzo de compresión.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        const finishWithBlob = (blob: Blob | null) => {
          if (!blob) {
            reject(new Error('No se pudo comprimir la fotografía.'));
            return;
          }
          resolve({
            blob,
            previewUrl: URL.createObjectURL(blob),
            sizeKb: Math.max(1, Math.round(blob.size / 1024)),
          });
        };

        canvas.toBlob(
          (webpBlob) => {
            if (webpBlob) {
              finishWithBlob(webpBlob);
            } else {
              canvas.toBlob(finishWithBlob, 'image/jpeg', 0.8);
            }
          },
          'image/webp',
          0.8,
        );
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}

export async function queueOfflineHousePhoto(params: {
  customerId: string;
  blob: Blob;
  previewDataUrl?: string | null;
  dependencies?: string[];
  deviceId?: string;
}): Promise<{ offline: true }> {
  const db = await getMobileDatabase();
  const cacheKey = `photo-house-${params.customerId}-${Date.now()}`;
  const nowIso = new Date().toISOString();

  let dependencies = params.dependencies ? [...params.dependencies] : [];
  let targetCustomerId = params.customerId;
  if (dependencies.length === 0) {
    const provisional = await db.get('provisionalCustomers', params.customerId);
    if (provisional) {
      if (provisional.serverCustomerId) {
        targetCustomerId = provisional.serverCustomerId;
      } else if (provisional.clientOperationId) {
        dependencies = [provisional.clientOperationId];
      }
    }
  }

  await db.put('fileCache', {
    cacheKey,
    content: params.blob,
    mediaType: params.blob.type || 'image/webp',
    sizeBytes: params.blob.size,
    sha256: cacheKey,
    purpose: 'HOUSE_PHOTO',
    createdAt: nowIso,
  });

  await db.put('outboxOperations', {
    clientOperationId: crypto.randomUUID(),
    deviceId: params.deviceId || 'local-device',
    entityType: 'CUSTOMER_HOUSE_PHOTO' as never,
    operationType: 'UPLOAD',
    aggregateLocalId: targetCustomerId,
    payload: {
      customerId: targetCustomerId,
      cacheKey,
      capturedAt: nowIso,
    },
    dependencies,
    status: 'PENDING',
    retryCount: 0,
    lastErrorCode: null,
    lastErrorMessage: null,
    nextAttemptAt: null,
    createdAtLocal: nowIso,
    updatedAt: nowIso,
  });

  const existingCust = await db.get('customers', targetCustomerId);
  if (existingCust && params.previewDataUrl) {
    existingCust.housePhotoUrl = params.previewDataUrl;
    await db.put('customers', existingCust);
  }

  notifyOutboxChanged();
  return { offline: true };
}

export async function uploadOrQueueHousePhoto(params: {
  customerId: string;
  blob: Blob;
  previewDataUrl?: string | null;
  dependencies?: string[];
  deviceId?: string;
}): Promise<{ offline: boolean; response?: unknown }> {
  const connSnap = connectionManager.getSnapshot();
  const isOffline =
    (typeof navigator !== 'undefined' && !navigator.onLine) ||
    connSnap.mode === 'FORCE_OFFLINE' ||
    connSnap.state === 'OFFLINE' ||
    Boolean(params.dependencies?.length);

  if (isOffline) {
    return queueOfflineHousePhoto(params);
  }

  const formData = new FormData();
  formData.append('file', params.blob, 'house_photo.webp');

  try {
    const response = await apiRequest(`/customers/${params.customerId}/house-photo`, {
      method: 'POST',
      body: formData,
    });
    return { offline: false, response };
  } catch (err) {
    const isTransientNetworkError =
      err instanceof TypeError ||
      (err as DOMException)?.name === 'TimeoutError' ||
      (err instanceof ApiError && err.status >= 500);
    if (isTransientNetworkError) {
      return queueOfflineHousePhoto(params);
    }
    throw err;
  }
}
