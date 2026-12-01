import { Invoice, PaymentMethod, ProductCategory, ShiftRecord } from '../types/pos';

export function formatCurrency(amount: number, symbol = 'C$'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${symbol}${safe.toLocaleString('es-NI', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleDateString('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function formatTimeOnly(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  candy: 'Candy',
  popsicle: 'Popsicle',
  postres: 'Postres',
};

export const INVENTORY_CATEGORIES: ProductCategory[] = ['candy', 'popsicle', 'postres'];

export function normalizeProductCategory(raw?: string | null): ProductCategory {
  if (raw === 'postres') return 'postres';
  if (raw === 'candy' || raw === 'dulces' || raw === 'golosinas' || raw === 'paquetes') {
    return 'candy';
  }
  return 'popsicle';
}

export function formatStockUnits(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('es-NI', {
    minimumFractionDigits: Number.isInteger(safe) ? 0 : 1,
    maximumFractionDigits: 2,
  });
}

export function formatInvoiceCategoryTag(category?: ProductCategory): string {
  if (category === 'candy') return 'Venta Candy';
  if (category === 'postres') return 'Postres';
  return 'Popsicle';
}

export function getInvoiceOwnerLabel(
  invoice: Pick<Invoice, 'items' | 'ownerName'>,
  defaultOwner = 'Azira Arcia'
): string {
  const hasPostres = invoice.items.some((item) => item.category === 'postres');
  if (hasPostres) {
    const allPostres =
      invoice.items.length > 0 && invoice.items.every((item) => item.category === 'postres');
    if (allPostres) return 'Marianita';
    return `${defaultOwner} / Marianita`;
  }
  return invoice.ownerName || defaultOwner;
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  transferencia: 'Transferencia',
  mixto: 'Mixto',
};

export function padFolio(prefix: string, num: number): string {
  return `${prefix}-${String(num).padStart(5, '0')}`;
}

export function isSameDay(isoA: string, dateB: Date): boolean {
  const d = new Date(isoA);
  return (
    d.getFullYear() === dateB.getFullYear() &&
    d.getMonth() === dateB.getMonth() &&
    d.getDate() === dateB.getDate()
  );
}

export interface ShiftCategoryBreakdown {
  category: ProductCategory;
  label: string;
  units: number;
  total: number;
}

export interface ShiftProductBreakdown {
  key: string;
  name: string;
  category: ProductCategory;
  quantity: number;
  total: number;
}

export interface ShiftSalesBreakdown {
  categories: ShiftCategoryBreakdown[];
  products: ShiftProductBreakdown[];
  totalUnits: number;
  totalProductsAmount: number;
  byMethod: Record<PaymentMethod, number>;
  totalSales: number;
  invoiceCount: number;
  voidedCount: number;
}

export function computeShiftSalesBreakdown(
  shift: Pick<ShiftRecord, 'openedAt' | 'closedAt'> &
    Partial<Pick<ShiftRecord, 'status' | 'byMethod' | 'totalSales' | 'invoiceCount' | 'voidedCount'>>,
  invoices: Invoice[]
): ShiftSalesBreakdown {
  const openedMs = new Date(shift.openedAt).getTime();
  const closedMs = shift.closedAt ? new Date(shift.closedAt).getTime() : Number.MAX_SAFE_INTEGER;

  const categoryTotals: Record<ProductCategory, { units: number; total: number }> = {
    candy: { units: 0, total: 0 },
    popsicle: { units: 0, total: 0 },
    postres: { units: 0, total: 0 },
  };

  const byMethod: Record<PaymentMethod, number> = {
    efectivo: 0,
    tarjeta: 0,
    transferencia: 0,
    mixto: 0,
  };

  const productMap = new Map<string, ShiftProductBreakdown>();
  let totalUnits = 0;
  let totalProductsAmount = 0;
  let totalSales = 0;
  let invoiceCount = 0;
  let voidedCount = 0;

  for (const inv of invoices) {
    const invMs = new Date(inv.createdAt).getTime();
    if (invMs < openedMs || invMs > closedMs) continue;

    if (inv.status === 'anulada') {
      voidedCount += 1;
      continue;
    }
    if (inv.status !== 'emitida') continue;

    invoiceCount += 1;
    const invTotal = Number(inv.total) || 0;
    totalSales += invTotal;
    const method: PaymentMethod =
      inv.paymentMethod === 'tarjeta' ||
      inv.paymentMethod === 'transferencia' ||
      inv.paymentMethod === 'mixto'
        ? inv.paymentMethod
        : 'efectivo';
    byMethod[method] += invTotal;

    for (const item of inv.items) {
      const cat = normalizeProductCategory(item.category);
      const qty = Math.max(0, Number(item.quantity) || 0);
      const lineTotal = Number(item.lineTotal) || 0;

      categoryTotals[cat].units += qty;
      categoryTotals[cat].total += lineTotal;
      totalUnits += qty;
      totalProductsAmount += lineTotal;

      const key = `${cat}::${item.name.trim().toLowerCase()}`;
      const existing = productMap.get(key);
      if (existing) {
        existing.quantity += qty;
        existing.total += lineTotal;
      } else {
        productMap.set(key, {
          key,
          name: item.name,
          category: cat,
          quantity: qty,
          total: lineTotal,
        });
      }
    }
  }

  if (shift.status === 'cerrado' && invoiceCount === 0 && (shift.invoiceCount || 0) > 0) {
    totalSales = Number(shift.totalSales) || 0;
    invoiceCount = Number(shift.invoiceCount) || 0;
    voidedCount = Number(shift.voidedCount) || 0;
    if (shift.byMethod) {
      byMethod.efectivo = Number(shift.byMethod.efectivo) || 0;
      byMethod.tarjeta = Number(shift.byMethod.tarjeta) || 0;
      byMethod.transferencia = Number(shift.byMethod.transferencia) || 0;
      byMethod.mixto = Number(shift.byMethod.mixto) || 0;
    }
  }

  const categoryOrder: Record<ProductCategory, number> = {
    candy: 0,
    popsicle: 1,
    postres: 2,
  };

  const products = Array.from(productMap.values()).sort((a, b) => {
    const catDiff = categoryOrder[a.category] - categoryOrder[b.category];
    if (catDiff !== 0) return catDiff;
    return b.quantity - a.quantity || a.name.localeCompare(b.name, 'es');
  });

  const categories: ShiftCategoryBreakdown[] = INVENTORY_CATEGORIES.map((cat) => ({
    category: cat,
    label: CATEGORY_LABELS[cat],
    units: categoryTotals[cat].units,
    total: categoryTotals[cat].total,
  }));

  return {
    categories,
    products,
    totalUnits,
    totalProductsAmount,
    byMethod,
    totalSales,
    invoiceCount,
    voidedCount,
  };
}

export function exportInvoicesToCsv(invoices: Invoice[], currencySymbol: string): void {
  const headers = [
    'Folio',
    'Fecha',
    'Cliente',
    'RFC/NIT',
    'Estado',
    'Metodo Pago',
    'Subtotal',
    'Descuento',
    'Impuesto',
    'Total',
    'Articulos',
  ];

  const rows = invoices.map((inv) => [
    inv.folio,
    formatDateTime(inv.createdAt),
    `"${inv.customer.name.replace(/"/g, '""')}"`,
    `"${inv.customer.taxId.replace(/"/g, '""')}"`,
    inv.status === 'emitida' ? 'Emitida' : 'Anulada',
    PAYMENT_METHOD_LABELS[inv.paymentMethod],
    `${currencySymbol}${inv.subtotal.toFixed(2)}`,
    `${currencySymbol}${inv.discountAmount.toFixed(2)}`,
    `${currencySymbol}${inv.taxAmount.toFixed(2)}`,
    `${currencySymbol}${inv.total.toFixed(2)}`,
    inv.items.reduce((acc, item) => acc + item.quantity, 0),
  ]);

  const csvContent =
    '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `facturas_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
