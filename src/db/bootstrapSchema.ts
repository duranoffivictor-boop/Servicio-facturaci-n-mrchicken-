import { pool } from './index.ts';

let schemaBootstrapPromise: Promise<void> | null = null;

function isUndefinedTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: unknown; cause?: unknown };
  if (errObj.code === '42P01') return true;
  if (errObj.cause && typeof errObj.cause === 'object') {
    return (errObj.cause as { code?: unknown }).code === '42P01';
  }
  return false;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS "users" (
  "id" serial PRIMARY KEY NOT NULL,
  "uid" text NOT NULL UNIQUE,
  "email" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "app_credentials" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_uid" text NOT NULL UNIQUE REFERENCES "users"("uid") ON DELETE CASCADE,
  "username" text NOT NULL,
  "salt" text NOT NULL,
  "hash" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "auth_sessions" (
  "id" serial PRIMARY KEY NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "user_uid" text NOT NULL REFERENCES "users"("uid") ON DELETE CASCADE,
  "username" text NOT NULL,
  "owner_name" text DEFAULT 'Azira Arcia' NOT NULL,
  "auth_method" text DEFAULT 'direct' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "expires_at" timestamp NOT NULL
);

CREATE TABLE IF NOT EXISTS "printer_relays" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_uid" text NOT NULL UNIQUE REFERENCES "users"("uid") ON DELETE CASCADE,
  "relay_key" text NOT NULL UNIQUE,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "business_settings" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_uid" text NOT NULL UNIQUE REFERENCES "users"("uid") ON DELETE CASCADE,
  "settings_json" jsonb NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "products" (
  "row_id" serial PRIMARY KEY NOT NULL,
  "user_uid" text NOT NULL REFERENCES "users"("uid") ON DELETE CASCADE,
  "external_id" text NOT NULL,
  "sku" text NOT NULL,
  "name" text NOT NULL,
  "category" text NOT NULL,
  "cost" double precision DEFAULT 0 NOT NULL,
  "price" double precision DEFAULT 0 NOT NULL,
  "unit" text DEFAULT 'Pieza' NOT NULL,
  "flavor_or_variant" text DEFAULT '' NOT NULL,
  "image_url" text,
  "active" boolean DEFAULT true NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "products_user_external_idx" ON "products" ("user_uid", "external_id");

CREATE TABLE IF NOT EXISTS "customers" (
  "row_id" serial PRIMARY KEY NOT NULL,
  "user_uid" text NOT NULL REFERENCES "users"("uid") ON DELETE CASCADE,
  "external_id" text NOT NULL,
  "name" text NOT NULL,
  "tax_id" text DEFAULT '' NOT NULL,
  "phone" text DEFAULT '' NOT NULL,
  "email" text DEFAULT '' NOT NULL,
  "address" text DEFAULT '' NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "customers_user_external_idx" ON "customers" ("user_uid", "external_id");

CREATE TABLE IF NOT EXISTS "invoices" (
  "row_id" serial PRIMARY KEY NOT NULL,
  "user_uid" text NOT NULL REFERENCES "users"("uid") ON DELETE CASCADE,
  "external_id" text NOT NULL,
  "folio" text NOT NULL,
  "created_at_iso" text NOT NULL,
  "customer_json" jsonb NOT NULL,
  "items_json" jsonb NOT NULL,
  "subtotal" double precision DEFAULT 0 NOT NULL,
  "global_discount_percent" double precision DEFAULT 0 NOT NULL,
  "discount_amount" double precision DEFAULT 0 NOT NULL,
  "tax_enabled" boolean DEFAULT false NOT NULL,
  "tax_rate" double precision DEFAULT 0 NOT NULL,
  "tax_amount" double precision DEFAULT 0 NOT NULL,
  "total" double precision DEFAULT 0 NOT NULL,
  "payment_method" text NOT NULL,
  "amount_paid" double precision DEFAULT 0 NOT NULL,
  "change_amount" double precision DEFAULT 0 NOT NULL,
  "notes" text DEFAULT '' NOT NULL,
  "owner_name" text DEFAULT 'Azira Arcia' NOT NULL,
  "archived_from_registry" boolean DEFAULT false NOT NULL,
  "status" text DEFAULT 'emitida' NOT NULL,
  "printed_via" text DEFAULT 'navegador' NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_user_external_idx" ON "invoices" ("user_uid", "external_id");

CREATE TABLE IF NOT EXISTS "shifts" (
  "row_id" serial PRIMARY KEY NOT NULL,
  "user_uid" text NOT NULL REFERENCES "users"("uid") ON DELETE CASCADE,
  "external_id" text NOT NULL,
  "folio" text NOT NULL,
  "owner_name" text NOT NULL,
  "opened_at_iso" text NOT NULL,
  "closed_at_iso" text,
  "opening_cash" double precision DEFAULT 0 NOT NULL,
  "counted_cash" double precision,
  "expected_cash" double precision,
  "difference" double precision,
  "total_sales" double precision DEFAULT 0 NOT NULL,
  "invoice_count" integer DEFAULT 0 NOT NULL,
  "voided_count" integer DEFAULT 0 NOT NULL,
  "by_method_json" jsonb NOT NULL,
  "tax_total" double precision DEFAULT 0 NOT NULL,
  "notes" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'abierto' NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "shifts_user_external_idx" ON "shifts" ("user_uid", "external_id");

CREATE TABLE IF NOT EXISTS "category_inventory" (
  "row_id" serial PRIMARY KEY NOT NULL,
  "user_uid" text NOT NULL REFERENCES "users"("uid") ON DELETE CASCADE,
  "category" text NOT NULL,
  "initial_stock" double precision DEFAULT 0 NOT NULL,
  "sold_units" double precision DEFAULT 0 NOT NULL,
  "current_stock" double precision DEFAULT 0 NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "category_inventory_user_cat_idx" ON "category_inventory" ("user_uid", "category");
`;

async function ensureDatabaseSchema(): Promise<void> {
  if (!schemaBootstrapPromise) {
    schemaBootstrapPromise = pool
      .query(SCHEMA_SQL)
      .then(() => undefined)
      .catch((err) => {
        schemaBootstrapPromise = null;
        throw err;
      });
  }
  return schemaBootstrapPromise;
}

export async function withAutoSchema<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isUndefinedTableError(error)) {
      await ensureDatabaseSchema();
      return operation();
    }
    throw error;
  }
}
