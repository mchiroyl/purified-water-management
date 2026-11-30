import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { PageHeader } from '../../app/PageHeader';
import { apiRequest, resolveApiUrl } from '../../services/apiClient';
import {
  COMPANY_CONFIG_QUERY_KEY,
  companyConfigQueryOptions,
  writeCachedCompanyConfig,
  type CompanyConfigurationData,
} from './companyConfigQuery';

const schema = z.object({
  commercialName: z.string().min(2).max(150),
  legalName: z.string().min(2).max(200),
  taxId: z.string().min(3).max(30),
  address: z.string().min(5).max(500),
  phone: z.string().max(30),
  whatsapp: z.string().max(30),
  email: z.email().or(z.literal('')),
  currencyCode: z.string().length(3),
  timezone: z.string().min(3).max(80),
  receiptPrefix: z.string().min(1).max(20),
  nextReceiptNumber: z.number().int().positive(),
  documentLegend: z.string().max(500),
  allowSellerHousePhotoRegistration: z.boolean().optional()
});

type CompanyForm = z.infer<typeof schema>;
type CompanyResponse = CompanyConfigurationData;

export function CompanyConfigurationPage() {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const query = useQuery({
    ...companyConfigQueryOptions,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const { register, handleSubmit, reset, formState: { errors, isDirty } } = useForm<CompanyForm>({
    resolver: zodResolver(schema),
    defaultValues: { currencyCode: 'GTQ', timezone: 'America/Guatemala', receiptPrefix: 'V', nextReceiptNumber: 1, phone: '', whatsapp: '', email: '', documentLegend: '', allowSellerHousePhotoRegistration: false }
  });
  useEffect(() => {
    if (query.data && !isDirty) {
      reset(query.data);
    }
  }, [query.data, isDirty, reset]);

  const previewUrl = useMemo(() => {
    if (logo) return URL.createObjectURL(logo);
    if (query.data?.logoUrl) return `${resolveApiUrl(query.data.logoUrl)}?v=${query.data.version}`;
    return null;
  }, [logo, query.data?.logoUrl, query.data?.version]);

  useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const mutation = useMutation({
    onMutate: () => {
      setMessage(null);
    },
    mutationFn: async (data: CompanyForm) => {
      let saved = await apiRequest<CompanyResponse>('/company-configuration', { method: 'PUT', body: JSON.stringify(data) });
      if (logo) {
        const body = new FormData();
        body.append('logo', logo);
        saved = await apiRequest<CompanyResponse>('/company-configuration/logo', { method: 'POST', body });
      }
      return saved;
    },
    onSuccess: (data) => {
      reset(data);
      queryClient.setQueryData(COMPANY_CONFIG_QUERY_KEY, data);
      writeCachedCompanyConfig(data);
      void queryClient.invalidateQueries({ queryKey: COMPANY_CONFIG_QUERY_KEY });
      setLogo(null);
      setMessage('Datos guardados correctamente.');
    }
  });

  return (
    <main>
      <PageHeader eyebrow="Configuración" title="Datos de la empresa" description="Esta información se utilizará en la aplicación y en todos los comprobantes." />
      <form className="form-grid panel" onSubmit={handleSubmit((data) => mutation.mutate(data))} noValidate>
        <div className="logo-editor wide">
          <div className="company-logo-preview">
            {previewUrl ? <img src={previewUrl} alt="Logotipo de la empresa" /> : <span>Sin logotipo</span>}
          </div>
          <label>Logotipo (PNG, JPG o WebP; máximo 2 MB)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => setLogo(event.target.files?.[0] ?? null)} /></label>
        </div>
        <label>Nombre comercial<input {...register('commercialName')} /></label>
        <label>Razón social<input {...register('legalName')} /></label>
        <label>NIT<input {...register('taxId')} /></label>
        <label className="wide">Dirección<textarea {...register('address')} /></label>
        <label>Teléfono<input {...register('phone')} /></label>
        <label>WhatsApp<input {...register('whatsapp')} /></label>
        <label>Correo<input type="email" {...register('email')} /></label>
        <label>Moneda<input {...register('currencyCode')} /></label>
        <label>Zona horaria<input {...register('timezone')} /></label>
        <label>Prefijo de comprobantes<input {...register('receiptPrefix')} /></label>
        <label>Siguiente número de comprobante<input type="number" min="1" {...register('nextReceiptNumber', { valueAsNumber: true })} /></label>
        <label className="wide">Texto para documentos<textarea {...register('documentLegend')} /></label>
        <div className="wide" style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px', border: '1px solid #e2e8f0', marginTop: '8px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer', fontWeight: 600 }}>
            <input type="checkbox" {...register('allowSellerHousePhotoRegistration')} style={{ width: '20px', height: '20px', cursor: 'pointer' }} />
            <span>Permitir a vendedores registrar fotos de fachadas de casas (Permiso Temporal)</span>
          </label>
          <p style={{ margin: '6px 0 0 32px', fontSize: '0.875rem', color: '#64748b' }}>
            Al activar este permiso, los vendedores podrán tomar la foto de la fachada de cada cliente desde su teléfono móvil. No podrán modificar ningún otro dato del cliente. Al terminar la campaña de fotos, desactive esta casilla para revocar el permiso.
          </p>
        </div>
        {Object.keys(errors).length > 0 && <div className="alert error wide">Revisa los campos marcados.</div>}
        {mutation.error && <div className="alert error wide">{mutation.error.message}</div>}
        {message && <div className="alert success wide">{message}</div>}
        <button className="primary" type="submit" disabled={mutation.isPending}>{mutation.isPending ? 'Guardando…' : 'Guardar configuración'}</button>
      </form>
    </main>
  );
}
