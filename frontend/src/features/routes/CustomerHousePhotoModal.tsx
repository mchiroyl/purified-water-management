import { useState, useRef, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, X, CheckCircle2, AlertCircle, Trash2, Eye, RefreshCw, UploadCloud, Clock } from 'lucide-react';
import { apiFile, apiRequest } from '../../services/apiClient';
import { connectionManager } from '../connectivity/ConnectionManager';
import { ApiError } from '../../types/api';
import {
  cacheSyncedHousePhoto,
  clearCachedHousePhotos,
  compressHousePhoto,
  extractPhotoVersion,
  getCachedHousePhoto,
  queueOfflineHousePhoto,
  syncedHousePhotoCacheKey,
} from './housePhotoHelper';

interface Props {
  customerId: string;
  customerName: string;
  customerCode: string;
  currentPhotoUrl?: string | null;
  canCapture: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function CustomerHousePhotoModal({
  customerId,
  customerName,
  customerCode,
  currentPhotoUrl,
  canCapture,
  isAdmin,
  onClose,
  onSuccess,
}: Props) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [remotePhotoUrl, setRemotePhotoUrl] = useState<string | null>(null);
  const [compressedBlob, setCompressedBlob] = useState<Blob | null>(null);
  const [compressedSizeKb, setCompressedSizeKb] = useState<number | null>(null);
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);

  useEffect(() => {
    let active = true;
    const createdUrls: string[] = [];

    if (currentPhotoUrl && /^(data:|blob:|https?:)/i.test(currentPhotoUrl)) {
      setRemotePhotoUrl(currentPhotoUrl);
      return;
    }

    const loadAuthenticatedOrCachedPhoto = async () => {
      const requestedVersion = extractPhotoVersion(currentPhotoUrl);
      const cached = await getCachedHousePhoto(customerId);
      const syncedKey = syncedHousePhotoCacheKey(customerId);
      const hasPendingLocalPhoto = Boolean(cached && cached.cacheKey !== syncedKey);

      if (active && cached && (Boolean(currentPhotoUrl) || hasPendingLocalPhoto)) {
        const cachedUrl = URL.createObjectURL(cached.blob);
        createdUrls.push(cachedUrl);
        setRemotePhotoUrl(cachedUrl);
      } else if (active && !currentPhotoUrl) {
        setRemotePhotoUrl(null);
      }

      if (!currentPhotoUrl) {
        return;
      }

      const connSnap = connectionManager.getSnapshot();
      const isOffline =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        connSnap.mode === 'FORCE_OFFLINE' ||
        connSnap.state === 'OFFLINE';

      if (isOffline || hasPendingLocalPhoto) {
        return;
      }

      if (cached && requestedVersion && cached.version === requestedVersion) {
        return;
      }

      try {
        const apiPath = currentPhotoUrl.startsWith('/api/')
          ? currentPhotoUrl.slice(4)
          : currentPhotoUrl;
        const blob = await apiFile(apiPath, 'image/*');
        if (!active) return;
        await cacheSyncedHousePhoto(customerId, blob, requestedVersion);
        const freshUrl = URL.createObjectURL(blob);
        createdUrls.push(freshUrl);
        setRemotePhotoUrl(freshUrl);
      } catch {
        // Mantiene la copia en caché si ya existía
      }
    };

    void loadAuthenticatedOrCachedPhoto();

    return () => {
      active = false;
      for (const url of createdUrls) {
        URL.revokeObjectURL(url);
      }
    };
  }, [currentPhotoUrl, customerId]);

  // Compress image on mobile client with HTMLCanvasElement
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsProcessingImage(true);
    setStatusMessage(null);

    try {
      const compressed = await compressHousePhoto(file);
      setCompressedBlob(compressed.blob);
      setCompressedSizeKb(compressed.sizeKb);
      setPreviewDataUrl(compressed.previewUrl);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo procesar la fotografía.',
      });
    } finally {
      setIsProcessingImage(false);
    }
  };

  const uploadMutation = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      if (!compressedBlob) throw new Error('No hay fotografía para guardar.');

      const connSnap = connectionManager.getSnapshot();
      const isOffline =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        connSnap.mode === 'FORCE_OFFLINE' ||
        connSnap.state === 'OFFLINE';

      if (isOffline) {
        return await queueOfflineHousePhoto({
          customerId,
          blob: compressedBlob,
          previewDataUrl,
        });
      }

      // MODO ONLINE: Envío directo al servidor con respaldo offline si falla por red/timeout
      const formData = new FormData();
      formData.append('file', compressedBlob, 'house_photo.webp');

      try {
        return await apiRequest(`/customers/${customerId}/house-photo`, {
          method: 'POST',
          body: formData,
        });
      } catch (err) {
        const isTransientNetworkError =
          err instanceof TypeError ||
          (err as DOMException)?.name === 'TimeoutError' ||
          (err instanceof ApiError && err.status >= 500);
        if (isTransientNetworkError) {
          return await queueOfflineHousePhoto({
            customerId,
            blob: compressedBlob,
            previewDataUrl,
          });
        }
        throw err;
      }
    },
    onSuccess: async (data: any) => {
      if (data?.offline) {
        queryClient.setQueryData<any[]>(['customers'], (old) =>
          old
            ? old.map((c) =>
                c.id === customerId ? { ...c, housePhotoUrl: previewDataUrl || c.housePhotoUrl } : c,
              )
            : old,
        );
        setStatusMessage({
          type: 'info',
          text: 'Fotografía guardada en tu teléfono. Se sincronizará automáticamente al volver la señal.',
        });
      } else {
        if (compressedBlob) {
          await cacheSyncedHousePhoto(customerId, compressedBlob, data?.housePhotoFileId ?? null);
        }
        setStatusMessage({
          type: 'success',
          text: 'Fotografía de fachada guardada exitosamente.',
        });
        queryClient.invalidateQueries({ queryKey: ['customers'] });
        queryClient.invalidateQueries({ queryKey: ['route-templates'] });
        queryClient.invalidateQueries({ queryKey: ['active-itinerary'] });
      }

      setTimeout(() => {
        if (onSuccess) onSuccess();
        onClose();
      }, 2000);
    },
    onError: (err) => {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al guardar la fotografía',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiRequest(`/customers/${customerId}/house-photo`, { method: 'DELETE' }),
    onSuccess: async () => {
      await clearCachedHousePhotos(customerId);
      setStatusMessage({ type: 'success', text: 'Fotografía eliminada.' });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      setTimeout(() => {
        if (onSuccess) onSuccess();
        onClose();
      }, 1500);
    },
    onError: (err) => {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al eliminar fotografía',
      });
    },
  });

  const activePhoto = previewDataUrl || remotePhotoUrl;

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.75)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: '16px',
      }}
    >
      <div
        style={{
          backgroundColor: '#ffffff',
          borderRadius: '16px',
          maxWidth: '480px',
          width: '100%',
          overflow: 'hidden',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '90vh',
        }}
      >
        {/* Cabecera */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: '#f8fafc',
          }}
        >
          <div>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0284c7', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Fachada de Vivienda
            </span>
            <h3 style={{ margin: '2px 0 0', fontSize: '1.1rem', fontWeight: 700, color: '#0f172a' }}>
              {customerName}
            </h3>
            <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Código: {customerCode}</span>
          </div>
          <button
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: '#64748b',
              padding: '6px',
              borderRadius: '8px',
            }}
            aria-label="Cerrar modal"
          >
            <X size={20} />
          </button>
        </div>

        {/* Contenido / Visor */}
        <div style={{ padding: '20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Alertas */}
          {statusMessage && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '8px',
                fontSize: '0.875rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor:
                  statusMessage.type === 'success' ? '#dcfce7' : statusMessage.type === 'error' ? '#fee2e2' : '#e0f2fe',
                color:
                  statusMessage.type === 'success' ? '#166534' : statusMessage.type === 'error' ? '#991b1b' : '#0369a1',
              }}
            >
              {statusMessage.type === 'success' && <CheckCircle2 size={18} />}
              {statusMessage.type === 'error' && <AlertCircle size={18} />}
              {statusMessage.type === 'info' && <Clock size={18} />}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* Área de Visualización de Foto */}
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: '240px',
              backgroundColor: '#f1f5f9',
              borderRadius: '12px',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '2px dashed #cbd5e1',
            }}
          >
            {activePhoto ? (
              <>
                <img
                  src={activePhoto}
                  alt={`Fachada de ${customerName}`}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    cursor: 'pointer',
                  }}
                  onClick={() => setIsZoomed(true)}
                />
                <button
                  type="button"
                  onClick={() => setIsZoomed(true)}
                  style={{
                    position: 'absolute',
                    bottom: '10px',
                    right: '10px',
                    background: 'rgba(15, 23, 42, 0.75)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '6px 10px',
                    fontSize: '0.75rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    cursor: 'pointer',
                  }}
                >
                  <Eye size={14} /> Ampliar
                </button>
              </>
            ) : (
              <div style={{ textAlign: 'center', color: '#94a3b8', padding: '16px' }}>
                <Camera size={44} style={{ margin: '0 auto 8px', opacity: 0.5 }} />
                <p style={{ margin: 0, fontWeight: 500, fontSize: '0.9rem' }}>Este cliente no tiene fotografía de fachada</p>
                <p style={{ margin: '4px 0 0', fontSize: '0.75rem' }}>
                  {canCapture ? 'Toma una foto con tu teléfono para ubicarlo fácilmente' : 'El registro de fotos está cerrado'}
                </p>
              </div>
            )}
          </div>

          {/* Info de Compresión y GPS */}
          {previewDataUrl && compressedSizeKb != null && (
            <div
              style={{
                fontSize: '0.8rem',
                color: '#475569',
                background: '#f8fafc',
                padding: '10px 14px',
                borderRadius: '8px',
                border: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
              }}
            >
              <span>
                ⚡ <strong>Foto optimizada:</strong> {compressedSizeKb} KB (WebP)
              </span>
            </div>
          )}

          {/* Input oculto para cámara */}
          <input
            type="file"
            ref={fileInputRef}
            accept="image/*"
            capture="environment"
            aria-label="Subir fotografía de fachada"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />

          {/* Acciones */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
            {canCapture && (
              <>
                {!previewDataUrl ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isProcessingImage}
                    style={{
                      background: '#0284c7',
                      color: '#ffffff',
                      border: 'none',
                      padding: '12px',
                      borderRadius: '10px',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      cursor: 'pointer',
                      fontSize: '0.95rem',
                    }}
                  >
                    <Camera size={18} />
                    {currentPhotoUrl ? 'Tomar nueva foto de fachada' : 'Tomar foto con la cámara'}
                  </button>
                ) : (
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewDataUrl(null);
                        setCompressedBlob(null);
                        setCompressedSizeKb(null);
                      }}
                      style={{
                        flex: 1,
                        background: '#f1f5f9',
                        color: '#475569',
                        border: '1px solid #cbd5e1',
                        padding: '12px',
                        borderRadius: '10px',
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        cursor: 'pointer',
                      }}
                    >
                      <RefreshCw size={16} /> Reintentar
                    </button>
                    <button
                      type="button"
                      onClick={() => uploadMutation.mutate()}
                      disabled={uploadMutation.isPending}
                      style={{
                        flex: 2,
                        background: '#16a34a',
                        color: '#ffffff',
                        border: 'none',
                        padding: '12px',
                        borderRadius: '10px',
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        cursor: 'pointer',
                      }}
                    >
                      <UploadCloud size={18} />
                      {uploadMutation.isPending ? 'Guardando…' : 'Guardar Fachada'}
                    </button>
                  </div>
                )}
              </>
            )}

            {isAdmin && currentPhotoUrl && !previewDataUrl && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('¿Seguro que deseas eliminar la fotografía de fachada de este cliente?')) {
                    deleteMutation.mutate();
                  }
                }}
                disabled={deleteMutation.isPending}
                style={{
                  background: 'none',
                  border: '1px solid #fecaca',
                  color: '#dc2626',
                  padding: '10px',
                  borderRadius: '10px',
                  fontWeight: 500,
                  fontSize: '0.875rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  cursor: 'pointer',
                  marginTop: '4px',
                }}
              >
                <Trash2 size={16} />
                {deleteMutation.isPending ? 'Eliminando…' : 'Eliminar fotografía'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Lightbox / Zoom modal */}
      {isZoomed && activePhoto && (
        <div
          onClick={() => setIsZoomed(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.9)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            cursor: 'zoom-out',
          }}
        >
          <img
            src={activePhoto}
            alt={`Fachada ampliada de ${customerName}`}
            style={{
              maxWidth: '95vw',
              maxHeight: '90vh',
              objectFit: 'contain',
              borderRadius: '8px',
            }}
          />
        </div>
      )}
    </div>
  );
}
