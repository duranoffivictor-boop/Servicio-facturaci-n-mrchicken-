import React, { useMemo, useState } from 'react';
import { Clock, Printer, UserCheck, X } from 'lucide-react';
import { BusinessSettings, Invoice, PaymentMethod, ShiftRecord } from '../types/pos';
import { formatCurrency, formatDateTime, PAYMENT_METHOD_LABELS } from '../utils/formatters';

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
  }) => void;
  onReprintShift: (shift: ShiftRecord) => void;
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
}) => {
  const [ownerName, setOwnerName] = useState('Azira Arcia');
  const [openingCashInput, setOpeningCashInput] = useState('500');
  const [countedCashInput, setCountedCashInput] = useState('');
  const [notes, setNotes] = useState('');
  const [printOnAction, setPrintOnAction] = useState(true);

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
    return {
      invoiceCount: valid.length,
      voidedCount: voided.length,
      byMethod,
      totalSales,
      taxTotal,
      expectedCash,
    };
  }, [activeShift, invoices]);

  if (!isOpen) return null;

  const countedCash =
    countedCashInput.trim() === ''
      ? liveShiftMetrics?.expectedCash || 0
      : Math.max(0, Number(countedCashInput) || 0);
  const difference = liveShiftMetrics ? countedCash - liveShiftMetrics.expectedCash : 0;

  const handleOpenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    onCloseShift({
      countedCash,
      notes: notes.trim(),
      printReport: printOnAction,
    });
    setCountedCashInput('');
    setNotes('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shift-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200 bg-gradient-to-r from-rose-50/70 via-white to-emerald-50/60">
          <div>
            <h2 id="shift-modal-title" className="font-display text-xl font-extrabold text-slate-950">
              {activeShift ? 'Cierre de Turno y Reporte' : 'Apertura de Turno'}
            </h2>
            <p className="text-xs font-medium text-slate-800 mt-1 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-rose-700" />
              <span>Dueña / Responsable: {activeShift?.ownerName || 'Azira Arcia'}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 border border-slate-300 bg-white text-slate-700 hover:text-slate-950 hover:border-slate-400 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6 text-sm">
          {!activeShift ? (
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
                  onClick={onClose}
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
                <button
                  type="button"
                  onClick={() => onReprintShift(activeShift)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Imprimir Apertura
                </button>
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

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                    <div className="px-3.5 py-2.5 flex justify-between">
                      <span className="text-slate-800 font-medium">Fondo inicial de apertura</span>
                      <span className="font-mono font-bold text-slate-950 tabular-nums">
                        {formatCurrency(activeShift.openingCash, settings.currencySymbol)}
                      </span>
                    </div>
                    {(['efectivo', 'tarjeta', 'transferencia', 'mixto'] as const).map((m) => (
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

              <label className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-300 rounded-lg cursor-pointer text-xs">
                <span className="font-semibold text-slate-950">
                  Guardar e imprimir reporte de cierre con fecha, hora y firma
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
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                >
                  Seguir operando
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cerrar Turno y Guardar
                </button>
              </div>
            </form>
          )}

          {/* Recent closed shifts quick list */}
          {shifts.filter((s) => s.status === 'cerrado').length > 0 && (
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
                      <button
                        type="button"
                        onClick={() => onReprintShift(s)}
                        className="p-1.5 border border-slate-300 bg-white text-slate-800 hover:text-rose-700 hover:border-rose-400 hover:bg-rose-50 rounded-md shrink-0"
                        title="Imprimir cierre"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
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
