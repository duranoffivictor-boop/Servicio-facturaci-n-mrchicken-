import { withAutoSchema } from './bootstrapSchema.ts';
import { getSupabaseClient, uploadProductImageFromDataUrl } from './supabaseClient.ts';
import type {
  BusinessSettings,
  CategoryInventoryRecord,
  Customer,
  Invoice,
  InvoiceItemSnapshot,
  InvoiceStatus,
  PaymentMethod,
  PrinterConnectionMode,
  Product,
  ProductCategory,
  ShiftRecord,
} from '../types/pos.ts';

export interface PersistedPosState {
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
  shifts: ShiftRecord[];
  settings: BusinessSettings;
  inventory?: CategoryInventoryRecord[];
}

const ALL_INVENTORY_CATEGORIES: ProductCategory[] = ['candy', 'popsicle', 'postres'];

function normalizeCategory(raw: string): ProductCategory {
  if (raw === 'postres') return 'postres';
  if (raw === 'candy' || raw === 'dulces' || raw === 'golosinas' || raw === 'paquetes') {
    return 'candy';
  }
  return 'popsicle';
}

interface ProductRow {
  row_id: number;
  external_id: string;
  sku: string;
  name: string;
  category: string;
  cost: number;
  price: number;
  unit: string;
  flavor_or_variant: string;
  image_url: string | null;
  active: boolean;
  sort_order: number;
}

interface CustomerRow {
  row_id: number;
  external_id: string;
  name: string;
  tax_id: string;
  phone: string;
  email: string;
  address: string;
  sort_order: number;
}

interface InvoiceRow {
  row_id: number;
  external_id: string;
  folio: string;
  created_at_iso: string;
  customer_json: Customer;
  items_json: InvoiceItemSnapshot[];
  subtotal: number;
  global_discount_percent: number;
  discount_amount: number;
  tax_enabled: boolean;
  tax_rate: number;
  tax_amount: number;
  total: number;
  payment_method: string;
  amount_paid: number;
  change_amount: number;
  notes: string;
  owner_name: string;
  archived_from_registry: boolean;
  status: string;
  printed_via: string;
  sort_order: number;
}

interface ShiftRow {
  row_id: number;
  external_id: string;
  folio: string;
  owner_name: string;
  opened_at_iso: string;
  closed_at_iso: string | null;
  opening_cash: number;
  counted_cash: number | null;
  expected_cash: number | null;
  difference: number | null;
  total_sales: number;
  invoice_count: number;
  voided_count: number;
  by_method_json: Record<PaymentMethod, number>;
  tax_total: number;
  notes: string;
  status: string;
  sort_order: number;
}

interface CategoryInventoryRow {
  category: string;
  initial_stock: number;
  sold_units: number;
  current_stock: number;
  updated_at: string;
}

async function syncExternalTable<T extends { external_id: string }>(
  table: 'products' | 'customers' | 'invoices' | 'shifts',
  userUid: string,
  rows: Array<T & { user_uid: string }>
): Promise<void> {
  const supabase = getSupabaseClient();

  if (rows.length > 0) {
    const { error: upsertErr } = await supabase
      .from(table)
      .upsert(rows, { onConflict: 'user_uid,external_id' });
    if (upsertErr) throw upsertErr;
  }

  const { data: existingRows, error: listErr } = await supabase
    .from(table)
    .select('external_id')
    .eq('user_uid', userUid);
  if (listErr) throw listErr;

  const keepIds = new Set(rows.map((r) => r.external_id));
  const staleIds = (existingRows || [])
    .map((r) => String((r as { external_id: string }).external_id))
    .filter((id) => !keepIds.has(id));

  if (staleIds.length > 0) {
    const { error: delErr } = await supabase
      .from(table)
      .delete()
      .eq('user_uid', userUid)
      .in('external_id', staleIds);
    if (delErr) throw delErr;
  }
}

export async function getPosStateForUser(userUid: string): Promise<PersistedPosState | null> {
  try {
    const supabase = getSupabaseClient();
    const [settingsRes, productRes, customerRes, invoiceRes, shiftRes, inventoryRes] =
      await withAutoSchema(() =>
        Promise.all([
          supabase
            .from('business_settings')
            .select('settings_json')
            .eq('user_uid', userUid)
            .limit(1)
            .maybeSingle(),
          supabase
            .from('products')
            .select('*')
            .eq('user_uid', userUid)
            .order('sort_order', { ascending: true })
            .order('row_id', { ascending: true }),
          supabase
            .from('customers')
            .select('*')
            .eq('user_uid', userUid)
            .order('sort_order', { ascending: true })
            .order('row_id', { ascending: true }),
          supabase
            .from('invoices')
            .select('*')
            .eq('user_uid', userUid)
            .order('sort_order', { ascending: true })
            .order('row_id', { ascending: true }),
          supabase
            .from('shifts')
            .select('*')
            .eq('user_uid', userUid)
            .order('sort_order', { ascending: true })
            .order('row_id', { ascending: true }),
          supabase
            .from('category_inventory')
            .select('*')
            .eq('user_uid', userUid),
        ])
      );

    if (settingsRes.error) throw settingsRes.error;
    if (productRes.error) throw productRes.error;
    if (customerRes.error) throw customerRes.error;
    if (invoiceRes.error) throw invoiceRes.error;
    if (shiftRes.error) throw shiftRes.error;
    if (inventoryRes.error) throw inventoryRes.error;

    const productRows = (productRes.data || []) as ProductRow[];
    const customerRows = (customerRes.data || []) as CustomerRow[];
    const invoiceRows = (invoiceRes.data || []) as InvoiceRow[];
    const shiftRows = (shiftRes.data || []) as ShiftRow[];
    const inventoryRows = (inventoryRes.data || []) as CategoryInventoryRow[];

    const hasAnyData =
      Boolean(settingsRes.data?.settings_json) ||
      productRows.length > 0 ||
      customerRows.length > 0 ||
      invoiceRows.length > 0 ||
      shiftRows.length > 0 ||
      inventoryRows.length > 0;

    if (!hasAnyData) {
      return null;
    }

    const mappedProducts: Product[] = productRows.map((row) => ({
      id: row.external_id,
      sku: row.sku,
      name: row.name,
      category: normalizeCategory(row.category),
      cost: Number(row.cost) || 0,
      price: Number(row.price) || 0,
      unit: row.unit,
      flavorOrVariant: row.flavor_or_variant,
      imageUrl: row.image_url ?? undefined,
      active: Boolean(row.active),
    }));

    const mappedCustomers: Customer[] = customerRows.map((row) => ({
      id: row.external_id,
      name: row.name,
      taxId: row.tax_id,
      phone: row.phone,
      email: row.email,
      address: row.address,
    }));

    const mappedInvoices: Invoice[] = invoiceRows.map((row) => ({
      id: row.external_id,
      folio: row.folio,
      createdAt: row.created_at_iso,
      customer: row.customer_json,
      items: row.items_json,
      subtotal: Number(row.subtotal) || 0,
      globalDiscountPercent: Number(row.global_discount_percent) || 0,
      discountAmount: Number(row.discount_amount) || 0,
      taxEnabled: Boolean(row.tax_enabled),
      taxRate: Number(row.tax_rate) || 0,
      taxAmount: Number(row.tax_amount) || 0,
      total: Number(row.total) || 0,
      paymentMethod: row.payment_method as PaymentMethod,
      amountPaid: Number(row.amount_paid) || 0,
      changeAmount: Number(row.change_amount) || 0,
      notes: row.notes,
      ownerName: row.owner_name,
      archivedFromRegistry: Boolean(row.archived_from_registry),
      status: row.status as InvoiceStatus,
      printedVia: row.printed_via as PrinterConnectionMode,
    }));

    const mappedShifts: ShiftRecord[] = shiftRows.map((row) => ({
      id: row.external_id,
      folio: row.folio,
      ownerName: row.owner_name,
      openedAt: row.opened_at_iso,
      closedAt: row.closed_at_iso,
      openingCash: Number(row.opening_cash) || 0,
      countedCash: row.counted_cash !== null ? Number(row.counted_cash) : null,
      expectedCash: row.expected_cash !== null ? Number(row.expected_cash) : null,
      difference: row.difference !== null ? Number(row.difference) : null,
      totalSales: Number(row.total_sales) || 0,
      invoiceCount: Number(row.invoice_count) || 0,
      voidedCount: Number(row.voided_count) || 0,
      byMethod: row.by_method_json,
      taxTotal: Number(row.tax_total) || 0,
      notes: row.notes,
      status: row.status === 'cerrado' ? 'cerrado' : 'abierto',
    }));

    const inventoryMap = new Map<ProductCategory, CategoryInventoryRecord>();
    for (const row of inventoryRows) {
      const cat = normalizeCategory(row.category);
      const initialStock = Math.max(0, Number(row.initial_stock) || 0);
      const soldUnits = Math.max(0, Number(row.sold_units) || 0);
      inventoryMap.set(cat, {
        category: cat,
        initialStock,
        soldUnits,
        currentStock: initialStock - soldUnits,
        updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
      });
    }

    const soldFromInvoices: Record<ProductCategory, number> = {
      candy: 0,
      popsicle: 0,
      postres: 0,
    };
    if (inventoryMap.size === 0) {
      for (const inv of mappedInvoices) {
        if (inv.status !== 'emitida') continue;
        for (const item of inv.items) {
          const cat = normalizeCategory(String(item.category || 'popsicle'));
          soldFromInvoices[cat] += Math.max(0, Number(item.quantity) || 0);
        }
      }
    }

    const mappedInventory: CategoryInventoryRecord[] = ALL_INVENTORY_CATEGORIES.map((cat) => {
      const existing = inventoryMap.get(cat);
      if (existing) return existing;
      const sold = soldFromInvoices[cat] || 0;
      return {
        category: cat,
        initialStock: 0,
        soldUnits: sold,
        currentStock: 0 - sold,
        updatedAt: new Date().toISOString(),
      };
    });

    return {
      products: mappedProducts,
      customers: mappedCustomers,
      invoices: mappedInvoices,
      shifts: mappedShifts,
      settings: settingsRes.data?.settings_json as BusinessSettings,
      inventory: mappedInventory,
    };
  } catch (error) {
    console.error('Supabase query failed in getPosStateForUser:', error);
    throw new Error('No se pudieron cargar los datos desde Supabase.', {
      cause: error,
    });
  }
}

export async function savePosStateForUser(
  userUid: string,
  state: PersistedPosState
): Promise<{ imageUrlOverrides: Record<string, string> }> {
  const imageUrlOverrides: Record<string, string> = {};

  try {
    const supabase = getSupabaseClient();
    const nowIso = new Date().toISOString();

    // Ensure any data:image/... product images are stored in Supabase Storage
    const normalizedProducts = await Promise.all(
      (Array.isArray(state.products) ? state.products : []).map(async (p, idx) => {
        let finalImageUrl: string | null = p.imageUrl ? String(p.imageUrl).trim() || null : null;
        if (finalImageUrl && finalImageUrl.startsWith('data:image/')) {
          try {
            const uploadedUrl = await uploadProductImageFromDataUrl(userUid, finalImageUrl);
            finalImageUrl = uploadedUrl;
            imageUrlOverrides[String(p.id)] = uploadedUrl;
          } catch (uploadErr) {
            console.warn('Could not migrate data URL image to Supabase Storage:', uploadErr);
          }
        }
        return {
          user_uid: userUid,
          external_id: String(p.id),
          sku: String(p.sku || ''),
          name: String(p.name || ''),
          category: normalizeCategory(String(p.category || 'popsicle')),
          cost: Number(p.cost) || 0,
          price: Number(p.price) || 0,
          unit: String(p.unit || 'Pieza'),
          flavor_or_variant: String(p.flavorOrVariant || ''),
          image_url: finalImageUrl,
          active: p.active !== false,
          sort_order: idx,
        };
      })
    );

    const normalizedCustomers = (Array.isArray(state.customers) ? state.customers : []).map(
      (c, idx) => ({
        user_uid: userUid,
        external_id: String(c.id),
        name: String(c.name || ''),
        tax_id: String(c.taxId || ''),
        phone: String(c.phone || ''),
        email: String(c.email || ''),
        address: String(c.address || ''),
        sort_order: idx,
      })
    );

    const normalizedInvoices = (Array.isArray(state.invoices) ? state.invoices : []).map(
      (inv, idx) => ({
        user_uid: userUid,
        external_id: String(inv.id),
        folio: String(inv.folio || ''),
        created_at_iso: String(inv.createdAt || nowIso),
        customer_json: inv.customer,
        items_json: Array.isArray(inv.items) ? inv.items : [],
        subtotal: Number(inv.subtotal) || 0,
        global_discount_percent: Number(inv.globalDiscountPercent) || 0,
        discount_amount: Number(inv.discountAmount) || 0,
        tax_enabled: Boolean(inv.taxEnabled),
        tax_rate: Number(inv.taxRate) || 0,
        tax_amount: Number(inv.taxAmount) || 0,
        total: Number(inv.total) || 0,
        payment_method: String(inv.paymentMethod || 'efectivo'),
        amount_paid: Number(inv.amountPaid) || 0,
        change_amount: Number(inv.changeAmount) || 0,
        notes: String(inv.notes || ''),
        owner_name: String(inv.ownerName || 'Azira Arcia'),
        archived_from_registry: Boolean(inv.archivedFromRegistry),
        status: inv.status === 'anulada' ? 'anulada' : 'emitida',
        printed_via: String(inv.printedVia || 'navegador'),
        sort_order: idx,
      })
    );

    const normalizedShifts = (Array.isArray(state.shifts) ? state.shifts : []).map((s, idx) => ({
      user_uid: userUid,
      external_id: String(s.id),
      folio: String(s.folio || ''),
      owner_name: String(s.ownerName || 'Azira Arcia'),
      opened_at_iso: String(s.openedAt || nowIso),
      closed_at_iso: s.closedAt ? String(s.closedAt) : null,
      opening_cash: Number(s.openingCash) || 0,
      counted_cash:
        s.countedCash !== null && s.countedCash !== undefined ? Number(s.countedCash) : null,
      expected_cash:
        s.expectedCash !== null && s.expectedCash !== undefined ? Number(s.expectedCash) : null,
      difference:
        s.difference !== null && s.difference !== undefined ? Number(s.difference) : null,
      total_sales: Number(s.totalSales) || 0,
      invoice_count: Number(s.invoiceCount) || 0,
      voided_count: Number(s.voidedCount) || 0,
      by_method_json: s.byMethod || { efectivo: 0, tarjeta: 0, transferencia: 0, mixto: 0 },
      tax_total: Number(s.taxTotal) || 0,
      notes: String(s.notes || ''),
      status: s.status === 'cerrado' ? 'cerrado' : 'abierto',
      sort_order: idx,
    }));

    const inventoryRows: Array<{
      user_uid: string;
      category: string;
      initial_stock: number;
      sold_units: number;
      current_stock: number;
      updated_at: string;
    }> = [];

    if (Array.isArray(state.inventory) && state.inventory.length > 0) {
      const normalizedByCat = new Map<
        ProductCategory,
        { initialStock: number; soldUnits: number }
      >();
      for (const rec of state.inventory) {
        const cat = normalizeCategory(String(rec.category || 'popsicle'));
        normalizedByCat.set(cat, {
          initialStock: Math.max(0, Number(rec.initialStock) || 0),
          soldUnits: Math.max(0, Number(rec.soldUnits) || 0),
        });
      }
      for (const cat of ALL_INVENTORY_CATEGORIES) {
        const entry = normalizedByCat.get(cat);
        if (!entry) continue;
        inventoryRows.push({
          user_uid: userUid,
          category: cat,
          initial_stock: entry.initialStock,
          sold_units: entry.soldUnits,
          current_stock: entry.initialStock - entry.soldUnits,
          updated_at: nowIso,
        });
      }
    }

    await withAutoSchema(async () => {
      if (state.settings && typeof state.settings === 'object') {
        const { error: settingsErr } = await supabase
          .from('business_settings')
          .upsert(
            {
              user_uid: userUid,
              settings_json: state.settings,
              updated_at: nowIso,
            },
            { onConflict: 'user_uid' }
          );
        if (settingsErr) throw settingsErr;
      }

      await Promise.all([
        syncExternalTable('products', userUid, normalizedProducts),
        syncExternalTable('customers', userUid, normalizedCustomers),
        syncExternalTable('invoices', userUid, normalizedInvoices),
        syncExternalTable('shifts', userUid, normalizedShifts),
        inventoryRows.length > 0
          ? supabase
              .from('category_inventory')
              .upsert(inventoryRows, { onConflict: 'user_uid,category' })
              .then(({ error }) => {
                if (error) throw error;
              })
          : Promise.resolve(),
      ]);
    });

    return { imageUrlOverrides };
  } catch (error) {
    console.error('Supabase write failed in savePosStateForUser:', error);
    throw new Error('No se pudieron guardar los datos en Supabase.', {
      cause: error,
    });
  }
}

export async function resetPosStateForUser(
  userUid: string,
  cleanState: PersistedPosState
): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    const nowIso = new Date().toISOString();

    await withAutoSchema(async () => {
      await Promise.all([
        supabase.from('products').delete().eq('user_uid', userUid).then(({ error }) => {
          if (error) throw error;
        }),
        supabase.from('customers').delete().eq('user_uid', userUid).then(({ error }) => {
          if (error) throw error;
        }),
        supabase.from('invoices').delete().eq('user_uid', userUid).then(({ error }) => {
          if (error) throw error;
        }),
        supabase.from('shifts').delete().eq('user_uid', userUid).then(({ error }) => {
          if (error) throw error;
        }),
        supabase.from('category_inventory').delete().eq('user_uid', userUid).then(({ error }) => {
          if (error) throw error;
        }),
        supabase.from('business_settings').delete().eq('user_uid', userUid).then(({ error }) => {
          if (error) throw error;
        }),
      ]);

      if (cleanState.settings && typeof cleanState.settings === 'object') {
        const { error: settingsErr } = await supabase.from('business_settings').insert({
          user_uid: userUid,
          settings_json: cleanState.settings,
          updated_at: nowIso,
        });
        if (settingsErr) throw settingsErr;
      }

      if (Array.isArray(cleanState.customers) && cleanState.customers.length > 0) {
        const { error: custErr } = await supabase.from('customers').insert(
          cleanState.customers.map((c, idx) => ({
            user_uid: userUid,
            external_id: String(c.id),
            name: String(c.name || ''),
            tax_id: String(c.taxId || ''),
            phone: String(c.phone || ''),
            email: String(c.email || ''),
            address: String(c.address || ''),
            sort_order: idx,
          }))
        );
        if (custErr) throw custErr;
      }

      const { error: invErr } = await supabase.from('category_inventory').insert(
        ALL_INVENTORY_CATEGORIES.map((cat) => ({
          user_uid: userUid,
          category: cat,
          initial_stock: 0,
          sold_units: 0,
          current_stock: 0,
          updated_at: nowIso,
        }))
      );
      if (invErr) throw invErr;
    });
  } catch (error) {
    console.error('Supabase reset failed in resetPosStateForUser:', error);
    throw new Error('No se pudo reiniciar la base de datos en Supabase.', {
      cause: error,
    });
  }
}
