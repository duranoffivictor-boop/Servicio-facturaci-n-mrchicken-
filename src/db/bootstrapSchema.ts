import { Pool } from 'pg';

declare global {
  var _supabaseSchemaPool: Pool | undefined;
}

let schemaBootstrapPromise: Promise<void> | null = null;

function isMissingSupabaseTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (errObj.code === 'PGRST205' || errObj.code === '42P01') return true;
  if (typeof errObj.message === 'string' && /PGRST205|schema cache|does not exist/i.test(errObj.message)) {
    return true;
  }
  if (errObj.cause && typeof errObj.cause === 'object') {
    const c = errObj.cause as { code?: unknown };
    return c.code === 'PGRST205' || c.code === '42P01';
  }
  return false;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS public.users (
  id serial PRIMARY KEY NOT NULL,
  uid text NOT NULL UNIQUE,
  email text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.app_credentials (
  id serial PRIMARY KEY NOT NULL,
  user_uid text NOT NULL UNIQUE REFERENCES public.users(uid) ON DELETE CASCADE,
  username text NOT NULL,
  salt text NOT NULL,
  hash text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.auth_sessions (
  id serial PRIMARY KEY NOT NULL,
  token_hash text NOT NULL UNIQUE,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  username text NOT NULL,
  owner_name text DEFAULT 'Azira Arcia' NOT NULL,
  auth_method text DEFAULT 'direct' NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.printer_relays (
  id serial PRIMARY KEY NOT NULL,
  user_uid text NOT NULL UNIQUE REFERENCES public.users(uid) ON DELETE CASCADE,
  relay_key text NOT NULL UNIQUE,
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.business_settings (
  id serial PRIMARY KEY NOT NULL,
  user_uid text NOT NULL UNIQUE REFERENCES public.users(uid) ON DELETE CASCADE,
  settings_json jsonb NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.products (
  row_id serial PRIMARY KEY NOT NULL,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  external_id text NOT NULL,
  sku text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  cost double precision DEFAULT 0 NOT NULL,
  price double precision DEFAULT 0 NOT NULL,
  unit text DEFAULT 'Pieza' NOT NULL,
  flavor_or_variant text DEFAULT '' NOT NULL,
  image_url text,
  active boolean DEFAULT true NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT products_user_external_unique UNIQUE (user_uid, external_id)
);

CREATE TABLE IF NOT EXISTS public.customers (
  row_id serial PRIMARY KEY NOT NULL,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  external_id text NOT NULL,
  name text NOT NULL,
  tax_id text DEFAULT '' NOT NULL,
  phone text DEFAULT '' NOT NULL,
  email text DEFAULT '' NOT NULL,
  address text DEFAULT '' NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  CONSTRAINT customers_user_external_unique UNIQUE (user_uid, external_id)
);

CREATE TABLE IF NOT EXISTS public.invoices (
  row_id serial PRIMARY KEY NOT NULL,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  external_id text NOT NULL,
  folio text NOT NULL,
  created_at_iso text NOT NULL,
  customer_json jsonb NOT NULL,
  items_json jsonb NOT NULL,
  subtotal double precision DEFAULT 0 NOT NULL,
  global_discount_percent double precision DEFAULT 0 NOT NULL,
  discount_amount double precision DEFAULT 0 NOT NULL,
  tax_enabled boolean DEFAULT false NOT NULL,
  tax_rate double precision DEFAULT 0 NOT NULL,
  tax_amount double precision DEFAULT 0 NOT NULL,
  total double precision DEFAULT 0 NOT NULL,
  payment_method text NOT NULL,
  amount_paid double precision DEFAULT 0 NOT NULL,
  change_amount double precision DEFAULT 0 NOT NULL,
  notes text DEFAULT '' NOT NULL,
  owner_name text DEFAULT 'Azira Arcia' NOT NULL,
  archived_from_registry boolean DEFAULT false NOT NULL,
  status text DEFAULT 'emitida' NOT NULL,
  printed_via text DEFAULT 'navegador' NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  CONSTRAINT invoices_user_external_unique UNIQUE (user_uid, external_id)
);

CREATE TABLE IF NOT EXISTS public.shifts (
  row_id serial PRIMARY KEY NOT NULL,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  external_id text NOT NULL,
  folio text NOT NULL,
  owner_name text NOT NULL,
  opened_at_iso text NOT NULL,
  closed_at_iso text,
  opening_cash double precision DEFAULT 0 NOT NULL,
  counted_cash double precision,
  expected_cash double precision,
  difference double precision,
  total_sales double precision DEFAULT 0 NOT NULL,
  invoice_count integer DEFAULT 0 NOT NULL,
  voided_count integer DEFAULT 0 NOT NULL,
  by_method_json jsonb NOT NULL,
  tax_total double precision DEFAULT 0 NOT NULL,
  notes text DEFAULT '' NOT NULL,
  status text DEFAULT 'abierto' NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  CONSTRAINT shifts_user_external_unique UNIQUE (user_uid, external_id)
);

CREATE TABLE IF NOT EXISTS public.category_inventory (
  row_id serial PRIMARY KEY NOT NULL,
  user_uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  category text NOT NULL,
  initial_stock double precision DEFAULT 0 NOT NULL,
  sold_units double precision DEFAULT 0 NOT NULL,
  current_stock double precision DEFAULT 0 NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT category_inventory_user_cat_unique UNIQUE (user_uid, category)
);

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

INSERT INTO storage.buckets (id, name, public)
VALUES ('product-images', 'product-images', true)
ON CONFLICT (id) DO UPDATE SET public = true;
`;

function getBootstrapPool(): Pool | null {
  const dbUrl = (process.env.SUPABASE_DB_URL || '').trim();
  if (!dbUrl) return null;

  if (!global._supabaseSchemaPool) {
    global._supabaseSchemaPool = new Pool({
      connectionString: dbUrl,
      ssl: { rejectUnauthorized: false },
      max: 2,
      connectionTimeoutMillis: 15000,
    });
    global._supabaseSchemaPool.on('error', (err) => {
      console.error('Supabase bootstrap pool error:', err);
    });
  }
  return global._supabaseSchemaPool;
}

async function ensureSupabaseSchema(): Promise<boolean> {
  const pool = getBootstrapPool();
  if (!pool) return false;

  if (!schemaBootstrapPromise) {
    schemaBootstrapPromise = pool
      .query(SCHEMA_SQL)
      .then(() => undefined)
      .catch((err) => {
        schemaBootstrapPromise = null;
        throw err;
      });
  }
  await schemaBootstrapPromise;
  return true;
}

export async function withAutoSchema<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isMissingSupabaseTableError(error)) {
      const bootstrapped = await ensureSupabaseSchema();
      if (bootstrapped) {
        return operation();
      }
      throw new Error(
        'Las tablas aún no existen en Supabase. Ejecuta el archivo supabase/schema.sql en el SQL Editor de Supabase o configura SUPABASE_DB_URL.',
        { cause: error }
      );
    }
    throw error;
  }
}
