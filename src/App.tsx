import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { FileDown, LogOut, Printer, X } from 'lucide-react';
import { auth } from './lib/firebase';
import { CatalogManager } from './components/CatalogManager';
import { InventoryManager } from './components/InventoryManager';
import { InvoiceHistory } from './components/InvoiceHistory';
import { LoginScreen } from './components/LoginScreen';
import { PosTerminal } from './components/PosTerminal';
import { PrinterSettings } from './components/PrinterSettings';
import { ReceiptPreview } from './components/ReceiptPreview';
import { ShiftModal } from './components/ShiftModal';
import { TopBar } from './components/TopBar';
import { WeeklyDashboard } from './components/WeeklyDashboard';
import {
  createDefaultInventory,
  DEFAULT_CUSTOMERS,
  DEFAULT_SETTINGS,
  INITIAL_PRODUCTS,
} from './data/initialData';
import {
  ActiveTab,
  BusinessSettings,
  CartItem,
  CategoryInventoryRecord,
  ConnectedHardwarePrinter,
  Customer,
  Invoice,
  PaymentMethod,
  Product,
  ProductCategory,
  ShiftRecord,
} from './types/pos';
import {
  CATEGORY_LABELS,
  computeShiftSalesBreakdown,
  formatCurrency,
  formatDateTime,
  getInvoiceOwnerLabel,
  INVENTORY_CATEGORIES,
  normalizeProductCategory,
  padFolio,
} from './utils/formatters';
import {
  buildEscPosReceipt,
  buildEscPosShiftReport,
  buildEscPosTestPage,
  connectWebSerialPrinter,
  connectWebUsbPrinter,
  downloadShiftReportHtml,
  formatPlainTextReceipt,
  formatPlainTextShiftReport,
  sendBytesToWebSerial,
  sendBytesToWebUsb,
  sendToPythonBridge,
  sendToRenderRelay,
  triggerBrowserPrint,
  WebSerialPortLike,
  WebUSBDeviceLike,
} from './utils/printerService';
import {
  downloadInvoicePdf,
  downloadShiftReportPdf,
  resolveThermalPdfWidth,
} from './utils/thermalPdf';

interface PersistedAppState {
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
  shifts: ShiftRecord[];
  settings: BusinessSettings;
  inventory: CategoryInventoryRecord[];
}

export default function App() {
  // Authentication state backed by durable server HttpOnly cookie session
  const [authStatus, setAuthStatus] = useState<{
    checkingSession: boolean;
    checkingAppAuth: boolean;
    authError: string | null;
    skippedGoogle: boolean;
    googleUser: { email: string; token: string } | null;
    authenticated: boolean;
    username: string | null;
    ownerName: string;
  }>({
    checkingSession: true,
    checkingAppAuth: false,
    authError: null,
    skippedGoogle: false,
    googleUser: null,
    authenticated: false,
    username: null,
    ownerName: 'Azira Arcia',
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('facturacion');
  const [products, setProducts] = useState<Product[]>(INITIAL_PRODUCTS);
  const [customers, setCustomers] = useState<Customer[]>(DEFAULT_CUSTOMERS);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [settings, setSettings] = useState<BusinessSettings>(DEFAULT_SETTINGS);
  const [inventory, setInventory] = useState<CategoryInventoryRecord[]>(createDefaultInventory);
  const [storeHydrated, setStoreHydrated] = useState(false);

  const [lastIssuedInvoice, setLastIssuedInvoice] = useState<Invoice | null>(null);
  const [modalPreviewInvoice, setModalPreviewInvoice] = useState<Invoice | null>(null);
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);

  const [printTarget, setPrintTarget] = useState<
    | { kind: 'invoice'; invoice: Invoice }
    | { kind: 'shift'; shift: ShiftRecord }
    | null
  >(null);

  const [printErrorToast, setPrintErrorToast] = useState<string | null>(null);
  const [connectedPrinter, setConnectedPrinter] = useState<ConnectedHardwarePrinter | null>(null);
  const usbDeviceRef = useRef<WebUSBDeviceLike | null>(null);
  const serialPortRef = useRef<WebSerialPortLike | null>(null);
  const skipNextPersistRef = useRef(false);

  // Restore durable session cookie on page load / refresh
  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      try {
        const res = await fetch('/api/app-auth/session', {
          credentials: 'include',
        });
        if (!res.ok) {
          if (active) {
            setAuthStatus((prev) => ({
              ...prev,
              checkingSession: false,
              authenticated: false,
            }));
          }
          return;
        }
        const data = (await res.json()) as {
          authenticated?: boolean;
          username?: string;
          ownerName?: string;
          authMethod?: string;
        };
        if (!active) return;
        if (data.authenticated) {
          setAuthStatus((prev) => ({
            ...prev,
            checkingSession: false,
            authenticated: true,
            skippedGoogle: data.authMethod === 'direct' ? true : prev.skippedGoogle,
            username: data.username || 'Azira',
            ownerName: data.ownerName || 'Azira Arcia',
            authError: null,
          }));
        } else {
          setAuthStatus((prev) => ({
            ...prev,
            checkingSession: false,
            authenticated: false,
          }));
        }
      } catch {
        if (active) {
          setAuthStatus((prev) => ({
            ...prev,
            checkingSession: false,
          }));
        }
      }
    };

    void restoreSession();
    return () => {
      active = false;
    };
  }, []);

  // Sync optional Google Auth state without ever revoking an active durable POS session
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setAuthStatus((prev) => ({
          ...prev,
          googleUser: null,
        }));
        return;
      }

      try {
        const token = await user.getIdToken();
        const email = user.email || user.displayName || 'Cuenta Google';
        setAuthStatus((prev) => {
          if (prev.authenticated) {
            return {
              ...prev,
              googleUser: { email, token },
            };
          }
          return {
            ...prev,
            checkingAppAuth: true,
            authError: null,
            skippedGoogle: false,
            googleUser: { email, token },
          };
        });

        const res = await fetch('/api/app-auth/status', {
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json()) as {
          ownerName?: string;
          error?: string;
        };

        if (!res.ok) {
          void signOut(auth);
          setAuthStatus((prev) => ({
            ...prev,
            checkingAppAuth: false,
            googleUser: null,
            authError: prev.authenticated
              ? prev.authError
              : data.error ||
                'Acceso denegado: la creación de nuevas cuentas está deshabilitada.',
          }));
          return;
        }

        setAuthStatus((prev) => ({
          ...prev,
          checkingAppAuth: false,
          authError: null,
          ownerName: data.ownerName || prev.ownerName || 'Azira Arcia',
        }));
      } catch {
        setAuthStatus((prev) => ({
          ...prev,
          checkingAppAuth: false,
        }));
      }
    });
    return () => unsubscribe();
  }, []);

  // Load persisted data from server once durable session is active
  useEffect(() => {
    if (!authStatus.authenticated) return;
    let active = true;

    const loadStore = async () => {
      try {
        const res = await fetch('/api/store', {
          credentials: 'include',
        });
        if (res.status === 401) {
          if (!active) return;
          setAuthStatus((prev) => ({
            ...prev,
            authenticated: false,
            username: null,
          }));
          return;
        }
        if (!res.ok) {
          throw new Error('No se pudieron cargar los datos.');
        }
        const data = (await res.json()) as { state?: Partial<PersistedAppState> | null };
        if (!active) return;
        const s = data.state;
        if (s) {
          if (Array.isArray(s.products)) {
            setProducts(
              s.products.map((p) => {
                const rawCat = (p as { category?: string }).category;
                const category =
                  rawCat === 'postres'
                    ? 'postres'
                    : rawCat === 'candy' ||
                      rawCat === 'dulces' ||
                      rawCat === 'golosinas' ||
                      rawCat === 'paquetes'
                    ? 'candy'
                    : 'popsicle';
                return {
                  ...p,
                  category,
                  cost: Number((p as Partial<Product>).cost) || 0,
                };
              })
            );
          }
          if (Array.isArray(s.customers)) setCustomers(s.customers);
          if (Array.isArray(s.invoices)) setInvoices(s.invoices);
          if (Array.isArray(s.shifts)) setShifts(s.shifts);
          if (s.settings) {
            const normalizedSettings = { ...DEFAULT_SETTINGS, ...s.settings };
            if (normalizedSettings.businessName === 'Victor Duran System work') {
              normalizedSettings.businessName = 'Victor Duran Work system';
            }
            if (!normalizedSettings.currencySymbol || normalizedSettings.currencySymbol === '$') {
              normalizedSettings.currencySymbol = 'C$';
            }
            setSettings(normalizedSettings);
          }
          if (Array.isArray(s.inventory) && s.inventory.length > 0) {
            const byCat = new Map<ProductCategory, CategoryInventoryRecord>();
            for (const rec of s.inventory) {
              const cat = normalizeProductCategory(rec.category);
              const initialStock = Math.max(0, Number(rec.initialStock) || 0);
              const soldUnits = Math.max(0, Number(rec.soldUnits) || 0);
              byCat.set(cat, {
                category: cat,
                initialStock,
                soldUnits,
                currentStock: initialStock - soldUnits,
                updatedAt: rec.updatedAt || new Date().toISOString(),
              });
            }
            setInventory(
              INVENTORY_CATEGORIES.map((cat) => {
                const found = byCat.get(cat);
                if (found) return found;
                return {
                  category: cat,
                  initialStock: 0,
                  soldUnits: 0,
                  currentStock: 0,
                  updatedAt: new Date().toISOString(),
                };
              })
            );
          } else {
            setInventory(createDefaultInventory());
          }
        }
        setStoreHydrated(true);
      } catch {
        if (!active) return;
        setPrintErrorToast('No se pudieron cargar los datos guardados del servidor.');
      }
    };

    void loadStore();
    return () => {
      active = false;
    };
  }, [authStatus.authenticated]);

  const persistStoreNow = useCallback(
    async (payload: PersistedAppState) => {
      if (!authStatus.authenticated || !storeHydrated) return;
      try {
        const res = await fetch('/api/store', {
          method: 'PUT',
          credentials: 'include',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ state: payload }),
        });
        if (res.status === 401) {
          setStoreHydrated(false);
          setAuthStatus((prev) => ({
            ...prev,
            authenticated: false,
            username: null,
          }));
          return;
        }
        if (!res.ok) {
          setPrintErrorToast('No se pudieron guardar los últimos cambios.');
          return;
        }
        const result = (await res.json().catch(() => ({}))) as {
          imageUrlOverrides?: Record<string, string>;
        };
        const overrides = result?.imageUrlOverrides;
        if (overrides && Object.keys(overrides).length > 0) {
          skipNextPersistRef.current = true;
          setProducts((prev) =>
            prev.map((p) => (overrides[p.id] ? { ...p, imageUrl: overrides[p.id] } : p))
          );
        }
      } catch {
        setPrintErrorToast('Error de red al guardar los cambios.');
      }
    },
    [authStatus.authenticated, storeHydrated]
  );

  // Persist changes to server whenever store updates after hydration
  useEffect(() => {
    if (!authStatus.authenticated || !storeHydrated) return;
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    const payload: PersistedAppState = {
      products,
      customers,
      invoices,
      shifts,
      settings,
      inventory,
    };
    const timer = window.setTimeout(() => {
      void persistStoreNow(payload);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    authStatus.authenticated,
    storeHydrated,
    products,
    customers,
    invoices,
    shifts,
    settings,
    inventory,
    persistStoreNow,
  ]);

  const activeShift = useMemo(
    () => shifts.find((s) => s.status === 'abierto') || null,
    [shifts]
  );

  const queueBrowserPrint = useCallback((target: NonNullable<typeof printTarget>) => {
    setPrintTarget(target);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        triggerBrowserPrint();
      });
    });
  }, []);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    return {
      'X-Requested-With': 'XMLHttpRequest',
    };
  }, []);

  const executeInvoicePrint = useCallback(
    async (invoice: Invoice) => {
      setPrintErrorToast(null);
      if (settings.printerMode === 'python_bridge') {
        try {
          const bytes = buildEscPosReceipt(invoice, settings);
          const text = formatPlainTextReceipt(invoice, settings);
          if (settings.useRenderRelay) {
            const headers = await getAuthHeaders();
            await sendToRenderRelay(headers, bytes, text, invoice.folio);
          } else {
            await sendToPythonBridge(settings.pythonBridgeUrl, bytes, text, invoice.folio);
          }
          return;
        } catch (err) {
          setPrintErrorToast(
            err instanceof Error
              ? `${err.message}. Usando impresión del sistema como respaldo.`
              : 'Servidor de impresora no disponible. Usando impresión del sistema.'
          );
        }
      } else if (settings.printerMode === 'webusb' && usbDeviceRef.current) {
        try {
          const bytes = buildEscPosReceipt(invoice, settings);
          await sendBytesToWebUsb(usbDeviceRef.current, bytes);
          return;
        } catch (err) {
          setPrintErrorToast(
            err instanceof Error
              ? `${err.message} Usando impresión del sistema como respaldo.`
              : 'Error WebUSB. Usando impresión del sistema.'
          );
        }
      } else if (settings.printerMode === 'webserial' && serialPortRef.current) {
        try {
          const bytes = buildEscPosReceipt(invoice, settings);
          await sendBytesToWebSerial(serialPortRef.current, bytes);
          return;
        } catch (err) {
          setPrintErrorToast(
            err instanceof Error
              ? `${err.message} Usando impresión del sistema como respaldo.`
              : 'Error Serial. Usando impresión del sistema.'
          );
        }
      }
      queueBrowserPrint({ kind: 'invoice', invoice });
    },
    [getAuthHeaders, queueBrowserPrint, settings]
  );

  const executeShiftPrint = useCallback(
    async (shift: ShiftRecord) => {
      setPrintErrorToast(null);
      if (settings.printerMode === 'python_bridge') {
        try {
          const bytes = buildEscPosShiftReport(shift, settings, invoices);
          const text = formatPlainTextShiftReport(shift, settings, invoices);
          if (settings.useRenderRelay) {
            const headers = await getAuthHeaders();
            await sendToRenderRelay(headers, bytes, text, shift.folio);
          } else {
            await sendToPythonBridge(settings.pythonBridgeUrl, bytes, text, shift.folio);
          }
          return;
        } catch (err) {
          setPrintErrorToast(
            err instanceof Error
              ? `${err.message}. Usando impresión del sistema.`
              : 'Servidor de impresora no disponible.'
          );
        }
      } else if (settings.printerMode === 'webusb' && usbDeviceRef.current) {
        try {
          const bytes = buildEscPosShiftReport(shift, settings, invoices);
          await sendBytesToWebUsb(usbDeviceRef.current, bytes);
          return;
        } catch {
          // Fallback to browser print
        }
      } else if (settings.printerMode === 'webserial' && serialPortRef.current) {
        try {
          const bytes = buildEscPosShiftReport(shift, settings, invoices);
          await sendBytesToWebSerial(serialPortRef.current, bytes);
          return;
        } catch {
          // Fallback to browser print
        }
      }
      queueBrowserPrint({ kind: 'shift', shift });
    },
    [getAuthHeaders, invoices, queueBrowserPrint, settings]
  );

  const handleDownloadShift = useCallback(
    (shift: ShiftRecord) => {
      downloadShiftReportHtml(shift, settings, invoices);
    },
    [invoices, settings]
  );

  const handleDownloadShiftPdf = useCallback(
    (shift: ShiftRecord) => {
      downloadShiftReportPdf(shift, settings, invoices);
    },
    [invoices, settings]
  );

  const handleIssueInvoice = (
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
  ) => {
    const subtotal = payload.items.reduce((sum, item) => {
      return sum + item.unitPrice * item.quantity * (1 - item.discountPercent / 100);
    }, 0);
    const discountAmount = subtotal * (payload.globalDiscountPercent / 100);
    const taxableBase = Math.max(0, subtotal - discountAmount);
    const taxAmount = payload.taxEnabled ? taxableBase * (settings.defaultTaxRate / 100) : 0;
    const total = taxableBase + taxAmount;
    const changeAmount =
      payload.paymentMethod === 'efectivo' || payload.paymentMethod === 'mixto'
        ? Math.max(0, payload.amountPaid - total)
        : 0;

    const snapshotItems = payload.items.map((item) => ({
      productId: item.product.id,
      sku: item.product.sku,
      name: item.product.name,
      category: item.product.category,
      unit: item.product.unit,
      quantity: item.quantity,
      unitCost: Number(item.product.cost) || 0,
      unitPrice: item.unitPrice,
      discountPercent: item.discountPercent,
      lineTotal: item.unitPrice * item.quantity * (1 - item.discountPercent / 100),
    }));

    const defaultOwner = authStatus.ownerName || 'Azira Arcia';
    const newInvoice: Invoice = {
      id: `inv-${Date.now()}`,
      folio: padFolio(settings.folioPrefix, settings.nextFolioNumber),
      createdAt: new Date().toISOString(),
      customer: payload.customer,
      items: snapshotItems,
      subtotal,
      globalDiscountPercent: payload.globalDiscountPercent,
      discountAmount,
      taxEnabled: payload.taxEnabled,
      taxRate: settings.defaultTaxRate,
      taxAmount,
      total,
      paymentMethod: payload.paymentMethod,
      amountPaid: payload.amountPaid,
      changeAmount,
      notes: payload.notes,
      ownerName: getInvoiceOwnerLabel({ items: snapshotItems, ownerName: defaultOwner }, defaultOwner),
      archivedFromRegistry: false,
      status: 'emitida',
      printedVia: settings.printerMode,
    };

    const nextInvoices = [newInvoice, ...invoices];
    const nextSettings: BusinessSettings = {
      ...settings,
      nextFolioNumber: settings.nextFolioNumber + 1,
    };

    // Automatic silent category stock deduction on billing (no popups or interruptions)
    const soldDeltas: Record<ProductCategory, number> = {
      candy: 0,
      popsicle: 0,
      postres: 0,
    };
    for (const item of snapshotItems) {
      const cat = normalizeProductCategory(item.category);
      soldDeltas[cat] += Math.max(0, Number(item.quantity) || 0);
    }
    const updatedTimestamp = new Date().toISOString();
    const nextInventory = inventory.map((rec) => {
      const delta = soldDeltas[rec.category] || 0;
      if (delta === 0) return rec;
      const nextSold = rec.soldUnits + delta;
      return {
        ...rec,
        soldUnits: nextSold,
        currentStock: rec.initialStock - nextSold,
        updatedAt: updatedTimestamp,
      };
    });

    setInvoices(nextInvoices);
    setSettings(nextSettings);
    setInventory(nextInventory);
    setLastIssuedInvoice(newInvoice);

    void persistStoreNow({
      products,
      customers,
      invoices: nextInvoices,
      shifts,
      settings: nextSettings,
      inventory: nextInventory,
    });

    if (shouldPrint && settings.autoPrintOnSale) {
      void executeInvoicePrint(newInvoice);
    }
  };

  const handleOpenShift = (payload: {
    ownerName: string;
    openingCash: number;
    notes: string;
    printTicket: boolean;
  }) => {
    const nextNum = shifts.length + 1;
    const newShift: ShiftRecord = {
      id: `shift-${Date.now()}`,
      folio: padFolio('TUR', nextNum),
      ownerName: payload.ownerName,
      openedAt: new Date().toISOString(),
      closedAt: null,
      openingCash: payload.openingCash,
      countedCash: null,
      expectedCash: null,
      difference: null,
      totalSales: 0,
      invoiceCount: 0,
      voidedCount: 0,
      byMethod: { efectivo: 0, tarjeta: 0, transferencia: 0, mixto: 0 },
      taxTotal: 0,
      notes: payload.notes,
      status: 'abierto',
    };
    const nextShifts = [newShift, ...shifts];
    setShifts(nextShifts);
    void persistStoreNow({
      products,
      customers,
      invoices,
      shifts: nextShifts,
      settings,
      inventory,
    });
    if (payload.printTicket) {
      void executeShiftPrint(newShift);
    }
  };

  const handleCloseShift = (payload: {
    countedCash: number;
    notes: string;
    printReport: boolean;
  }): ShiftRecord | null => {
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
    const closedShift: ShiftRecord = {
      ...activeShift,
      closedAt: new Date().toISOString(),
      countedCash: payload.countedCash,
      expectedCash,
      difference: payload.countedCash - expectedCash,
      totalSales,
      invoiceCount: valid.length,
      voidedCount: voided.length,
      byMethod,
      taxTotal,
      notes: payload.notes || activeShift.notes,
      status: 'cerrado',
    };

    const nextShifts = shifts.map((s) => (s.id === activeShift.id ? closedShift : s));
    // Renueva y limpia el apartado de Registro al cerrar turno sin reiniciar la secuencia de folios ni tocar el inventario
    const nextInvoices = invoices.map((inv) =>
      inv.archivedFromRegistry ? inv : { ...inv, archivedFromRegistry: true }
    );

    setShifts(nextShifts);
    setInvoices(nextInvoices);
    void persistStoreNow({
      products,
      customers,
      invoices: nextInvoices,
      shifts: nextShifts,
      settings,
      inventory,
    });
    if (payload.printReport) {
      void executeShiftPrint(closedShift);
    }
    return closedShift;
  };

  const handleVoidInvoice = (invoiceId: string) => {
    const target = invoices.find((i) => i.id === invoiceId);
    if (!target || target.status === 'anulada') return;

    const restoredDeltas: Record<ProductCategory, number> = {
      candy: 0,
      popsicle: 0,
      postres: 0,
    };
    for (const item of target.items) {
      const cat = normalizeProductCategory(item.category);
      restoredDeltas[cat] += Math.max(0, Number(item.quantity) || 0);
    }
    const updatedTimestamp = new Date().toISOString();
    const nextInventory = inventory.map((rec) => {
      const delta = restoredDeltas[rec.category] || 0;
      if (delta === 0) return rec;
      const nextSold = Math.max(0, rec.soldUnits - delta);
      return {
        ...rec,
        soldUnits: nextSold,
        currentStock: rec.initialStock - nextSold,
        updatedAt: updatedTimestamp,
      };
    });
    const nextInvoices = invoices.map((inv) =>
      inv.id === invoiceId ? { ...inv, status: 'anulada' as const } : inv
    );

    setInvoices(nextInvoices);
    setInventory(nextInventory);
    void persistStoreNow({
      products,
      customers,
      invoices: nextInvoices,
      shifts,
      settings,
      inventory: nextInventory,
    });
  };

  const handleSetInitialStock = (category: ProductCategory, initialStock: number) => {
    const cleanInitial = Math.max(0, Number(initialStock) || 0);
    const updatedTimestamp = new Date().toISOString();
    const nextInventory = inventory.map((rec) =>
      rec.category === category
        ? {
            ...rec,
            initialStock: cleanInitial,
            currentStock: cleanInitial - rec.soldUnits,
            updatedAt: updatedTimestamp,
          }
        : rec
    );
    setInventory(nextInventory);
    void persistStoreNow({
      products,
      customers,
      invoices,
      shifts,
      settings,
      inventory: nextInventory,
    });
  };

  const handleAddStockUnits = (category: ProductCategory, addedUnits: number) => {
    const cleanAdded = Math.max(0, Number(addedUnits) || 0);
    if (cleanAdded <= 0) return;
    const updatedTimestamp = new Date().toISOString();
    const nextInventory = inventory.map((rec) => {
      if (rec.category !== category) return rec;
      const nextInitial = rec.initialStock + cleanAdded;
      return {
        ...rec,
        initialStock: nextInitial,
        currentStock: nextInitial - rec.soldUnits,
        updatedAt: updatedTimestamp,
      };
    });
    setInventory(nextInventory);
    void persistStoreNow({
      products,
      customers,
      invoices,
      shifts,
      settings,
      inventory: nextInventory,
    });
  };

  const handleResetCategorySales = (category: ProductCategory) => {
    const updatedTimestamp = new Date().toISOString();
    const nextInventory = inventory.map((rec) =>
      rec.category === category
        ? {
            ...rec,
            soldUnits: 0,
            currentStock: rec.initialStock,
            updatedAt: updatedTimestamp,
          }
        : rec
    );
    setInventory(nextInventory);
    void persistStoreNow({
      products,
      customers,
      invoices,
      shifts,
      settings,
      inventory: nextInventory,
    });
  };

  const handleSaveProduct = (product: Product) => {
    setProducts((prev) => {
      const exists = prev.some((p) => p.id === product.id);
      if (exists) {
        return prev.map((p) => (p.id === product.id ? product : p));
      }
      return [product, ...prev];
    });
  };

  const handleDeleteProduct = (productId: string) => {
    setProducts((prev) => prev.filter((p) => p.id !== productId));
  };

  const handleAddCustomer = (customer: Customer) => {
    setCustomers((prev) => [...prev, customer]);
  };

  const handleResetSystem = async (
    password: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/store/reset', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ password }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        state?: Partial<PersistedAppState>;
      };

      if (res.status === 401 && data.error?.includes('expiró')) {
        setStoreHydrated(false);
        setAuthStatus((prev) => ({
          ...prev,
          authenticated: false,
          username: null,
        }));
        return { ok: false, error: data.error };
      }

      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: data.error || 'No se pudo completar el reinicio del sistema.',
        };
      }

      const clean = data.state;
      skipNextPersistRef.current = true;
      setProducts(Array.isArray(clean?.products) ? clean.products : []);
      setCustomers(
        Array.isArray(clean?.customers) && clean.customers.length > 0
          ? clean.customers
          : [DEFAULT_CUSTOMERS[0]]
      );
      setInvoices(Array.isArray(clean?.invoices) ? clean.invoices : []);
      setShifts(Array.isArray(clean?.shifts) ? clean.shifts : []);
      setSettings(clean?.settings ? { ...DEFAULT_SETTINGS, ...clean.settings } : { ...DEFAULT_SETTINGS });
      setInventory(
        Array.isArray(clean?.inventory) && clean.inventory.length > 0
          ? clean.inventory
          : createDefaultInventory()
      );
      setLastIssuedInvoice(null);
      setModalPreviewInvoice(null);
      setPrintTarget(null);

      return { ok: true };
    } catch {
      return { ok: false, error: 'Error de conexión al intentar reiniciar el sistema.' };
    }
  };

  const handleConnectWebUsb = async () => {
    const device = await connectWebUsbPrinter();
    usbDeviceRef.current = device;
    setConnectedPrinter({
      mode: 'webusb',
      label: device.productName || `USB ${device.vendorId.toString(16)}`,
      connectedAt: new Date().toISOString(),
    });
  };

  const handleConnectWebSerial = async (baudRate: number) => {
    const port = await connectWebSerialPrinter(baudRate);
    serialPortRef.current = port;
    setConnectedPrinter({
      mode: 'webserial',
      label: `Puerto Serial (${baudRate} bps)`,
      connectedAt: new Date().toISOString(),
    });
  };

  const handleDisconnectHardware = async () => {
    try {
      if (usbDeviceRef.current) {
        await usbDeviceRef.current.close();
        usbDeviceRef.current = null;
      }
      if (serialPortRef.current) {
        await serialPortRef.current.close();
        serialPortRef.current = null;
      }
    } catch {
      // Ignore close errors
    }
    setConnectedPrinter(null);
  };

  const handlePrintTestPage = async () => {
    if (settings.printerMode === 'python_bridge') {
      const bytes = buildEscPosTestPage(settings);
      const text = `PRUEBA DE IMPRESION - ${settings.businessName}`;
      if (settings.useRenderRelay) {
        const headers = await getAuthHeaders();
        await sendToRenderRelay(headers, bytes, text, 'Prueba_Impresora');
      } else {
        await sendToPythonBridge(
          settings.pythonBridgeUrl,
          bytes,
          text,
          'Prueba_Impresora'
        );
      }
      return;
    }
    if (settings.printerMode === 'webusb' && usbDeviceRef.current) {
      const bytes = buildEscPosTestPage(settings);
      await sendBytesToWebUsb(usbDeviceRef.current, bytes);
      return;
    }
    if (settings.printerMode === 'webserial' && serialPortRef.current) {
      const bytes = buildEscPosTestPage(settings);
      await sendBytesToWebSerial(serialPortRef.current, bytes);
      return;
    }

    const testInvoice: Invoice = {
      id: 'test-print',
      folio: 'PRUEBA-001',
      createdAt: new Date().toISOString(),
      customer: {
        id: 'test-cust',
        name: 'Prueba de Impresión',
        taxId: '000000000',
        phone: '',
        email: '',
        address: 'Mostrador',
      },
      items: [
        {
          productId: 'prod-1',
          sku: 'PAL-001',
          name: 'Paleta de Fresa con Crema',
          category: 'popsicle',
          unit: 'Pieza',
          quantity: 1,
          unitPrice: 28,
          discountPercent: 0,
          lineTotal: 28,
        },
        {
          productId: 'prod-10',
          sku: 'GOL-201',
          name: 'Gomitas Ácidas Surtidas',
          category: 'candy',
          unit: 'Bolsa 150g',
          quantity: 2,
          unitPrice: 25,
          discountPercent: 0,
          lineTotal: 50,
        },
      ],
      subtotal: 78,
      globalDiscountPercent: 0,
      discountAmount: 0,
      taxEnabled: false,
      taxRate: settings.defaultTaxRate,
      taxAmount: 0,
      total: 78,
      paymentMethod: 'efectivo',
      amountPaid: 78,
      changeAmount: 0,
      notes: '',
      ownerName: authStatus.ownerName || 'Azira Arcia',
      status: 'emitida',
      printedVia: settings.printerMode,
    };
    queueBrowserPrint({ kind: 'invoice', invoice: testInvoice });
  };

  if (authStatus.checkingSession) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-600">Cargando sistema seguro...</p>
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <MotionConfig reducedMotion="user">
        <LoginScreen
          googleUser={authStatus.googleUser}
          skippedGoogle={authStatus.skippedGoogle}
          checkingAppAuth={authStatus.checkingAppAuth}
          authError={authStatus.authError}
          onClearAuthError={() =>
            setAuthStatus((prev) => ({ ...prev, authError: null }))
          }
          onGoogleSignedIn={async ({ token, email }) => {
            setAuthStatus((prev) => ({
              ...prev,
              skippedGoogle: false,
              checkingAppAuth: true,
              authError: null,
              googleUser: { email, token },
            }));
            try {
              const res = await fetch('/api/app-auth/status', {
                credentials: 'include',
                headers: { Authorization: `Bearer ${token}` },
              });
              const data = (await res.json()) as {
                ownerName?: string;
                error?: string;
              };
              if (!res.ok) {
                void signOut(auth);
                setAuthStatus((prev) => ({
                  ...prev,
                  checkingAppAuth: false,
                  googleUser: null,
                  authenticated: false,
                  authError:
                    data.error ||
                    'Acceso denegado: la creación de nuevas cuentas está deshabilitada.',
                }));
                return;
              }
              setAuthStatus((prev) => ({
                ...prev,
                checkingAppAuth: false,
                authError: null,
                ownerName: data.ownerName || 'Azira Arcia',
              }));
            } catch {
              setAuthStatus((prev) => ({
                ...prev,
                checkingAppAuth: false,
              }));
            }
          }}
          onSkipGoogle={async () => {
            setAuthStatus((prev) => ({
              ...prev,
              skippedGoogle: true,
              checkingAppAuth: true,
              authError: null,
              googleUser: null,
            }));
            try {
              const res = await fetch('/api/app-auth/direct-status', {
                credentials: 'include',
              });
              const data = (await res.json()) as {
                ownerName?: string;
                error?: string;
              };
              if (!res.ok) {
                setAuthStatus((prev) => ({
                  ...prev,
                  skippedGoogle: false,
                  checkingAppAuth: false,
                  authError:
                    data.error ||
                    'El registro de nuevas cuentas está deshabilitado.',
                }));
                return;
              }
              setAuthStatus((prev) => ({
                ...prev,
                checkingAppAuth: false,
                authError: null,
                ownerName: data.ownerName || 'Azira Arcia',
              }));
            } catch {
              setAuthStatus((prev) => ({
                ...prev,
                checkingAppAuth: false,
              }));
            }
          }}
          onUseGoogle={() => {
            setAuthStatus((prev) => ({
              ...prev,
              skippedGoogle: false,
              authError: null,
            }));
          }}
          onSwitchGoogleAccount={() => {
            setStoreHydrated(false);
            if (auth.currentUser) {
              void signOut(auth);
            }
            setAuthStatus((prev) => ({
              ...prev,
              skippedGoogle: false,
              authError: null,
              googleUser: null,
              authenticated: false,
              username: null,
            }));
          }}
          onAppAuthenticated={({ username, ownerName }) =>
            setAuthStatus((prev) => ({
              ...prev,
              authError: null,
              authenticated: true,
              username,
              ownerName,
            }))
          }
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div id="app-shell" className="min-h-screen flex flex-col bg-slate-50 text-slate-950">
        <TopBar
          activeTab={activeTab}
          activeShift={activeShift}
          onSelectTab={setActiveTab}
          onOpenShiftModal={() => setIsShiftModalOpen(true)}
        />

        {/* Active Shift Status Strip */}
        <div className="bg-white border-b border-slate-200">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5 text-slate-800">
              <span className="font-bold text-slate-950">
                Dueña: {authStatus.ownerName}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              {activeShift ? (
                <span className="text-emerald-800 font-semibold">
                  Turno {activeShift.folio} abierto desde {formatDateTime(activeShift.openedAt)}
                </span>
              ) : (
                <span className="text-amber-800 font-semibold">
                  Sin turno abierto (haz clic en Abrir Turno para iniciar caja)
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={async () => {
                setStoreHydrated(false);
                try {
                  await fetch('/api/app-auth/logout', {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                  });
                } catch {
                  // Clear local UI state even if offline
                }
                if (auth.currentUser) {
                  void signOut(auth);
                }
                setAuthStatus((prev) => ({
                  ...prev,
                  skippedGoogle: false,
                  googleUser: null,
                  authenticated: false,
                  username: null,
                }));
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 hover:border-rose-500 hover:text-rose-800 hover:bg-rose-50 font-semibold transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Cerrar Sesión ({authStatus.username || 'Azira'})
            </button>
          </div>
        </div>

        {printErrorToast && (
          <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-6">
            <div className="flex items-center justify-between gap-3 bg-amber-50 border border-amber-300 text-amber-950 px-4 py-3 rounded-xl text-xs font-semibold">
              <span>{printErrorToast}</span>
              <button
                type="button"
                onClick={() => setPrintErrorToast(null)}
                className="p-1.5 border border-amber-300 bg-white hover:bg-amber-100 rounded-md"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 py-2">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'facturacion' && (
                <PosTerminal
                  products={products}
                  customers={customers}
                  invoices={invoices}
                  settings={settings}
                  connectedPrinter={connectedPrinter}
                  lastIssuedInvoice={lastIssuedInvoice}
                  onToggleSound={() =>
                    setSettings((s) => ({ ...s, soundEnabled: !s.soundEnabled }))
                  }
                  onGoToCatalog={() => setActiveTab('configuracion')}
                  onAddCustomer={handleAddCustomer}
                  onIssueInvoice={handleIssueInvoice}
                  onReprintInvoice={(inv) => void executeInvoicePrint(inv)}
                  onPreviewDraft={(draft) => setModalPreviewInvoice(draft)}
                  onDismissLastInvoice={() => setLastIssuedInvoice(null)}
                />
              )}

              {activeTab === 'inventario' && (
                <InventoryManager
                  inventory={inventory}
                  products={products}
                  invoices={invoices}
                  settings={settings}
                  onSetInitialStock={handleSetInitialStock}
                  onAddStockUnits={handleAddStockUnits}
                  onResetCategorySales={handleResetCategorySales}
                />
              )}

              {activeTab === 'configuracion' && (
                <CatalogManager
                  products={products}
                  settings={settings}
                  onSaveProduct={handleSaveProduct}
                  onDeleteProduct={handleDeleteProduct}
                  onResetSystem={handleResetSystem}
                />
              )}

              {activeTab === 'registro' && (
                <InvoiceHistory
                  invoices={invoices}
                  settings={settings}
                  onViewInvoice={(inv) => setModalPreviewInvoice(inv)}
                  onReprintInvoice={(inv) => void executeInvoicePrint(inv)}
                  onVoidInvoice={handleVoidInvoice}
                />
              )}

              {activeTab === 'semanal' && (
                <WeeklyDashboard
                  invoices={invoices}
                  products={products}
                  shifts={shifts}
                  settings={settings}
                  ownerName={authStatus.ownerName}
                  onReprintShift={(shift) => void executeShiftPrint(shift)}
                />
              )}

              {activeTab === 'impresora' && (
                <PrinterSettings
                  settings={settings}
                  connectedPrinter={connectedPrinter}
                  onUpdateSettings={setSettings}
                  onConnectWebUsb={handleConnectWebUsb}
                  onConnectWebSerial={handleConnectWebSerial}
                  onDisconnectHardware={handleDisconnectHardware}
                  onPrintTestPage={handlePrintTestPage}
                  onGetAuthHeaders={getAuthHeaders}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        {/* Quiet Footer */}
        <footer className="border-t border-slate-200 bg-white mt-10">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs font-medium text-slate-700">
            <span className="text-slate-900 font-semibold">
              {settings.businessName} · Dueña: {authStatus.ownerName}
            </span>
            <span>
              Impresora:{' '}
              {connectedPrinter
                ? connectedPrinter.label
                : settings.printerMode === 'python_bridge'
                ? 'Servidor Local USB'
                : `Sistema (${settings.paperWidth})`}
            </span>
          </div>
        </footer>

        {/* Invoice Preview Modal */}
        {modalPreviewInvoice && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="preview-modal-title"
          >
            <div className="bg-slate-100 border border-slate-300 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
              <div className="flex items-center justify-between px-6 py-4 bg-white border-b border-slate-200">
                <h2
                  id="preview-modal-title"
                  className="font-display text-lg sm:text-xl font-extrabold text-slate-950"
                >
                  Vista previa · {modalPreviewInvoice.folio}
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadInvoicePdf(modalPreviewInvoice, settings)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-emerald-950 bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 rounded-lg"
                  >
                    <FileDown className="w-3.5 h-3.5 text-emerald-800" />
                    Guardar PDF ({resolveThermalPdfWidth(settings.paperWidth)})
                  </button>
                  <button
                    type="button"
                    onClick={() => void executeInvoicePrint(modalPreviewInvoice)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 rounded-lg"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Imprimir
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalPreviewInvoice(null)}
                    className="p-1.5 border border-slate-300 bg-white text-slate-700 hover:text-slate-950 hover:border-slate-400 rounded-md"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="p-6 overflow-y-auto">
                <ReceiptPreview invoice={modalPreviewInvoice} settings={settings} />
              </div>
            </div>
          </div>
        )}

        <ShiftModal
          isOpen={isShiftModalOpen}
          activeShift={activeShift}
          shifts={shifts}
          invoices={invoices}
          settings={settings}
          onClose={() => setIsShiftModalOpen(false)}
          onOpenShift={handleOpenShift}
          onCloseShift={handleCloseShift}
          onReprintShift={(s) => void executeShiftPrint(s)}
          onDownloadShift={handleDownloadShift}
          onDownloadShiftPdf={handleDownloadShiftPdf}
        />
      </div>

      {/* Print-only Portal */}
      <div id="printable-receipt-portal" aria-hidden="true">
        {printTarget?.kind === 'invoice' && (
          <ReceiptPreview invoice={printTarget.invoice} settings={settings} isPrintView />
        )}

        {printTarget?.kind === 'shift' && (() => {
          const shift = printTarget.shift;
          const breakdown = computeShiftSalesBreakdown(shift, invoices);

          return (
            <div
              className={`bg-white text-black font-mono mx-auto p-2 ${
                settings.paperWidth === '58mm'
                  ? 'receipt-paper-58mm'
                  : settings.paperWidth === '80mm'
                  ? 'receipt-paper-80mm'
                  : 'receipt-paper-carta'
              }`}
            >
              <div className="text-center border-b border-dashed border-black pb-2 mb-2">
                <p className="font-bold text-sm">{settings.businessName}</p>
                <p className="text-xs font-bold mt-1">
                  {shift.status === 'abierto'
                    ? 'REPORTE DE APERTURA DE TURNO'
                    : 'REPORTE DE CIERRE DE VENTAS'}
                </p>
                <p className="text-[11px]">Folio: {shift.folio}</p>
              </div>

              <div className="space-y-1 text-xs border-b border-dashed border-black pb-2 mb-2">
                <p className="font-bold">Dueña: {shift.ownerName}</p>
                <p className="tabular-nums">
                  Apertura: {formatDateTime(shift.openedAt)}
                </p>
                {shift.closedAt && (
                  <p className="tabular-nums">
                    Cierre: {formatDateTime(shift.closedAt)}
                  </p>
                )}
              </div>

              <div className="space-y-1 text-xs border-b border-dashed border-black pb-2 mb-2">
                <div className="flex justify-between">
                  <span>Fondo inicial:</span>
                  <span>
                    {formatCurrency(shift.openingCash, settings.currencySymbol)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Facturas emitidas:</span>
                  <span>{breakdown.invoiceCount}</span>
                </div>
                <div className="flex justify-between">
                  <span>Facturas anuladas:</span>
                  <span>{breakdown.voidedCount}</span>
                </div>
              </div>

              {breakdown.products.length > 0 && (
                <div className="space-y-1 text-xs border-b border-dashed border-black pb-2 mb-2">
                  <p className="font-bold">PRODUCTOS FACTURADOS:</p>
                  {breakdown.products.map((prod) => (
                    <div key={prod.key} className="space-y-0.5">
                      <div className="flex justify-between gap-2">
                        <span className="truncate">
                          {prod.quantity}x {prod.name}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {formatCurrency(prod.total, settings.currencySymbol)}
                        </span>
                      </div>
                      <p className="text-[10px] pl-2">
                        [{CATEGORY_LABELS[prod.category]}]
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1 text-xs border-b border-dashed border-black pb-2 mb-2">
                <p className="font-bold">TOTAL POR CATEGORÍA:</p>
                {breakdown.categories.map((cat) => (
                  <div key={cat.category} className="flex justify-between">
                    <span>
                      {cat.label} ({cat.units} u.):
                    </span>
                    <span className="font-bold tabular-nums">
                      {formatCurrency(cat.total, settings.currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="space-y-1 text-xs border-b border-dashed border-black pb-2 mb-2">
                <p className="font-bold">VENTAS POR MÉTODO DE PAGO:</p>
                <div className="flex justify-between">
                  <span>Efectivo:</span>
                  <span className="font-bold tabular-nums">
                    {formatCurrency(
                      breakdown.byMethod.efectivo || 0,
                      settings.currencySymbol
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Transferencia:</span>
                  <span className="font-bold tabular-nums">
                    {formatCurrency(
                      breakdown.byMethod.transferencia || 0,
                      settings.currencySymbol
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Tarjeta:</span>
                  <span className="font-bold tabular-nums">
                    {formatCurrency(
                      breakdown.byMethod.tarjeta || 0,
                      settings.currencySymbol
                    )}
                  </span>
                </div>
                {(breakdown.byMethod.mixto || 0) > 0 && (
                  <div className="flex justify-between">
                    <span>Mixto:</span>
                    <span className="font-bold tabular-nums">
                      {formatCurrency(
                        breakdown.byMethod.mixto,
                        settings.currencySymbol
                      )}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold pt-1 border-t border-dashed border-black">
                  <span>VENTA TOTAL:</span>
                  <span className="tabular-nums">
                    {formatCurrency(breakdown.totalSales, settings.currencySymbol)}
                  </span>
                </div>
              </div>

              {shift.status === 'cerrado' &&
                shift.expectedCash !== null &&
                shift.countedCash !== null && (
                  <div className="space-y-1 text-xs border-b border-dashed border-black pb-2 mb-2">
                    <div className="flex justify-between">
                      <span>Efectivo esperado:</span>
                      <span>
                        {formatCurrency(shift.expectedCash, settings.currencySymbol)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Efectivo contado:</span>
                      <span>
                        {formatCurrency(shift.countedCash, settings.currencySymbol)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold">
                      <span>Diferencia:</span>
                      <span>
                        {formatCurrency(shift.difference || 0, settings.currencySymbol)}
                      </span>
                    </div>
                  </div>
                )}

              {shift.notes && (
                <p className="text-[11px] mb-3">Notas: {shift.notes}</p>
              )}

              <div className="text-center text-xs pt-6">
                <p>____________________________</p>
                <p className="mt-1 font-semibold">Firma: {shift.ownerName}</p>
              </div>
            </div>
          );
        })()}
      </div>
    </MotionConfig>
  );
}
