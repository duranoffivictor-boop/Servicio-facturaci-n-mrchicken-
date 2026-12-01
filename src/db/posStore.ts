import { asc, eq } from 'drizzle-orm';
import { withAutoSchema } from './bootstrapSchema.ts';
import { db } from './index.ts';
import {
  businessSettings,
  categoryInventory,
  customers,
  invoices,
  products,
  shifts,
} from './schema.ts';
import type {
  BusinessSettings,
  CategoryInventoryRecord,
  Customer,
  Invoice,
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

export async function getPosStateForUser(userUid: string): Promise<PersistedPosState | null> {
  try {
    const [settingsRows, productRows, customerRows, invoiceRows, shiftRows, inventoryRows] =
      await withAutoSchema(() =>
        Promise.all([
          db
            .select()
            .from(businessSettings)
            .where(eq(businessSettings.userUid, userUid))
            .limit(1),
          db
            .select()
            .from(products)
            .where(eq(products.userUid, userUid))
            .orderBy(asc(products.sortOrder), asc(products.rowId)),
          db
            .select()
            .from(customers)
            .where(eq(customers.userUid, userUid))
            .orderBy(asc(customers.sortOrder), asc(customers.rowId)),
          db
            .select()
            .from(invoices)
            .where(eq(invoices.userUid, userUid))
            .orderBy(asc(invoices.sortOrder), asc(invoices.rowId)),
          db
            .select()
            .from(shifts)
            .where(eq(shifts.userUid, userUid))
            .orderBy(asc(shifts.sortOrder), asc(shifts.rowId)),
          db
            .select()
            .from(categoryInventory)
            .where(eq(categoryInventory.userUid, userUid)),
        ])
      );

    const hasAnyData =
      settingsRows.length > 0 ||
      productRows.length > 0 ||
      customerRows.length > 0 ||
      invoiceRows.length > 0 ||
      shiftRows.length > 0 ||
      inventoryRows.length > 0;

    if (!hasAnyData) {
      return null;
    }

    const mappedProducts: Product[] = productRows.map((row) => ({
      id: row.externalId,
      sku: row.sku,
      name: row.name,
      category: normalizeCategory(row.category),
      cost: Number(row.cost) || 0,
      price: Number(row.price) || 0,
      unit: row.unit,
      flavorOrVariant: row.flavorOrVariant,
      imageUrl: row.imageUrl ?? undefined,
      active: Boolean(row.active),
    }));

    const mappedCustomers: Customer[] = customerRows.map((row) => ({
      id: row.externalId,
      name: row.name,
      taxId: row.taxId,
      phone: row.phone,
      email: row.email,
      address: row.address,
    }));

    const mappedInvoices: Invoice[] = invoiceRows.map((row) => ({
      id: row.externalId,
      folio: row.folio,
      createdAt: row.createdAtIso,
      customer: row.customerJson,
      items: row.itemsJson,
      subtotal: Number(row.subtotal) || 0,
      globalDiscountPercent: Number(row.globalDiscountPercent) || 0,
      discountAmount: Number(row.discountAmount) || 0,
      taxEnabled: Boolean(row.taxEnabled),
      taxRate: Number(row.taxRate) || 0,
      taxAmount: Number(row.taxAmount) || 0,
      total: Number(row.total) || 0,
      paymentMethod: row.paymentMethod as PaymentMethod,
      amountPaid: Number(row.amountPaid) || 0,
      changeAmount: Number(row.changeAmount) || 0,
      notes: row.notes,
      ownerName: row.ownerName,
      archivedFromRegistry: Boolean(row.archivedFromRegistry),
      status: row.status as InvoiceStatus,
      printedVia: row.printedVia as PrinterConnectionMode,
    }));

    const mappedShifts: ShiftRecord[] = shiftRows.map((row) => ({
      id: row.externalId,
      folio: row.folio,
      ownerName: row.ownerName,
      openedAt: row.openedAtIso,
      closedAt: row.closedAtIso,
      openingCash: Number(row.openingCash) || 0,
      countedCash: row.countedCash !== null ? Number(row.countedCash) : null,
      expectedCash: row.expectedCash !== null ? Number(row.expectedCash) : null,
      difference: row.difference !== null ? Number(row.difference) : null,
      totalSales: Number(row.totalSales) || 0,
      invoiceCount: Number(row.invoiceCount) || 0,
      voidedCount: Number(row.voidedCount) || 0,
      byMethod: row.byMethodJson,
      taxTotal: Number(row.taxTotal) || 0,
      notes: row.notes,
      status: row.status === 'cerrado' ? 'cerrado' : 'abierto',
    }));

    const inventoryMap = new Map<ProductCategory, CategoryInventoryRecord>();
    for (const row of inventoryRows) {
      const cat = normalizeCategory(row.category);
      const initialStock = Math.max(0, Number(row.initialStock) || 0);
      const soldUnits = Math.max(0, Number(row.soldUnits) || 0);
      inventoryMap.set(cat, {
        category: cat,
        initialStock,
        soldUnits,
        currentStock: initialStock - soldUnits,
        updatedAt: row.updatedAt ? row.updatedAt.toISOString() : new Date().toISOString(),
      });
    }

    // If inventory rows haven't been initialized yet, derive initial sold counts from emitted invoices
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
      settings: settingsRows[0]?.settingsJson as BusinessSettings,
      inventory: mappedInventory,
    };
  } catch (error) {
    console.error('Database query failed in getPosStateForUser:', error);
    throw new Error('No se pudieron cargar los datos desde la base de datos.', {
      cause: error,
    });
  }
}

export async function savePosStateForUser(
  userUid: string,
  state: PersistedPosState
): Promise<void> {
  try {
    await withAutoSchema(() =>
      db.transaction(async (tx) => {
      if (state.settings && typeof state.settings === 'object') {
        await tx
          .insert(businessSettings)
          .values({
            userUid,
            settingsJson: state.settings,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: businessSettings.userUid,
            set: {
              settingsJson: state.settings,
              updatedAt: new Date(),
            },
          });
      }

      await tx.delete(products).where(eq(products.userUid, userUid));
      if (Array.isArray(state.products) && state.products.length > 0) {
        await tx.insert(products).values(
          state.products.map((p, idx) => ({
            userUid,
            externalId: String(p.id),
            sku: String(p.sku || ''),
            name: String(p.name || ''),
            category: normalizeCategory(String(p.category || 'popsicle')),
            cost: Number(p.cost) || 0,
            price: Number(p.price) || 0,
            unit: String(p.unit || 'Pieza'),
            flavorOrVariant: String(p.flavorOrVariant || ''),
            imageUrl: p.imageUrl ? String(p.imageUrl) : null,
            active: p.active !== false,
            sortOrder: idx,
          }))
        );
      }

      await tx.delete(customers).where(eq(customers.userUid, userUid));
      if (Array.isArray(state.customers) && state.customers.length > 0) {
        await tx.insert(customers).values(
          state.customers.map((c, idx) => ({
            userUid,
            externalId: String(c.id),
            name: String(c.name || ''),
            taxId: String(c.taxId || ''),
            phone: String(c.phone || ''),
            email: String(c.email || ''),
            address: String(c.address || ''),
            sortOrder: idx,
          }))
        );
      }

      await tx.delete(invoices).where(eq(invoices.userUid, userUid));
      if (Array.isArray(state.invoices) && state.invoices.length > 0) {
        await tx.insert(invoices).values(
          state.invoices.map((inv, idx) => ({
            userUid,
            externalId: String(inv.id),
            folio: String(inv.folio || ''),
            createdAtIso: String(inv.createdAt || new Date().toISOString()),
            customerJson: inv.customer,
            itemsJson: Array.isArray(inv.items) ? inv.items : [],
            subtotal: Number(inv.subtotal) || 0,
            globalDiscountPercent: Number(inv.globalDiscountPercent) || 0,
            discountAmount: Number(inv.discountAmount) || 0,
            taxEnabled: Boolean(inv.taxEnabled),
            taxRate: Number(inv.taxRate) || 0,
            taxAmount: Number(inv.taxAmount) || 0,
            total: Number(inv.total) || 0,
            paymentMethod: String(inv.paymentMethod || 'efectivo'),
            amountPaid: Number(inv.amountPaid) || 0,
            changeAmount: Number(inv.changeAmount) || 0,
            notes: String(inv.notes || ''),
            ownerName: String(inv.ownerName || 'Azira Arcia'),
            archivedFromRegistry: Boolean(inv.archivedFromRegistry),
            status: inv.status === 'anulada' ? 'anulada' : 'emitida',
            printedVia: String(inv.printedVia || 'navegador'),
            sortOrder: idx,
          }))
        );
      }

      await tx.delete(shifts).where(eq(shifts.userUid, userUid));
      if (Array.isArray(state.shifts) && state.shifts.length > 0) {
        await tx.insert(shifts).values(
          state.shifts.map((s, idx) => ({
            userUid,
            externalId: String(s.id),
            folio: String(s.folio || ''),
            ownerName: String(s.ownerName || 'Azira Arcia'),
            openedAtIso: String(s.openedAt || new Date().toISOString()),
            closedAtIso: s.closedAt ? String(s.closedAt) : null,
            openingCash: Number(s.openingCash) || 0,
            countedCash: s.countedCash !== null && s.countedCash !== undefined ? Number(s.countedCash) : null,
            expectedCash: s.expectedCash !== null && s.expectedCash !== undefined ? Number(s.expectedCash) : null,
            difference: s.difference !== null && s.difference !== undefined ? Number(s.difference) : null,
            totalSales: Number(s.totalSales) || 0,
            invoiceCount: Number(s.invoiceCount) || 0,
            voidedCount: Number(s.voidedCount) || 0,
            byMethodJson: s.byMethod || { efectivo: 0, tarjeta: 0, transferencia: 0, mixto: 0 },
            taxTotal: Number(s.taxTotal) || 0,
            notes: String(s.notes || ''),
            status: s.status === 'cerrado' ? 'cerrado' : 'abierto',
            sortOrder: idx,
          }))
        );
      }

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
          const currentStock = entry.initialStock - entry.soldUnits;
          await tx
            .insert(categoryInventory)
            .values({
              userUid,
              category: cat,
              initialStock: entry.initialStock,
              soldUnits: entry.soldUnits,
              currentStock,
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [categoryInventory.userUid, categoryInventory.category],
              set: {
                initialStock: entry.initialStock,
                soldUnits: entry.soldUnits,
                currentStock,
                updatedAt: new Date(),
              },
            });
        }
      }
      })
    );
  } catch (error) {
    console.error('Database write failed in savePosStateForUser:', error);
    throw new Error('No se pudieron guardar los datos en la base de datos.', {
      cause: error,
    });
  }
}

export async function resetPosStateForUser(
  userUid: string,
  cleanState: PersistedPosState
): Promise<void> {
  try {
    await withAutoSchema(() =>
      db.transaction(async (tx) => {
        await tx.delete(products).where(eq(products.userUid, userUid));
        await tx.delete(customers).where(eq(customers.userUid, userUid));
        await tx.delete(invoices).where(eq(invoices.userUid, userUid));
        await tx.delete(shifts).where(eq(shifts.userUid, userUid));
        await tx.delete(categoryInventory).where(eq(categoryInventory.userUid, userUid));
        await tx.delete(businessSettings).where(eq(businessSettings.userUid, userUid));

        if (cleanState.settings && typeof cleanState.settings === 'object') {
          await tx.insert(businessSettings).values({
            userUid,
            settingsJson: cleanState.settings,
            updatedAt: new Date(),
          });
        }

        if (Array.isArray(cleanState.customers) && cleanState.customers.length > 0) {
          await tx.insert(customers).values(
            cleanState.customers.map((c, idx) => ({
              userUid,
              externalId: String(c.id),
              name: String(c.name || ''),
              taxId: String(c.taxId || ''),
              phone: String(c.phone || ''),
              email: String(c.email || ''),
              address: String(c.address || ''),
              sortOrder: idx,
            }))
          );
        }

        const now = new Date();
        for (const cat of ALL_INVENTORY_CATEGORIES) {
          await tx.insert(categoryInventory).values({
            userUid,
            category: cat,
            initialStock: 0,
            soldUnits: 0,
            currentStock: 0,
            updatedAt: now,
          });
        }
      })
    );
  } catch (error) {
    console.error('Database reset failed in resetPosStateForUser:', error);
    throw new Error('No se pudo reiniciar la base de datos del sistema.', {
      cause: error,
    });
  }
}
