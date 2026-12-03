import { jsPDF } from 'jspdf';
import type { BusinessSettings, Invoice, PrinterPaperWidth, ShiftRecord } from '../types/pos';
import {
  CATEGORY_LABELS,
  computeShiftSalesBreakdown,
  formatCurrency,
  formatDateTime,
  formatInvoiceCategoryTag,
  getInvoiceOwnerLabel,
  PAYMENT_METHOD_LABELS,
} from './formatters';

export type ThermalPdfWidth = '58mm' | '80mm';

export function resolveThermalPdfWidth(paperWidth: PrinterPaperWidth): ThermalPdfWidth {
  return paperWidth === '58mm' ? '58mm' : '80mm';
}

function sanitizePdfText(input: string): string {
  return String(input || '')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/•/g, '*')
    .replace(/…/g, '...')
    // Keep printable ASCII and Latin-1 (Spanish accents, ñ, ¿, ¡, ·)
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

interface PdfStyleMetrics {
  widthMm: number;
  marginX: number;
  contentWidth: number;
  topMargin: number;
  bottomMargin: number;
  fontTitle: number;
  fontBody: number;
  fontSmall: number;
  fontTotal: number;
  lineTitle: number;
  lineBody: number;
  lineSmall: number;
  lineTotal: number;
}

function getMetrics(thermalWidth: ThermalPdfWidth): PdfStyleMetrics {
  if (thermalWidth === '58mm') {
    return {
      widthMm: 58,
      marginX: 3,
      contentWidth: 52,
      topMargin: 5,
      bottomMargin: 6,
      fontTitle: 9.5,
      fontBody: 7.5,
      fontSmall: 6.5,
      fontTotal: 9.2,
      lineTitle: 4.1,
      lineBody: 3.3,
      lineSmall: 2.9,
      lineTotal: 4.2,
    };
  }
  return {
    widthMm: 80,
    marginX: 4,
    contentWidth: 72,
    topMargin: 6,
    bottomMargin: 7,
    fontTitle: 11,
    fontBody: 8.5,
    fontSmall: 7.5,
    fontTotal: 10.5,
    lineTitle: 4.8,
    lineBody: 3.8,
    lineSmall: 3.3,
    lineTotal: 4.8,
  };
}

class ThermalTicketWriter {
  private doc: jsPDF;
  private m: PdfStyleMetrics;
  private dryRun: boolean;
  public y: number;

  constructor(doc: jsPDF, metrics: PdfStyleMetrics, dryRun: boolean) {
    this.doc = doc;
    this.m = metrics;
    this.dryRun = dryRun;
    this.y = metrics.topMargin;
  }

  private setFont(size: number, bold = false) {
    this.doc.setFont('courier', bold ? 'bold' : 'normal');
    this.doc.setFontSize(size);
  }

  space(mm: number) {
    this.y += mm;
  }

  centerText(raw: string, opts?: { size?: 'title' | 'body' | 'small'; bold?: boolean }) {
    const text = sanitizePdfText(raw).trim();
    if (!text) return;
    const sizeType = opts?.size || 'body';
    const fontSize =
      sizeType === 'title' ? this.m.fontTitle : sizeType === 'small' ? this.m.fontSmall : this.m.fontBody;
    const lineH =
      sizeType === 'title' ? this.m.lineTitle : sizeType === 'small' ? this.m.lineSmall : this.m.lineBody;

    this.setFont(fontSize, Boolean(opts?.bold));
    const lines = this.doc.splitTextToSize(text, this.m.contentWidth) as string[];
    const centerX = this.m.widthMm / 2;

    for (const line of lines) {
      if (!this.dryRun) {
        this.doc.text(line, centerX, this.y, { align: 'center', baseline: 'top' });
      }
      this.y += lineH;
    }
  }

  leftText(
    raw: string,
    opts?: { size?: 'body' | 'small'; bold?: boolean; indentMm?: number }
  ) {
    const text = sanitizePdfText(raw).trim();
    if (!text) return;
    const sizeType = opts?.size || 'body';
    const indent = opts?.indentMm || 0;
    const fontSize = sizeType === 'small' ? this.m.fontSmall : this.m.fontBody;
    const lineH = sizeType === 'small' ? this.m.lineSmall : this.m.lineBody;

    this.setFont(fontSize, Boolean(opts?.bold));
    const lines = this.doc.splitTextToSize(text, Math.max(12, this.m.contentWidth - indent)) as string[];

    for (const line of lines) {
      if (!this.dryRun) {
        this.doc.text(line, this.m.marginX + indent, this.y, { align: 'left', baseline: 'top' });
      }
      this.y += lineH;
    }
  }

  keyValue(
    rawLeft: string,
    rawRight: string,
    opts?: { size?: 'body' | 'small' | 'total'; bold?: boolean; indentMm?: number }
  ) {
    const left = sanitizePdfText(rawLeft).trim();
    const right = sanitizePdfText(rawRight).trim();
    const sizeType = opts?.size || 'body';
    const indent = opts?.indentMm || 0;
    const fontSize =
      sizeType === 'total'
        ? this.m.fontTotal
        : sizeType === 'small'
        ? this.m.fontSmall
        : this.m.fontBody;
    const lineH =
      sizeType === 'total'
        ? this.m.lineTotal
        : sizeType === 'small'
        ? this.m.lineSmall
        : this.m.lineBody;

    this.setFont(fontSize, Boolean(opts?.bold));
    const rightWidth = right ? this.doc.getTextWidth(right) : 0;
    const gap = right ? 2 : 0;
    const maxLeftW = Math.max(12, this.m.contentWidth - indent - rightWidth - gap);
    const leftLines = left ? (this.doc.splitTextToSize(left, maxLeftW) as string[]) : [''];

    leftLines.forEach((line, idx) => {
      if (!this.dryRun) {
        this.doc.text(line, this.m.marginX + indent, this.y, { align: 'left', baseline: 'top' });
        if (idx === 0 && right) {
          this.doc.text(right, this.m.widthMm - this.m.marginX, this.y, {
            align: 'right',
            baseline: 'top',
          });
        }
      }
      this.y += lineH;
    });
  }

  dashedRule() {
    this.y += 1.4;
    if (!this.dryRun) {
      this.doc.setDrawColor(60, 60, 60);
      this.doc.setLineWidth(0.2);
      this.doc.setLineDashPattern([1.2, 1.2], 0);
      this.doc.line(this.m.marginX, this.y, this.m.widthMm - this.m.marginX, this.y);
      this.doc.setLineDashPattern([], 0);
    }
    this.y += 2.0;
  }

  solidRule(thick = false) {
    this.y += 1.4;
    if (!this.dryRun) {
      this.doc.setDrawColor(15, 15, 15);
      this.doc.setLineWidth(thick ? 0.45 : 0.25);
      this.doc.setLineDashPattern([], 0);
      this.doc.line(this.m.marginX, this.y, this.m.widthMm - this.m.marginX, this.y);
    }
    this.y += 2.0;
  }
}

function buildThermalPdfDocument(
  thermalWidth: ThermalPdfWidth,
  render: (w: ThermalTicketWriter) => void
): jsPDF {
  const m = getMetrics(thermalWidth);

  // Pass 1: Measure exact height required so the thermal roll PDF fits seamlessly in 1 continuous ticket
  const measureDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [m.widthMm, 260],
  });
  const measureWriter = new ThermalTicketWriter(measureDoc, m, true);
  render(measureWriter);

  // Guarantee height > width so jsPDF never swaps portrait orientation
  const finalHeightMm = Math.max(m.widthMm + 20, Math.ceil(measureWriter.y + m.bottomMargin));

  // Pass 2: Render crisp vector text onto the exact thermal page size
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [m.widthMm, finalHeightMm],
    compress: true,
  });
  doc.setTextColor(0, 0, 0);

  const writer = new ThermalTicketWriter(doc, m, false);
  render(writer);
  return doc;
}

export function downloadInvoicePdf(
  invoice: Invoice,
  settings: BusinessSettings,
  paperWidthOverride?: ThermalPdfWidth
): void {
  const thermalWidth = paperWidthOverride || resolveThermalPdfWidth(settings.paperWidth);

  const doc = buildThermalPdfDocument(thermalWidth, (w) => {
    if (settings.showLogoOnTicket) {
      w.centerText(settings.businessName, { size: 'title', bold: true });
    }
    if (settings.tagline) {
      w.centerText(settings.tagline, { size: 'small' });
    }
    if (settings.taxId) {
      w.centerText(settings.taxId, { size: 'small' });
    }
    if (settings.address) {
      w.centerText(settings.address, { size: 'small' });
    }

    w.dashedRule();

    w.keyValue(
      `TICKET: ${invoice.folio}`,
      invoice.status === 'anulada' ? 'ANULADA' : 'PAGADA',
      { bold: true }
    );
    w.leftText(`Dueña: ${getInvoiceOwnerLabel(invoice)}`, { bold: true });
    w.leftText(`Fecha: ${formatDateTime(invoice.createdAt)}`, { size: 'small' });
    w.leftText(`Cliente: ${invoice.customer.name}`, { size: 'small' });
    if (invoice.customer.taxId && invoice.customer.taxId !== '000000000') {
      w.leftText(`ID Fiscal: ${invoice.customer.taxId}`, { size: 'small' });
    }

    w.dashedRule();
    w.keyValue('CANT / ARTÍCULO', 'IMPORTE', { size: 'small', bold: true });
    w.dashedRule();

    for (const item of invoice.items) {
      w.keyValue(
        `${item.quantity}x ${item.name}`,
        formatCurrency(item.lineTotal, settings.currencySymbol),
        { bold: true }
      );
      const disc = item.discountPercent > 0 ? ` · -${item.discountPercent}%` : '';
      w.leftText(
        `${formatInvoiceCategoryTag(item.category)} · ${formatCurrency(
          item.unitPrice,
          settings.currencySymbol
        )} c/u${disc}`,
        { size: 'small', indentMm: 2.5 }
      );
      w.space(0.8);
    }

    w.dashedRule();
    w.keyValue('Subtotal:', formatCurrency(invoice.subtotal, settings.currencySymbol));
    if (invoice.discountAmount > 0) {
      w.keyValue(
        `Descuento (${invoice.globalDiscountPercent}%):`,
        `-${formatCurrency(invoice.discountAmount, settings.currencySymbol)}`
      );
    }
    if (invoice.taxEnabled && invoice.taxAmount > 0) {
      w.keyValue(
        `Impuesto (${invoice.taxRate}%):`,
        formatCurrency(invoice.taxAmount, settings.currencySymbol)
      );
    }

    w.solidRule(true);
    w.keyValue('TOTAL:', formatCurrency(invoice.total, settings.currencySymbol), {
      size: 'total',
      bold: true,
    });

    w.dashedRule();
    w.keyValue('Pago:', PAYMENT_METHOD_LABELS[invoice.paymentMethod], { bold: true });
    if (
      (invoice.paymentMethod === 'efectivo' || invoice.paymentMethod === 'mixto') &&
      invoice.amountPaid > 0
    ) {
      w.keyValue('Recibido:', formatCurrency(invoice.amountPaid, settings.currencySymbol), {
        size: 'small',
      });
      w.keyValue('Cambio:', formatCurrency(invoice.changeAmount, settings.currencySymbol), {
        size: 'small',
      });
    }
    if (invoice.notes) {
      w.space(0.8);
      w.leftText(`Nota: ${invoice.notes}`, { size: 'small' });
    }

    w.dashedRule();
    w.space(0.6);
    w.centerText('Gracias por su compra', { bold: true });
    if (
      settings.footerMessage &&
      settings.footerMessage.trim().toLowerCase() !== 'gracias por su compra'
    ) {
      w.centerText(settings.footerMessage, { size: 'small' });
    }
    w.centerText(settings.businessName, { size: 'small', bold: true });
  });

  const safeFolio = invoice.folio.replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`Factura_${safeFolio}_${thermalWidth}.pdf`);
}

export function downloadShiftReportPdf(
  shift: ShiftRecord,
  settings: BusinessSettings,
  invoices: Invoice[] = [],
  paperWidthOverride?: ThermalPdfWidth
): void {
  const thermalWidth = paperWidthOverride || resolveThermalPdfWidth(settings.paperWidth);
  const breakdown = computeShiftSalesBreakdown(shift, invoices);

  const doc = buildThermalPdfDocument(thermalWidth, (w) => {
    w.centerText(settings.businessName, { size: 'title', bold: true });
    w.centerText(
      shift.status === 'abierto' ? 'REPORTE DE APERTURA DE TURNO' : 'REPORTE DE CIERRE DE VENTAS',
      { bold: true }
    );
    w.centerText(`Folio: ${shift.folio}`, { size: 'small', bold: true });

    w.solidRule(true);

    w.leftText(`Dueña: ${shift.ownerName}`, { bold: true });
    w.leftText(`Apertura: ${formatDateTime(shift.openedAt)}`, { size: 'small' });
    if (shift.closedAt) {
      w.leftText(`Cierre: ${formatDateTime(shift.closedAt)}`, { size: 'small' });
    }

    w.dashedRule();

    w.keyValue('Fondo inicial:', formatCurrency(shift.openingCash, settings.currencySymbol));
    w.keyValue('Facturas emitidas:', String(breakdown.invoiceCount));
    w.keyValue('Facturas anuladas:', String(breakdown.voidedCount));

    if (breakdown.products.length > 0) {
      w.dashedRule();
      w.leftText('PRODUCTOS FACTURADOS:', { bold: true });
      w.space(0.6);
      for (const prod of breakdown.products) {
        w.keyValue(
          `${prod.quantity}x ${prod.name}`,
          formatCurrency(prod.total, settings.currencySymbol),
          { bold: true }
        );
        w.leftText(`[${CATEGORY_LABELS[prod.category]}]`, { size: 'small', indentMm: 2.5 });
        w.space(0.5);
      }
    }

    w.dashedRule();
    w.leftText('TOTAL POR CATEGORÍA:', { bold: true });
    w.space(0.4);
    for (const cat of breakdown.categories) {
      w.keyValue(
        `${cat.label} (${cat.units} u.):`,
        formatCurrency(cat.total, settings.currencySymbol),
        { bold: true }
      );
    }

    w.dashedRule();
    w.leftText('VENTAS POR MÉTODO DE PAGO:', { bold: true });
    w.space(0.4);
    w.keyValue(
      'Efectivo:',
      formatCurrency(breakdown.byMethod.efectivo || 0, settings.currencySymbol),
      { bold: true }
    );
    w.keyValue(
      'Transferencia:',
      formatCurrency(breakdown.byMethod.transferencia || 0, settings.currencySymbol),
      { bold: true }
    );
    w.keyValue(
      'Tarjeta:',
      formatCurrency(breakdown.byMethod.tarjeta || 0, settings.currencySymbol),
      { bold: true }
    );
    if ((breakdown.byMethod.mixto || 0) > 0) {
      w.keyValue(
        'Mixto:',
        formatCurrency(breakdown.byMethod.mixto, settings.currencySymbol),
        { bold: true }
      );
    }

    w.solidRule(true);
    w.keyValue('VENTA TOTAL:', formatCurrency(breakdown.totalSales, settings.currencySymbol), {
      size: 'total',
      bold: true,
    });

    if (shift.status === 'cerrado' && shift.expectedCash !== null && shift.countedCash !== null) {
      w.dashedRule();
      w.keyValue(
        'Efectivo esperado:',
        formatCurrency(shift.expectedCash, settings.currencySymbol),
        { size: 'small' }
      );
      w.keyValue(
        'Efectivo contado:',
        formatCurrency(shift.countedCash, settings.currencySymbol),
        { size: 'small' }
      );
      w.keyValue(
        'Diferencia:',
        formatCurrency(shift.difference || 0, settings.currencySymbol),
        { bold: true }
      );
    }

    if (shift.notes) {
      w.dashedRule();
      w.leftText(`Notas: ${shift.notes}`, { size: 'small' });
    }

    w.space(7);
    w.centerText('__________________________');
    w.centerText(`Firma: ${shift.ownerName}`, { size: 'small', bold: true });
  });

  const safeFolio = shift.folio.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeOwner = shift.ownerName.trim().replace(/\s+/g, '_') || 'Cierre';
  doc.save(`Cierre_${safeFolio}_${safeOwner}_${thermalWidth}.pdf`);
}
