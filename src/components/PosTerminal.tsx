import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  CreditCard,
  Eye,
  FileDown,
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
import { downloadInvoicePdf, resolveThermalPdfWidth } from '../utils/thermalPdf';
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

const FALLBACK_CUSTOMER: Customer = {
  id: 'cust-cf',
  name: 'Consumidor Final',
  taxId: '000000000',
  phone: '',
  email: '',
  address: 'Venta en mostrador',
};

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
  const checkoutPanelRef = useRef<HTMLElement | null>(null);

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
    () => customers.find((c) => c.id === selectedCustomerId) || customers[0] || FALLBACK_CUSTOMER,
    [customers, selectedCustomerId]
  );

  useEffect(() => {
    if (customers.length > 0 && !customers.some((c) => c.id === selectedCustomerId)) {
      setSelectedCustomerId(customers[0].id);
    }
  }, [customers, selectedCustomerId]);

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

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const printerLabel = connectedPrinter
    ? `${connectedPrinter.label} (${connectedPrinter.mode.toUpperCase()})`
    : settings.printerMode === 'python_bridge'
    ? 'Agente Python Local'
    : settings.printerMode === 'navegador'
    ? `Sistema (${settings.paperWidth})`
    : `${settings.printerMode.toUpperCase()} sin conectar`;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 sm:py-6 pb-24 md:pb-6 space-y-5">
      {/* Compact Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold text-slate-950 tracking-tight">
            Punto de Venta y Facturación
          </h1>
          <p className="text-xs sm:text-sm font-medium text-slate-700">
            Elige categoría y productos a la izquierda; revisa cantidades y presiona Pagar / Facturar a la derecha.
          </p>
        </div>
        <div className="text-xs sm:text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-3.5 py-2 tabular-nums whitespace-nowrap self-start sm:self-auto">
          Hoy: <span className="font-bold text-slate-950">{todaySummary.count}</span> ventas ·{' '}
          <span className="font-mono font-extrabold text-slate-950">
            {formatCurrency(todaySummary.total, settings.currencySymbol)}
          </span>
        </div>
      </div>

      {/* Comfortable Side-by-Side Split Workspace (Products Left · Ordered Ticket & Pay Right) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 lg:gap-6 items-stretch">
        {/* Left Pane: Category Tabs + Search + Scrollable Product Grid (7 cols on md+) */}
        <section
          aria-label="Catálogo de productos"
          className="md:col-span-7 bg-white border border-slate-300 rounded-xl flex flex-col overflow-hidden md:h-[calc(100vh-12.5rem)] md:min-h-[540px]"
        >
          {/* Sticky Toolbar inside Left Pane */}
          <div className="p-4 border-b border-slate-200 space-y-3 bg-white shrink-0">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Buscar paleta, dulce, postre o SKU (F2 · Enter agrega)..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-950 placeholder:text-slate-500 focus:outline-none focus:bg-white focus:border-rose-600 focus:ring-1 focus:ring-rose-600"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onGoToCatalog}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-900 bg-slate-100 border border-slate-300 hover:bg-slate-200 hover:border-slate-400 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  Configurar
                </button>

                <button
                  type="button"
                  onClick={onToggleSound}
                  title={settings.soundEnabled ? 'Silenciar sonidos POS' : 'Activar sonidos POS'}
                  aria-label={settings.soundEnabled ? 'Silenciar sonidos POS' : 'Activar sonidos POS'}
                  className="p-2 text-slate-800 hover:text-slate-950 bg-slate-100 border border-slate-300 hover:bg-slate-200 hover:border-slate-400 rounded-lg transition-colors"
                >
                  {settings.soundEnabled ? (
                    <Volume2 className="w-4 h-4" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-600" />
                  )}
                </button>
              </div>
            </div>

            {/* Category filter tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  aria-pressed={categoryFilter === 'todos'}
                  onClick={() => setCategoryFilter('todos')}
                  className={`px-3.5 py-1.5 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    categoryFilter === 'todos'
                      ? 'bg-slate-900 border-slate-950 text-white'
                      : 'bg-white border-slate-300 text-slate-900 hover:bg-slate-100 hover:border-slate-400'
                  }`}
                >
                  Todos
                </button>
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
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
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

              <span className="text-xs font-semibold text-slate-700 tabular-nums">
                {filteredProducts.length} productos
              </span>
            </div>
          </div>

          {/* Scrollable Product Grid */}
          <div className="p-4 flex-1 overflow-y-auto bg-slate-50/50">
            {filteredProducts.length === 0 ? (
              activeProducts.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <p className="text-sm font-bold text-slate-900">
                    Aún no hay productos registrados.
                  </p>
                  <p className="text-xs font-medium text-slate-600">
                    Agrega tus productos de Candy, Popsicle o Postres en Configuración para comenzar a facturar.
                  </p>
                  <button
                    type="button"
                    onClick={onGoToCatalog}
                    className="mt-3 px-4 py-2 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-lg transition-colors"
                  >
                    Ir a Configuración
                  </button>
                </div>
              ) : (
                <div className="py-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    {searchQuery.trim()
                      ? `No se encontraron productos que coincidan con "${searchQuery}".`
                      : 'No hay productos registrados en esta categoría.'}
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
              )
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-3.5">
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
                          className="w-full h-28"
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

                      <div className="p-3 flex-1 flex flex-col justify-between gap-2 w-full">
                        <div>
                          <p className="text-[11px] font-bold text-slate-700 tracking-wide truncate">
                            {CATEGORY_LABELS[product.category]} · {product.sku}
                          </p>
                          <h3 className="text-sm font-bold text-slate-950 leading-snug mt-0.5 line-clamp-2">
                            {product.name}
                          </h3>
                        </div>

                        <div className="flex items-baseline justify-between gap-2 pt-2 border-t border-slate-200">
                          <span className="font-mono text-sm font-extrabold text-slate-950 tabular-nums">
                            {formatCurrency(product.price, settings.currencySymbol)}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-700 truncate">
                            {qtyInCart > 0 ? `${qtyInCart} en orden` : 'Agregar'}
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right Pane: Ordered Selection List + Quantity +/- + Always-Visible Pagar / Facturar CTA (5 cols on md+) */}
        <aside
          ref={checkoutPanelRef}
          aria-label="Ticket de compra"
          className="md:col-span-5 bg-white border border-slate-300 rounded-xl flex flex-col overflow-hidden md:h-[calc(100vh-12.5rem)] md:min-h-[540px]"
        >
          {checkoutStep === 'receipt' && lastIssuedInvoice ? (
            <div className="p-5 flex-1 flex flex-col justify-between overflow-y-auto space-y-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-emerald-200">
                  <div className="flex items-center gap-2 text-emerald-800">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <h2 className="font-display text-lg font-extrabold text-slate-950">
                      Ticket Registrado
                    </h2>
                  </div>
                  <span className="font-mono text-sm font-extrabold text-emerald-900 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded-md tabular-nums">
                    {lastIssuedInvoice.folio}
                  </span>
                </div>

                {/* Ticket Metadata */}
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-2 text-xs">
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
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 grid grid-cols-12 text-[11px] font-bold text-slate-800 uppercase tracking-wide">
                    <span className="col-span-6">Producto</span>
                    <span className="col-span-2 text-center">Cant.</span>
                    <span className="col-span-4 text-right">Precio</span>
                  </div>
                  <div className="divide-y divide-slate-200 max-h-[200px] overflow-y-auto">
                    {lastIssuedInvoice.items.map((item, idx) => (
                      <div
                        key={`${item.productId}-${item.sku}-${idx}`}
                        className="px-3.5 py-2 grid grid-cols-12 items-center text-xs"
                      >
                        <div className="col-span-6 min-w-0 pr-2">
                          <p className="font-bold text-slate-950 truncate">
                            {idx + 1}. {item.name}
                          </p>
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
                <div className="bg-slate-50 border border-slate-300 rounded-xl p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between items-baseline">
                    <span className="font-display text-base font-extrabold text-slate-950">
                      Total Pagado
                    </span>
                    <span className="font-mono text-2xl font-extrabold text-slate-950 tabular-nums">
                      {formatCurrency(lastIssuedInvoice.total, settings.currencySymbol)}
                    </span>
                  </div>
                  <p className="text-center font-bold text-slate-900 pt-1.5 border-t border-slate-200">
                    Gracias por su compra
                  </p>
                </div>
              </div>

              {/* Print, PDF & New Sale Actions */}
              <div className="space-y-2 pt-2 border-t border-slate-200 shrink-0">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onReprintInvoice(lastIssuedInvoice)}
                    className="py-3 px-3 inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 active:scale-[0.99] rounded-xl transition-all shadow-sm"
                  >
                    <Printer className="w-4 h-4 shrink-0" />
                    Imprimir ({printerLabel})
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadInvoicePdf(lastIssuedInvoice, settings)}
                    className="py-3 px-3 inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-bold text-slate-950 bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 active:scale-[0.99] rounded-xl transition-all"
                  >
                    <FileDown className="w-4 h-4 shrink-0 text-emerald-800" />
                    Guardar PDF ({resolveThermalPdfWidth(settings.paperWidth)})
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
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
            <div className="p-5 flex-1 flex flex-col justify-between overflow-y-auto space-y-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setCheckoutStep('cart');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-900 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded-lg transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Volver al pedido
                  </button>
                  <span className="text-xs font-mono font-bold text-slate-800 tabular-nums">
                    Ticket {padFolio(settings.folioPrefix, settings.nextFolioNumber)}
                  </span>
                </div>

                <div className="bg-slate-950 text-white rounded-xl p-4 flex items-center justify-between border border-slate-800">
                  <div>
                    <p className="text-xs font-semibold text-slate-300">
                      Total a Pagar ({totals.totalUnits} pzas)
                    </p>
                    <p className="font-mono text-3xl font-extrabold tabular-nums mt-0.5">
                      {formatCurrency(totals.total, settings.currencySymbol)}
                    </p>
                  </div>
                </div>

                {/* Optional Cash Calculator */}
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
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-200 shrink-0">
                <h2 className="font-display text-sm sm:text-base font-extrabold text-slate-950">
                  Selecciona el método de pago para facturar:
                </h2>

                <div className="grid grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleSelectPaymentAndRegister('efectivo')}
                    className="flex flex-col items-center justify-center gap-1.5 py-3.5 px-2 rounded-xl border-2 border-emerald-400 bg-emerald-50 hover:bg-emerald-600 hover:border-emerald-700 hover:text-white text-emerald-950 font-bold text-xs sm:text-sm transition-colors"
                  >
                    <Banknote className="w-5 h-5" />
                    <span>Efectivo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectPaymentAndRegister('tarjeta')}
                    className="flex flex-col items-center justify-center gap-1.5 py-3.5 px-2 rounded-xl border-2 border-sky-400 bg-sky-50 hover:bg-sky-600 hover:border-sky-700 hover:text-white text-sky-950 font-bold text-xs sm:text-sm transition-colors"
                  >
                    <CreditCard className="w-5 h-5" />
                    <span>Tarjeta</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectPaymentAndRegister('transferencia')}
                    className="flex flex-col items-center justify-center gap-1.5 py-3.5 px-2 rounded-xl border-2 border-amber-400 bg-amber-50 hover:bg-amber-600 hover:border-amber-700 hover:text-white text-amber-950 font-bold text-xs sm:text-sm transition-colors"
                  >
                    <Smartphone className="w-5 h-5" />
                    <span>Transferencia</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Pinned Top of Right Panel: Title, Folio, Customer Selector */}
              <div className="p-4 border-b border-slate-200 space-y-3 bg-white shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-extrabold text-slate-950 truncate">
                      Productos Seleccionados
                    </h2>
                    <p className="text-xs font-medium text-slate-700 truncate">
                      Ticket{' '}
                      <span className="font-mono font-bold text-slate-950 tabular-nums">
                        {padFolio(settings.folioPrefix, settings.nextFolioNumber)}
                      </span>{' '}
                      · {totals.totalUnits} pzas
                    </p>
                  </div>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={clearCart}
                      title="Vaciar ticket (F4)"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:text-rose-800 hover:border-rose-400 hover:bg-rose-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Vaciar
                    </button>
                  )}
                </div>

                {/* Compact Customer Row */}
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <select
                      id="customer-select"
                      aria-label="Cliente"
                      value={selectedCustomerId}
                      onChange={(e) => setSelectedCustomerId(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg text-slate-950 focus:outline-none focus:bg-white focus:border-rose-500"
                    >
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.taxId && c.taxId !== '000000000' ? `(${c.taxId})` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setShowNewCustomerForm((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-xs font-bold text-rose-800 hover:bg-rose-100 whitespace-nowrap shrink-0"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      {showNewCustomerForm ? 'Cerrar' : 'Nuevo'}
                    </button>
                  </div>

                  {showNewCustomerForm && (
                    <form
                      onSubmit={handleSaveNewCustomer}
                      className="p-3 bg-slate-50 border border-slate-300 rounded-lg space-y-2"
                    >
                      <input
                        type="text"
                        required
                        placeholder="Nombre completo o Razón Social *"
                        value={newCustomer.name}
                        onChange={(e) => setNewCustomer((p) => ({ ...p, name: e.target.value }))}
                        className="w-full px-2.5 py-1.5 text-xs text-slate-950 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-500"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          placeholder="NIT / RNC / RFC"
                          value={newCustomer.taxId}
                          onChange={(e) => setNewCustomer((p) => ({ ...p, taxId: e.target.value }))}
                          className="w-full px-2.5 py-1.5 text-xs text-slate-950 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-500"
                        />
                        <input
                          type="text"
                          placeholder="Teléfono"
                          value={newCustomer.phone}
                          onChange={(e) => setNewCustomer((p) => ({ ...p, phone: e.target.value }))}
                          className="w-full px-2.5 py-1.5 text-xs text-slate-950 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-500"
                        />
                      </div>
                      <button
                        type="submit"
                        className="w-full py-1.5 text-xs font-bold text-white bg-slate-900 border border-slate-950 hover:bg-slate-800 rounded-md transition-colors"
                      >
                        Guardar cliente
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {/* Column Headers for Ordered Selected Products */}
              {cart.length > 0 && (
                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 grid grid-cols-12 items-center text-[11px] font-bold text-slate-700 uppercase tracking-wide shrink-0">
                  <span className="col-span-5"># · Producto / Precio</span>
                  <span className="col-span-4 text-center">Cantidad</span>
                  <span className="col-span-3 text-right">Subtotal</span>
                </div>
              )}

              {/* Middle Scrollable Region: Ordered List of Selected Products */}
              <div className="flex-1 overflow-y-auto px-4 divide-y divide-slate-200 min-h-[160px]">
                {cart.length === 0 ? (
                  <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-4 py-8">
                    <p className="text-sm font-bold text-slate-900">
                      Ningún producto seleccionado aún
                    </p>
                    <p className="text-xs font-medium text-slate-600 mt-1">
                      Haz clic en cualquier producto de Candy, Popsicle o Postres para agregarlo aquí en orden con su precio y controles + / -.
                    </p>
                  </div>
                ) : (
                  <AnimatePresence initial={false}>
                    {cart.map((item, idx) => {
                      const lineTotal = item.unitPrice * item.quantity;
                      return (
                        <motion.div
                          key={item.product.id}
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, x: -12 }}
                          transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                          className="py-2.5 grid grid-cols-12 items-center gap-2"
                        >
                          {/* Order Index + Name + Unit Price */}
                          <div className="col-span-5 min-w-0 pr-1">
                            <p className="text-xs sm:text-sm font-bold text-slate-950 truncate">
                              <span className="font-mono text-slate-500 mr-1 tabular-nums">
                                {idx + 1}.
                              </span>
                              {item.product.name}
                            </p>
                            <p className="text-[11px] font-mono font-semibold text-slate-700 tabular-nums mt-0.5">
                              {formatCurrency(item.unitPrice, settings.currencySymbol)} c/u
                            </p>
                          </div>

                          {/* Quantity Stepper (- / Qty / +) */}
                          <div className="col-span-4 flex items-center justify-center gap-1">
                            <button
                              type="button"
                              aria-label={`Restar cantidad de ${item.product.name}`}
                              onClick={() => updateCartQuantity(item.product.id, item.quantity - 1)}
                              className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-md border border-slate-300 bg-white text-slate-900 hover:bg-rose-50 hover:border-rose-400 hover:text-rose-800 transition-colors"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span
                              aria-label={`Cantidad de ${item.product.name}`}
                              className="min-w-[26px] text-center font-mono text-xs sm:text-sm font-extrabold text-slate-950 tabular-nums"
                            >
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Sumar cantidad de ${item.product.name}`}
                              onClick={() => updateCartQuantity(item.product.id, item.quantity + 1)}
                              className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-md border border-slate-300 bg-white text-slate-900 hover:bg-emerald-50 hover:border-emerald-500 hover:text-emerald-800 transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Line Subtotal + Remove */}
                          <div className="col-span-3 flex items-center justify-end gap-1.5">
                            <span className="font-mono text-xs sm:text-sm font-extrabold text-slate-950 tabular-nums">
                              {formatCurrency(lineTotal, settings.currencySymbol)}
                            </span>
                            <button
                              type="button"
                              aria-label={`Quitar ${item.product.name}`}
                              onClick={() => updateCartQuantity(item.product.id, 0)}
                              className="p-1 rounded text-slate-500 hover:text-rose-800 hover:bg-rose-50 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                )}
              </div>

              {/* Pinned Bottom of Right Panel: Note, Total & Primary Pagar / Facturar Button */}
              <div className="p-4 bg-slate-50 border-t border-slate-200 space-y-3 shrink-0">
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Nota en ticket (opcional)..."
                  className="w-full px-3 py-2 text-xs text-slate-950 placeholder:text-slate-500 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-rose-500"
                />

                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-display text-base font-extrabold text-slate-950">
                    Total ({totals.totalUnits} pzas)
                  </span>
                  <span className="font-mono text-2xl font-extrabold text-slate-950 tabular-nums">
                    {formatCurrency(totals.total, settings.currencySymbol)}
                  </span>
                </div>

                {errorMsg && (
                  <p
                    role="alert"
                    className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-300 rounded-lg px-3 py-2"
                  >
                    {errorMsg}
                  </p>
                )}

                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={() => {
                      setErrorMsg(null);
                      setCheckoutStep('payment');
                    }}
                    className="w-full py-3.5 px-4 inline-flex items-center justify-center gap-2 text-base font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 active:scale-[0.99] disabled:bg-slate-300 disabled:border-slate-400 disabled:text-slate-600 disabled:cursor-not-allowed rounded-xl transition-all shadow-sm"
                  >
                    Pagar / Facturar{' '}
                    {cart.length > 0 ? formatCurrency(totals.total, settings.currencySymbol) : ''}
                  </button>

                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onPreviewDraft(buildDraftInvoice())}
                      className="w-full py-2 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 hover:border-slate-400 rounded-lg transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Vista Previa del Ticket
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Slim Mobile Quick-Pay Bar (<768px only) so Pay CTA never requires scrolling to bottom */}
      {checkoutStep === 'cart' && (
        <div className="md:hidden fixed inset-x-0 bottom-0 z-20 bg-white border-t border-slate-300 px-4 py-2.5 flex items-center justify-between gap-3 shadow-lg">
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-slate-700 tabular-nums">
              {totals.totalUnits} productos seleccionados
            </p>
            <p className="font-mono text-base font-extrabold text-slate-950 tabular-nums">
              {formatCurrency(totals.total, settings.currencySymbol)}
            </p>
          </div>
          <button
            type="button"
            disabled={cart.length === 0}
            onClick={() => {
              setErrorMsg(null);
              setCheckoutStep('payment');
              checkoutPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="px-4 py-2.5 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 disabled:bg-slate-300 disabled:border-slate-400 disabled:text-slate-600 rounded-lg whitespace-nowrap shrink-0"
          >
            Pagar / Facturar
          </button>
        </div>
      )}
    </div>
  );
};
