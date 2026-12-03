import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit2,
  Eye,
  EyeOff,
  ImagePlus,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { BusinessSettings, Product, ProductCategory } from '../types/pos';
import { CATEGORY_LABELS, formatCurrency } from '../utils/formatters';
import { compressImageFile } from '../utils/imageUpload';
import { ProductVisual } from './ProductVisual';

interface CatalogManagerProps {
  products: Product[];
  settings: BusinessSettings;
  onSaveProduct: (product: Product) => void;
  onDeleteProduct: (productId: string) => void;
  onResetSystem: (password: string) => Promise<{ ok: boolean; error?: string }>;
}

interface ProductFormState {
  name: string;
  category: ProductCategory;
  cost: string;
  price: string;
  imageUrl: string;
}

const EMPTY_FORM: ProductFormState = {
  name: '',
  category: 'candy',
  cost: '',
  price: '',
  imageUrl: '',
};

export const CatalogManager: React.FC<CatalogManagerProps> = ({
  products,
  settings,
  onSaveProduct,
  onDeleteProduct,
  onResetSystem,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'todos' | ProductCategory>('todos');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);

  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccessMsg, setResetSuccessMsg] = useState<string | null>(null);

  // Quick inline cost/price edit state
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineValues, setInlineValues] = useState<{ cost: string; price: string }>({
    cost: '',
    price: '',
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'todos' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.flavorOrVariant.toLowerCase().includes(q)
      );
    });
  }, [products, categoryFilter, search]);

  const summary = useMemo(() => {
    const total = products.length;
    const avgCost =
      total > 0 ? products.reduce((s, p) => s + (p.cost || 0), 0) / total : 0;
    const avgPrice =
      total > 0 ? products.reduce((s, p) => s + p.price, 0) / total : 0;
    const avgProfit = avgPrice - avgCost;
    return { total, avgCost, avgPrice, avgProfit };
  }, [products]);

  const openCreateModal = () => {
    setEditingProduct(null);
    setUploadError(null);
    setForm(EMPTY_FORM);
    setIsModalOpen(true);
  };

  const openEditModal = (product: Product) => {
    setEditingProduct(product);
    setUploadError(null);
    setForm({
      name: product.name,
      category:
        product.category === 'candy'
          ? 'candy'
          : product.category === 'postres'
          ? 'postres'
          : 'popsicle',
      cost: String(product.cost ?? 0),
      price: String(product.price),
      imageUrl: product.imageUrl || '',
    });
    setIsModalOpen(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setUploadingImage(true);
    try {
      const compressed = await compressImageFile(file, 480);
      const res = await fetch('/api/storage/product-image', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ dataUrl: compressed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        imageUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.imageUrl) {
        throw new Error(
          data.error || 'No se pudo subir la imagen a Supabase Storage.'
        );
      }
      setForm((f) => ({ ...f, imageUrl: data.imageUrl! }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'No se pudo subir la imagen.');
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const startInlineEdit = (product: Product) => {
    setInlineEditId(product.id);
    setInlineValues({
      cost: String(product.cost ?? 0),
      price: String(product.price),
    });
  };

  const saveInlineEdit = (product: Product) => {
    const nextCost = Math.max(0, Number(inlineValues.cost) || 0);
    const nextPrice = Math.max(0, Number(inlineValues.price) || 0);
    onSaveProduct({
      ...product,
      cost: nextCost,
      price: nextPrice,
    });
    setInlineEditId(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = form.name.trim();
    if (!cleanName) return;

    const parsedCost = Math.max(0, Number(form.cost) || 0);
    const parsedPrice = Math.max(0, Number(form.price) || 0);

    if (editingProduct) {
      onSaveProduct({
        ...editingProduct,
        name: cleanName,
        category: form.category,
        cost: parsedCost,
        price: parsedPrice,
        imageUrl: form.imageUrl.trim() || undefined,
      });
    } else {
      const skuPrefix =
        form.category === 'candy' ? 'CAN' : form.category === 'postres' ? 'POS' : 'POP';
      const existingSkus = new Set(products.map((p) => p.sku.toUpperCase()));
      let nextNum = products.reduce((maxVal, p) => {
        const match = new RegExp(`^${skuPrefix}-(\\d+)$`, 'i').exec(p.sku.trim());
        return match ? Math.max(maxVal, Number(match[1]) + 1) : maxVal;
      }, 101);
      while (existingSkus.has(`${skuPrefix}-${nextNum}`)) {
        nextNum += 1;
      }
      onSaveProduct({
        id: `prod-${Date.now()}`,
        sku: `${skuPrefix}-${nextNum}`,
        name: cleanName,
        category: form.category,
        cost: parsedCost,
        price: parsedPrice,
        unit: 'Pieza',
        flavorOrVariant: '',
        imageUrl: form.imageUrl.trim() || undefined,
        active: true,
      });
    }
    setIsModalOpen(false);
  };

  const formCostNum = Math.max(0, Number(form.cost) || 0);
  const formPriceNum = Math.max(0, Number(form.price) || 0);
  const formUnitProfit = formPriceNum - formCostNum;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-950 tracking-tight">
            Configuración de Productos
          </h1>
          <p className="text-sm font-medium text-slate-700 mt-1">
            Agrega productos nuevos con foto, nombre, costo y precio actual, o elimina los que ya no manejes.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-lg transition-colors whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Agregar Producto
        </button>
      </div>

      {resetSuccessMsg && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 px-4 py-3.5 bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-xl text-sm font-semibold"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>{resetSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setResetSuccessMsg(null)}
            className="p-1 border border-emerald-300 bg-white rounded-md hover:bg-emerald-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Colorful Summary metrics strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-5">
          <p className="text-xs font-bold text-rose-900">Productos registrados</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {summary.total}
          </p>
        </div>
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-5">
          <p className="text-xs font-bold text-amber-900">Costo promedio</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {formatCurrency(summary.avgCost, settings.currencySymbol)}
          </p>
        </div>
        <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-5">
          <p className="text-xs font-bold text-sky-900">Precio venta promedio</p>
          <p className="font-mono text-2xl font-extrabold text-slate-950 mt-1.5 tabular-nums">
            {formatCurrency(summary.avgPrice, settings.currencySymbol)}
          </p>
        </div>
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-5">
          <p className="text-xs font-bold text-emerald-900">Ganancia promedio / u.</p>
          <p className="font-mono text-2xl font-extrabold text-emerald-900 mt-1.5 tabular-nums">
            {formatCurrency(summary.avgProfit, settings.currencySymbol)}
          </p>
        </div>
      </div>

      {/* Search & Table */}
      <div className="bg-white border border-slate-300 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
          <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar producto por nombre o sabor..."
                className="w-full pl-9 pr-3 py-2 text-sm text-slate-950 placeholder:text-slate-500 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
              />
            </div>

            <div className="flex items-center gap-2">
              {(['candy', 'popsicle', 'postres'] as const).map((cat) => {
                const active = categoryFilter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategoryFilter((prev) => (prev === cat ? 'todos' : cat))}
                    className={`px-3.5 py-2 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap ${
                      active
                        ? cat === 'popsicle'
                          ? 'bg-rose-600 border-rose-800 text-white'
                          : cat === 'postres'
                          ? 'bg-violet-600 border-violet-800 text-white'
                          : 'bg-amber-600 border-amber-800 text-white'
                        : 'bg-white border-slate-300 text-slate-900 hover:bg-slate-100 hover:border-slate-400'
                    }`}
                  >
                    {CATEGORY_LABELS[cat]}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-xs font-medium text-slate-700">
            Haz clic en cualquier costo o precio para editarlo rápido.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800 uppercase tracking-wide">
                <th className="py-3.5 px-5">Producto</th>
                <th className="py-3.5 px-4 text-right">Costo</th>
                <th className="py-3.5 px-4 text-right">Precio Actual</th>
                <th className="py-3.5 px-4 text-right">Ganancia</th>
                <th className="py-3.5 px-5 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.map((p) => {
                const isEditingInline = inlineEditId === p.id;
                const cost = p.cost || 0;
                const unitProfit = p.price - cost;

                return (
                  <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-5">
                      <div className="flex items-center gap-3.5">
                        <ProductVisual
                          name={p.name}
                          category={p.category}
                          imageUrl={p.imageUrl}
                          className="w-12 h-12 rounded-lg shrink-0 border border-slate-300"
                        />
                        <div className="min-w-0">
                          <p className="font-bold text-slate-950 truncate">{p.name}</p>
                          <p className="text-xs font-medium text-slate-700 truncate">
                            {CATEGORY_LABELS[p.category] || 'Popsicle'}
                            {p.flavorOrVariant ? ` · ${p.flavorOrVariant}` : ''}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 font-mono text-right text-slate-900 tabular-nums">
                      {isEditingInline ? (
                        <input
                          type="number"
                          min={0}
                          step="0.50"
                          value={inlineValues.cost}
                          onChange={(e) =>
                            setInlineValues((v) => ({ ...v, cost: e.target.value }))
                          }
                          aria-label={`Nuevo costo de ${p.name}`}
                          className="w-24 px-2 py-1 text-right text-xs font-mono text-slate-950 bg-white border border-amber-500 rounded focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => startInlineEdit(p)}
                          title="Clic para cambiar costo"
                          className="px-2.5 py-1 rounded-md border border-slate-300 bg-slate-50 hover:border-amber-500 hover:bg-amber-50 hover:text-amber-900 font-semibold transition-colors"
                        >
                          {formatCurrency(cost, settings.currencySymbol)}
                        </button>
                      )}
                    </td>

                    <td className="py-3.5 px-4 font-mono text-right font-bold text-slate-950 tabular-nums">
                      {isEditingInline ? (
                        <input
                          type="number"
                          min={0}
                          step="0.50"
                          value={inlineValues.price}
                          onChange={(e) =>
                            setInlineValues((v) => ({ ...v, price: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              saveInlineEdit(p);
                            } else if (e.key === 'Escape') {
                              setInlineEditId(null);
                            }
                          }}
                          aria-label={`Nuevo precio de ${p.name}`}
                          className="w-24 px-2 py-1 text-right text-xs font-mono text-slate-950 bg-white border border-rose-500 rounded focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => startInlineEdit(p)}
                          title="Clic para cambiar precio"
                          className="px-2.5 py-1 rounded-md border border-slate-300 bg-slate-50 hover:border-rose-500 hover:bg-rose-50 hover:text-rose-900 font-bold transition-colors"
                        >
                          {formatCurrency(p.price, settings.currencySymbol)}
                        </button>
                      )}
                    </td>

                    <td className="py-3.5 px-4 font-mono text-right font-bold tabular-nums">
                      <span className={unitProfit >= 0 ? 'text-emerald-800' : 'text-rose-800'}>
                        {formatCurrency(unitProfit, settings.currencySymbol)}
                      </span>
                    </td>

                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      {isEditingInline ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => saveInlineEdit(p)}
                            title="Guardar cambios"
                            className="p-1.5 border border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-md"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setInlineEditId(null)}
                            title="Cancelar"
                            className="p-1.5 border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 rounded-md"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 hover:border-slate-400 rounded-md"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteProduct(p.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-rose-800 bg-rose-50 border border-rose-300 hover:bg-rose-100 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Eliminar
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm font-medium text-slate-700">
                    No hay productos registrados con esa búsqueda.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Product Modal: ONLY Image, Name/Flavor, Cost, Current Price */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
        >
          <div className="bg-white border border-slate-300 rounded-xl w-full max-w-md max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200">
              <h2 id="product-modal-title" className="font-display text-xl font-extrabold text-slate-950">
                {editingProduct ? 'Editar Producto' : 'Registrar Producto Nuevo'}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 border border-slate-300 bg-white text-slate-700 hover:text-slate-950 hover:border-slate-400 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-5 text-sm overflow-y-auto">
              {/* 1. Subir una imagen */}
              <div className="p-4 bg-slate-50 border border-slate-300 rounded-xl flex items-center gap-4">
                <ProductVisual
                  name={form.name || 'Producto'}
                  category={form.category}
                  imageUrl={form.imageUrl}
                  className="w-20 h-20 rounded-lg shrink-0 border border-slate-300"
                />
                <div className="flex-1 min-w-0 space-y-2">
                  <p className="text-xs font-bold text-slate-900">Subir una imagen</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleImageUpload(e)}
                      className="hidden"
                      id="product-image-upload"
                    />
                    <label
                      htmlFor="product-image-upload"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-slate-900 border border-slate-950 hover:bg-slate-800 rounded-lg cursor-pointer transition-colors"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {uploadingImage ? 'Subiendo a Supabase...' : 'Elegir Imagen'}
                    </label>
                    {form.imageUrl && (
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, imageUrl: '' }))}
                        className="px-2.5 py-1.5 text-xs font-bold text-rose-800 bg-white border border-rose-300 hover:bg-rose-50 rounded-lg"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                  {uploadError && (
                    <p className="text-[11px] font-semibold text-rose-800">{uploadError}</p>
                  )}
                </div>
              </div>

              {/* 2. Categoría: Candy, Popsicle o Postres */}
              <div>
                <span className="block text-xs font-bold text-slate-900 mb-2">
                  Tipo de producto *
                </span>
                <div className="grid grid-cols-3 gap-2.5">
                  {(['candy', 'popsicle', 'postres'] as const).map((cat) => {
                    const selected = form.category === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setForm((f) => ({ ...f, category: cat }))}
                        className={`py-2.5 px-2 rounded-lg border text-xs font-bold transition-colors ${
                          selected
                            ? cat === 'popsicle'
                              ? 'bg-rose-600 border-rose-800 text-white'
                              : cat === 'postres'
                              ? 'bg-violet-600 border-violet-800 text-white'
                              : 'bg-amber-600 border-amber-800 text-white'
                            : 'bg-white border-slate-300 text-slate-900 hover:bg-slate-100 hover:border-slate-400'
                        }`}
                      >
                        {CATEGORY_LABELS[cat]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Nombre del producto (nombre, sabor, esas cosas) */}
              <label className="block">
                <span className="text-xs font-bold text-slate-900">
                  Nombre del producto (nombre, sabor, etc.) *
                </span>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Ej. Paleta de Fresa con Crema 110ml"
                  className="mt-1.5 w-full px-3.5 py-2.5 text-sm text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>

              {/* 3. Costo y 4. Precio actual */}
              <div className="grid grid-cols-2 gap-3.5">
                <label className="block">
                  <span className="text-xs font-bold text-slate-900">
                    Costo del producto ({settings.currencySymbol}) *
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.50"
                    required
                    value={form.cost}
                    onChange={(e) => setForm((f) => ({ ...f, cost: e.target.value }))}
                    placeholder="0.00"
                    className="mt-1.5 w-full px-3.5 py-2.5 font-mono text-sm font-bold text-slate-950 bg-slate-50 border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:bg-white focus:border-rose-500"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-bold text-slate-900">
                    Precio actual ({settings.currencySymbol}) *
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.50"
                    required
                    value={form.price}
                    onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
                    placeholder="0.00"
                    className="mt-1.5 w-full px-3.5 py-2.5 font-mono text-sm font-bold text-slate-950 bg-slate-50 border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:bg-white focus:border-rose-500"
                  />
                </label>
              </div>

              <div className="px-4 py-3 bg-emerald-50/70 border border-emerald-300 rounded-lg flex items-center justify-between text-xs">
                <span className="font-bold text-emerald-950">Ganancia estimada por unidad:</span>
                <span
                  className={`font-mono font-extrabold tabular-nums ${
                    formUnitProfit >= 0 ? 'text-emerald-900' : 'text-rose-800'
                  }`}
                >
                  {formatCurrency(formUnitProfit, settings.currencySymbol)}
                </span>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={uploadingImage}
                  className="px-4 py-2 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 disabled:opacity-60 rounded-lg"
                >
                  {editingProduct ? 'Guardar Cambios' : 'Agregar Producto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bottom Section: Factory Reset Button */}
      <section className="bg-white border border-rose-300 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-extrabold text-slate-950 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-rose-700" />
            Reinicio completo del sistema
          </h2>
          <p className="text-xs sm:text-sm font-medium text-slate-700">
            Limpia todos los productos registrados, ventas, turnos, clientes adicionales e inventario para dejar la aplicación desde cero como en su primer uso.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setResetPassword('');
            setResetError(null);
            setShowResetPassword(false);
            setIsResetModalOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RotateCcw className="w-4 h-4" />
          Reset
        </button>
      </section>

      {/* Password Verification Modal for Reset */}
      {isResetModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-modal-title"
        >
          <div className="bg-white border border-slate-300 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-rose-50/70">
              <div className="flex items-center gap-2 text-rose-900">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h2 id="reset-modal-title" className="font-display text-lg font-extrabold text-slate-950">
                  Confirmar Reset del Sistema
                </h2>
              </div>
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => setIsResetModalOpen(false)}
                className="p-1.5 border border-slate-300 bg-white text-slate-700 hover:text-slate-950 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!resetPassword.trim()) {
                  setResetError('Ingresa la contraseña de autorización.');
                  return;
                }
                setResetBusy(true);
                setResetError(null);
                const result = await onResetSystem(resetPassword);
                setResetBusy(false);
                if (!result.ok) {
                  setResetError(result.error || 'Contraseña incorrecta.');
                  return;
                }
                setResetPassword('');
                setIsResetModalOpen(false);
                setResetSuccessMsg(
                  'Sistema reiniciado correctamente. Todos los productos registrados, ventas, turnos e inventario quedaron limpios.'
                );
              }}
              className="p-6 space-y-4 text-sm"
            >
              <p className="text-xs sm:text-sm font-medium text-slate-800 leading-relaxed">
                Esta acción borrará de forma permanente todos los productos registrados, ventas, turnos, clientes adicionales e inventario, dejando el sistema completamente limpio como en su primer uso.
              </p>

              <label className="block">
                <span className="text-xs font-bold text-slate-900">
                  Ingresa la contraseña para confirmar *
                </span>
                <div className="relative mt-1.5">
                  <Lock className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showResetPassword ? 'text' : 'password'}
                    required
                    autoFocus
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    placeholder="Contraseña de autorización"
                    className="w-full pl-9 pr-11 py-2.5 text-sm text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword((v) => !v)}
                    aria-label={showResetPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:text-slate-950"
                  >
                    {showResetPassword ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </label>

              {resetError && (
                <p
                  role="alert"
                  className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-300 rounded-lg px-3 py-2"
                >
                  {resetError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => setIsResetModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={resetBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 disabled:opacity-60 rounded-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {resetBusy ? 'Reiniciando...' : 'Confirmar Reset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
