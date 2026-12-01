import React from 'react';
import { BusinessSettings, Invoice } from '../types/pos';
import {
  formatCurrency,
  formatDateTime,
  formatInvoiceCategoryTag,
  getInvoiceOwnerLabel,
  PAYMENT_METHOD_LABELS,
} from '../utils/formatters';

interface ReceiptPreviewProps {
  invoice: Invoice;
  settings: BusinessSettings;
  isPrintView?: boolean;
}

export const ReceiptPreview: React.FC<ReceiptPreviewProps> = ({
  invoice,
  settings,
  isPrintView = false,
}) => {
  const isLetter = settings.paperWidth === 'carta';
  const paperClass =
    settings.paperWidth === '58mm'
      ? 'receipt-paper-58mm w-[235px]'
      : settings.paperWidth === '80mm'
      ? 'receipt-paper-80mm w-[310px]'
      : 'receipt-paper-carta w-full max-w-[700px]';

  if (isLetter) {
    return (
      <div
        className={`bg-white text-slate-900 ${
          isPrintView ? 'p-4' : 'p-6 sm:p-8 border border-slate-200 shadow-sm rounded-lg'
        } ${paperClass} mx-auto`}
      >
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-slate-300">
          <div>
            {settings.showLogoOnTicket && (
              <div className="inline-flex items-center gap-2 mb-1">
                <span className="font-display text-xl font-extrabold tracking-tight text-slate-900">
                  {settings.businessName}
                </span>
              </div>
            )}
            <p className="text-xs text-slate-600">{settings.tagline}</p>
            <p className="text-xs font-semibold text-slate-900 mt-1">
              Dueña: {getInvoiceOwnerLabel(invoice)}
            </p>
            <p className="text-xs text-slate-600">{settings.taxId}</p>
            <p className="text-xs text-slate-600">{settings.address}</p>
          </div>

          <div className="sm:text-right">
            <p className="text-xs font-semibold tracking-wider text-slate-500">FACTURA DE VENTA</p>
            <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
              {invoice.folio}
            </p>
            <p className="text-xs text-slate-600 mt-1 tabular-nums">
              {formatDateTime(invoice.createdAt)}
            </p>
            <p
              className={`text-xs font-bold mt-1 ${
                invoice.status === 'anulada' ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {invoice.status === 'anulada' ? 'ESTADO: ANULADA' : 'ESTADO: PAGADA'}
            </p>
          </div>
        </div>

        {/* Customer */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-4 border-b border-slate-200 text-xs">
          <div>
            <p className="font-semibold text-slate-500 mb-1">Facturar a</p>
            <p className="font-semibold text-slate-900 text-sm">{invoice.customer.name}</p>
            {invoice.customer.taxId && (
              <p className="text-slate-600">ID Fiscal / NIT: {invoice.customer.taxId}</p>
            )}
            {invoice.customer.address && (
              <p className="text-slate-600">{invoice.customer.address}</p>
            )}
          </div>
          <div className="sm:text-right">
            <p className="font-semibold text-slate-500 mb-1">Condiciones de pago</p>
            <p className="text-slate-900 font-medium">
              Método: {PAYMENT_METHOD_LABELS[invoice.paymentMethod]}
            </p>
          </div>
        </div>

        {/* Items table */}
        <table className="w-full text-left border-collapse my-4 text-xs">
          <thead>
            <tr className="border-b border-slate-300 text-slate-600">
              <th className="py-2 font-semibold">Cant.</th>
              <th className="py-2 font-semibold">Código</th>
              <th className="py-2 font-semibold">Descripción</th>
              <th className="py-2 font-semibold text-right">P. Unit</th>
              {invoice.items.some((i) => i.discountPercent > 0) && (
                <th className="py-2 font-semibold text-right">Desc.</th>
              )}
              <th className="py-2 font-semibold text-right">Importe</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invoice.items.map((item, idx) => (
              <tr key={`${item.productId}-${item.sku}-${idx}`}>
                <td className="py-2 font-mono tabular-nums">{item.quantity}</td>
                <td className="py-2 font-mono text-slate-500">{item.sku}</td>
                <td className="py-2 font-medium text-slate-900">
                  <span>{item.name}</span>{' '}
                  <span className="text-slate-500 font-normal">
                    · {formatInvoiceCategoryTag(item.category)}
                  </span>
                </td>
                <td className="py-2 font-mono text-right tabular-nums">
                  {formatCurrency(item.unitPrice, settings.currencySymbol)}
                </td>
                {invoice.items.some((i) => i.discountPercent > 0) && (
                  <td className="py-2 font-mono text-right tabular-nums text-slate-500">
                    {item.discountPercent > 0 ? `${item.discountPercent}%` : '—'}
                  </td>
                )}
                <td className="py-2 font-mono font-semibold text-right tabular-nums">
                  {formatCurrency(item.lineTotal, settings.currencySymbol)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totals */}
        <div className="flex flex-col sm:flex-row justify-between items-start gap-6 pt-4 border-t border-slate-300">
          <div className="text-xs text-slate-600 max-w-sm space-y-1.5">
            {invoice.notes && (
              <p>
                <span className="font-semibold text-slate-800">Observaciones:</span> {invoice.notes}
              </p>
            )}
            <p className="font-bold text-slate-900">Gracias por su compra</p>
            {settings.footerMessage &&
              settings.footerMessage.trim().toLowerCase() !== 'gracias por su compra' && (
                <p>{settings.footerMessage}</p>
              )}
          </div>

          <div className="w-full sm:w-64 space-y-1.5 text-xs font-mono">
            <div className="flex justify-between">
              <span className="text-slate-600">Subtotal:</span>
              <span className="tabular-nums">
                {formatCurrency(invoice.subtotal, settings.currencySymbol)}
              </span>
            </div>
            {invoice.discountAmount > 0 && (
              <div className="flex justify-between text-rose-700">
                <span>Descuento ({invoice.globalDiscountPercent}%):</span>
                <span className="tabular-nums">
                  -{formatCurrency(invoice.discountAmount, settings.currencySymbol)}
                </span>
              </div>
            )}
            {invoice.taxEnabled && (
              <div className="flex justify-between">
                <span className="text-slate-600">Impuesto ({invoice.taxRate}%):</span>
                <span className="tabular-nums">
                  {formatCurrency(invoice.taxAmount, settings.currencySymbol)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-base font-bold border-t border-slate-300 pt-2 text-slate-900">
              <span>TOTAL:</span>
              <span className="tabular-nums">
                {formatCurrency(invoice.total, settings.currencySymbol)}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Thermal Receipt Layout (58mm / 80mm)
  return (
    <div
      className={`bg-white text-black font-mono mx-auto ${
        isPrintView ? 'p-1' : 'p-4 border border-slate-300 shadow-sm rounded-sm'
      } ${paperClass}`}
    >
      <div className="text-center border-b border-dashed border-slate-400 pb-2 mb-2">
        {settings.showLogoOnTicket && (
          <p className="font-bold text-sm tracking-tight leading-tight">{settings.businessName}</p>
        )}
        {settings.tagline && <p className="text-[11px] leading-tight mt-0.5">{settings.tagline}</p>}
        {settings.taxId && <p className="text-[10px] mt-0.5">{settings.taxId}</p>}
        {settings.address && <p className="text-[10px] leading-tight">{settings.address}</p>}
      </div>

      <div className="text-[11px] space-y-0.5 border-b border-dashed border-slate-400 pb-2 mb-2">
        <div className="flex justify-between font-bold">
          <span>TICKET: {invoice.folio}</span>
          <span>{invoice.status === 'anulada' ? 'ANULADA' : 'PAGADA'}</span>
        </div>
        <p className="font-bold">Dueña: {getInvoiceOwnerLabel(invoice)}</p>
        <p className="tabular-nums">Fecha: {formatDateTime(invoice.createdAt)}</p>
        <p className="truncate">Cliente: {invoice.customer.name}</p>
        {invoice.customer.taxId && invoice.customer.taxId !== '000000000' && (
          <p>ID Fiscal: {invoice.customer.taxId}</p>
        )}
      </div>

      <div className="border-b border-dashed border-slate-400 pb-1 mb-1.5 text-[10px] font-bold flex justify-between">
        <span>CANT / ARTÍCULO</span>
        <span>IMPORTE</span>
      </div>

      <div className="space-y-1.5 border-b border-dashed border-slate-400 pb-2 mb-2 text-[11px]">
        {invoice.items.map((item, idx) => (
          <div key={`${item.productId}-${item.sku}-${idx}`}>
            <div className="flex justify-between gap-2">
              <span className="font-semibold leading-tight">
                {item.quantity}x {item.name}
              </span>
              <span className="tabular-nums shrink-0 font-semibold">
                {formatCurrency(item.lineTotal, settings.currencySymbol)}
              </span>
            </div>
            <div className="text-[10px] text-slate-700 pl-3 tabular-nums">
              {formatInvoiceCategoryTag(item.category)} ·{' '}
              {formatCurrency(item.unitPrice, settings.currencySymbol)} c/u
              {item.discountPercent > 0 ? ` · -${item.discountPercent}%` : ''}
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-1 text-[11px] border-b border-dashed border-slate-400 pb-2 mb-2">
        <div className="flex justify-between">
          <span>Subtotal:</span>
          <span className="tabular-nums">
            {formatCurrency(invoice.subtotal, settings.currencySymbol)}
          </span>
        </div>
        {invoice.discountAmount > 0 && (
          <div className="flex justify-between">
            <span>Descuento ({invoice.globalDiscountPercent}%):</span>
            <span className="tabular-nums">
              -{formatCurrency(invoice.discountAmount, settings.currencySymbol)}
            </span>
          </div>
        )}
        {invoice.taxEnabled && (
          <div className="flex justify-between">
            <span>Impuesto ({invoice.taxRate}%):</span>
            <span className="tabular-nums">
              {formatCurrency(invoice.taxAmount, settings.currencySymbol)}
            </span>
          </div>
        )}
        <div className="flex justify-between text-sm font-bold pt-1 border-t border-slate-400">
          <span>TOTAL:</span>
          <span className="tabular-nums">
            {formatCurrency(invoice.total, settings.currencySymbol)}
          </span>
        </div>
      </div>

      <div className="text-[11px] space-y-0.5 border-b border-dashed border-slate-400 pb-2 mb-2">
        <div className="flex justify-between">
          <span>Pago:</span>
          <span>{PAYMENT_METHOD_LABELS[invoice.paymentMethod]}</span>
        </div>
        {invoice.notes && <p className="text-[10px] pt-1">Nota: {invoice.notes}</p>}
      </div>

      <div className="text-center text-[10px] leading-snug pt-1 space-y-1">
        <p className="font-bold text-[11px]">Gracias por su compra</p>
        {settings.footerMessage &&
          settings.footerMessage.trim().toLowerCase() !== 'gracias por su compra' && (
            <p>{settings.footerMessage}</p>
          )}
        <p className="font-bold">{settings.businessName}</p>
      </div>
    </div>
  );
};
