import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  CreditCard,
  Eye,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Settings2,
  Smartphone,
  Trash2,
  UserPlus,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  BusinessSettings,
  CartItem,
  ConnectedHardwarePrinter,
  Customer,
  Invoice,
  PaymentMethod,
  Product,
  ProductCategory,
} from '../types/pos';
import {
  CATEGORY_LABELS,
  formatCurrency,
  formatDateTime,
  formatInvoiceCategoryTag,
  getInvoiceOwnerLabel,
  isSameDay,
  padFolio,
  PAYMENT_METHOD_LABELS,
} from '../utils/formatters';
import { playAddBeep, playSaleSuccessChime } from '../utils/soundEffects';
import { ProductVisual } from './ProductVisual';

interface PosTerminalProps {
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
  settings: BusinessSettings;
  connectedPrinter: ConnectedHardwarePrinter | null;
  lastIssuedInvoice: Invoice | null;
  onToggleSound: () => void;
  onGoToCatalog: () => void;
  onAddCustomer: (customer: Customer) => void;
  onIssueInvoice: (
    payload: {
      customer: Customer;
      items: CartItem[];
      globalDiscountPercent: number;
      taxEnabled: boolean;
      paymentMethod: PaymentMethod;
      amountPaid: number;
      notes: string;
    },
    shouldPrint: boolean
  ) => void;
  onReprintInvoice: (invoice: Invoice) => void;
  onPreviewDraft: (invoice: Invoice) => void;
  onDismissLastInvoice: () => void;
}

type CategoryFilter = 'todos' | ProductCategory;

const CATEGORY_TABS: Array<{ id: ProductCategory; label: string }> = [
  { id: 'candy', label: 'Candy' },
  { id: 'popsicle', label: 'Popsicle' },
  { id: 'postres', label: 'Postres' },
];

const QUICK_CASH_BILLS = [50, 100, 200, 500];

export const PosTerminal: React.FC<PosTerminalProps> = ({
  products,
  customers,
  invoices,
  settings,
  connectedPrinter,
  lastIssuedInvoice,
  onToggleSound,
  onGoToCatalog,
  onAddCustomer,
  onIssueInvoice,
  onReprintInvoice,
  onPreviewDraft,
  onDismissLastInvoice,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('todos');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(customers[0]?.id || 'cust-cf');
  const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
  const [newCustomer, setNewCustomer] = useState({
    name: '',
    taxId: '',
    phone: '',
    address: '',
  });

  const [checkoutStep, setCheckoutStep] = useState<'cart' | 'payment' | 'receipt'>('cart');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');
  const [amountPaidInput, setAmountPaidInput] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const todaySummary = useMemo(() => {
    const now = new Date();
    const validToday = invoices.filter(
      (i) => i.status === 'emitida' && isSameDay(i.createdAt, now)
    );
    return {
      count: validToday.length,
      total: validToday.reduce((sum, i) => sum + i.total, 0),
    };
  }, [invoices]);

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeProducts.filter((p) => {
      const matchesCat = categoryFilter === 'todos' || p.category === categoryFilter;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.flavorOrVariant.toLowerCase().includes(q)
      );
    });
  }, [activeProducts, categoryFilter, searchQuery]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || customers[0],
    [customers, selectedCustomerId]
  );

  const cartQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) {
      map.set(item.product.id, item.quantity);
    }
    return map;
  }, [cart]);

  const totals = useMemo(() => {
    const total = cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    const totalUnits = cart.reduce((sum, item) => sum + item.quantity, 0);

    return {
      subtotal: total,
      total,
      totalUnits,
    };
  }, [cart]);

  const parsedAmountPaid = useMemo(() => {
    if (paymentMethod !== 'efectivo' && paymentMethod !== 'mixto') {
      return totals.total;
    }
    if (amountPaidInput.trim() === '') return totals.total;
    const val = Number(amountPaidInput);
    return Number.isFinite(val) ? val : 0;
  }, [amountPaidInput, paymentMethod, totals.total]);

  const changeAmount = Math.max(0, parsedAmountPaid - totals.total);

  const addToCart = (product: Product) => {
    setErrorMsg(null);
    if (lastIssuedInvoice) {
      onDismissLastInvoice();
    }
    setCheckoutStep('cart');
    const unitPrice = product.price;
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [...prev, { product, quantity: 1, unitPrice, discountPercent: 0 }];
    });
    playAddBeep(settings.soundEnabled);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      const exactSku = activeProducts.find(
        (p) => p.sku.toLowerCase() === searchQuery.trim().toLowerCase()
      );
      const target = exactSku || (filteredProducts.length === 1 ? filteredProducts[0] : null);
      if (target) {
        e.preventDefault();
        addToCart(target);
        setSearchQuery('');
      }
    }
  };

  const updateCartQuantity = (productId: string, nextQty: number) => {
    setErrorMsg(null);
    setCheckoutStep('cart');
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) => (i.product.id === productId ? { ...i, quantity: nextQty } : i))
    );
  };

  const clearCart = () => {
    setCart([]);
    setAmountPaidInput('');
    setNotes('');
    setErrorMsg(null);
    setCheckoutStep('cart');
  };

  const handleSaveNewCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustomer.name.trim()) return;
    const created: Customer = {
      id: `cust-${Date.now()}`,
      name: newCustomer.name.trim(),
      taxId: newCustomer.taxId.trim() || '000000000',
      phone: newCustomer.phone.trim(),
      email: '',
      address: newCustomer.address.trim(),
    };
    onAddCustomer(created);
    setSelectedCustomerId(created.id);
    setNewCustomer({ name: '', taxId: '', phone: '', address: '' });
    setShowNewCustomerForm(false);
  };

  const buildDraftInvoice = (): Invoice => {
    const draftItems = cart.map((item) => {
      const lineTotal = item.unitPrice * item.quantity;
      return {
        productId: item.product.id,
        sku: item.product.sku,
        name: item.product.name,
        category: item.product.category,
        unit: item.product.unit,
        quantity: item.quantity,
        unitCost: Number(item.product.cost) || 0,
        unitPrice: item.unitPrice,
        discountPercent: 0,
        lineTotal,
      };
    });

    return {
      id: `draft-${Date.now()}`,
      folio: padFolio(settings.folioPrefix, settings.nextFolioNumber),
      createdAt: new Date().toISOString(),
      customer: selectedCustomer,
      items: draftItems,
      subtotal: totals.subtotal,
      globalDiscountPercent: 0,
      discountAmount: 0,
      taxEnabled: false,
      taxRate: 0,
      taxAmount: 0,
      total: totals.total,
      paymentMethod,
      amountPaid: parsedAmountPaid,
      changeAmount,
      notes: notes.trim(),
      ownerName: getInvoiceOwnerLabel({ items: draftItems, ownerName: 'Azira Arcia' }),
      status: 'emitida',
      printedVia: settings.printerMode,
    };
  };

  const handleSelectPaymentAndRegister = (method: 'efectivo' | 'tarjeta' | 'transferencia') => {
    if (cart.length === 0) {
      setErrorMsg('Agrega al menos un producto para cobrar.');
      return;
    }

    let finalAmountPaid = totals.total;
    if (method === 'efectivo' && amountPaidInput.trim() !== '') {
      const entered = Number(amountPaidInput);
      if (!Number.isFinite(entered) || entered < totals.total) {
        setErrorMsg('El monto recibido en efectivo es menor al total a pagar.');
        return;
      }
      finalAmountPaid = entered;
    }

    setErrorMsg(null);
    setPaymentMethod(method);
    playSaleSuccessChime(settings.soundEnabled);
    onIssueInvoice(
      {
        customer: selectedCustomer,
        items: cart,
        globalDiscountPercent: 0,
        taxEnabled: false,
        paymentMethod: method,
        amountPaid: finalAmountPaid,
        notes: notes.trim(),
      },
      false
    );
    setCart([]);
    setAmountPaidInput('');
    setNotes('');
    setCheckoutStep('receipt');
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F4' && cart.length > 0) {
        e.preventDefault();
        clearCart();
      } else if (e.key === 'F8') {
        if (checkoutStep === 'cart' && cart.length > 0) {
          e.preventDefault();
          setCheckoutStep('payment');
        } else if (checkoutStep === 'receipt' && lastIssuedInvoice) {
          e.preventDefault();
          onReprintInvoice(lastIssuedInvoice);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const printerLabel = connectedPrinter
    ? `${connectedPrinter.label} (${connectedPrinter.mode.toUpperCase()})`
    : settings.printerMode === 'python_bridge'
    ? 'Agente Python Local'
    : settings.printerMode === 'navegador'
    ? `Sistema (${settings.paperWidth})`
    : `${settings.printerMode.toUpperCase()} sin conectar`;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-7 sm:py-8 space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-950 tracking-tight">
            Punto de Venta y Facturación
          </h1>
          <p className="text-sm font-medium text-slate-700 mt-1">
            Selecciona productos del catálogo para agregar al ticket y cobrar al instante.
          </p>
        </div>
        <div className="text-xs sm:text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-4 py-2 tabular-nums whitespace-nowrap self-start sm:self-auto">
          Hoy: <span className="font-bold text-slate-950">{todaySummary.count}</span> ventas ·{' '}
          <span className="font-mono font-extrabold text-slate-950">
            {formatCurrency(todaySummary.total, settings.currencySymbol)}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-start">
        {/* Left column: Catalog & Product Grid (7 cols) */}
        <section aria-label="Catálogo de productos" className="lg:col-span-7 space-y-6">
          {/* Search + Quick actions toolbar */}
          <div className="bg-white border border-slate-300 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Buscar paleta, dulce, postre o SKU (F2 · Enter agrega)..."
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-950 placeholder:text-slate-500 focus:outline-none focus:bg-white focus:border-rose-600 focus:ring-1 focus:ring-rose-600"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onGoToCatalog}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-bold text-slate-900 bg-slate-100 border border-slate-300 hover:bg-slate-200 hover:border-slate-400 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  Configurar Productos
                </button>

                <button
                  type="button"
                  onClick={onToggleSound}
                  title={settings.soundEnabled ? 'Silenciar sonidos POS' : 'Activar sonidos POS'}
                  aria-label={settings.soundEnabled ? 'Silenciar sonidos POS' : 'Activar sonidos POS'}
                  className="p-2.5 text-slate-800 hover:text-slate-950 bg-slate-100 border border-slate-300 hover:bg-slate-200 hover:border-slate-400 rounded-lg transition-colors"
                >
                  {settings.soundEnabled ? (
                    <Volume2 className="w-4 h-4" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-600" />
                  )}
                </button>
              </div>
            </div>

            {/* Category filter */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                {CATEGORY_TABS.map((tab) => {
                  const isActive = categoryFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() =>
                        setCategoryFilter((prev) => (prev === tab.id ? 'todos' : tab.id))
                      }
                      className={`px-4 py-1.5 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                        isActive
                          ? tab.id === 'popsicle'
                            ? 'bg-rose-600 border-rose-800 text-white'
                            : tab.id === 'postres'
                            ? 'bg-violet-600 border-violet-800 text-white'
                            : 'bg-amber-600 border-amber-800 text-white'
                          : 'bg-white border-slate-300 text-slate-900 hover:bg-slate-100 hover:border-slate-400'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <span className="text-xs font-semibold text-slate-700">
                {filteredProducts.length} productos disponibles
              </span>
            </div>
          </div>

          {/* Product Grid */}
          {filteredProducts.length === 0 ? (
            <div className="bg-white border border-slate-300 rounded-xl p-10 text-center">
              <p className="text-sm font-semibold text-slate-900">
                No se encontraron productos que coincidan con "{searchQuery}".
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('todos');
                }}
                className="mt-4 px-4 py-2 text-xs font-bold text-rose-800 bg-rose-50 border border-rose-300 hover:bg-rose-100 rounded-lg transition-colors"
              >
                Mostrar todo el catálogo
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 sm:gap-5">
              {filteredProducts.map((product) => {
                const qtyInCart = cartQtyMap.get(product.id) || 0;

                return (
                  <motion.div
                    key={product.id}
                    role="button"
                    tabIndex={0}
                    whileHover={{ y: -2 }}
                    transition={{ duration: 0.14 }}
                    onClick={() => addToCart(product)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        addToCart(product);
                      }
                    }}
                    className={`group text-left bg-white border rounded-xl overflow-hidden transition-colors flex flex-col cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 ${
                      qtyInCart > 0
                        ? 'border-rose-500 ring-1 ring-rose-300 shadow-sm'
                        : 'border-slate-300 hover:border-slate-400 hover:shadow-sm'
                    }`}
                  >
                    <div className="relative w-full">
                      <ProductVisual
                        name={product.name}
                        category={product.category}
                        imageUrl={product.imageUrl}
                        className="w-full h-32"
                      />

                      {qtyInCart > 0 && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1 bg-white/95 backdrop-blur-sm border border-rose-300 rounded-lg px-1.5 py-1 shadow-md"
                        >
                          <button
                            type="button"
                            aria-label={`Disminuir cantidad de ${product.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateCartQuantity(product.id, qtyInCart - 1);
                            }}
                            className="w-7 h-7 flex items-center justify-center rounded-md border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 transition-colors"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="font-mono text-sm font-extrabold text-slate-950 tabular-nums px-2">
                            {qtyInCart}
                          </span>
                          <button
                            type="button"
                            aria-label={`Aumentar cantidad de ${product.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateCartQuantity(product.id, qtyInCart + 1);
                            }}
                            className="w-7 h-7 flex items-center justify-center rounded-md border border-rose-800 bg-rose-600 hover:bg-rose-700 text-white transition-colors"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5 w-full">
                      <div>
                        <p className="text-[11px] font-bold text-slate-700 tracking-wide truncate">
                          {CATEGORY_LABELS[product.category]} · {product.sku}
                        </p>
                        <h3 className="text-base font-bold text-slate-950 leading-snug mt-0.5 line-clamp-2">
                          {product.name}
                        </h3>
                        {product.flavorOrVariant && (
                          <p className="text-xs font-medium text-slate-700 mt-0.5 truncate">
                            {product.flavorOrVariant}
                          </p>
                        )}
                      </div>

                      <div className="flex items-baseline justify-between gap-2 pt-2.5 border-t border-slate-200">
                        <span className="font-mono text-base font-extrabold text-slate-950 tabular-nums">
                          {formatCurrency(product.price, settings.currencySymbol)}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-700 truncate">
                          {qtyInCart > 0 ? 'Seleccionado' : 'Clic para agregar'}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right column: Selected Products, Pagar, Payment Selection & Registered Ticket (5 cols) */}
        <aside
          aria-label="Ticket de compra"
          className="lg:col-span-5 bg-white border border-slate-300 rounded-xl p-5 sm:p-6 space-y-5 lg:sticky lg:top-24"
        >
          {checkoutStep === 'receipt' && lastIssuedInvoice ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-emerald-200">
                <div className="flex items-center gap-2 text-emerald-800">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-950">
                    Ticket Registrado
                  </h2>
                </div>
                <span className="font-mono text-sm font-extrabold text-emerald-900 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded-md tabular-nums">
                  {lastIssuedInvoice.folio}
                </span>
              </div>

              {/* Ticket Metadata: Numero de ticket, Duena, Fecha y Hora, Metodo de Pago */}
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-800 font-semibold">Número de ticket:</span>
                  <span className="font-mono font-bold text-slate-950 tabular-nums">
                    {lastIssuedInvoice.folio}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-800 font-semibold">Dueña:</span>
                  <span className="font-bold text-slate-950">
                    {getInvoiceOwnerLabel(lastIssuedInvoice)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-800 font-semibold">Fecha y hora:</span>
                  <span className="font-mono font-bold text-slate-950 tabular-nums">
                    {formatDateTime(lastIssuedInvoice.createdAt)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-800 font-semibold">Método de pago:</span>
                  <span className="font-bold text-slate-950">
                    {PAYMENT_METHOD_LABELS[lastIssuedInvoice.paymentMethod]}
                  </span>
                </div>
              </div>

              {/* Registered Products Summary */}
              <div className="border border-slate-300 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 grid grid-cols-12 text-[11px] font-bold text-slate-800 uppercase tracking-wide">
                  <span className="col-span-6">Producto</span>
                  <span className="col-span-2 text-center">Cant.</span>
                  <span className="col-span-4 text-right">Precio</span>
                </div>
                <div className="divide-y divide-slate-200 max-h-[220px] overflow-y-auto">
                  {lastIssuedInvoice.items.map((item) => (
                    <div
                      key={`${item.productId}-${item.sku}`}
                      className="px-3.5 py-2.5 grid grid-cols-12 items-center text-xs"
                    >
                      <div className="col-span-6 min-w-0 pr-2">
                        <p className="font-bold text-slate-950 truncate">{item.name}</p>
                        <p className="text-[11px] font-mono font-medium text-slate-700 tabular-nums">
                          {formatInvoiceCategoryTag(item.category)} ·{' '}
                          {formatCurrency(item.unitPrice, settings.currencySymbol)} c/u
                        </p>
                      </div>
                      <span className="col-span-2 text-center font-mono font-bold text-slate-950 tabular-nums">
                        {item.quantity}
                      </span>
                      <span className="col-span-4 text-right font-mono font-bold text-slate-950 tabular-nums">
                        {formatCurrency(item.lineTotal, settings.currencySymbol)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Total Paid */}
              <div className="bg-slate-50 border border-slate-300 rounded-xl p-4 space-y-2 text-xs">
                <div className="flex justify-between items-baseline">
                  <span className="font-display text-base font-extrabold text-slate-950">Total Pagado</span>
                  <span className="font-mono text-2xl font-extrabold text-slate-950 tabular-nums">
                    {formatCurrency(lastIssuedInvoice.total, settings.currencySymbol)}
                  </span>
                </div>
                <p className="text-center font-bold text-slate-900 pt-2 border-t border-slate-200">
                  Gracias por su compra
                </p>
              </div>

              {/* Print & New Sale Actions */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => onReprintInvoice(lastIssuedInvoice)}
                  className="w-full py-3.5 px-4 inline-flex items-center justify-center gap-2 text-sm font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 active:scale-[0.99] rounded-xl transition-all shadow-sm"
                >
                  <Printer className="w-4 h-4" />
                  Imprimir Ticket ({printerLabel})
                </button>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onPreviewDraft(lastIssuedInvoice)}
                    className="py-2.5 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 hover:border-slate-400 rounded-lg transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Vista Previa
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDismissLastInvoice();
                      setCheckoutStep('cart');
                    }}
                    className="py-2.5 px-3 text-xs font-bold text-slate-950 bg-slate-100 border border-slate-300 hover:bg-slate-200 hover:border-slate-400 rounded-lg transition-colors"
                  >
                    Nueva Venta
                  </button>
                </div>
              </div>
            </div>
          ) : checkoutStep === 'payment' && cart.length > 0 ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setCheckoutStep('cart');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-900 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Volver
                </button>
                <span className="text-xs font-mono font-bold text-slate-800 tabular-nums">
                  Ticket {padFolio(settings.folioPrefix, settings.nextFolioNumber)}
                </span>
              </div>

              <div className="bg-slate-950 text-white rounded-xl p-4 flex items-center justify-between border border-slate-800">
                <div>
                  <p className="text-xs font-semibold text-slate-300">Total a Pagar ({totals.totalUnits} pzas)</p>
                  <p className="font-mono text-3xl font-extrabold tabular-nums mt-0.5">
                    {formatCurrency(totals.total, settings.currencySymbol)}
                  </p>
                </div>
              </div>

              {/* Optional Cash Calculator before tapping Efectivo */}
              <div className="p-3.5 bg-slate-50 border border-slate-300 rounded-xl space-y-2.5">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="cash-received"
                      className="block text-[11px] font-bold text-slate-800"
                    >
                      Efectivo recibido (opcional)
                    </label>
                    <input
                      id="cash-received"
                      type="number"
                      min={0}
                      step="0.50"
                      placeholder={totals.total.toFixed(2)}
                      value={amountPaidInput}
                      onChange={(e) => setAmountPaidInput(e.target.value)}
                      className="mt-1 w-full px-3 py-2 text-sm font-mono font-bold text-slate-950 bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-rose-500"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <div className="px-3 py-2 bg-white border border-slate-300 rounded-lg flex items-center justify-between h-[38px]">
                      <span className="text-xs font-semibold text-slate-800">Cambio:</span>
                      <span className="font-mono text-sm font-extrabold text-emerald-800 tabular-nums">
                        {formatCurrency(changeAmount, settings.currencySymbol)}
                      </span>
                    </div>
                  </div>
                </div>

                {totals.total > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setAmountPaidInput(totals.total.toFixed(2))}
                      className="px-2.5 py-1 text-[11px] font-mono font-bold bg-white border border-slate-300 hover:bg-slate-100 text-slate-950 rounded-md whitespace-nowrap"
                    >
                      Exacto
                    </button>
                    {QUICK_CASH_BILLS.map((bill) => (
                      <button
                        key={bill}
                        type="button"
                        onClick={() => setAmountPaidInput(String(bill))}
                        className="px-2.5 py-1 text-[11px] font-mono font-bold bg-white border border-slate-300 hover:bg-slate-100 text-slate-950 rounded-md whitespace-nowrap tabular-nums"
                      >
                        {settings.currencySymbol}
                        {bill}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {errorMsg && (
                <p
                  role="alert"
                  className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-300 rounded-lg px-3 py-2"
                >
                  {errorMsg}
                </p>
              )}

              <div className="space-y-3">
                <h2 className="font-display text-base font-extrabold text-slate-950">
                  Selecciona el método de pago para registrar el ticket:
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => handleSelectPaymentAndRegister('efectivo')}
                    className="flex flex-col items-center justify-center gap-2 py-4 px-3 rounded-xl border-2 border-emerald-400 bg-emerald-50 hover:bg-emerald-600 hover:border-emerald-700 hover:text-white text-emerald-950 font-bold text-sm transition-colors"
                  >
                    <Banknote className="w-6 h-6" />
                    <span>Efectivo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectPaymentAndRegister('tarjeta')}
                    className="flex flex-col items-center justify-center gap-2 py-4 px-3 rounded-xl border-2 border-sky-400 bg-sky-50 hover:bg-sky-600 hover:border-sky-700 hover:text-white text-sky-950 font-bold text-sm transition-colors"
                  >
                    <CreditCard className="w-6 h-6" />
                    <span>Tarjeta</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectPaymentAndRegister('transferencia')}
                    className="flex flex-col items-center justify-center gap-2 py-4 px-3 rounded-xl border-2 border-amber-400 bg-amber-50 hover:bg-amber-600 hover:border-amber-700 hover:text-white text-amber-950 font-bold text-sm transition-colors"
                  >
                    <Smartphone className="w-6 h-6" />
                    <span>Transferencia</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Invoice header & folio */}
              <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-slate-200">
                <div>
                  <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-950">
                    Resumen de Compra
                  </h2>
                  <p className="text-xs font-medium text-slate-700 mt-0.5">
                    Ticket próximo:{' '}
                    <span className="font-mono font-bold text-slate-950 tabular-nums">
                      {padFolio(settings.folioPrefix, settings.nextFolioNumber)}
                    </span>{' '}
                    · {printerLabel}
                  </p>
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={clearCart}
                    title="Vaciar ticket (F4)"
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:text-rose-800 hover:border-rose-400 hover:bg-rose-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Vaciar (F4)
                  </button>
                )}
              </div>

              {/* Customer Selector */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="customer-select" className="text-xs font-bold text-slate-900">
                    Cliente
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowNewCustomerForm((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-300 bg-rose-50 text-xs font-bold text-rose-800 hover:bg-rose-100"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {showNewCustomerForm ? 'Cancelar' : 'Nuevo cliente'}
                  </button>
                </div>

                {!showNewCustomerForm ? (
                  <select
                    id="customer-select"
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm font-medium bg-slate-50 border border-slate-300 rounded-lg text-slate-950 focus:outline-none focus:bg-white focus:border-rose-500"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.taxId && c.taxId !== '000000000' ? `(${c.taxId})` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <form
                    onSubmit={handleSaveNewCustomer}
                    className="p-3.5 bg-slate-50 border border-slate-300 rounded-lg space-y-2.5"
                  >
                    <input
                      type="text"
                      required
                      placeholder="Nombre completo o Razón Social *"
                      value={newCustomer.name}
                      onChange={(e) => setNewCustomer((p) => ({ ...p, name: e.target.value }))}
                      className="w-full px-3 py-2 text-xs text-slate-950 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-500"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder="NIT / RNC / RFC"
                        value={newCustomer.taxId}
                        onChange={(e) => setNewCustomer((p) => ({ ...p, taxId: e.target.value }))}
                        className="w-full px-3 py-2 text-xs text-slate-950 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-500"
                      />
                      <input
                        type="text"
                        placeholder="Teléfono"
                        value={newCustomer.phone}
                        onChange={(e) => setNewCustomer((p) => ({ ...p, phone: e.target.value }))}
                        className="w-full px-3 py-2 text-xs text-slate-950 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-500"
                      />
                    </div>
                    <input
                      type="text"
                      placeholder="Dirección (opcional)"
                      value={newCustomer.address}
                      onChange={(e) => setNewCustomer((p) => ({ ...p, address: e.target.value }))}
                      className="w-full px-3 py-2 text-xs text-slate-950 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-500"
                    />
                    <button
                      type="submit"
                      className="w-full py-2 text-xs font-bold text-white bg-slate-900 border border-slate-950 hover:bg-slate-800 rounded-md transition-colors"
                    >
                      Guardar y seleccionar cliente
                    </button>
                  </form>
                )}
              </div>

              {/* Selected Products List: Nombre, Precio y Cantidad */}
              <div className="border-t border-b border-slate-200 py-2.5 max-h-[280px] overflow-y-auto divide-y divide-slate-200">
                {cart.length === 0 ? (
                  <div className="py-8 text-center text-xs font-medium text-slate-700">
                    Selecciona productos Candy, Popsicle o Postres del catálogo para ver su nombre, precio y cantidad aquí.
                  </div>
                ) : (
                  <AnimatePresence initial={false}>
                    {cart.map((item) => {
                      const lineTotal = item.unitPrice * item.quantity;
                      return (
                        <motion.div
                          key={item.product.id}
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, x: -12 }}
                          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                          className="py-3 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold text-slate-950 truncate">
                              {item.product.name}
                            </p>
                            <p className="mt-0.5 text-xs font-mono font-medium text-slate-700 tabular-nums">
                              Precio: {formatCurrency(item.unitPrice, settings.currencySymbol)} · Cant: {item.quantity}
                            </p>
                          </div>

                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <span className="font-mono text-sm font-extrabold text-slate-950 tabular-nums">
                              {formatCurrency(lineTotal, settings.currencySymbol)}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Disminuir cantidad de ${item.product.name}`}
                                onClick={() => updateCartQuantity(item.product.id, item.quantity - 1)}
                                className="w-7 h-7 flex items-center justify-center rounded border border-slate-300 bg-white text-slate-900 hover:bg-slate-100"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="number"
                                min={1}
                                value={item.quantity}
                                onChange={(e) =>
                                  updateCartQuantity(item.product.id, Number(e.target.value) || 1)
                                }
                                aria-label={`Cantidad de ${item.product.name}`}
                                className="w-10 h-7 text-center font-mono text-xs font-bold text-slate-950 border border-slate-300 rounded tabular-nums"
                              />
                              <button
                                type="button"
                                aria-label={`Aumentar cantidad de ${item.product.name}`}
                                onClick={() => updateCartQuantity(item.product.id, item.quantity + 1)}
                                className="w-7 h-7 flex items-center justify-center rounded border border-slate-300 bg-white text-slate-900 hover:bg-slate-100"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Quitar ${item.product.name}`}
                                onClick={() => updateCartQuantity(item.product.id, 0)}
                                className="w-7 h-7 flex items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:text-rose-800 hover:border-rose-400 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                )}
              </div>

              {/* Notes */}
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Nota en ticket (opcional)..."
                className="w-full px-3.5 py-2.5 text-xs text-slate-950 placeholder:text-slate-500 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
              />

              {/* Totals Summary */}
              <div className="bg-slate-50 border border-slate-300 rounded-lg p-4 space-y-2 text-xs">
                <div className="flex justify-between text-slate-800 font-medium">
                  <span>Artículos seleccionados</span>
                  <span className="font-mono font-bold text-slate-950 tabular-nums">{totals.totalUnits}</span>
                </div>
                <div className="flex justify-between items-baseline pt-2 border-t border-slate-200">
                  <span className="font-display text-base font-extrabold text-slate-950">Total a Pagar</span>
                  <span className="font-mono text-2xl font-extrabold text-slate-950 tabular-nums">
                    {formatCurrency(totals.total, settings.currencySymbol)}
                  </span>
                </div>
              </div>

              {errorMsg && (
                <p
                  role="alert"
                  className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-300 rounded-lg px-3 py-2"
                >
                  {errorMsg}
                </p>
              )}

              {/* Primary Pagar Button */}
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => {
                    setErrorMsg(null);
                    setCheckoutStep('payment');
                  }}
                  className="w-full py-3.5 px-4 inline-flex items-center justify-center gap-2 text-base font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 active:scale-[0.99] disabled:bg-slate-300 disabled:border-slate-400 disabled:text-slate-600 disabled:cursor-not-allowed rounded-xl transition-all shadow-sm"
                >
                  Pagar {cart.length > 0 ? formatCurrency(totals.total, settings.currencySymbol) : ''}
                </button>

                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onPreviewDraft(buildDraftInvoice())}
                    className="w-full py-2.5 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 hover:border-slate-400 rounded-lg transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Vista Previa del Ticket
                  </button>
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
