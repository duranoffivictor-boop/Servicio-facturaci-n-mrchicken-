import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Download, FileDown, Printer, UserCheck, X } from 'lucide-react';
import { BusinessSettings, Invoice, PaymentMethod, ShiftRecord } from '../types/pos';
import {
  CATEGORY_LABELS,
  computeShiftSalesBreakdown,
  formatCurrency,
  formatDateTime,
  PAYMENT_METHOD_LABELS,
} from '../utils/formatters';
import { resolveThermalPdfWidth } from '../utils/thermalPdf';

interface ShiftModalProps {
  isOpen: boolean;
  activeShift: ShiftRecord | null;
  shifts: ShiftRecord[];
  invoices: Invoice[];
  settings: BusinessSettings;
  onClose: () => void;
  onOpenShift: (payload: {
    ownerName: string;
    openingCash: number;
    notes: string;
    printTicket: boolean;
  }) => void;
  onCloseShift: (payload: {
    countedCash: number;
    notes: string;
    printReport: boolean;
  }) => ShiftRecord | null;
  onReprintShift: (shift: ShiftRecord) => void;
  onDownloadShift: (shift: ShiftRecord) => void;
  onDownloadShiftPdf: (shift: ShiftRecord) => void;
}

export const ShiftModal: React.FC<ShiftModalProps> = ({
  isOpen,
  activeShift,
  shifts,
  invoices,
  settings,
  onClose,
  onOpenShift,
  onCloseShift,
  onReprintShift,
  onDownloadShift,
  onDownloadShiftPdf,
}) => {
  const [ownerName, setOwnerName] = useState('Azira Arcia');
  const [openingCashInput, setOpeningCashInput] = useState('500');
  const [countedCashInput, setCountedCashInput] = useState('');
  const [notes, setNotes] = useState('');
  const [printOnAction, setPrintOnAction] = useState(true);
  const [justClosedShift, setJustClosedShift] = useState<ShiftRecord | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setJustClosedShift(null);
    }
  }, [isOpen]);

  const liveShiftMetrics = useMemo(() => {
    if (!activeShift) return null;
    const openedMs = new Date(activeShift.openedAt).getTime();
    const shiftInvoices = invoices.filter(
      (inv) => new Date(inv.createdAt).getTime() >= openedMs
    );
    const valid = shiftInvoices.filter((inv) => inv.status === 'emitida');
    const voided = shiftInvoices.filter((inv) => inv.status === 'anulada');

    const byMethod: Record<PaymentMethod, number> = {
      efectivo: 0,
      tarjeta: 0,
      transferencia: 0,
      mixto: 0,
    };
    let totalSales = 0;
    let taxTotal = 0;

    for (const inv of valid) {
      totalSales += inv.total;
      taxTotal += inv.taxAmount;
      byMethod[inv.paymentMethod] += inv.total;
    }

    const expectedCash = activeShift.openingCash + byMethod.efectivo;
    const breakdown = computeShiftSalesBreakdown(activeShift, invoices);

    return {
      invoiceCount: valid.length,
      voidedCount: voided.length,
      byMethod,
      totalSales,
      taxTotal,
      expectedCash,
      breakdown,
    };
  }, [activeShift, invoices]);

  const justClosedBreakdown = useMemo(() => {
    if (!justClosedShift) return null;
    return computeShiftSalesBreakdown(justClosedShift, invoices);
  }, [justClosedShift, invoices]);

  if (!isOpen) return null;

  const countedCash =
    countedCashInput.trim() === ''
      ? liveShiftMetrics?.expectedCash || 0
      : Math.max(0, Number(countedCashInput) || 0);
  const difference = liveShiftMetrics ? countedCash - liveShiftMetrics.expectedCash : 0;

  const handleCloseModal = () => {
    setJustClosedShift(null);
    onClose();
  };

  const handleOpenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setJustClosedShift(null);
    onOpenShift({
      ownerName: ownerName.trim() || 'Azira Arcia',
      openingCash: Math.max(0, Number(openingCashInput) || 0),
      notes: notes.trim(),
      printTicket: printOnAction,
    });
    setNotes('');
    onClose();
  };

  const handleCloseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const closed = onCloseShift({
      countedCash,
      notes: notes.trim(),
      printReport: false,
    });
    setCountedCashInput('');
    setNotes('');
    if (closed) {
      setJustClosedShift(closed);
    } else {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shift-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200 bg-gradient-to-r from-rose-50/70 via-white to-emerald-50/60">
          <div>
            <h2 id="shift-modal-title" className="font-display text-xl font-extrabold text-slate-950">
              {justClosedShift
                ? 'Cierre de Ventas Guardado'
                : activeShift
                ? 'Cierre de Turno y Reporte'
                : 'Apertura de Turno'}
            </h2>
            <p className="text-xs font-medium text-slate-800 mt-1 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-rose-700" />
              <span>
                Dueña / Responsable:{' '}
                {justClosedShift?.ownerName || activeShift?.ownerName || 'Azira Arcia'}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={handleCloseModal}
            className="p-1.5 border border-slate-300 bg-white text-slate-700 hover:text-slate-950 hover:border-slate-400 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-sm">
          {justClosedShift && justClosedBreakdown ? (
            <div className="space-y-5">
              <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-emerald-900">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <div>
                    <p className="font-bold text-sm text-slate-950">
                      Cierre {justClosedShift.folio} registrado
                    </p>
                    <p className="text-xs font-medium text-emerald-900 tabular-nums">
                      {justClosedShift.closedAt ? formatDateTime(justClosedShift.closedAt) : ''}
                    </p>
                  </div>
                </div>
                <span className="font-mono text-lg font-extrabold text-slate-950 tabular-nums">
                  {formatCurrency(justClosedShift.totalSales, settings.currencySymbol)}
                </span>
              </div>

              {/* Category-separated totals */}
              <div className="border border-slate-300 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Total de Ventas por Categoría
                </div>
                <div className="divide-y divide-slate-200 text-xs">
                  {justClosedBreakdown.categories.map((cat) => (
                    <div key={cat.category} className="px-4 py-2.5 flex items-center justify-between">
                      <span className="font-bold text-slate-950">
                        {cat.label}{' '}
                        <span className="font-medium text-slate-600 tabular-nums">
                          ({cat.units} u.)
                        </span>
                      </span>
                      <span className="font-mono font-extrabold text-slate-950 tabular-nums">
                        {formatCurrency(cat.total, settings.currencySymbol)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment method totals */}
              <div className="border border-slate-300 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Total de Ventas por Método de Pago
                </div>
                <div className="divide-y divide-slate-200 text-xs">
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="font-bold text-slate-950">Efectivo</span>
                    <span className="font-mono font-extrabold text-slate-950 tabular-nums">
                      {formatCurrency(
                        justClosedBreakdown.byMethod.efectivo || 0,
                        settings.currencySymbol
                      )}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="font-bold text-slate-950">Transferencia</span>
                    <span className="font-mono font-extrabold text-slate-950 tabular-nums">
                      {formatCurrency(
                        justClosedBreakdown.byMethod.transferencia || 0,
                        settings.currencySymbol
                      )}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="font-bold text-slate-950">Tarjeta</span>
                    <span className="font-mono font-extrabold text-slate-950 tabular-nums">
                      {formatCurrency(
                        justClosedBreakdown.byMethod.tarjeta || 0,
                        settings.currencySymbol
                      )}
                    </span>
                  </div>
                  {(justClosedBreakdown.byMethod.mixto || 0) > 0 && (
                    <div className="px-4 py-2.5 flex items-center justify-between">
                      <span className="font-bold text-slate-950">Mixto</span>
                      <span className="font-mono font-extrabold text-slate-950 tabular-nums">
                        {formatCurrency(
                          justClosedBreakdown.byMethod.mixto,
                          settings.currencySymbol
                        )}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Billed Products List with Name */}
              <div className="border border-slate-300 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-900 uppercase tracking-wide">
                  <span>Productos Facturados</span>
                  <span className="tabular-nums">{justClosedBreakdown.totalUnits} pzas</span>
                </div>
                {justClosedBreakdown.products.length === 0 ? (
                  <p className="p-4 text-xs text-slate-600 text-center">
                    No se facturaron productos en este turno.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 max-h-44 overflow-y-auto text-xs">
                    {justClosedBreakdown.products.map((prod, idx) => (
                      <div
                        key={prod.key}
                        className="px-4 py-2 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-slate-950 truncate">
                            {idx + 1}. {prod.name}
                          </p>
                          <p className="text-[11px] font-medium text-slate-600">
                            {CATEGORY_LABELS[prod.category]} · {prod.quantity} u.
                          </p>
                        </div>
                        <span className="font-mono font-bold text-slate-950 tabular-nums shrink-0">
                          {formatCurrency(prod.total, settings.currencySymbol)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Print, PDF & HTML Download Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => onReprintShift(justClosedShift)}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-xl transition-colors"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  Imprimir Cierre
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadShiftPdf(justClosedShift)}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-bold text-emerald-950 bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 rounded-xl transition-colors"
                >
                  <FileDown className="w-4 h-4 shrink-0 text-emerald-800" />
                  Guardar PDF ({resolveThermalPdfWidth(settings.paperWidth)})
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadShift(justClosedShift)}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-bold text-slate-950 bg-slate-100 border border-slate-400 hover:bg-slate-200 rounded-xl transition-colors"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  Descargar HTML
                </button>
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="px-4 py-2 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                >
                  Listo
                </button>
              </div>
            </div>
          ) : !activeShift ? (
            <form onSubmit={handleOpenSubmit} className="space-y-5">
              <label className="block">
                <span className="text-xs font-bold text-slate-900">
                  Nombre de la dueña / responsable *
                </span>
                <input
                  type="text"
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  className="mt-1.5 w-full px-3.5 py-2.5 text-sm font-medium text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>

              <label className="block">
                <span className="text-xs font-bold text-slate-900">
                  Fondo inicial en caja ({settings.currencySymbol}) *
                </span>
                <input
                  type="number"
                  min={0}
                  step="1"
                  required
                  value={openingCashInput}
                  onChange={(e) => setOpeningCashInput(e.target.value)}
                  className="mt-1.5 w-full px-3.5 py-2.5 font-mono text-base font-bold text-slate-950 bg-slate-50 border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>

              <label className="block">
                <span className="text-xs font-bold text-slate-900">
                  Notas de apertura (opcional)
                </span>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ej. Turno mañana, caja con cambio completo..."
                  className="mt-1.5 w-full px-3.5 py-2.5 text-xs text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-300 rounded-lg cursor-pointer text-xs">
                <span className="font-semibold text-slate-950">
                  Imprimir ticket de apertura al iniciar
                </span>
                <input
                  type="checkbox"
                  checked={printOnAction}
                  onChange={(e) => setPrintOnAction(e.target.checked)}
                  className="w-4 h-4 accent-rose-600 rounded"
                />
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="px-4 py-2 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2.5 text-xs font-bold text-white bg-emerald-600 border border-emerald-800 hover:bg-emerald-700 rounded-lg"
                >
                  Abrir Turno ahora
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleCloseSubmit} className="space-y-5">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-bold text-slate-950">Turno {activeShift.folio}</p>
                  <p className="text-slate-700 font-medium flex items-center gap-1 mt-0.5 tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    Abierto: {formatDateTime(activeShift.openedAt)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onDownloadShiftPdf(activeShift)}
                    title={`Guardar cierre en PDF (${resolveThermalPdfWidth(settings.paperWidth)})`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-bold text-emerald-950 bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 rounded-md"
                  >
                    <FileDown className="w-3.5 h-3.5 text-emerald-800" />
                    PDF ({resolveThermalPdfWidth(settings.paperWidth)})
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownloadShift(activeShift)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                  >
                    <Download className="w-3.5 h-3.5" />
                    HTML
                  </button>
                  <button
                    type="button"
                    onClick={() => onReprintShift(activeShift)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Imprimir
                  </button>
                </div>
              </div>

              {liveShiftMetrics && (
                <>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl">
                      <p className="text-[11px] font-bold text-emerald-900">
                        Ventas del turno ({liveShiftMetrics.invoiceCount} fac.)
                      </p>
                      <p className="font-mono text-xl font-extrabold text-slate-950 mt-1 tabular-nums">
                        {formatCurrency(liveShiftMetrics.totalSales, settings.currencySymbol)}
                      </p>
                    </div>
                    <div className="p-3.5 bg-sky-50/70 border border-sky-200 rounded-xl">
                      <p className="text-[11px] font-bold text-sky-900">
                        Efectivo esperado en caja
                      </p>
                      <p className="font-mono text-xl font-extrabold text-slate-950 mt-1 tabular-nums">
                        {formatCurrency(liveShiftMetrics.expectedCash, settings.currencySymbol)}
                      </p>
                    </div>
                  </div>

                  {/* Sales separated by Category */}
                  <div className="border border-slate-300 rounded-xl overflow-hidden text-xs">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 font-bold text-slate-900 uppercase tracking-wide">
                      Total de Ventas por Categoría
                    </div>
                    <div className="divide-y divide-slate-200">
                      {liveShiftMetrics.breakdown.categories.map((cat) => (
                        <div key={cat.category} className="px-3.5 py-2 flex justify-between">
                          <span className="font-bold text-slate-900">
                            {cat.label}{' '}
                            <span className="font-medium text-slate-600 tabular-nums">
                              ({cat.units} u.)
                            </span>
                          </span>
                          <span className="font-mono font-extrabold text-slate-950 tabular-nums">
                            {formatCurrency(cat.total, settings.currencySymbol)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Billed products preview */}
                  {liveShiftMetrics.breakdown.products.length > 0 && (
                    <div className="border border-slate-300 rounded-xl overflow-hidden text-xs">
                      <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex justify-between font-bold text-slate-900 uppercase tracking-wide">
                        <span>Productos Facturados</span>
                        <span className="tabular-nums">
                          {liveShiftMetrics.breakdown.totalUnits} pzas
                        </span>
                      </div>
                      <div className="divide-y divide-slate-200 max-h-36 overflow-y-auto">
                        {liveShiftMetrics.breakdown.products.map((prod, idx) => (
                          <div
                            key={prod.key}
                            className="px-3.5 py-2 flex items-center justify-between gap-2"
                          >
                            <span className="truncate font-semibold text-slate-950">
                              {idx + 1}. {prod.quantity}x {prod.name}{' '}
                              <span className="text-slate-600 font-normal">
                                ({CATEGORY_LABELS[prod.category]})
                              </span>
                            </span>
                            <span className="font-mono font-bold text-slate-950 tabular-nums shrink-0">
                              {formatCurrency(prod.total, settings.currencySymbol)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                    <div className="px-3.5 py-2.5 flex justify-between">
                      <span className="text-slate-800 font-medium">Fondo inicial de apertura</span>
                      <span className="font-mono font-bold text-slate-950 tabular-nums">
                        {formatCurrency(activeShift.openingCash, settings.currencySymbol)}
                      </span>
                    </div>
                    {(['efectivo', 'transferencia', 'tarjeta', 'mixto'] as const)
                      .filter((m) => m !== 'mixto' || (liveShiftMetrics.byMethod.mixto || 0) > 0)
                      .map((m) => (
                        <div key={m} className="px-3.5 py-2.5 flex justify-between">
                          <span className="text-slate-800 font-medium">{PAYMENT_METHOD_LABELS[m]}</span>
                          <span className="font-mono font-bold text-slate-950 tabular-nums">
                            {formatCurrency(
                              liveShiftMetrics.byMethod[m] || 0,
                              settings.currencySymbol
                            )}
                          </span>
                        </div>
                      ))}
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-xs font-bold text-slate-900">
                    Efectivo físico contado
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.50"
                    placeholder={(liveShiftMetrics?.expectedCash || 0).toFixed(2)}
                    value={countedCashInput}
                    onChange={(e) => setCountedCashInput(e.target.value)}
                    className="mt-1.5 w-full px-3 py-2 font-mono text-sm font-bold text-slate-950 bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-rose-500"
                  />
                </label>

                <div className="flex flex-col justify-end">
                  <div className="px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-between h-[38px] text-xs">
                    <span className="font-semibold text-slate-800">Diferencia:</span>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        difference < 0
                          ? 'text-rose-700'
                          : difference > 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {difference >= 0 ? '+' : ''}
                      {formatCurrency(difference, settings.currencySymbol)}
                    </span>
                  </div>
                </div>
              </div>

              <label className="block">
                <span className="text-xs font-bold text-slate-900">
                  Observaciones de cierre (opcional)
                </span>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ej. Cierre conforme por Azira Arcia"
                  className="mt-1.5 w-full px-3 py-2 text-xs text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="px-4 py-2 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                >
                  Seguir operando
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-lg"
                >
                  Cerrar Turno y Guardar
                </button>
              </div>
            </form>
          )}

          {/* Recent closed shifts quick list with BOTH Print and Download buttons */}
          {!justClosedShift && shifts.filter((s) => s.status === 'cerrado').length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <p className="text-xs font-bold text-slate-900">Últimos cierres guardados</p>
              <div className="space-y-2 max-h-36 overflow-y-auto">
                {shifts
                  .filter((s) => s.status === 'cerrado')
                  .slice(0, 4)
                  .map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-950 truncate">
                          {s.folio} · {s.ownerName}
                        </p>
                        <p className="text-[11px] font-medium text-slate-700 tabular-nums">
                          {s.closedAt ? formatDateTime(s.closedAt) : ''} ·{' '}
                          {formatCurrency(s.totalSales, settings.currencySymbol)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onDownloadShiftPdf(s)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-bold text-emerald-950 bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 rounded-md"
                          title={`Guardar cierre en PDF (${resolveThermalPdfWidth(settings.paperWidth)})`}
                          aria-label={`Guardar cierre ${s.folio} en PDF`}
                        >
                          <FileDown className="w-3.5 h-3.5 text-emerald-800" />
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadShift(s)}
                          className="p-1.5 border border-slate-300 bg-white text-slate-800 hover:text-slate-950 hover:bg-slate-100 rounded-md"
                          title="Descargar cierre HTML"
                          aria-label={`Descargar cierre ${s.folio}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onReprintShift(s)}
                          className="p-1.5 border border-slate-300 bg-white text-slate-800 hover:text-rose-700 hover:border-rose-400 hover:bg-rose-50 rounded-md"
                          title="Imprimir cierre"
                          aria-label={`Imprimir cierre ${s.folio}`}
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
