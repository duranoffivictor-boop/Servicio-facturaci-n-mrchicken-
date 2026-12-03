-- Esquema completo en Supabase para Victor Duran Work system
-- Ejecuta este script una vez en: Supabase Dashboard -> SQL Editor -> New query

CREATE TABLE IF NOT EXISTS public.users (
  id serial PRIMARY KEY,
  uid text NOT NULL UNIQUE,
  email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_credentials (
  id serial PRIMARY KEY,
  user_uid text NOT NULL UNIQUE REFERENCES public.users(uid) ON DELETE CASCADE,
  username text NOT NULL,
  salt text NOT NULL,
  hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.auth_sessions (
  id serial PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  username text NOT NULL,
  owner_name text NOT NULL DEFAULT 'Azira Arcia',
  auth_method text NOT NULL DEFAULT 'direct',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.printer_relays (
  id serial PRIMARY KEY,
  user_uid text NOT NULL UNIQUE REFERENCES public.users(uid) ON DELETE CASCADE,
  relay_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.business_settings (
  id serial PRIMARY KEY,
  user_uid text NOT NULL UNIQUE REFERENCES public.users(uid) ON DELETE CASCADE,
  settings_json jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.products (
  row_id serial PRIMARY KEY,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  external_id text NOT NULL,
  sku text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  cost double precision NOT NULL DEFAULT 0,
  price double precision NOT NULL DEFAULT 0,
  unit text NOT NULL DEFAULT 'Pieza',
  flavor_or_variant text NOT NULL DEFAULT '',
  image_url text,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_user_external_unique UNIQUE (user_uid, external_id)
);

CREATE TABLE IF NOT EXISTS public.customers (
  row_id serial PRIMARY KEY,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  external_id text NOT NULL,
  name text NOT NULL,
  tax_id text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT customers_user_external_unique UNIQUE (user_uid, external_id)
);

CREATE TABLE IF NOT EXISTS public.invoices (
  row_id serial PRIMARY KEY,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  external_id text NOT NULL,
  folio text NOT NULL,
  created_at_iso text NOT NULL,
  customer_json jsonb NOT NULL,
  items_json jsonb NOT NULL,
  subtotal double precision NOT NULL DEFAULT 0,
  global_discount_percent double precision NOT NULL DEFAULT 0,
  discount_amount double precision NOT NULL DEFAULT 0,
  tax_enabled boolean NOT NULL DEFAULT false,
  tax_rate double precision NOT NULL DEFAULT 0,
  tax_amount double precision NOT NULL DEFAULT 0,
  total double precision NOT NULL DEFAULT 0,
  payment_method text NOT NULL,
  amount_paid double precision NOT NULL DEFAULT 0,
  change_amount double precision NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  owner_name text NOT NULL DEFAULT 'Azira Arcia',
  archived_from_registry boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'emitida',
  printed_via text NOT NULL DEFAULT 'navegador',
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT invoices_user_external_unique UNIQUE (user_uid, external_id)
);

CREATE TABLE IF NOT EXISTS public.shifts (
  row_id serial PRIMARY KEY,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  external_id text NOT NULL,
  folio text NOT NULL,
  owner_name text NOT NULL,
  opened_at_iso text NOT NULL,
  closed_at_iso text,
  opening_cash double precision NOT NULL DEFAULT 0,
  counted_cash double precision,
  expected_cash double precision,
  difference double precision,
  total_sales double precision NOT NULL DEFAULT 0,
  invoice_count integer NOT NULL DEFAULT 0,
  voided_count integer NOT NULL DEFAULT 0,
  by_method_json jsonb NOT NULL,
  tax_total double precision NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'abierto',
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT shifts_user_external_unique UNIQUE (user_uid, external_id)
);

CREATE TABLE IF NOT EXISTS public.category_inventory (
  row_id serial PRIMARY KEY,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  category text NOT NULL,
  initial_stock double precision NOT NULL DEFAULT 0,
  sold_units double precision NOT NULL DEFAULT 0,
  current_stock double precision NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT category_inventory_user_cat_unique UNIQUE (user_uid, category)
);

-- Seguridad: habilitar RLS en todas las tablas (el servidor accede de forma segura con SUPABASE_SERVICE_ROLE_KEY)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.printer_relays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category_inventory ENABLE ROW LEVEL SECURITY;

-- Bucket público de Supabase Storage para las imágenes de productos
INSERT INTO storage.buckets (id, name, public)
VALUES ('product-images', 'product-images', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public read product images" ON storage.objects;
CREATE POLICY "Public read product images"
  ON storage.objects
  FOR SELECT
  USING (bucket_id = 'product-images');
