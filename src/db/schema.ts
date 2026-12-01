import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  BusinessSettings,
  Customer,
  InvoiceItemSnapshot,
  PaymentMethod,
} from '../types/pos.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const appCredentials = pgTable('app_credentials', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .notNull()
    .unique()
    .references(() => users.uid, { onDelete: 'cascade' }),
  username: text('username').notNull(),
  salt: text('salt').notNull(),
  hash: text('hash').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const authSessions = pgTable('auth_sessions', {
  id: serial('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  userUid: text('user_uid')
    .notNull()
    .references(() => users.uid, { onDelete: 'cascade' }),
  username: text('username').notNull(),
  ownerName: text('owner_name').notNull().default('Azira Arcia'),
  authMethod: text('auth_method').notNull().default('direct'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at').notNull(),
});

export const printerRelays = pgTable('printer_relays', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .notNull()
    .unique()
    .references(() => users.uid, { onDelete: 'cascade' }),
  relayKey: text('relay_key').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const businessSettings = pgTable('business_settings', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .notNull()
    .unique()
    .references(() => users.uid, { onDelete: 'cascade' }),
  settingsJson: jsonb('settings_json').$type<BusinessSettings>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const products = pgTable(
  'products',
  {
    rowId: serial('row_id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    cost: doublePrecision('cost').notNull().default(0),
    price: doublePrecision('price').notNull().default(0),
    unit: text('unit').notNull().default('Pieza'),
    flavorOrVariant: text('flavor_or_variant').notNull().default(''),
    imageUrl: text('image_url'),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('products_user_external_idx').on(table.userUid, table.externalId),
  ]
);

export const customers = pgTable(
  'customers',
  {
    rowId: serial('row_id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    name: text('name').notNull(),
    taxId: text('tax_id').notNull().default(''),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    address: text('address').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('customers_user_external_idx').on(table.userUid, table.externalId),
  ]
);

export const invoices = pgTable(
  'invoices',
  {
    rowId: serial('row_id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    folio: text('folio').notNull(),
    createdAtIso: text('created_at_iso').notNull(),
    customerJson: jsonb('customer_json').$type<Customer>().notNull(),
    itemsJson: jsonb('items_json').$type<InvoiceItemSnapshot[]>().notNull(),
    subtotal: doublePrecision('subtotal').notNull().default(0),
    globalDiscountPercent: doublePrecision('global_discount_percent').notNull().default(0),
    discountAmount: doublePrecision('discount_amount').notNull().default(0),
    taxEnabled: boolean('tax_enabled').notNull().default(false),
    taxRate: doublePrecision('tax_rate').notNull().default(0),
    taxAmount: doublePrecision('tax_amount').notNull().default(0),
    total: doublePrecision('total').notNull().default(0),
    paymentMethod: text('payment_method').notNull(),
    amountPaid: doublePrecision('amount_paid').notNull().default(0),
    changeAmount: doublePrecision('change_amount').notNull().default(0),
    notes: text('notes').notNull().default(''),
    ownerName: text('owner_name').notNull().default('Azira Arcia'),
    archivedFromRegistry: boolean('archived_from_registry').notNull().default(false),
    status: text('status').notNull().default('emitida'),
    printedVia: text('printed_via').notNull().default('navegador'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('invoices_user_external_idx').on(table.userUid, table.externalId),
  ]
);

export const shifts = pgTable(
  'shifts',
  {
    rowId: serial('row_id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    folio: text('folio').notNull(),
    ownerName: text('owner_name').notNull(),
    openedAtIso: text('opened_at_iso').notNull(),
    closedAtIso: text('closed_at_iso'),
    openingCash: doublePrecision('opening_cash').notNull().default(0),
    countedCash: doublePrecision('counted_cash'),
    expectedCash: doublePrecision('expected_cash'),
    difference: doublePrecision('difference'),
    totalSales: doublePrecision('total_sales').notNull().default(0),
    invoiceCount: integer('invoice_count').notNull().default(0),
    voidedCount: integer('voided_count').notNull().default(0),
    byMethodJson: jsonb('by_method_json').$type<Record<PaymentMethod, number>>().notNull(),
    taxTotal: doublePrecision('tax_total').notNull().default(0),
    notes: text('notes').notNull().default(''),
    status: text('status').notNull().default('abierto'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('shifts_user_external_idx').on(table.userUid, table.externalId),
  ]
);

export const categoryInventory = pgTable(
  'category_inventory',
  {
    rowId: serial('row_id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    initialStock: doublePrecision('initial_stock').notNull().default(0),
    soldUnits: doublePrecision('sold_units').notNull().default(0),
    currentStock: doublePrecision('current_stock').notNull().default(0),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('category_inventory_user_cat_idx').on(table.userUid, table.category),
  ]
);

export const usersRelations = relations(users, ({ one, many }) => ({
  appCredential: one(appCredentials, {
    fields: [users.uid],
    references: [appCredentials.userUid],
  }),
  printerRelay: one(printerRelays, {
    fields: [users.uid],
    references: [printerRelays.userUid],
  }),
  settings: one(businessSettings, {
    fields: [users.uid],
    references: [businessSettings.userUid],
  }),
  products: many(products),
  customers: many(customers),
  invoices: many(invoices),
  shifts: many(shifts),
  authSessions: many(authSessions),
  categoryInventory: many(categoryInventory),
}));

export const appCredentialsRelations = relations(appCredentials, ({ one }) => ({
  user: one(users, {
    fields: [appCredentials.userUid],
    references: [users.uid],
  }),
}));

export const authSessionsRelations = relations(authSessions, ({ one }) => ({
  user: one(users, {
    fields: [authSessions.userUid],
    references: [users.uid],
  }),
}));

export const printerRelaysRelations = relations(printerRelays, ({ one }) => ({
  user: one(users, {
    fields: [printerRelays.userUid],
    references: [users.uid],
  }),
}));

export const businessSettingsRelations = relations(businessSettings, ({ one }) => ({
  user: one(users, {
    fields: [businessSettings.userUid],
    references: [users.uid],
  }),
}));

export const productsRelations = relations(products, ({ one }) => ({
  user: one(users, {
    fields: [products.userUid],
    references: [users.uid],
  }),
}));

export const customersRelations = relations(customers, ({ one }) => ({
  user: one(users, {
    fields: [customers.userUid],
    references: [users.uid],
  }),
}));

export const invoicesRelations = relations(invoices, ({ one }) => ({
  user: one(users, {
    fields: [invoices.userUid],
    references: [users.uid],
  }),
}));

export const shiftsRelations = relations(shifts, ({ one }) => ({
  user: one(users, {
    fields: [shifts.userUid],
    references: [users.uid],
  }),
}));

export const categoryInventoryRelations = relations(categoryInventory, ({ one }) => ({
  user: one(users, {
    fields: [categoryInventory.userUid],
    references: [users.uid],
  }),
}));

