export type ProductCategory = 'candy' | 'popsicle' | 'postres';

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: ProductCategory;
  cost: number;
  price: number;
  unit: string;
  flavorOrVariant: string;
  imageUrl?: string;
  active: boolean;
}

export interface CartItem {
  product: Product;
  quantity: number;
  unitPrice: number;
  discountPercent: number;
}

export interface Customer {
  id: string;
  name: string;
  taxId: string;
  phone: string;
  email: string;
  address: string;
}

export type PaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia' | 'mixto';

export type InvoiceStatus = 'emitida' | 'anulada';

export type PrinterPaperWidth = '58mm' | '80mm' | 'carta';

export type PrinterConnectionMode = 'navegador' | 'webusb' | 'webserial' | 'python_bridge';

export interface InvoiceItemSnapshot {
  productId: string;
  sku: string;
  name: string;
  category?: ProductCategory;
  unit: string;
  quantity: number;
  unitCost?: number;
  unitPrice: number;
  discountPercent: number;
  lineTotal: number;
}

export interface Invoice {
  id: string;
  folio: string;
  createdAt: string;
  customer: Customer;
  items: InvoiceItemSnapshot[];
  subtotal: number;
  globalDiscountPercent: number;
  discountAmount: number;
  taxEnabled: boolean;
  taxRate: number;
  taxAmount: number;
  total: number;
  paymentMethod: PaymentMethod;
  amountPaid: number;
  changeAmount: number;
  notes: string;
  ownerName?: string;
  archivedFromRegistry?: boolean;
  status: InvoiceStatus;
  printedVia: PrinterConnectionMode;
}

export interface BusinessSettings {
  businessName: string;
  tagline: string;
  taxId: string;
  address: string;
  phone: string;
  currencySymbol: string;
  defaultTaxRate: number;
  taxEnabledByDefault: boolean;
  footerMessage: string;
  paperWidth: PrinterPaperWidth;
  printerMode: PrinterConnectionMode;
  serialBaudRate: number;
  pythonBridgeUrl: string;
  useRenderRelay?: boolean;
  soundEnabled: boolean;
  autoPrintOnSale: boolean;
  autoCutEscPos: boolean;
  openCashDrawerOnPrint: boolean;
  copies: number;
  showLogoOnTicket: boolean;
  nextFolioNumber: number;
  folioPrefix: string;
}

export interface ConnectedHardwarePrinter {
  mode: 'webusb' | 'webserial';
  label: string;
  connectedAt: string;
}

export interface ShiftRecord {
  id: string;
  folio: string;
  ownerName: string;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  countedCash: number | null;
  expectedCash: number | null;
  difference: number | null;
  totalSales: number;
  invoiceCount: number;
  voidedCount: number;
  byMethod: Record<PaymentMethod, number>;
  taxTotal: number;
  notes: string;
  status: 'abierto' | 'cerrado';
}

export interface CategoryInventoryRecord {
  category: ProductCategory;
  initialStock: number;
  soldUnits: number;
  currentStock: number;
  updatedAt: string;
}

export type ActiveTab =
  | 'facturacion'
  | 'inventario'
  | 'registro'
  | 'configuracion'
  | 'semanal'
  | 'impresora';
