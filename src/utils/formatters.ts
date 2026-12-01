import { Invoice, PaymentMethod, ProductCategory } from '../types/pos';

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
