import { BusinessSettings, Invoice, ShiftRecord } from '../types/pos';
import {
  CATEGORY_LABELS,
  computeShiftSalesBreakdown,
  formatCurrency,
  formatDateTime,
  formatInvoiceCategoryTag,
  getInvoiceOwnerLabel,
  PAYMENT_METHOD_LABELS,
} from './formatters';

// Minimal TypeScript definitions for WebUSB & Web Serial browser APIs
interface USBEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: string;
}

interface USBAlternateInterfaceLike {
  endpoints: USBEndpointLike[];
}

interface USBInterfaceLike {
  interfaceNumber: number;
  alternate: USBAlternateInterfaceLike;
}

interface USBConfigurationLike {
  interfaces: USBInterfaceLike[];
}

export interface WebUSBDeviceLike {
  productName?: string;
  manufacturerName?: string;
  vendorId: number;
  productId: number;
  opened: boolean;
  configuration: USBConfigurationLike | null;
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: BufferSource) => Promise<unknown>;
}

export interface WebSerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
}

interface NavigatorWithPrinterAPIs extends Navigator {
  usb?: {
    requestDevice: (options: { filters: Array<{ classCode?: number }> }) => Promise<WebUSBDeviceLike>;
  };
  serial?: {
    requestPort: () => Promise<WebSerialPortLike>;
  };
}

// Convert UTF-8 Spanish text into CP850 / ASCII-compatible bytes for thermal printers
function encodeEscPosText(text: string): number[] {
  const cp850Map: Record<string, number> = {
    'á': 0xa0,
    'é': 0x82,
    'í': 0xa1,
    'ó': 0xa2,
    'ú': 0xa3,
    'Á': 0xb5,
    'É': 0x90,
    'Í': 0xd6,
    'Ó': 0xe0,
    'Ú': 0xe9,
    'ñ': 0xa4,
    'Ñ': 0xa5,
    'ü': 0x81,
    'Ü': 0x9a,
    '¿': 0xa8,
    '¡': 0xad,
    '°': 0xf8,
  };

  const bytes: number[] = [];
  for (const ch of text) {
    if (ch in cp850Map) {
      bytes.push(cp850Map[ch]);
    } else {
      const code = ch.charCodeAt(0);
      bytes.push(code < 128 ? code : 0x3f);
    }
  }
  return bytes;
}

function padLine(left: string, right: string, width: number): string {
  const maxLeft = Math.max(1, width - right.length - 1);
  const trimmedLeft = left.length > maxLeft ? left.slice(0, maxLeft) : left;
  const spaces = Math.max(1, width - trimmedLeft.length - right.length);
  return `${trimmedLeft}${' '.repeat(spaces)}${right}`;
}

function getCharsPerLine(paperWidth: BusinessSettings['paperWidth']): number {
  if (paperWidth === '58mm') return 32;
  if (paperWidth === '80mm') return 48;
  return 64;
}

class EscPosBuilder {
  private buffer: number[] = [];

  init(): this {
    // ESC @ (Initialize), ESC t 2 (Select CP850 Latin character code table)
    this.buffer.push(0x1b, 0x40, 0x1b, 0x74, 0x02);
    return this;
  }

  align(mode: 'left' | 'center' | 'right'): this {
    const n = mode === 'left' ? 0 : mode === 'center' ? 1 : 2;
    this.buffer.push(0x1b, 0x61, n);
    return this;
  }

  bold(on: boolean): this {
    this.buffer.push(0x1b, 0x45, on ? 1 : 0);
    return this;
  }

  size(scale: 'normal' | 'tall' | 'large'): this {
    const val = scale === 'normal' ? 0x00 : scale === 'tall' ? 0x01 : 0x11;
    this.buffer.push(0x1d, 0x21, val);
    return this;
  }

  line(text = ''): this {
    this.buffer.push(...encodeEscPosText(text), 0x0a);
    return this;
  }

  hr(width: number, char = '-'): this {
    return this.line(char.repeat(width));
  }

  feed(lines = 3): this {
    this.buffer.push(0x1b, 0x64, lines);
    return this;
  }

  cut(): this {
    // GS V 66 0 (Feed and partial cut)
    this.buffer.push(0x1d, 0x56, 0x42, 0x00);
    return this;
  }

  openDrawer(): this {
    // ESC p 0 25 250 (Pulse pin 2 cash drawer kick)
    this.buffer.push(0x1b, 0x70, 0x00, 0x19, 0xfa);
    return this;
  }

  build(): Uint8Array {
    return new Uint8Array(this.buffer);
  }
}

export function buildEscPosReceipt(invoice: Invoice, settings: BusinessSettings): Uint8Array {
  const w = getCharsPerLine(settings.paperWidth);
  const b = new EscPosBuilder().init();

  if (settings.openCashDrawerOnPrint) {
    b.openDrawer();
  }

  b.align('center')
    .bold(true)
    .size('large')
    .line(settings.businessName)
    .size('normal')
    .bold(false);

  if (settings.tagline) b.line(settings.tagline);
  if (settings.taxId) b.line(settings.taxId);
  if (settings.address) b.line(settings.address);

  b.hr(w, '=')
    .align('left')
    .bold(true)
    .line(padLine(`TICKET: ${invoice.folio}`, invoice.status === 'anulada' ? 'ANULADA' : 'PAGADA', w))
    .line(`Duena: ${getInvoiceOwnerLabel(invoice)}`)
    .bold(false)
    .line(`Fecha: ${formatDateTime(invoice.createdAt)}`)
    .line(`Cliente: ${invoice.customer.name}`);

  if (invoice.customer.taxId && invoice.customer.taxId !== '000000000') {
    b.line(`ID Fiscal: ${invoice.customer.taxId}`);
  }

  b.hr(w, '-')
    .bold(true)
    .line(padLine('CANT  DESCRIPCION', 'IMPORTE', w))
    .bold(false)
    .hr(w, '-');

  for (const item of invoice.items) {
    const qtyPrefix = `${item.quantity}x `;
    const rightPrice = formatCurrency(item.lineTotal, settings.currencySymbol);
    const catTag = formatInvoiceCategoryTag(item.category);
    b.line(padLine(`${qtyPrefix}${item.name}`, rightPrice, w));
    const unitNote = `   ${catTag} - ${formatCurrency(item.unitPrice, settings.currencySymbol)} c/u${
      item.discountPercent > 0 ? ` (-${item.discountPercent}%)` : ''
    }`;
    b.line(unitNote);
  }

  b.hr(w, '-')
    .line(padLine('Subtotal:', formatCurrency(invoice.subtotal, settings.currencySymbol), w));

  if (invoice.discountAmount > 0) {
    b.line(padLine('Descuento:', `-${formatCurrency(invoice.discountAmount, settings.currencySymbol)}`, w));
  }

  if (invoice.taxEnabled && invoice.taxAmount > 0) {
    b.line(
      padLine(
        `Impuesto (${invoice.taxRate}%):`,
        formatCurrency(invoice.taxAmount, settings.currencySymbol),
        w
      )
    );
  }

  b.hr(w, '=')
    .bold(true)
    .size('tall')
    .line(padLine('TOTAL:', formatCurrency(invoice.total, settings.currencySymbol), w))
    .size('normal')
    .bold(false)
    .line(padLine('Metodo de pago:', PAYMENT_METHOD_LABELS[invoice.paymentMethod], w));

  if (invoice.notes) {
    b.hr(w, '-').line(`Nota: ${invoice.notes}`);
  }

  b.hr(w, '-').align('center').bold(true).line('Gracias por su compra').bold(false);
  if (
    settings.footerMessage &&
    settings.footerMessage.trim().toLowerCase() !== 'gracias por su compra'
  ) {
    b.line(settings.footerMessage);
  }
  b.line(settings.businessName).feed(4);

  if (settings.autoCutEscPos) {
    b.cut();
  }

  return b.build();
}

export function buildEscPosTestPage(settings: BusinessSettings): Uint8Array {
  const w = getCharsPerLine(settings.paperWidth);
  const b = new EscPosBuilder().init();

  b.align('center')
    .bold(true)
    .size('large')
    .line(settings.businessName)
    .size('normal')
    .bold(false)
    .line('PRUEBA DE IMPRESION TERMICA ESC/POS')
    .hr(w, '=')
    .align('left')
    .line(`Ancho configurado: ${settings.paperWidth} (${w} cols)`)
    .line(`Fecha: ${formatDateTime(new Date().toISOString())}`)
    .line('Caracteres latinos: á é í ó ú Ñ ¿ ¡')
    .hr(w, '-')
    .line(padLine('1x Paleta de Fresa Crema', formatCurrency(28, settings.currencySymbol), w))
    .line(padLine('2x Gomitas Acidas 150g', formatCurrency(50, settings.currencySymbol), w))
    .hr(w, '=')
    .bold(true)
    .line(padLine('TOTAL PRUEBA:', formatCurrency(78, settings.currencySymbol), w))
    .bold(false)
    .align('center')
    .line('Conexion verificada correctamente')
    .feed(4);

  if (settings.autoCutEscPos) {
    b.cut();
  }

  return b.build();
}

export function buildEscPosDailyReport(
  summary: {
    dateLabel: string;
    totalSales: number;
    invoiceCount: number;
    voidedCount: number;
    byMethod: Record<string, number>;
    taxTotal: number;
  },
  settings: BusinessSettings
): Uint8Array {
  const w = getCharsPerLine(settings.paperWidth);
  const b = new EscPosBuilder().init();

  b.align('center')
    .bold(true)
    .size('tall')
    .line(settings.businessName)
    .size('normal')
    .line('ARQUEO / CIERRE DIARIO DE CAJA')
    .bold(false)
    .line(summary.dateLabel)
    .hr(w, '=')
    .align('left')
    .line(padLine('Facturas emitidas:', String(summary.invoiceCount), w))
    .line(padLine('Facturas anuladas:', String(summary.voidedCount), w))
    .hr(w, '-')
    .line(padLine('Efectivo:', formatCurrency(summary.byMethod.efectivo || 0, settings.currencySymbol), w))
    .line(padLine('Tarjeta:', formatCurrency(summary.byMethod.tarjeta || 0, settings.currencySymbol), w))
    .line(padLine('Transferencia:', formatCurrency(summary.byMethod.transferencia || 0, settings.currencySymbol), w))
    .line(padLine('Mixto:', formatCurrency(summary.byMethod.mixto || 0, settings.currencySymbol), w))
    .hr(w, '-')
    .line(padLine('Impuestos:', formatCurrency(summary.taxTotal, settings.currencySymbol), w))
    .hr(w, '=')
    .bold(true)
    .size('tall')
    .line(padLine('VENTA TOTAL:', formatCurrency(summary.totalSales, settings.currencySymbol), w))
    .size('normal')
    .bold(false)
    .feed(4);

  if (settings.autoCutEscPos) {
    b.cut();
  }

  return b.build();
}

export function formatPlainTextReceipt(invoice: Invoice, settings: BusinessSettings): string {
  const w = getCharsPerLine(settings.paperWidth);
  const lines: string[] = [
    settings.businessName.toUpperCase(),
    settings.tagline,
    settings.taxId,
    settings.address,
    '='.repeat(w),
    padLine(`TICKET: ${invoice.folio}`, invoice.status === 'anulada' ? 'ANULADA' : 'EMITIDA', w),
    `Dueña: ${getInvoiceOwnerLabel(invoice)}`,
    `Fecha: ${formatDateTime(invoice.createdAt)}`,
    `Cliente: ${invoice.customer.name}`,
    invoice.customer.taxId && invoice.customer.taxId !== '000000000'
      ? `ID Fiscal: ${invoice.customer.taxId}`
      : '',
    '-'.repeat(w),
    padLine('CANT  DESCRIPCION', 'IMPORTE', w),
    '-'.repeat(w),
  ];

  for (const item of invoice.items) {
    const catTag = formatInvoiceCategoryTag(item.category);
    lines.push(
      padLine(
        `${item.quantity}x ${item.name}`,
        formatCurrency(item.lineTotal, settings.currencySymbol),
        w
      )
    );
    lines.push(
      `   ${catTag} · ${formatCurrency(item.unitPrice, settings.currencySymbol)} c/u${
        item.discountPercent > 0 ? ` -${item.discountPercent}%` : ''
      }`
    );
  }

  lines.push('-'.repeat(w));
  lines.push(padLine('Subtotal:', formatCurrency(invoice.subtotal, settings.currencySymbol), w));
  if (invoice.discountAmount > 0) {
    lines.push(
      padLine('Descuento:', `-${formatCurrency(invoice.discountAmount, settings.currencySymbol)}`, w)
    );
  }
  if (invoice.taxEnabled && invoice.taxAmount > 0) {
    lines.push(
      padLine(
        `Impuesto (${invoice.taxRate}%):`,
        formatCurrency(invoice.taxAmount, settings.currencySymbol),
        w
      )
    );
  }
  lines.push('='.repeat(w));
  lines.push(padLine('TOTAL:', formatCurrency(invoice.total, settings.currencySymbol), w));
  lines.push(padLine('Metodo:', PAYMENT_METHOD_LABELS[invoice.paymentMethod], w));
  if (invoice.notes) {
    lines.push('-'.repeat(w));
    lines.push(`Notas: ${invoice.notes}`);
  }
  lines.push('-'.repeat(w));
  lines.push('Gracias por su compra');
  if (
    settings.footerMessage &&
    settings.footerMessage.trim().toLowerCase() !== 'gracias por su compra'
  ) {
    lines.push(settings.footerMessage);
  }

  return lines.filter(Boolean).join('\n');
}

export function isWebUsbSupported(): boolean {
  return typeof navigator !== 'undefined' && 'usb' in navigator;
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export async function connectWebUsbPrinter(): Promise<WebUSBDeviceLike> {
  const nav = navigator as NavigatorWithPrinterAPIs;
  if (!nav.usb) {
    throw new Error('Tu navegador o entorno no soporta WebUSB. Usa Chrome/Edge o Impresión del Sistema.');
  }
  // Request printer class (0x07) or any USB device if printer uses vendor-specific class
  let device: WebUSBDeviceLike;
  try {
    device = await nav.usb.requestDevice({ filters: [{ classCode: 7 }] });
  } catch {
    device = await nav.usb.requestDevice({ filters: [] });
  }

  await device.open();
  if (!device.configuration) {
    await device.selectConfiguration(1);
  }
  const iface = device.configuration?.interfaces[0];
  if (iface) {
    await device.claimInterface(iface.interfaceNumber);
  }
  return device;
}

export async function sendBytesToWebUsb(device: WebUSBDeviceLike, data: Uint8Array): Promise<void> {
  if (!device.opened) {
    await device.open();
  }
  const iface = device.configuration?.interfaces[0];
  const outEndpoint = iface?.alternate.endpoints.find((ep) => ep.direction === 'out');
  if (!outEndpoint) {
    throw new Error('No se encontró un canal de salida USB en la impresora.');
  }
  await device.transferOut(outEndpoint.endpointNumber, data as unknown as BufferSource);
}

export async function connectWebSerialPrinter(baudRate: number): Promise<WebSerialPortLike> {
  const nav = navigator as NavigatorWithPrinterAPIs;
  if (!nav.serial) {
    throw new Error('Tu navegador o entorno no soporta Web Serial. Usa Chrome/Edge o Impresión del Sistema.');
  }
  const port = await nav.serial.requestPort();
  await port.open({ baudRate });
  return port;
}

export async function sendBytesToWebSerial(port: WebSerialPortLike, data: Uint8Array): Promise<void> {
  if (!port.writable) {
    throw new Error('El puerto serial no está listo para escritura.');
  }
  const writer = port.writable.getWriter();
  try {
    await writer.write(data);
  } finally {
    writer.releaseLock();
  }
}

export function triggerBrowserPrint(): void {
  window.print();
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function checkPythonBridgeHealth(baseUrl: string): Promise<{ ok: boolean; driver?: string }> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/health`, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`El servidor local respondió con código ${res.status}`);
  }
  return (await res.json()) as { ok: boolean; driver?: string };
}

export async function sendToPythonBridge(
  baseUrl: string,
  escposBytes: Uint8Array,
  plainText: string,
  title: string
): Promise<void> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/print`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      escposBase64: uint8ToBase64(escposBytes),
      plainText,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `Error del servidor local (${res.status})`);
  }
}

export interface RenderRelayConfigResponse {
  relayKey: string;
  online: boolean;
  lastSeenAt: number | null;
  driver: string;
}

export async function getRenderRelayConfig(
  headers: Record<string, string>
): Promise<RenderRelayConfigResponse> {
  const res = await fetch('/api/printer-relay/config', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = (await res.json()) as RenderRelayConfigResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo obtener la configuración del relay Render.');
  }
  return data;
}

export async function rotateRenderRelayKey(
  headers: Record<string, string>
): Promise<{ relayKey: string }> {
  const res = await fetch('/api/printer-relay/rotate', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
      ...headers,
    },
  });
  const data = (await res.json()) as { relayKey?: string; error?: string };
  if (!res.ok || !data.relayKey) {
    throw new Error(data.error || 'No se pudo regenerar la clave.');
  }
  return { relayKey: data.relayKey };
}

export async function sendToRenderRelay(
  headers: Record<string, string>,
  escposBytes: Uint8Array,
  plainText: string,
  title: string
): Promise<void> {
  const res = await fetch('/api/printer-relay/enqueue', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...headers,
    },
    body: JSON.stringify({
      title,
      escposBase64: uint8ToBase64(escposBytes),
      plainText,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Error del relay Render (${res.status})`);
  }
}

export function generatePythonBridgeScript(): string {
  return `#!/usr/bin/env python3
"""
Victor Duran Work system - Puente Local de Impresion Termica (Python 3)
Conecta el sistema web de facturacion con impresoras termicas LAN (TCP 9100),
Windows Spooler (win32print), CUPS (Linux/macOS) o Puerto Serial.

Uso rapido:
  python victor_duran_printer_bridge.py
  python victor_duran_printer_bridge.py --lan-ip 192.168.1.50 --port 9100
  python victor_duran_printer_bridge.py --printer-name "EPSON TM-T20III"
"""

import argparse
import base64
import json
import platform
import socket
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer


class PrinterConfig:
    lan_ip = None
    lan_port = 9100
    printer_name = None


def dispatch_print(raw_escpos: bytes, plain_text: str, title: str) -> str:
    # 1. Impresora termica de red LAN / Wi-Fi (Puerto RAW 9100)
    if PrinterConfig.lan_ip:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(5)
            sock.connect((PrinterConfig.lan_ip, PrinterConfig.lan_port))
            sock.sendall(raw_escpos)
        return f"Enviado via TCP {PrinterConfig.lan_ip}:{PrinterConfig.lan_port}"

    system = platform.system()

    # 2. Windows: intenta win32print en modo RAW ESC/POS
    if system == "Windows":
        try:
            import win32print  # type: ignore

            target = PrinterConfig.printer_name or win32print.GetDefaultPrinter()
            handle = win32print.OpenPrinter(target)
            try:
                win32print.StartDocPrinter(handle, 1, (title, None, "RAW"))
                win32print.StartPagePrinter(handle)
                win32print.WritePrinter(handle, raw_escpos)
                win32print.EndPagePrinter(handle)
                win32print.EndDocPrinter(handle)
            finally:
                win32print.ClosePrinter(handle)
            return f"Impreso en Windows ({target})"
        except ImportError:
            with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
                f.write(plain_text)
                tmp_path = f.name
            subprocess.run(["notepad", "/p", tmp_path], check=False)
            return "Enviado con Notepad (instala pywin32 para modo termico RAW)"

    # 3. Linux / macOS: CUPS lp en modo raw
    cmd = ["lp", "-o", "raw"]
    if PrinterConfig.printer_name:
        cmd.extend(["-d", PrinterConfig.printer_name])
    proc = subprocess.run(cmd, input=raw_escpos, capture_output=True)
    if proc.returncode == 0:
        return "Enviado a CUPS correctamente"
    raise RuntimeError(proc.stderr.decode("utf-8", errors="ignore") or "Error al imprimir via CUPS")


class BridgeHandler(BaseHTTPRequestHandler):
    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            mode = (
                f"LAN {PrinterConfig.lan_ip}:{PrinterConfig.lan_port}"
                if PrinterConfig.lan_ip
                else (PrinterConfig.printer_name or platform.system())
            )
            self.wfile.write(json.dumps({"ok": True, "driver": mode}).encode("utf-8"))
            return
        self.send_response(404)
        self._send_cors_headers()
        self.end_headers()

    def do_POST(self):
        if self.path != "/print":
            self.send_response(404)
            self._send_cors_headers()
            self.end_headers()
            return

        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        escpos_bytes = base64.b64decode(body.get("escposBase64", ""))
        plain_text = body.get("plainText", "")
        title = body.get("title", "Factura Victor Duran Work system")

        try:
            detail = dispatch_print(escpos_bytes, plain_text, title)
            print(f"[OK] {title} -> {detail}")
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True, "detail": detail}).encode("utf-8"))
        except Exception as exc:
            print(f"[ERROR] {title} -> {exc}")
            self.send_response(500)
            self._send_cors_headers()
            self.end_headers()
            self.wfile.write(str(exc).encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description="Puente de impresion Victor Duran Work system")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--http-port", type=int, default=5055)
    parser.add_argument("--lan-ip", default=None, help="IP de impresora termica de red")
    parser.add_argument("--port", type=int, default=9100, help="Puerto TCP de impresora LAN")
    parser.add_argument("--printer-name", default=None, help="Nombre exacto de impresora local")
    args = parser.parse_args()

    PrinterConfig.lan_ip = args.lan_ip
    PrinterConfig.lan_port = args.port
    PrinterConfig.printer_name = args.printer_name

    server = HTTPServer((args.host, args.http_port), BridgeHandler)
    print(f"Puente de impresion activo en http://{args.host}:{args.http_port}")
    print("Esperando tickets desde Victor Duran Work system...")
    server.serve_forever()


if __name__ == "__main__":
    main()
`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildEscPosShiftReport(
  shift: ShiftRecord,
  settings: BusinessSettings,
  invoices: Invoice[] = []
): Uint8Array {
  const w = getCharsPerLine(settings.paperWidth);
  const b = new EscPosBuilder().init();
  const breakdown = computeShiftSalesBreakdown(shift, invoices);

  b.align('center')
    .bold(true)
    .size('tall')
    .line(settings.businessName)
    .size('normal')
    .line(shift.status === 'abierto' ? 'REPORTE DE APERTURA DE TURNO' : 'REPORTE DE CIERRE DE VENTAS')
    .bold(false)
    .line(`Folio: ${shift.folio}`)
    .hr(w, '=')
    .align('left')
    .bold(true)
    .line(`Duena / Responsable: ${shift.ownerName}`)
    .bold(false)
    .line(`Apertura: ${formatDateTime(shift.openedAt)}`);

  if (shift.closedAt) {
    b.line(`Cierre:   ${formatDateTime(shift.closedAt)}`);
  }

  b.hr(w, '-')
    .line(padLine('Fondo inicial:', formatCurrency(shift.openingCash, settings.currencySymbol), w))
    .line(padLine('Facturas emitidas:', String(breakdown.invoiceCount), w))
    .line(padLine('Facturas anuladas:', String(breakdown.voidedCount), w));

  if (breakdown.products.length > 0) {
    b.hr(w, '-')
      .bold(true)
      .line('PRODUCTOS FACTURADOS:')
      .bold(false);
    for (const prod of breakdown.products) {
      b.line(
        padLine(
          `${prod.quantity}x ${prod.name}`,
          formatCurrency(prod.total, settings.currencySymbol),
          w
        )
      );
      b.line(`   [${CATEGORY_LABELS[prod.category]}]`);
    }
  }

  b.hr(w, '-')
    .bold(true)
    .line('TOTAL POR CATEGORIA:')
    .bold(false);
  for (const cat of breakdown.categories) {
    b.line(
      padLine(
        `${cat.label} (${cat.units} u.):`,
        formatCurrency(cat.total, settings.currencySymbol),
        w
      )
    );
  }

  b.hr(w, '-')
    .bold(true)
    .line('VENTAS POR METODO DE PAGO:')
    .bold(false)
    .line(padLine('Efectivo:', formatCurrency(breakdown.byMethod.efectivo || 0, settings.currencySymbol), w))
    .line(
      padLine(
        'Transferencia:',
        formatCurrency(breakdown.byMethod.transferencia || 0, settings.currencySymbol),
        w
      )
    )
    .line(padLine('Tarjeta:', formatCurrency(breakdown.byMethod.tarjeta || 0, settings.currencySymbol), w));

  if ((breakdown.byMethod.mixto || 0) > 0) {
    b.line(padLine('Mixto:', formatCurrency(breakdown.byMethod.mixto, settings.currencySymbol), w));
  }

  b.hr(w, '=')
    .bold(true)
    .size('tall')
    .line(padLine('VENTA TOTAL:', formatCurrency(breakdown.totalSales, settings.currencySymbol), w))
    .size('normal')
    .bold(false);

  if (shift.status === 'cerrado' && shift.expectedCash !== null && shift.countedCash !== null) {
    b.hr(w, '-')
      .line(padLine('Efectivo esperado:', formatCurrency(shift.expectedCash, settings.currencySymbol), w))
      .line(padLine('Efectivo contado:', formatCurrency(shift.countedCash, settings.currencySymbol), w))
      .bold(true)
      .line(padLine('Diferencia:', formatCurrency(shift.difference || 0, settings.currencySymbol), w))
      .bold(false);
  }

  if (shift.notes) {
    b.hr(w, '-').line(`Notas: ${shift.notes}`);
  }

  b.feed(2)
    .align('center')
    .line('______________________________')
    .line(`Firma: ${shift.ownerName}`)
    .feed(4);

  if (settings.autoCutEscPos) {
    b.cut();
  }

  return b.build();
}

export function formatPlainTextShiftReport(
  shift: ShiftRecord,
  settings: BusinessSettings,
  invoices: Invoice[] = []
): string {
  const w = getCharsPerLine(settings.paperWidth);
  const breakdown = computeShiftSalesBreakdown(shift, invoices);

  const lines: string[] = [
    settings.businessName.toUpperCase(),
    shift.status === 'abierto' ? 'REPORTE DE APERTURA DE TURNO' : 'REPORTE DE CIERRE DE VENTAS',
    `Folio: ${shift.folio}`,
    '='.repeat(w),
    `Duena / Responsable: ${shift.ownerName}`,
    `Apertura: ${formatDateTime(shift.openedAt)}`,
    shift.closedAt ? `Cierre:   ${formatDateTime(shift.closedAt)}` : '',
    '-'.repeat(w),
    padLine('Fondo inicial:', formatCurrency(shift.openingCash, settings.currencySymbol), w),
    padLine('Facturas emitidas:', String(breakdown.invoiceCount), w),
    padLine('Facturas anuladas:', String(breakdown.voidedCount), w),
  ];

  if (breakdown.products.length > 0) {
    lines.push('-'.repeat(w));
    lines.push('PRODUCTOS FACTURADOS:');
    for (const prod of breakdown.products) {
      lines.push(
        padLine(
          `${prod.quantity}x ${prod.name}`,
          formatCurrency(prod.total, settings.currencySymbol),
          w
        )
      );
      lines.push(`   [${CATEGORY_LABELS[prod.category]}]`);
    }
  }

  lines.push('-'.repeat(w));
  lines.push('TOTAL POR CATEGORIA:');
  for (const cat of breakdown.categories) {
    lines.push(
      padLine(
        `${cat.label} (${cat.units} u.):`,
        formatCurrency(cat.total, settings.currencySymbol),
        w
      )
    );
  }

  lines.push(
    '-'.repeat(w),
    'VENTAS POR METODO DE PAGO:',
    padLine('Efectivo:', formatCurrency(breakdown.byMethod.efectivo || 0, settings.currencySymbol), w),
    padLine(
      'Transferencia:',
      formatCurrency(breakdown.byMethod.transferencia || 0, settings.currencySymbol),
      w
    ),
    padLine('Tarjeta:', formatCurrency(breakdown.byMethod.tarjeta || 0, settings.currencySymbol), w),
    ...(breakdown.byMethod.mixto > 0
      ? [padLine('Mixto:', formatCurrency(breakdown.byMethod.mixto, settings.currencySymbol), w)]
      : []),
    '='.repeat(w),
    padLine('VENTA TOTAL:', formatCurrency(breakdown.totalSales, settings.currencySymbol), w)
  );

  if (shift.status === 'cerrado' && shift.expectedCash !== null && shift.countedCash !== null) {
    lines.push('-'.repeat(w));
    lines.push(padLine('Efectivo esperado:', formatCurrency(shift.expectedCash, settings.currencySymbol), w));
    lines.push(padLine('Efectivo contado:', formatCurrency(shift.countedCash, settings.currencySymbol), w));
    lines.push(padLine('Diferencia:', formatCurrency(shift.difference || 0, settings.currencySymbol), w));
  }

  if (shift.notes) {
    lines.push('-'.repeat(w));
    lines.push(`Notas: ${shift.notes}`);
  }

  lines.push('', `Firma: ${shift.ownerName}`);
  return lines.filter(Boolean).join('\n');
}

export function downloadShiftReportHtml(
  shift: ShiftRecord,
  settings: BusinessSettings,
  invoices: Invoice[] = []
): void {
  const breakdown = computeShiftSalesBreakdown(shift, invoices);

  const categoryRows = breakdown.categories
    .map(
      (cat) => `<tr>
        <td><strong>${escapeHtml(cat.label)}</strong></td>
        <td class="num">${cat.units} u.</td>
        <td class="num"><strong>${escapeHtml(formatCurrency(cat.total, settings.currencySymbol))}</strong></td>
      </tr>`
    )
    .join('');

  const productRows =
    breakdown.products.length > 0
      ? breakdown.products
          .map(
            (prod, idx) => `<tr>
              <td>${idx + 1}</td>
              <td>${escapeHtml(prod.name)}</td>
              <td>${escapeHtml(CATEGORY_LABELS[prod.category])}</td>
              <td class="num">${prod.quantity}</td>
              <td class="num"><strong>${escapeHtml(formatCurrency(prod.total, settings.currencySymbol))}</strong></td>
            </tr>`
          )
          .join('')
      : `<tr><td colspan="5" style="text-align:center;color:#64748b;">No se registraron productos facturados en este turno.</td></tr>`;

  const cashReconHtml =
    shift.status === 'cerrado' && shift.expectedCash !== null && shift.countedCash !== null
      ? `<h2>Cuadre de Efectivo en Caja</h2>
         <table>
           <tbody>
             <tr><td>Efectivo esperado</td><td class="num">${escapeHtml(formatCurrency(shift.expectedCash, settings.currencySymbol))}</td></tr>
             <tr><td>Efectivo contado</td><td class="num">${escapeHtml(formatCurrency(shift.countedCash, settings.currencySymbol))}</td></tr>
             <tr><td><strong>Diferencia</strong></td><td class="num"><strong>${escapeHtml(formatCurrency(shift.difference || 0, settings.currencySymbol))}</strong></td></tr>
           </tbody>
         </table>`
      : '';

  const notesHtml = shift.notes
    ? `<p class="notes"><strong>Observaciones:</strong> ${escapeHtml(shift.notes)}</p>`
    : '';

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Cierre de Ventas ${escapeHtml(shift.folio)} - ${escapeHtml(settings.businessName)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #f8fafc; margin: 24px; }
  .sheet { max-width: 780px; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 12px; padding: 28px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 16px; }
  h1 { margin: 0; font-size: 20px; }
  .subtitle { font-size: 13px; font-weight: 700; color: #be123c; margin-top: 4px; }
  .meta { font-size: 12px; color: #334155; display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 6px 16px; margin-bottom: 18px; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.04em; color: #1e293b; margin: 20px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 10px; }
  th, td { padding: 7px 10px; border-bottom: 1px solid #e2e8f0; text-align: left; }
  th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; color: #475569; }
  .num { text-align: right; font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, monospace; }
  .total-box { display: flex; justify-content: space-between; align-items: center; background: #0f172a; color: #ffffff; padding: 14px 18px; border-radius: 10px; margin-top: 16px; font-size: 16px; font-weight: 800; }
  .notes { font-size: 12px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px 12px; border-radius: 8px; margin-top: 14px; }
  .signature { margin-top: 36px; text-align: center; font-size: 12px; color: #334155; }
  .actions { display: flex; justify-content: flex-end; gap: 10px; margin-bottom: 14px; }
  .btn-print { background: #e11d48; color: #fff; border: 1px solid #9f1239; border-radius: 8px; padding: 8px 14px; font-weight: 700; font-size: 12px; cursor: pointer; }
  @media print {
    body { background: #fff; margin: 0; }
    .sheet { border: none; padding: 0; }
    .actions { display: none; }
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="actions">
      <button type="button" class="btn-print" onclick="window.print()">Imprimir este cierre</button>
    </div>
    <div class="header">
      <div>
        <h1>${escapeHtml(settings.businessName)}</h1>
        <div class="subtitle">${shift.status === 'abierto' ? 'REPORTE DE APERTURA DE TURNO' : 'REPORTE DE CIERRE DE VENTAS'}</div>
      </div>
      <div style="text-align:right;font-size:12px;">
        <div><strong>Folio:</strong> ${escapeHtml(shift.folio)}</div>
        <div><strong>Emitidas:</strong> ${breakdown.invoiceCount} · <strong>Anuladas:</strong> ${breakdown.voidedCount}</div>
      </div>
    </div>

    <div class="meta">
      <div><strong>Dueña / Responsable:</strong> ${escapeHtml(shift.ownerName)}</div>
      <div><strong>Fondo inicial:</strong> ${escapeHtml(formatCurrency(shift.openingCash, settings.currencySymbol))}</div>
      <div><strong>Apertura:</strong> ${escapeHtml(formatDateTime(shift.openedAt))}</div>
      ${shift.closedAt ? `<div><strong>Cierre:</strong> ${escapeHtml(formatDateTime(shift.closedAt))}</div>` : ''}
    </div>

    <h2>Total de Ventas por Categoría (Candy, Popsicle y Postres)</h2>
    <table>
      <thead>
        <tr>
          <th>Categoría</th>
          <th class="num">Unidades</th>
          <th class="num">Total Vendido</th>
        </tr>
      </thead>
      <tbody>${categoryRows}</tbody>
    </table>

    <h2>Productos Facturados (${breakdown.totalUnits} pzas)</h2>
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>Producto</th>
          <th>Categoría</th>
          <th class="num">Cant.</th>
          <th class="num">Total</th>
        </tr>
      </thead>
      <tbody>${productRows}</tbody>
    </table>

    <h2>Total de Ventas por Método de Pago</h2>
    <table>
      <tbody>
        <tr><td>Efectivo</td><td class="num"><strong>${escapeHtml(formatCurrency(breakdown.byMethod.efectivo || 0, settings.currencySymbol))}</strong></td></tr>
        <tr><td>Transferencia</td><td class="num"><strong>${escapeHtml(formatCurrency(breakdown.byMethod.transferencia || 0, settings.currencySymbol))}</strong></td></tr>
        <tr><td>Tarjeta</td><td class="num"><strong>${escapeHtml(formatCurrency(breakdown.byMethod.tarjeta || 0, settings.currencySymbol))}</strong></td></tr>
        ${
          (breakdown.byMethod.mixto || 0) > 0
            ? `<tr><td>Mixto</td><td class="num"><strong>${escapeHtml(formatCurrency(breakdown.byMethod.mixto, settings.currencySymbol))}</strong></td></tr>`
            : ''
        }
      </tbody>
    </table>

    <div class="total-box">
      <span>VENTA TOTAL DEL CIERRE</span>
      <span>${escapeHtml(formatCurrency(breakdown.totalSales, settings.currencySymbol))}</span>
    </div>

    ${cashReconHtml}
    ${notesHtml}

    <div class="signature">
      <p>____________________________________</p>
      <p><strong>Firma:</strong> ${escapeHtml(shift.ownerName)}</p>
    </div>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `cierre_ventas_${shift.folio}_${shift.ownerName.replace(/\s+/g, '_')}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
