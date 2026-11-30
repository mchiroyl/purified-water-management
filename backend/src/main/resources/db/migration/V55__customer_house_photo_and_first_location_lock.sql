-- Migration V55: Registro Fotográfico de Fachadas de Clientes y Bloqueo de Primera Coordenada Canónica

-- 1. Control administrativo temporal para permitir que los vendedores capturen fotos de fachadas
ALTER TABLE company_configuration
    ADD COLUMN IF NOT EXISTS allow_seller_house_photo_registration BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN company_configuration.allow_seller_house_photo_registration IS 
    'Interruptor administrativo maestro para habilitar/deshabilitar la captura temporal de fotos de fachadas de casas por parte de vendedores.';

-- 2. Clave foránea en customer apuntando al archivo físico en file_object
ALTER TABLE customer
    ADD COLUMN IF NOT EXISTS house_photo_file_id UUID REFERENCES file_object(id);

COMMENT ON COLUMN customer.house_photo_file_id IS 
    'Referencia al archivo de imagen de la fachada de la casa del cliente almacenado en file_object.';

-- 3. Índice parcial en customer para acelerar búsquedas y joins con file_object (Supabase Postgres Best Practices)
CREATE INDEX IF NOT EXISTS idx_customer_house_photo_file_id 
    ON customer(house_photo_file_id) 
    WHERE house_photo_file_id IS NOT NULL;
