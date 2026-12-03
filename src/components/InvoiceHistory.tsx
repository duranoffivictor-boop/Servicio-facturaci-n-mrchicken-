import React, { useMemo, useState } from 'react';
import { Ban, Download, Eye, FileDown, FileSpreadsheet, Printer, Search } from 'lucide-react';
import { BusinessSettings, Invoice, PaymentMethod } from '../types/pos';
import {
  exportInvoicesToCsv,
  formatCurrency,
  formatDateTime,
  formatInvoiceCategoryTag,
  getInvoiceOwnerLabel,
  padFolio,
  PAYMENT_METHOD_LABELS,
} from '../utils/formatters';
import { formatPlainTextReceipt } from '../utils/printerService';
import { downloadInvoicePdf, resolveThermalPdfWidth } from '../utils/thermalPdf';

interface InvoiceHistoryProps {
  invoices: Invoice[];
  settings: BusinessSettings;
  onViewInvoice: (invoice: Invoice) => void;
  onReprintInvoice: (invoice: Invoice) => void;
  onVoidInvoice: (invoiceId: string) => void;
}

export const InvoiceHistory: React.FC<InvoiceHistoryProps> = ({
  invoices,
  settings,
  onViewInvoice,
  onReprintInvoice,
  onVoidInvoice,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todas' | 'emitida' | 'anulada'>('todas');

  // Solo muestra las ventas registradas del turno actual (se limpia al cerrar el turno)
  const currentShiftSales = useMemo(
    () => invoices.filter((inv) => !inv.archivedFromRegistry),
    [invoices]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return currentShiftSales.filter((inv) => {
      if (statusFilter !== 'todas' && inv.status !== statusFilter) return false;
      if (!q) return true;
      return (
        inv.folio.toLowerCase().includes(q) ||
        inv.customer.name.toLowerCase().includes(q) ||
        inv.items.some((item) => item.name.toLowerCase().includes(q))
      );
    });
  }, [currentShiftSales, search, statusFilter]);

  const metrics = useMemo(() => {
    const valid = currentShiftSales.filter((i) => i.status === 'emitida');
    const totalAmount = valid.reduce((s, i) => s + i.total, 0);

    let candyUnits = 0;
    let candyTotal = 0;
    let popsicleUnits = 0;
    let popsicleTotal = 0;
    let postresUnits = 0;
    let postresTotal = 0;

    const byPayment: Record<PaymentMethod, number> = {
      efectivo: 0,
      tarjeta: 0,
      transferencia: 0,
      mixto: 0,
    };

    for (const inv of valid) {
      byPayment[inv.paymentMethod] += inv.total;
      for (const item of inv.items) {
        if (item.category === 'candy') {
          candyUnits += item.quantity;
          candyTotal += item.lineTotal;
        } else if (item.category === 'postres') {
          postresUnits += item.quantity;
          postresTotal += item.lineTotal;
        } else {
          popsicleUnits += item.quantity;
          popsicleTotal += item.lineTotal;
        }
      }
    }

    return {
      issuedCount: valid.length,
      totalAmount,
      candyUnits,
      candyTotal,
      popsicleUnits,
      popsicleTotal,
      postresUnits,
      postresTotal,
      byPayment,
    };
  }, [currentShiftSales]);

  const handleDownloadTxt = (invoice: Invoice) => {
    const content = formatPlainTextReceipt(invoice, settings);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoice.folio}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-950 tracking-tight">
            Registro de Ventas del Turno
          </h1>
          <p className="text-sm font-medium text-slate-700 mt-1">
            Cada venta queda registrada por separado con su número de ticket para volver a imprimir copias. Al cerrar el turno este apartado se limpia y la secuencia continúa en{' '}
            <span className="font-mono font-extrabold text-slate-950 tabular-nums">
              {padFolio(settings.folioPrefix, settings.nextFolioNumber)}
            </span>
            .
          </p>
        </div>

        <button
          type="button"
          disabled={filtered.length === 0}
          onClick={() => exportInvoicesToCsv(filtered, settings.currencySymbol)}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-slate-950 bg-white border border-slate-300 hover:bg-slate-100 hover:border-slate-400 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap self-start sm:self-auto"
        >
          <FileSpreadsheet className="w-4 h-4" />
          Exportar CSV del Turno
        </button>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5">
        <div className="bg-slate-50 border border-slate-300 rounded-xl p-5">
          <p className="text-xs font-bold text-slate-800">Tickets en este turno</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {metrics.issuedCount}
          </p>
          <p className="text-[11px] font-medium text-slate-700 mt-1 font-mono tabular-nums">
            Próximo: {padFolio(settings.folioPrefix, settings.nextFolioNumber)}
          </p>
        </div>
        <div className="bg-emerald-50/70 border border-emerald-300 rounded-xl p-5">
          <p className="text-xs font-bold text-emerald-900">Venta total del turno</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {formatCurrency(metrics.totalAmount, settings.currencySymbol)}
          </p>
          <p className="text-[11px] font-semibold text-emerald-900 mt-1">Azira Arcia / Marianita</p>
        </div>
        <div className="bg-amber-50/70 border border-amber-300 rounded-xl p-5">
          <p className="text-xs font-bold text-amber-950">Venta Candy</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {formatCurrency(metrics.candyTotal, settings.currencySymbol)}
          </p>
          <p className="text-[11px] font-semibold text-amber-900 mt-1 tabular-nums">
            {metrics.candyUnits} unidades vendidas
          </p>
        </div>
        <div className="bg-rose-50/70 border border-rose-300 rounded-xl p-5">
          <p className="text-xs font-bold text-rose-950">Popsicle</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {formatCurrency(metrics.popsicleTotal, settings.currencySymbol)}
          </p>
          <p className="text-[11px] font-semibold text-rose-900 mt-1 tabular-nums">
            {metrics.popsicleUnits} unidades vendidas
          </p>
        </div>
        <div className="bg-violet-50/70 border border-violet-300 rounded-xl p-5">
          <p className="text-xs font-bold text-violet-950">Postres</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {formatCurrency(metrics.postresTotal, settings.currencySymbol)}
          </p>
          <p className="text-[11px] font-semibold text-violet-900 mt-1 tabular-nums">
            {metrics.postresUnits} unidades vendidas
          </p>
        </div>
      </div>

      {/* Sales List */}
      <div className="bg-white border border-slate-300 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row gap-3 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por número de ticket, producto o cliente..."
              className="w-full pl-9 pr-3 py-2 text-sm text-slate-950 placeholder:text-slate-500 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
            />
          </div>

          <div className="flex items-center gap-2">
            {(
              [
                ['todas', 'Todas'],
                ['emitida', 'Emitidas'],
                ['anulada', 'Anuladas'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setStatusFilter(id)}
                className={`px-3.5 py-2 text-xs font-bold rounded-lg border whitespace-nowrap transition-colors ${
                  statusFilter === id
                    ? 'bg-slate-950 border-slate-950 text-white'
                    : 'bg-white border-slate-300 text-slate-900 hover:bg-slate-100 hover:border-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-2">
            <p className="text-base font-bold text-slate-950">
              {currentShiftSales.length === 0
                ? 'Registro limpio para este turno'
                : 'No se encontraron tickets con esa búsqueda'}
            </p>
            <p className="text-xs font-medium text-slate-700">
              {currentShiftSales.length === 0
                ? `Las ventas que cobres en Facturación se registrarán aquí una por una. Próximo ticket: ${padFolio(
                    settings.folioPrefix,
                    settings.nextFolioNumber
                  )}.`
                : 'Prueba limpiando el filtro o buscando otro número de ticket.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filtered.map((inv) => {
              const isVoided = inv.status === 'anulada';
              return (
                <div
                  key={inv.id}
                  className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="space-y-2.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span className="font-mono text-base font-extrabold text-slate-950 tabular-nums">
                        Ticket {inv.folio}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-medium text-slate-800 tabular-nums">
                        {formatDateTime(inv.createdAt)}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-bold text-slate-950">
                        {PAYMENT_METHOD_LABELS[inv.paymentMethod]}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-semibold text-slate-800">
                        Dueña: {getInvoiceOwnerLabel(inv)}
                      </span>
                      {isVoided && (
                        <span className="font-bold text-rose-800">· Anulada</span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {inv.items.map((item, idx) => (
                        <div
                          key={`${inv.id}-${item.productId}-${idx}`}
                          className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-slate-950">
                              {item.quantity}x{' '}
                            </span>
                            <span className="font-semibold text-slate-950 truncate">{item.name}</span>
                            <span
                              className={`ml-1.5 font-bold ${
                                item.category === 'candy'
                                  ? 'text-amber-800'
                                  : item.category === 'postres'
                                  ? 'text-violet-800'
                                  : 'text-rose-800'
                              }`}
                            >
                              ({formatInvoiceCategoryTag(item.category)})
                            </span>
                          </div>
                          <span className="font-mono font-bold text-slate-950 tabular-nums shrink-0">
                            {formatCurrency(item.lineTotal, settings.currencySymbol)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between lg:justify-end gap-3.5 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-200">
                    <div className="text-left lg:text-right">
                      <p className="text-[11px] font-bold text-slate-700">Total del ticket</p>
                      <p className="font-mono text-xl font-extrabold text-slate-950 tabular-nums">
                        {formatCurrency(inv.total, settings.currencySymbol)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onReprintInvoice(inv)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Imprimir Copia
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadInvoicePdf(inv, settings)}
                        title={`Guardar factura en PDF (${resolveThermalPdfWidth(settings.paperWidth)})`}
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs font-bold text-emerald-950 bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <FileDown className="w-3.5 h-3.5 text-emerald-800" />
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => onViewInvoice(inv)}
                        title="Ver ticket"
                        className="p-2 text-slate-800 hover:text-slate-950 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadTxt(inv)}
                        title="Descargar TXT"
                        className="p-2 text-slate-800 hover:text-slate-950 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      {!isVoided && (
                        <button
                          type="button"
                          onClick={() => onVoidInvoice(inv.id)}
                          title="Anular ticket"
                          className="p-2 text-slate-700 bg-white border border-slate-300 hover:text-rose-800 hover:border-rose-400 hover:bg-rose-50 rounded-lg"
                        >
                          <Ban className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
