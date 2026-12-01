import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Package,
  Plus,
  RotateCcw,
  Save,
  Search,
} from 'lucide-react';
import {
  BusinessSettings,
  CategoryInventoryRecord,
  Invoice,
  Product,
  ProductCategory,
} from '../types/pos';
import {
  CATEGORY_LABELS,
  formatCurrency,
  formatDateTime,
  formatStockUnits,
  INVENTORY_CATEGORIES,
  normalizeProductCategory,
} from '../utils/formatters';

interface InventoryManagerProps {
  inventory: CategoryInventoryRecord[];
  products: Product[];
  invoices: Invoice[];
  settings: BusinessSettings;
  onSetInitialStock: (category: ProductCategory, initialStock: number) => void;
  onAddStockUnits: (category: ProductCategory, addedUnits: number) => void;
  onResetCategorySales: (category: ProductCategory) => void;
}

const CATEGORY_THEME: Record<
  ProductCategory,
  {
    headerBg: string;
    titleText: string;
    subtitle: string;
    barFill: string;
    accentButton: string;
  }
> = {
  candy: {
    headerBg: 'bg-amber-50/80 border-b border-amber-200',
    titleText: 'text-amber-950',
    subtitle: 'Caramelos, gomitas, mazapanes y combos',
    barFill: 'bg-amber-500',
    accentButton: 'bg-amber-600 border-amber-800 hover:bg-amber-700 text-white',
  },
  popsicle: {
    headerBg: 'bg-rose-50/80 border-b border-rose-200',
    titleText: 'text-rose-950',
    subtitle: 'Paletas de crema, fruta y cajas surtidas',
    barFill: 'bg-rose-500',
    accentButton: 'bg-rose-600 border-rose-800 hover:bg-rose-700 text-white',
  },
  postres: {
    headerBg: 'bg-violet-50/80 border-b border-violet-200',
    titleText: 'text-violet-950',
    subtitle: 'Postres preparados y especialidades',
    barFill: 'bg-violet-500',
    accentButton: 'bg-violet-600 border-violet-800 hover:bg-violet-700 text-white',
  },
};

export const InventoryManager: React.FC<InventoryManagerProps> = ({
  inventory,
  products,
  invoices,
  settings,
  onSetInitialStock,
  onAddStockUnits,
  onResetCategorySales,
}) => {
  const [initialInputs, setInitialInputs] = useState<Record<ProductCategory, string>>(() => {
    const map: Record<ProductCategory, string> = { candy: '0', popsicle: '0', postres: '0' };
    for (const rec of inventory) {
      map[rec.category] = String(rec.initialStock);
    }
    return map;
  });

  const [restockInputs, setRestockInputs] = useState<Record<ProductCategory, string>>({
    candy: '',
    popsicle: '',
    postres: '',
  });

  const [confirmResetCat, setConfirmResetCat] = useState<ProductCategory | null>(null);
  const [tableFilter, setTableFilter] = useState<'todos' | ProductCategory>('todos');
  const [searchQuery, setSearchQuery] = useState('');

  // Keep input drafts synced if user clears or updates from DB
  const inventoryByCategory = useMemo(() => {
    const map = new Map<ProductCategory, CategoryInventoryRecord>();
    for (const rec of inventory) {
      map.set(rec.category, rec);
    }
    return INVENTORY_CATEGORIES.map((cat) => {
      const found = map.get(cat);
      if (found) return found;
      return {
        category: cat,
        initialStock: 0,
        soldUnits: 0,
        currentStock: 0,
        updatedAt: new Date().toISOString(),
      };
    });
  }, [inventory]);

  useEffect(() => {
    setInitialInputs({
      candy: String(inventoryByCategory.find((r) => r.category === 'candy')?.initialStock ?? 0),
      popsicle: String(inventoryByCategory.find((r) => r.category === 'popsicle')?.initialStock ?? 0),
      postres: String(inventoryByCategory.find((r) => r.category === 'postres')?.initialStock ?? 0),
    });
  }, [inventoryByCategory]);

  const catalogCountByCategory = useMemo(() => {
    const counts: Record<ProductCategory, number> = { candy: 0, popsicle: 0, postres: 0 };
    for (const p of products) {
      if (!p.active) continue;
      counts[normalizeProductCategory(p.category)] += 1;
    }
    return counts;
  }, [products]);

  const productSalesRows = useMemo(() => {
    const soldMap = new Map<
      string,
      {
        id: string;
        name: string;
        sku: string;
        category: ProductCategory;
        price: number;
        qtySold: number;
        lastSoldAt: string | null;
      }
    >();

    for (const p of products) {
      soldMap.set(p.id, {
        id: p.id,
        name: p.name,
        sku: p.sku,
        category: normalizeProductCategory(p.category),
        price: p.price,
        qtySold: 0,
        lastSoldAt: null,
      });
    }

    for (const inv of invoices) {
      if (inv.status !== 'emitida') continue;
      for (const item of inv.items) {
        const cat = normalizeProductCategory(item.category);
        const existing = soldMap.get(item.productId) || {
          id: item.productId,
          name: item.name,
          sku: item.sku,
          category: cat,
          price: item.unitPrice,
          qtySold: 0,
          lastSoldAt: null,
        };
        existing.qtySold += Math.max(0, Number(item.quantity) || 0);
        if (!existing.lastSoldAt || inv.createdAt > existing.lastSoldAt) {
          existing.lastSoldAt = inv.createdAt;
        }
        soldMap.set(item.productId, existing);
      }
    }

    const q = searchQuery.trim().toLowerCase();
    return Array.from(soldMap.values())
      .filter((row) => {
        if (tableFilter !== 'todos' && row.category !== tableFilter) return false;
        if (!q) return true;
        return row.name.toLowerCase().includes(q) || row.sku.toLowerCase().includes(q);
      })
      .sort((a, b) => b.qtySold - a.qtySold || a.name.localeCompare(b.name));
  }, [products, invoices, tableFilter, searchQuery]);

  const handleSaveInitial = (e: React.FormEvent, category: ProductCategory) => {
    e.preventDefault();
    const parsed = Math.max(0, Number(initialInputs[category]) || 0);
    onSetInitialStock(category, parsed);
    setInitialInputs((prev) => ({ ...prev, [category]: String(parsed) }));
  };

  const handleAddRestock = (e: React.FormEvent, category: ProductCategory, currentInitial: number) => {
    e.preventDefault();
    const added = Math.max(0, Number(restockInputs[category]) || 0);
    if (added <= 0) return;
    onAddStockUnits(category, added);
    setInitialInputs((prev) => ({ ...prev, [category]: String(currentInitial + added) }));
    setRestockInputs((prev) => ({ ...prev, [category]: '' }));
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-950 tracking-tight">
            Inventario por Categoría
          </h1>
          <p className="text-sm font-medium text-slate-700 mt-1 max-w-3xl">
            Control independiente de Candy, Popsicle y Postres. Cada venta facturada descuenta automáticamente de su categoría y permanece guardada entre turnos y sesiones.
          </p>
        </div>
      </div>

      {/* 3 Independent Category Panels: Candy, Popsicle, Postres */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        {inventoryByCategory.map((record) => {
          const cat = record.category;
          const theme = CATEGORY_THEME[cat];
          const available = record.initialStock - record.soldUnits;
          const ratioPct =
            record.initialStock > 0
              ? Math.max(0, Math.min(100, Math.round((available / record.initialStock) * 100)))
              : 0;
          const isOutOfStock = available <= 0;
          const isLowStock = record.initialStock > 0 && available > 0 && ratioPct <= 20;

          return (
            <section
              key={cat}
              aria-labelledby={`inv-heading-${cat}`}
              className="bg-white border border-slate-300 rounded-xl overflow-hidden flex flex-col justify-between"
            >
              <div>
                {/* Category Header */}
                <div className={`px-6 py-5 ${theme.headerBg}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2
                        id={`inv-heading-${cat}`}
                        className={`font-display text-xl font-extrabold tracking-tight ${theme.titleText}`}
                      >
                        {CATEGORY_LABELS[cat]}
                      </h2>
                      <p className="text-xs font-medium text-slate-700 mt-0.5">
                        {theme.subtitle}
                      </p>
                    </div>
                    <Package className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                    <span>{catalogCountByCategory[cat]} productos activos</span>
                    <span aria-hidden="true">·</span>
                    {record.initialStock === 0 && record.soldUnits === 0 ? (
                      <span className="inline-flex items-center gap-1 text-slate-800">
                        Sin stock inicial registrado
                      </span>
                    ) : isOutOfStock ? (
                      <span className="inline-flex items-center gap-1 text-rose-800 font-bold">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        Stock agotado ({formatStockUnits(available)})
                      </span>
                    ) : isLowStock ? (
                      <span className="inline-flex items-center gap-1 text-amber-800 font-bold">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        Stock bajo ({ratioPct}% restante)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-800 font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        Disponible ({ratioPct}%)
                      </span>
                    )}
                  </div>
                </div>

                {/* 3 Core Inventory Figures separated cleanly with hairline dividers */}
                <div className="divide-y divide-slate-200 px-6">
                  <div className="py-4 flex items-baseline justify-between gap-4">
                    <div>
                      <p className="text-xs font-bold text-slate-700">
                        Stock / Cantidad Inicial
                      </p>
                      <p className="text-[11px] font-medium text-slate-600 mt-0.5">
                        Unidades registradas de inicio
                      </p>
                    </div>
                    <p className="font-mono text-xl font-extrabold text-slate-950 tabular-nums">
                      {formatStockUnits(record.initialStock)}
                    </p>
                  </div>

                  <div className="py-4 flex items-baseline justify-between gap-4">
                    <div>
                      <p className="text-xs font-bold text-slate-700">Productos Vendidos</p>
                      <p className="text-[11px] font-medium text-slate-600 mt-0.5">
                        Total acumulado facturado
                      </p>
                    </div>
                    <p className="font-mono text-xl font-extrabold text-slate-900 tabular-nums">
                      {formatStockUnits(record.soldUnits)}
                    </p>
                  </div>

                  <div className="py-5 space-y-3">
                    <div className="flex items-baseline justify-between gap-4">
                      <div>
                        <p className="text-xs font-bold text-slate-950">
                          Stock Actual / Disponible
                        </p>
                        <p className="text-[11px] font-medium text-slate-600 mt-0.5">
                          Stock Inicial − Productos Vendidos
                        </p>
                      </div>
                      <p
                        className={`font-mono text-2xl font-extrabold tabular-nums ${
                          available > 0 ? 'text-emerald-800' : 'text-rose-800'
                        }`}
                      >
                        {formatStockUnits(available)}
                      </p>
                    </div>

                    <div
                      className="w-full h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200"
                      role="progressbar"
                      aria-label={`Disponibilidad de ${CATEGORY_LABELS[cat]}`}
                      aria-valuenow={Math.max(0, ratioPct)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className={`h-full transition-all duration-300 ${
                          isOutOfStock ? 'bg-rose-500' : theme.barFill
                        }`}
                        style={{ width: `${record.initialStock > 0 ? ratioPct : 0}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Category Stock Management Controls */}
              <div className="px-6 py-5 bg-slate-50 border-t border-slate-200 space-y-4">
                <form
                  onSubmit={(e) => handleSaveInitial(e, cat)}
                  className="space-y-1.5"
                >
                  <label
                    htmlFor={`initial-stock-${cat}`}
                    className="block text-xs font-bold text-slate-900"
                  >
                    Definir Stock / Cantidad Inicial
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id={`initial-stock-${cat}`}
                      type="number"
                      min={0}
                      step="1"
                      value={initialInputs[cat]}
                      onChange={(e) =>
                        setInitialInputs((prev) => ({ ...prev, [cat]: e.target.value }))
                      }
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono font-bold text-slate-950 bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-rose-600"
                    />
                    <button
                      type="submit"
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border rounded-lg transition-colors whitespace-nowrap shrink-0 ${theme.accentButton}`}
                    >
                      <Save className="w-3.5 h-3.5" />
                      Guardar
                    </button>
                  </div>
                </form>

                <form
                  onSubmit={(e) => handleAddRestock(e, cat, record.initialStock)}
                  className="space-y-1.5"
                >
                  <label
                    htmlFor={`restock-${cat}`}
                    className="block text-xs font-bold text-slate-900"
                  >
                    Sumar ingreso de mercancía (+)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id={`restock-${cat}`}
                      type="number"
                      min={1}
                      step="1"
                      placeholder="Ej. 50"
                      value={restockInputs[cat]}
                      onChange={(e) =>
                        setRestockInputs((prev) => ({ ...prev, [cat]: e.target.value }))
                      }
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono font-bold text-slate-950 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-rose-600"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-950 bg-white border border-slate-300 hover:bg-slate-100 hover:border-slate-400 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Sumar
                    </button>
                  </div>
                </form>

                <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span className="truncate tabular-nums">
                    Actualizado: {formatDateTime(record.updatedAt)}
                  </span>

                  {confirmResetCat === cat ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onResetCategorySales(cat);
                          setConfirmResetCat(null);
                        }}
                        className="px-2.5 py-1 text-[11px] font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded whitespace-nowrap"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmResetCat(null)}
                        className="px-2.5 py-1 text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmResetCat(cat)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-rose-800 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reiniciar ventas
                    </button>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Product-level breakdown table across the 3 categories */}
      <section className="bg-white border border-slate-300 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-950">
              Desglose de Ventas Acumuladas por Producto
            </h2>
            <p className="text-xs font-medium text-slate-700 mt-0.5">
              Detalle de unidades facturadas que alimentan automáticamente el descuento por categoría.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
            <div className="relative min-w-[220px]">
              <Search className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar producto o SKU..."
                className="w-full pl-9 pr-3 py-2 text-xs text-slate-950 placeholder:text-slate-500 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
              />
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded-lg">
              {(['todos', 'candy', 'popsicle', 'postres'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setTableFilter(cat)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    tableFilter === cat
                      ? 'bg-white border-slate-400 text-slate-950 shadow-xs'
                      : 'bg-transparent border-transparent text-slate-800 hover:bg-white/70'
                  }`}
                >
                  {cat === 'todos' ? 'Todas' : CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800 uppercase tracking-wide">
                <th className="py-3.5 px-5">Producto</th>
                <th className="py-3.5 px-4">Categoría</th>
                <th className="py-3.5 px-4 text-right">Precio Unitario</th>
                <th className="py-3.5 px-4 text-right">Unidades Vendidas</th>
                <th className="py-3.5 px-5 text-right">Última Venta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {productSalesRows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-3 px-5">
                    <p className="font-bold text-slate-950">{row.name}</p>
                    <p className="text-xs font-mono text-slate-600">{row.sku}</p>
                  </td>
                  <td className="py-3 px-4 text-xs font-bold text-slate-800">
                    {CATEGORY_LABELS[row.category]}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {formatCurrency(row.price, settings.currencySymbol)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-extrabold text-slate-950 tabular-nums">
                    {formatStockUnits(row.qtySold)}
                  </td>
                  <td className="py-3 px-5 text-right text-xs font-medium text-slate-700 tabular-nums">
                    {row.lastSoldAt ? formatDateTime(row.lastSoldAt) : 'Sin ventas'}
                  </td>
                </tr>
              ))}
              {productSalesRows.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm font-medium text-slate-700">
                    No se encontraron productos para este filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
