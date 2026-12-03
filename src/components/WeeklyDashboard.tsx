import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Download,
  FileDown,
  FileSpreadsheet,
  Printer,
  TrendingUp,
} from 'lucide-react';
import { BusinessSettings, Invoice, Product, ShiftRecord } from '../types/pos';
import { formatCurrency, formatDateTime, formatShortDate } from '../utils/formatters';
import { downloadShiftReportHtml } from '../utils/printerService';
import { downloadShiftReportPdf, resolveThermalPdfWidth } from '../utils/thermalPdf';

interface WeeklyDashboardProps {
  invoices: Invoice[];
  products: Product[];
  shifts: ShiftRecord[];
  settings: BusinessSettings;
  ownerName: string;
  onReprintShift: (shift: ShiftRecord) => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getWeekBounds(weekOffset: number): { start: Date; end: Date; label: string } {
  const now = new Date();
  const day = now.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(now.getDate() + diffToMonday - weekOffset * 7);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);

  const label = `${formatShortDate(monday.toISOString())} al ${formatShortDate(
    sunday.toISOString()
  )}`;
  return { start: monday, end: sunday, label };
}

const DAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DAY_COLORS = [
  'bg-rose-500',
  'bg-amber-500',
  'bg-sky-500',
  'bg-emerald-500',
  'bg-violet-500',
  'bg-pink-500',
  'bg-teal-500',
];

interface ProductStat {
  id: string;
  sku: string;
  name: string;
  qty: number;
  costTotal: number;
  revenue: number;
  profit: number;
}

export const WeeklyDashboard: React.FC<WeeklyDashboardProps> = ({
  invoices,
  products,
  shifts,
  settings,
  ownerName,
  onReprintShift,
}) => {
  const [weekOffset, setWeekOffset] = useState<number>(0);

  const week = useMemo(() => getWeekBounds(weekOffset), [weekOffset]);

  const weeklyStats = useMemo(() => {
    const startMs = week.start.getTime();
    const endMs = week.end.getTime();

    const productLookup = new Map<string, Product>();
    for (const p of products) {
      productLookup.set(p.id, p);
    }

    const weekInvoices = invoices.filter((inv) => {
      if (inv.status !== 'emitida') return false;
      const t = new Date(inv.createdAt).getTime();
      return t >= startMs && t <= endMs;
    });

    const dailyBuckets = Array.from({ length: 7 }, (_, idx) => ({
      dayLabel: DAY_NAMES[idx],
      total: 0,
      cost: 0,
      profit: 0,
      count: 0,
    }));

    const productTotals = new Map<string, ProductStat>();
    for (const p of products) {
      productTotals.set(p.id, {
        id: p.id,
        sku: p.sku,
        name: p.name,
        qty: 0,
        costTotal: 0,
        revenue: 0,
        profit: 0,
      });
    }

    let totalRevenue = 0;
    let totalCost = 0;
    let totalUnits = 0;

    for (const inv of weekInvoices) {
      totalRevenue += inv.total;
      const d = new Date(inv.createdAt);
      const dayIdx = d.getDay() === 0 ? 6 : d.getDay() - 1;
      dailyBuckets[dayIdx].total += inv.total;
      dailyBuckets[dayIdx].count += 1;

      for (const item of inv.items) {
        totalUnits += item.quantity;
        const unitCost =
          typeof item.unitCost === 'number'
            ? item.unitCost
            : productLookup.get(item.productId)?.cost ?? 0;
        const lineCost = unitCost * item.quantity;
        totalCost += lineCost;
        dailyBuckets[dayIdx].cost += lineCost;

        const current = productTotals.get(item.productId) || {
          id: item.productId,
          sku: item.sku,
          name: item.name,
          qty: 0,
          costTotal: 0,
          revenue: 0,
          profit: 0,
        };
        current.qty += item.quantity;
        current.costTotal += lineCost;
        current.revenue += item.lineTotal;
        current.profit = current.revenue - current.costTotal;
        productTotals.set(item.productId, current);
      }

      dailyBuckets[dayIdx].profit = dailyBuckets[dayIdx].total - dailyBuckets[dayIdx].cost;
    }

    const totalProfit = totalRevenue - totalCost;
    const profitMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;

    const allRanked = Array.from(productTotals.values());
    const mostSold = [...allRanked]
      .filter((p) => p.qty > 0)
      .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
      .slice(0, 6);

    const leastSold = [...allRanked]
      .sort((a, b) => a.qty - b.qty || a.revenue - b.revenue)
      .slice(0, 6);

    const maxDaily = Math.max(1, ...dailyBuckets.map((b) => b.total));

    return {
      weekInvoices,
      dailyBuckets,
      maxDaily,
      totalRevenue,
      totalCost,
      totalProfit,
      profitMargin,
      totalUnits,
      mostSold,
      leastSold,
    };
  }, [invoices, products, week]);

  const handleDownloadVirtualHtml = () => {
    const generatedAt = formatDateTime(new Date().toISOString());
    const renderProductRows = (rows: ProductStat[], emptyMsg: string) =>
      rows.length > 0
        ? rows
            .map(
              (p, i) =>
                `<tr><td>${i + 1}</td><td>${escapeHtml(
                  p.name
                )}</td><td style="text-align:right">${p.qty}</td><td style="text-align:right">${escapeHtml(
                  formatCurrency(p.costTotal, settings.currencySymbol)
                )}</td><td style="text-align:right">${escapeHtml(
                  formatCurrency(p.revenue, settings.currencySymbol)
                )}</td><td style="text-align:right;font-weight:700">${escapeHtml(
                  formatCurrency(p.profit, settings.currencySymbol)
                )}</td></tr>`
            )
            .join('')
        : `<tr><td colspan="6">${emptyMsg}</td></tr>`;

    const dayRows = weeklyStats.dailyBuckets
      .map(
        (d) =>
          `<tr><td>${escapeHtml(d.dayLabel)}</td><td style="text-align:right">${
            d.count
          }</td><td style="text-align:right">${escapeHtml(
            formatCurrency(d.cost, settings.currencySymbol)
          )}</td><td style="text-align:right">${escapeHtml(
            formatCurrency(d.total, settings.currencySymbol)
          )}</td><td style="text-align:right;font-weight:700">${escapeHtml(
            formatCurrency(d.profit, settings.currencySymbol)
          )}</td></tr>`
      )
      .join('');

    const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Reporte Semanal - ${escapeHtml(settings.businessName)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; background: #f8fafc; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; max-width: 960px; margin: 0 auto 20px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  h2 { font-size: 16px; margin: 20px 0 10px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
  .meta { color: #475569; font-size: 13px; margin-bottom: 16px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 16px 0; }
  .kpi { background: #f1f5f9; padding: 12px; border-radius: 8px; }
  .kpi span { display: block; font-size: 11px; color: #64748b; }
  .kpi strong { font-size: 18px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; text-align: left; }
  th { background: #f8fafc; color: #475569; }
</style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(settings.businessName)} — Dashboard Semanal de Ventas</h1>
    <div class="meta">
      <strong>Dueña / Responsable:</strong> ${escapeHtml(ownerName)} ·
      <strong>Semana:</strong> ${escapeHtml(week.label)} ·
      <strong>Generado:</strong> ${escapeHtml(generatedAt)}
    </div>
    <div class="kpis">
      <div class="kpi"><span>Precio en Venta (Total)</span><strong>${escapeHtml(
        formatCurrency(weeklyStats.totalRevenue, settings.currencySymbol)
      )}</strong></div>
      <div class="kpi"><span>Costo Total</span><strong>${escapeHtml(
        formatCurrency(weeklyStats.totalCost, settings.currencySymbol)
      )}</strong></div>
      <div class="kpi"><span>Ganancia Neta</span><strong>${escapeHtml(
        formatCurrency(weeklyStats.totalProfit, settings.currencySymbol)
      )}</strong></div>
      <div class="kpi"><span>Total Productos Vendidos</span><strong>${
        weeklyStats.totalUnits
      }</strong></div>
    </div>

    <h2>Desglose Diario (Lunes a Domingo)</h2>
    <table><thead><tr><th>Día</th><th style="text-align:right">Facturas</th><th style="text-align:right">Costo Total</th><th style="text-align:right">Precio en Venta</th><th style="text-align:right">Ganancia</th></tr></thead><tbody>${dayRows}</tbody></table>

    <h2>Productos Más Vendidos</h2>
    <table><thead><tr><th>#</th><th>Producto</th><th style="text-align:right">Unidades</th><th style="text-align:right">Costo Total</th><th style="text-align:right">Precio en Venta</th><th style="text-align:right">Ganancia</th></tr></thead><tbody>${renderProductRows(
      weeklyStats.mostSold,
      'Sin ventas registradas en esta semana.'
    )}</tbody></table>

    <h2>Productos Menos Vendidos</h2>
    <table><thead><tr><th>#</th><th>Producto</th><th style="text-align:right">Unidades</th><th style="text-align:right">Costo Total</th><th style="text-align:right">Precio en Venta</th><th style="text-align:right">Ganancia</th></tr></thead><tbody>${renderProductRows(
      weeklyStats.leastSold,
      'Sin productos registrados.'
    )}</tbody></table>
  </div>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dashboard_semanal_${week.start.toISOString().slice(0, 10)}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadWeeklyCsv = () => {
    const lines = [
      `Negocio,${settings.businessName}`,
      `Duena,${ownerName}`,
      `Semana,${week.label}`,
      `Precio en Venta Total,${weeklyStats.totalRevenue.toFixed(2)}`,
      `Costo Total,${weeklyStats.totalCost.toFixed(2)}`,
      `Ganancia Total,${weeklyStats.totalProfit.toFixed(2)}`,
      `Total Productos Vendidos,${weeklyStats.totalUnits}`,
      '',
      'TIPO,PRODUCTO,UNIDADES,COSTO_TOTAL,PRECIO_EN_VENTA,GANANCIA',
      ...weeklyStats.mostSold.map(
        (p) =>
          `MAS VENDIDO,"${p.name.replace(/"/g, '""')}",${p.qty},${p.costTotal.toFixed(
            2
          )},${p.revenue.toFixed(2)},${p.profit.toFixed(2)}`
      ),
      ...weeklyStats.leastSold.map(
        (p) =>
          `MENOS VENDIDO,"${p.name.replace(/"/g, '""')}",${p.qty},${p.costTotal.toFixed(
            2
          )},${p.revenue.toFixed(2)},${p.profit.toFixed(2)}`
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ventas_semanales_${week.start.toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadShiftReport = (shift: ShiftRecord) => {
    downloadShiftReportHtml(shift, settings, invoices);
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-950 tracking-tight">
            Dashboard Semanal y Ganancias
          </h1>
          <p className="text-sm font-medium text-slate-700 mt-1">
            Dueña: <span className="font-bold text-slate-950">{ownerName}</span> · Semana del{' '}
            <span className="font-semibold text-slate-900">{week.label}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded-lg">
            {[
              { offset: 0, label: 'Esta semana' },
              { offset: 1, label: 'Semana pasada' },
              { offset: 2, label: 'Hace 2 sem.' },
            ].map((opt) => (
              <button
                key={opt.offset}
                type="button"
                onClick={() => setWeekOffset(opt.offset)}
                className={`px-3 py-1.5 text-xs font-bold rounded-md border transition-colors whitespace-nowrap ${
                  weekOffset === opt.offset
                    ? 'bg-white border-slate-400 text-slate-950 shadow-xs'
                    : 'bg-transparent border-transparent text-slate-800 hover:bg-white/70 hover:border-slate-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleDownloadVirtualHtml}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Descargar Dashboard Virtual (.html)
          </button>

          <button
            type="button"
            onClick={handleDownloadWeeklyCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-white border border-slate-300 hover:bg-slate-100 hover:border-slate-400 rounded-lg transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Exportar CSV
          </button>
        </div>
      </div>

      {/* Colorful KPI Grid: Precio en Venta, Costo Total, Ganancia Total, Total del Producto */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-rose-50/70 border border-rose-300 rounded-xl p-5">
          <p className="text-xs font-bold text-rose-900">Precio en Venta (Total)</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {formatCurrency(weeklyStats.totalRevenue, settings.currencySymbol)}
          </p>
          <p className="text-[11px] font-semibold text-rose-900 mt-1 tabular-nums">
            {weeklyStats.weekInvoices.length} facturas emitidas
          </p>
        </div>

        <div className="bg-amber-50/70 border border-amber-300 rounded-xl p-5">
          <p className="text-xs font-bold text-amber-900">Costo Total</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {formatCurrency(weeklyStats.totalCost, settings.currencySymbol)}
          </p>
          <p className="text-[11px] font-semibold text-amber-900 mt-1">Inversión de productos vendidos</p>
        </div>

        <div className="bg-emerald-50/70 border border-emerald-300 rounded-xl p-5">
          <p className="text-xs font-bold text-emerald-900">Ganancia Neta</p>
          <p className="font-mono text-2xl font-extrabold text-emerald-900 mt-1.5 tabular-nums">
            {formatCurrency(weeklyStats.totalProfit, settings.currencySymbol)}
          </p>
          <p className="text-[11px] font-semibold text-emerald-900 mt-1 tabular-nums">
            Margen: {weeklyStats.profitMargin.toFixed(1)}%
          </p>
        </div>

        <div className="bg-sky-50/70 border border-sky-300 rounded-xl p-5">
          <p className="text-xs font-bold text-sky-900">Total del Producto (Unidades)</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {weeklyStats.totalUnits}
          </p>
          <p className="text-[11px] font-semibold text-sky-900 mt-1 tabular-nums">
            {products.filter((p) => p.active).length} productos activos en catálogo
          </p>
        </div>
      </div>

      {/* Colorful Daily Sales Bar Chart */}
      <section className="bg-white border border-slate-300 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-950 flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-rose-700" />
            Comportamiento diario de ventas (Lun – Dom)
          </h2>
          <span className="text-xs font-semibold text-slate-700">{week.label}</span>
        </div>

        <div className="grid grid-cols-7 gap-2 sm:gap-4 items-end h-52 pt-4 border-b border-slate-200 pb-3">
          {weeklyStats.dailyBuckets.map((bucket, idx) => {
            const pct = Math.max(4, Math.round((bucket.total / weeklyStats.maxDaily) * 100));
            return (
              <div
                key={bucket.dayLabel}
                className="flex flex-col items-center justify-end h-full gap-1.5"
              >
                <span className="font-mono text-[10px] sm:text-xs font-bold text-slate-900 tabular-nums truncate max-w-full">
                  {bucket.total > 0 ? formatCurrency(bucket.total, settings.currencySymbol) : '—'}
                </span>
                <div className="w-full max-w-[44px] flex-1 flex items-end">
                  <div
                    className={`w-full rounded-t-lg transition-all duration-300 ${
                      bucket.total > 0 ? DAY_COLORS[idx] : 'bg-slate-200'
                    }`}
                    style={{ height: `${bucket.total > 0 ? pct : 6}%` }}
                    title={`${bucket.dayLabel}: Venta ${formatCurrency(
                      bucket.total,
                      settings.currencySymbol
                    )} · Costo ${formatCurrency(
                      bucket.cost,
                      settings.currencySymbol
                    )} · Ganancia ${formatCurrency(bucket.profit, settings.currencySymbol)}`}
                  />
                </div>
                <span className="text-xs font-bold text-slate-900">{bucket.dayLabel}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Top Sold vs Least Sold Products with Cost, Price in Sale, Total & Profit */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-7">
        {/* Most Sold */}
        <section className="bg-white border border-slate-300 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-extrabold text-slate-950 flex items-center gap-2">
              <ArrowUpRight className="w-5 h-5 text-emerald-700" />
              Productos Más Vendidos
            </h2>
            <span className="text-xs font-bold text-emerald-800">Ganancia y Costo</span>
          </div>

          {weeklyStats.mostSold.length === 0 ? (
            <p className="py-10 px-4 text-center text-xs font-medium text-slate-700">
              Aún no hay ventas registradas en esta semana.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-800 font-bold uppercase tracking-wide">
                    <th className="py-3 px-4">Producto</th>
                    <th className="py-3 px-3 text-right">Cant.</th>
                    <th className="py-3 px-3 text-right">Costo Total</th>
                    <th className="py-3 px-3 text-right">Venta Total</th>
                    <th className="py-3 px-4 text-right">Ganancia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {weeklyStats.mostSold.map((item, idx) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-bold text-slate-950">
                        {idx + 1}. {item.name}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-right text-slate-950 tabular-nums">
                        {item.qty}
                      </td>
                      <td className="py-3 px-3 font-mono font-medium text-right text-slate-800 tabular-nums">
                        {formatCurrency(item.costTotal, settings.currencySymbol)}
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold text-right text-slate-950 tabular-nums">
                        {formatCurrency(item.revenue, settings.currencySymbol)}
                      </td>
                      <td className="py-3 px-4 font-mono font-extrabold text-right text-emerald-800 tabular-nums">
                        {formatCurrency(item.profit, settings.currencySymbol)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Least Sold */}
        <section className="bg-white border border-slate-300 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-extrabold text-slate-950 flex items-center gap-2">
              <ArrowDownRight className="w-5 h-5 text-amber-700" />
              Productos Menos Vendidos
            </h2>
            <span className="text-xs font-bold text-amber-800">Menor rotación</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-800 font-bold uppercase tracking-wide">
                  <th className="py-3 px-4">Producto</th>
                  <th className="py-3 px-3 text-right">Cant.</th>
                  <th className="py-3 px-3 text-right">Costo Total</th>
                  <th className="py-3 px-3 text-right">Venta Total</th>
                  <th className="py-3 px-4 text-right">Ganancia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {weeklyStats.leastSold.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-bold text-slate-950">{item.name}</td>
                    <td className="py-3 px-3 font-mono text-right font-bold text-amber-800 tabular-nums">
                      {item.qty}
                    </td>
                    <td className="py-3 px-3 font-mono font-medium text-right text-slate-800 tabular-nums">
                      {formatCurrency(item.costTotal, settings.currencySymbol)}
                    </td>
                    <td className="py-3 px-3 font-mono font-semibold text-right text-slate-950 tabular-nums">
                      {formatCurrency(item.revenue, settings.currencySymbol)}
                    </td>
                    <td className="py-3 px-4 font-mono font-extrabold text-right text-emerald-800 tabular-nums">
                      {formatCurrency(item.profit, settings.currencySymbol)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Saved Shift Reports History (Azira Arcia) */}
      <section className="bg-white border border-slate-300 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-950">
              Historial de Turnos y Cierres Guardados
            </h2>
            <p className="text-xs font-medium text-slate-700 mt-1">
              Cada apertura y cierre queda registrado con fecha, hora y el nombre de la dueña Azira Arcia.
            </p>
          </div>
        </div>

        {shifts.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs font-medium text-slate-700">
            Aún no hay turnos abiertos o cerrados. Usa el botón Abrir Turno en la barra superior para iniciar el registro.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800 uppercase tracking-wide">
                  <th className="py-3.5 px-5">Folio</th>
                  <th className="py-3.5 px-4">Dueña / Responsable</th>
                  <th className="py-3.5 px-4">Apertura</th>
                  <th className="py-3.5 px-4">Cierre</th>
                  <th className="py-3.5 px-4">Estado</th>
                  <th className="py-3.5 px-4 text-right">Ventas</th>
                  <th className="py-3.5 px-5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {shifts.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-5 font-mono text-xs font-extrabold text-slate-950">
                      {s.folio}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-slate-950">{s.ownerName}</td>
                    <td className="py-3.5 px-4 text-xs font-medium text-slate-800 tabular-nums">
                      {formatDateTime(s.openedAt)}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-slate-800 tabular-nums">
                      {s.closedAt ? formatDateTime(s.closedAt) : 'En curso'}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <span
                        className={
                          s.status === 'abierto'
                            ? 'text-emerald-800 font-bold'
                            : 'text-slate-800 font-semibold'
                        }
                      >
                        {s.status === 'abierto' ? 'Turno Abierto' : 'Cerrado'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-mono font-extrabold text-right tabular-nums text-slate-950">
                      {formatCurrency(s.totalSales, settings.currencySymbol)}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => downloadShiftReportPdf(s, settings, invoices)}
                          title={`Guardar cierre en PDF (${resolveThermalPdfWidth(settings.paperWidth)})`}
                          aria-label={`Guardar cierre ${s.folio} en PDF`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-emerald-50 border border-emerald-400 text-emerald-950 hover:bg-emerald-100 rounded-md"
                        >
                          <FileDown className="w-3.5 h-3.5 text-emerald-800" />
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => onReprintShift(s)}
                          title="Imprimir cierre de ventas"
                          aria-label={`Imprimir cierre ${s.folio}`}
                          className="p-1.5 bg-white border border-slate-300 text-slate-800 hover:text-rose-800 hover:border-rose-400 hover:bg-rose-50 rounded-md"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadShiftReport(s)}
                          title="Descargar cierre HTML"
                          aria-label={`Descargar cierre ${s.folio}`}
                          className="p-1.5 bg-white border border-slate-300 text-slate-800 hover:text-slate-950 hover:bg-slate-100 rounded-md"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
