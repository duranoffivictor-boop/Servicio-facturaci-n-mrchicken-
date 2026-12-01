#!/usr/bin/env node
/**
 * Victor Duran Work system - Servidor Local para Impresora Térmica USB (ESC/POS)
 *
 * Levanta un servidor HTTP local en http://127.0.0.1:5055 para recibir tickets desde
 * la aplicación web y enviarlos directamente a una impresora térmica conectada por USB
 * (ESC/POS 58 mm / 80 mm).
 *
 * Modos de comunicación USB soportados:
 *   1. "auto"        -> Detecta automáticamente el mejor canal USB disponible en tu sistema.
 *   2. "usb_native"  -> Comunicación USB directa por Vendor ID / Product ID (opcional: `npm install usb`).
 *   3. "linux_lp"    -> Dispositivo USB directo en Linux (/dev/usb/lp0, /dev/usb/lp1...).
 *   4. "windows_raw" -> Cola RAW USB de Windows (winspool.Drv) sin librerías externas.
 *   5. "cups"        -> Cola RAW de CUPS en macOS / Linux (`lp -o raw`).
 *   6. "lan"         -> Impresora térmica de red TCP/IP (puerto 9100).
 *
 * Ejecución rápida:
 *   node server.js
 *   node server.js --port 5055 --mode auto
 *   node server.js --printer "EPSON TM-T20III"
 *   node server.js --usb-vid 0x04b8 --usb-pid 0x0e15
 *   node server.js --usb-path /dev/usb/lp0
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFile, spawn } from 'node:child_process';

// ============================================================================
// 1. CONFIGURACIÓN DEL SERVIDOR Y DE LA IMPRESORA TÉRMICA USB
// ============================================================================

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = 'true';
    }
  }
  return args;
}

function parseHexOrDec(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = trimmed.toLowerCase().startsWith('0x')
    ? Number.parseInt(trimmed, 16)
    : Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

const cli = parseCliArgs(process.argv.slice(2));

export const CONFIG = {
  host: cli.host || process.env.PRINTER_SERVER_HOST || '127.0.0.1',
  port: Number(cli.port || process.env.PRINTER_SERVER_PORT || 5055),
  mode: (cli.mode || process.env.PRINTER_MODE || 'auto').toLowerCase(),
  printerName: cli.printer || process.env.PRINTER_NAME || '',
  usbVendorId: parseHexOrDec(cli['usb-vid'] || process.env.USB_VENDOR_ID),
  usbProductId: parseHexOrDec(cli['usb-pid'] || process.env.USB_PRODUCT_ID),
  usbDevicePath: cli['usb-path'] || process.env.USB_DEVICE_PATH || '',
  lanIp: cli['lan-ip'] || process.env.LAN_IP || '',
  lanPort: Number(cli['lan-port'] || process.env.LAN_PORT || 9100),
  paperWidth: (cli.width || process.env.PAPER_WIDTH || '80mm').toLowerCase(), // '58mm' | '80mm'
  autoCut: process.env.AUTO_CUT !== 'false',
  openDrawer: process.env.OPEN_CASH_DRAWER === 'true',
  authToken: cli.token || process.env.PRINTER_AUTH_TOKEN || '',
  renderUrl: (cli['render-url'] || process.env.RENDER_URL || '').replace(/\/+$/, ''),
  relayKey: cli['relay-key'] || process.env.PRINTER_RELAY_KEY || '',
  maxBodyBytes: 1024 * 1024, // 1 MB máximo por petición
};

// Vendor IDs frecuentes en impresoras térmicas USB POS (58mm y 80mm)
const KNOWN_THERMAL_USB_VENDORS = new Set([
  0x04b8, // Epson
  0x0519, // Star Micronics
  0x1d90, // Citizen
  0x1504, // Bixolon / Samsung
  0x0d3a, // Posiflex
  0x0416, // Winbond / POS-58 / Xprinter
  0x0483, // STMicroelectronics (genéricas 58/80mm)
  0x28e9, // GD32 (térmicas USB económicas)
  0x0fe6, // ICS / Xprinter
  0x1fc9, // NXP POS Printers
  0x6868, // ZJiang / Goojprt
]);

// ============================================================================
// 2. CODIFICADOR ESC/POS Y FORMATEO DE TICKETS (CP850 ESPAÑOL)
// ============================================================================

const CP850_MAP = {
  á: 0xa0,
  é: 0x82,
  í: 0xa1,
  ó: 0xa2,
  ú: 0xa3,
  Á: 0xb5,
  É: 0x90,
  Í: 0xd6,
  Ó: 0xe0,
  Ú: 0xe9,
  ñ: 0xa4,
  Ñ: 0xa5,
  ü: 0x81,
  Ü: 0x9a,
  '¿': 0xa8,
  '¡': 0xad,
  '°': 0xf8,
};

function encodeCp850(text) {
  const bytes = [];
  for (const ch of String(text || '')) {
    if (Object.prototype.hasOwnProperty.call(CP850_MAP, ch)) {
      bytes.push(CP850_MAP[ch]);
    } else {
      const code = ch.charCodeAt(0);
      bytes.push(code < 128 ? code : 0x3f);
    }
  }
  return bytes;
}

function getCharsPerLine(paperWidth = CONFIG.paperWidth) {
  return paperWidth === '58mm' ? 32 : 48;
}

function padLine(left, right, width) {
  const cleanLeft = String(left || '');
  const cleanRight = String(right || '');
  const maxLeft = Math.max(1, width - cleanRight.length - 1);
  const clippedLeft = cleanLeft.length > maxLeft ? cleanLeft.slice(0, maxLeft) : cleanLeft;
  const spaces = Math.max(1, width - clippedLeft.length - cleanRight.length);
  return `${clippedLeft}${' '.repeat(spaces)}${cleanRight}`;
}

class EscPosTicketBuilder {
  constructor() {
    this.bytes = [];
  }

  init() {
    // ESC @ (Inicializar impresora) + ESC t 2 (Tabla CP850 para tildes y ñ)
    this.bytes.push(0x1b, 0x40, 0x1b, 0x74, 0x02);
    return this;
  }

  align(mode) {
    const code = mode === 'left' ? 0 : mode === 'center' ? 1 : 2;
    this.bytes.push(0x1b, 0x61, code);
    return this;
  }

  bold(enabled) {
    this.bytes.push(0x1b, 0x45, enabled ? 1 : 0);
    return this;
  }

  size(mode) {
    // 0x00 normal, 0x01 doble altura, 0x11 doble ancho y alto
    const code = mode === 'double' ? 0x11 : mode === 'tall' ? 0x01 : 0x00;
    this.bytes.push(0x1d, 0x21, code);
    return this;
  }

  line(text = '') {
    this.bytes.push(...encodeCp850(text), 0x0a);
    return this;
  }

  hr(width, char = '-') {
    return this.line(char.repeat(width));
  }

  feed(lines = 1) {
    this.bytes.push(0x1b, 0x64, Math.max(0, Math.min(255, lines)));
    return this;
  }

  cut() {
    // GS V 66 0 (Corte parcial / estándar térmico)
    this.bytes.push(0x1d, 0x56, 0x42, 0x00);
    return this;
  }

  openCashDrawer() {
    // ESC p 0 25 250 (Pulso pin 2 para abrir cajón monedero)
    this.bytes.push(0x1b, 0x70, 0x00, 0x19, 0xfa);
    return this;
  }

  build() {
    return Buffer.from(this.bytes);
  }
}

function resolveOwnerName(ticket) {
  if (ticket.ownerName) return String(ticket.ownerName);
  const items = Array.isArray(ticket.items) ? ticket.items : [];
  const hasPostres = items.some((i) => i.category === 'postres');
  const hasCandyOrPop = items.some((i) => i.category === 'candy' || i.category === 'popsicle');
  if (hasPostres && !hasCandyOrPop) return 'Marianita';
  if (hasPostres && hasCandyOrPop) return 'Azira Arcia / Marianita';
  return 'Azira Arcia';
}

function formatCategoryTag(category) {
  if (category === 'candy') return 'Venta Candy';
  if (category === 'popsicle') return 'Popsicle';
  if (category === 'postres') return 'Postres';
  return String(category || 'Producto');
}

function formatMoney(amount, symbol = 'C$') {
  const num = Number(amount || 0);
  return `${symbol}${num.toFixed(2)}`;
}

function formatDateTimeEs(isoOrDate) {
  const date = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(date.getTime())) return String(isoOrDate || '');
  return new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

/**
 * Genera comandos binarios ESC/POS a partir de un objeto JSON de factura/ticket.
 */
function buildEscPosFromTicketJson(ticket, options = {}) {
  const paperWidth = options.paperWidth || ticket.paperWidth || CONFIG.paperWidth;
  const w = getCharsPerLine(paperWidth);
  const currency = ticket.currencySymbol || 'C$';
  const businessName = ticket.businessName || 'Victor Duran Work system';
  const ownerName = resolveOwnerName(ticket);
  const items = Array.isArray(ticket.items) ? ticket.items : [];
  const total =
    ticket.total !== undefined
      ? Number(ticket.total)
      : items.reduce(
          (acc, item) => acc + Number(item.lineTotal ?? Number(item.quantity || 1) * Number(item.unitPrice || 0)),
          0
        );

  const b = new EscPosTicketBuilder().init();

  b.align('center')
    .bold(true)
    .size('tall')
    .line(businessName)
    .size('normal')
    .bold(false)
    .line(`Dueña: ${ownerName}`)
    .hr(w, '=');

  b.align('left')
    .bold(true)
    .line(`Ticket: ${ticket.folio || ticket.ticketNumber || 'N/A'}`)
    .bold(false)
    .line(`Fecha:  ${formatDateTimeEs(ticket.createdAt)}`)
    .line(`Pago:   ${String(ticket.paymentMethod || 'Efectivo').toUpperCase()}`);

  if (ticket.customerName) {
    b.line(`Cliente: ${ticket.customerName}`);
  }

  b.hr(w, '-').bold(true).line(padLine('PRODUCTO', 'TOTAL', w)).bold(false).hr(w, '-');

  for (const item of items) {
    const qty = Number(item.quantity || 1);
    const price = Number(item.unitPrice || 0);
    const lineTotal = Number(item.lineTotal ?? qty * price);
    const tag = formatCategoryTag(item.category);
    b.line(`${item.name || 'Producto'} [${tag}]`);
    b.line(padLine(`  ${qty} x ${formatMoney(price, currency)}`, formatMoney(lineTotal, currency), w));
  }

  b.hr(w, '=')
    .bold(true)
    .size('tall')
    .line(padLine('TOTAL:', formatMoney(total, currency), w))
    .size('normal')
    .bold(false);

  b.hr(w, '-')
    .align('center')
    .bold(true)
    .line(ticket.footerMessage || 'Gracias por su compra')
    .bold(false)
    .feed(4);

  if (options.openDrawer ?? CONFIG.openDrawer) {
    b.openCashDrawer();
  }
  if (options.autoCut ?? CONFIG.autoCut) {
    b.cut();
  }

  return b.build();
}

/**
 * Envuelve texto plano en comandos ESC/POS válidos para impresoras térmicas USB.
 */
function buildEscPosFromPlainText(plainText, options = {}) {
  const b = new EscPosTicketBuilder().init().align('left');
  const lines = String(plainText || '').split(/\r?\n/);
  for (const line of lines) {
    b.line(line);
  }
  b.feed(4);
  if (options.openDrawer ?? CONFIG.openDrawer) {
    b.openCashDrawer();
  }
  if (options.autoCut ?? CONFIG.autoCut) {
    b.cut();
  }
  return b.build();
}

function buildTestTicketPayload() {
  return buildEscPosFromTicketJson({
    folio: 'TEST-00001',
    businessName: 'Victor Duran Work system',
    ownerName: 'Azira Arcia',
    createdAt: new Date().toISOString(),
    paymentMethod: 'Efectivo',
    items: [
      {
        name: 'Paleta Fresa Crema (Prueba USB)',
        category: 'popsicle',
        quantity: 1,
        unitPrice: 28,
        lineTotal: 28,
      },
      {
        name: 'Gomitas Surtidas (Prueba USB)',
        category: 'candy',
        quantity: 1,
        unitPrice: 25,
        lineTotal: 25,
      },
    ],
    total: 53,
    footerMessage: 'Gracias por su compra',
  });
}

// ============================================================================
// 3. CAPA DE COMUNICACIÓN CON IMPRESORA TÉRMICA USB
// ============================================================================

function execFileAsync(command, args, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { env: { ...process.env, ...extraEnv }, timeout: 15000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr?.trim() || stdout?.trim() || error.message));
          return;
        }
        resolve({ stdout: stdout || '', stderr: stderr || '' });
      }
    );
  });
}

function isUsbPrinterDevice(device) {
  const desc = device?.deviceDescriptor;
  if (!desc) return false;
  if (CONFIG.usbVendorId && CONFIG.usbProductId) {
    return desc.idVendor === CONFIG.usbVendorId && desc.idProduct === CONFIG.usbProductId;
  }
  if (CONFIG.usbVendorId) {
    return desc.idVendor === CONFIG.usbVendorId;
  }
  if (KNOWN_THERMAL_USB_VENDORS.has(desc.idVendor)) {
    return true;
  }
  try {
    const configDesc = device.configDescriptor;
    if (configDesc && Array.isArray(configDesc.interfaces)) {
      return configDesc.interfaces.some((altList) =>
        altList.some((iface) => iface.bInterfaceClass === 0x07)
      );
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Envío directo por paquete opcional `usb` (libusb).
 */
async function sendViaNativeUsb(rawEscPos) {
  let usbModule;
  try {
    usbModule = await import('usb');
  } catch {
    throw new Error('Paquete opcional "usb" no instalado (ejecuta `npm install usb` si deseas modo libusb).');
  }

  const usbApi = usbModule.usb || usbModule.default || usbModule;
  const devices = usbApi.getDeviceList ? usbApi.getDeviceList() : [];
  const target = devices.find((dev) => isUsbPrinterDevice(dev));

  if (!target) {
    throw new Error('No se detectó ninguna impresora térmica USB vía libusb.');
  }

  target.open();
  let claimedInterface = null;
  let detachedKernelDriver = false;

  try {
    const interfaces = target.interfaces || [];
    const printerIface =
      interfaces.find((iface) => iface.descriptor?.bInterfaceClass === 0x07) || interfaces[0];

    if (!printerIface) {
      throw new Error('La impresora USB no expone interfaces activas.');
    }

    if (
      process.platform === 'linux' &&
      typeof printerIface.isKernelDriverActive === 'function' &&
      printerIface.isKernelDriverActive()
    ) {
      printerIface.detachKernelDriver();
      detachedKernelDriver = true;
    }

    printerIface.claim();
    claimedInterface = printerIface;

    const outEndpoint = (printerIface.endpoints || []).find((ep) => ep.direction === 'out');
    if (!outEndpoint) {
      throw new Error('No se encontró un endpoint USB OUT para enviar comandos ESC/POS.');
    }

    await new Promise((resolve, reject) => {
      outEndpoint.transfer(rawEscPos, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    const vid = target.deviceDescriptor.idVendor.toString(16).padStart(4, '0');
    const pid = target.deviceDescriptor.idProduct.toString(16).padStart(4, '0');
    return `Impreso por USB directo (VID:${vid} PID:${pid})`;
  } finally {
    if (claimedInterface) {
      await new Promise((resolve) => {
        claimedInterface.release(true, () => resolve());
      });
    }
    if (detachedKernelDriver && claimedInterface && typeof claimedInterface.attachKernelDriver === 'function') {
      try {
        claimedInterface.attachKernelDriver();
      } catch {
        // Ignorar si el kernel ya reclamó el driver
      }
    }
    try {
      target.close();
    } catch {
      // Ignorar al cerrar
    }
  }
}

/**
 * Envío directo a puerto USB Linux (/dev/usb/lp0...).
 */
function findLinuxUsbLpDevice() {
  if (CONFIG.usbDevicePath && fs.existsSync(CONFIG.usbDevicePath)) {
    return CONFIG.usbDevicePath;
  }
  const candidates = ['/dev/usb/lp0', '/dev/usb/lp1', '/dev/usb/lp2', '/dev/usblp0'];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function sendViaLinuxUsbLp(rawEscPos) {
  const devPath = findLinuxUsbLpDevice();
  if (!devPath) {
    throw new Error('No se encontró dispositivo USB en /dev/usb/lp0.');
  }
  await fs.promises.writeFile(devPath, rawEscPos);
  return `Impreso directo en dispositivo USB ${devPath}`;
}

/**
 * Envío RAW ESC/POS por Windows Spooler (winspool.Drv) usando PowerShell sin dependencias nativas.
 */
async function sendViaWindowsRaw(rawEscPos, jobTitle = 'Ticket Victor Duran Work system') {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vd-print-'));
  const binPath = path.join(tempDir, 'ticket.bin');
  await fs.promises.writeFile(binPath, rawEscPos);

  const psScript = `
$ErrorActionPreference = 'Stop'
$filePath = $env:VD_PRINT_FILE
$printerName = $env:VD_PRINTER_NAME
$jobTitle = $env:VD_JOB_TITLE

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
  }

  [DllImport("winspool.Drv", EntryPoint="OpenPrinterA", SetLastError=true, CharSet=CharSet.Ansi, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool OpenPrinter([MarshalAs(UnmanagedType.LPStr)] string szPrinter, out IntPtr hPrinter, IntPtr pd);

  [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool ClosePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterA", SetLastError=true, CharSet=CharSet.Ansi, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

  [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);

  public static bool SendBytesToPrinter(string szPrinterName, byte[] bytes, string docName) {
    IntPtr hPrinter = IntPtr.Zero;
    DOCINFOA di = new DOCINFOA();
    di.pDocName = docName;
    di.pDataType = "RAW";
    bool success = false;
    if (OpenPrinter(szPrinterName.Normalize(), out hPrinter, IntPtr.Zero)) {
      if (StartDocPrinter(hPrinter, 1, di)) {
        if (StartPagePrinter(hPrinter)) {
          IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
          Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
          int dwWritten = 0;
          success = WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out dwWritten);
          Marshal.FreeCoTaskMem(pUnmanagedBytes);
          EndPagePrinter(hPrinter);
        }
        EndDocPrinter(hPrinter);
      }
      ClosePrinter(hPrinter);
    }
    return success;
  }
}
"@

if ([string]::IsNullOrWhiteSpace($printerName)) {
  $defaultObj = Get-CimInstance -ClassName Win32_Printer | Where-Object { $_.Default -eq $true } | Select-Object -First 1
  if ($null -eq $defaultObj) {
    $defaultObj = Get-CimInstance -ClassName Win32_Printer | Select-Object -First 1
  }
  if ($null -eq $defaultObj) {
    throw "No se encontró ninguna impresora instalada en Windows."
  }
  $printerName = $defaultObj.Name
}

$rawBytes = [System.IO.File]::ReadAllBytes($filePath)
$ok = [RawPrinterHelper]::SendBytesToPrinter($printerName, $rawBytes, $jobTitle)
if (-not $ok) {
  throw "winspool.Drv no pudo escribir los bytes ESC/POS en '$printerName'."
}
Write-Output $printerName
`;

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      {
        VD_PRINT_FILE: binPath,
        VD_PRINTER_NAME: CONFIG.printerName || '',
        VD_JOB_TITLE: jobTitle,
      }
    );
    const resolvedName = stdout.trim() || CONFIG.printerName || 'Predeterminada';
    return `Impreso RAW USB en Windows (${resolvedName})`;
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

/**
 * Envío RAW ESC/POS por cola CUPS (macOS / Linux).
 */
async function sendViaCups(rawEscPos, jobTitle = 'Ticket Victor Duran Work system') {
  const args = ['-o', 'raw', '-t', jobTitle];
  if (CONFIG.printerName) {
    args.push('-d', CONFIG.printerName);
  }

  return new Promise((resolve, reject) => {
    const child = spawn('lp', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      reject(new Error(`No se pudo ejecutar CUPS (lp): ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve(`Impreso por CUPS RAW (${CONFIG.printerName || stdout.trim() || 'predeterminada'})`);
      } else {
        reject(new Error(stderr.trim() || `CUPS devolvió código ${code}`));
      }
    });

    child.stdin.write(rawEscPos);
    child.stdin.end();
  });
}

/**
 * Envío directo por TCP/IP RAW (puerto 9100) para impresoras térmicas de red LAN/Wi-Fi.
 */
async function sendViaLanTcp(rawEscPos) {
  if (!CONFIG.lanIp) {
    throw new Error('LAN_IP no está configurada.');
  }

  await new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: CONFIG.lanIp, port: CONFIG.lanPort });
    socket.setTimeout(5000);
    socket.on('connect', () => {
      socket.write(rawEscPos, () => {
        socket.end();
        resolve();
      });
    });
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error(`Tiempo agotado conectando a ${CONFIG.lanIp}:${CONFIG.lanPort}`));
    });
    socket.on('error', (err) => {
      reject(new Error(`Error TCP (${CONFIG.lanIp}:${CONFIG.lanPort}): ${err.message}`));
    });
  });

  return `Impreso vía red LAN ${CONFIG.lanIp}:${CONFIG.lanPort}`;
}

/**
 * Enruta los bytes ESC/POS hacia la impresora térmica configurada.
 */
async function dispatchToThermalPrinter(rawEscPos, jobTitle) {
  const mode = CONFIG.mode;

  if (mode === 'lan') return sendViaLanTcp(rawEscPos);
  if (mode === 'usb_native') return sendViaNativeUsb(rawEscPos);
  if (mode === 'linux_lp') return sendViaLinuxUsbLp(rawEscPos);
  if (mode === 'windows_raw') return sendViaWindowsRaw(rawEscPos, jobTitle);
  if (mode === 'cups') return sendViaCups(rawEscPos, jobTitle);

  // Modo automático: prioridad USB directo -> sistema operativo -> LAN
  if (CONFIG.lanIp) {
    return sendViaLanTcp(rawEscPos);
  }

  try {
    return await sendViaNativeUsb(rawEscPos);
  } catch (nativeUsbErr) {
    if (process.platform === 'win32') {
      return sendViaWindowsRaw(rawEscPos, jobTitle);
    }

    if (process.platform === 'linux') {
      const lpDev = findLinuxUsbLpDevice();
      if (lpDev) {
        return sendViaLinuxUsbLp(rawEscPos);
      }
    }

    if (process.platform === 'darwin' || process.platform === 'linux') {
      return sendViaCups(rawEscPos, jobTitle);
    }

    throw nativeUsbErr;
  }
}

/**
 * Lista las impresoras USB y colas del sistema detectadas para diagnóstico.
 */
async function listAvailablePrinters() {
  const result = {
    platform: process.platform,
    configuredMode: CONFIG.mode,
    usbDevices: [],
    linuxUsbLp: [],
    systemPrinters: [],
  };

  try {
    const usbModule = await import('usb');
    const usbApi = usbModule.usb || usbModule.default || usbModule;
    const devices = usbApi.getDeviceList ? usbApi.getDeviceList() : [];
    result.usbDevices = devices.map((d) => ({
      vendorId: `0x${d.deviceDescriptor.idVendor.toString(16).padStart(4, '0')}`,
      productId: `0x${d.deviceDescriptor.idProduct.toString(16).padStart(4, '0')}`,
      isLikelyThermalPrinter: isUsbPrinterDevice(d),
    }));
  } catch {
    // Paquete opcional `usb` no instalado
  }

  if (process.platform === 'linux') {
    for (const p of ['/dev/usb/lp0', '/dev/usb/lp1', '/dev/usb/lp2', '/dev/usblp0']) {
      if (fs.existsSync(p)) result.linuxUsbLp.push(p);
    }
  }

  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance -ClassName Win32_Printer | Select-Object Name,PortName,Default | ConvertTo-Json -Compress',
      ]);
      if (stdout.trim()) {
        const parsed = JSON.parse(stdout);
        result.systemPrinters = Array.isArray(parsed) ? parsed : [parsed];
      }
    } else {
      const { stdout } = await execFileAsync('lpstat', ['-p']);
      result.systemPrinters = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    }
  } catch {
    // Sin colas de sistema o servicio CUPS apagado
  }

  return result;
}

// ============================================================================
// 4. SERVIDOR HTTP LOCAL (COMPATIBLE CON VICTOR DURAN WORK SYSTEM)
// ============================================================================

function buildCorsHeaders(req) {
  const origin = req && req.headers && req.headers.origin ? String(req.headers.origin) : '*';
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Printer-Token',
    // Requerido por Chrome/Edge cuando la web está en HTTPS (Render) y llama a http://127.0.0.1:5055
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Max-Age': '86400',
  };
}

function sendJson(req, res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...buildCorsHeaders(req),
  });
  res.end(body);
}

function isLocalAuthorized(req) {
  if (!CONFIG.authToken) return true;
  const headerToken = req.headers['x-printer-token'];
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return headerToken === CONFIG.authToken || bearer === CONFIG.authToken;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > CONFIG.maxBodyBytes) {
        reject(new Error('El cuerpo de la petición excede el límite de 1 MB.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido en la petición.'));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function resolveDriverDescription() {
  if (CONFIG.lanIp) return `LAN ${CONFIG.lanIp}:${CONFIG.lanPort}`;
  if (CONFIG.printerName) return `USB/Cola: ${CONFIG.printerName}`;
  if (CONFIG.usbDevicePath) return `USB: ${CONFIG.usbDevicePath}`;
  return `Node.js USB (${CONFIG.mode} / ${process.platform})`;
}

function decodePrintJobPayload(body) {
  const title =
    typeof body?.title === 'string' && body.title.trim()
      ? body.title.trim()
      : 'Ticket Victor Duran Work system';

  let rawEscPos = null;
  if (typeof body?.escposBase64 === 'string' && body.escposBase64.trim()) {
    rawEscPos = Buffer.from(body.escposBase64, 'base64');
  } else if (body?.ticket && typeof body.ticket === 'object') {
    rawEscPos = buildEscPosFromTicketJson(body.ticket, body.options || {});
  } else if (Array.isArray(body?.items)) {
    rawEscPos = buildEscPosFromTicketJson(body, body.options || {});
  } else if (typeof body?.plainText === 'string' && body.plainText.trim()) {
    rawEscPos = buildEscPosFromPlainText(body.plainText, body.options || {});
  } else if (typeof body?.text === 'string' && body.text.trim()) {
    rawEscPos = buildEscPosFromPlainText(body.text, body.options || {});
  }

  return { title, rawEscPos };
}

const server = http.createServer(async (req, res) => {
  let reqUrl;
  try {
    reqUrl = new URL(req.url || '/', `http://${CONFIG.host}:${CONFIG.port}`);
  } catch {
    sendJson(req, res, 400, { ok: false, error: 'URL de petición inválida.' });
    return;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, buildCorsHeaders(req));
    res.end();
    return;
  }

  // Estado del servidor local de impresión
  if (req.method === 'GET' && reqUrl.pathname === '/health') {
    sendJson(req, res, 200, {
      ok: true,
      service: 'Victor Duran Work system - USB Thermal Printer Server',
      driver: resolveDriverDescription(),
      mode: CONFIG.mode,
      platform: process.platform,
      paperWidth: CONFIG.paperWidth,
      port: CONFIG.port,
      renderRelayActive: Boolean(CONFIG.renderUrl && CONFIG.relayKey),
    });
    return;
  }

  // Listar impresoras USB / colas detectadas
  if (req.method === 'GET' && reqUrl.pathname === '/printers') {
    const printers = await listAvailablePrinters();
    sendJson(req, res, 200, { ok: true, ...printers });
    return;
  }

  if (!isLocalAuthorized(req)) {
    sendJson(req, res, 401, { ok: false, error: 'Token de impresora inválido o faltante.' });
    return;
  }

  // Imprimir ticket de prueba ESC/POS
  if (req.method === 'POST' && reqUrl.pathname === '/test') {
    try {
      const testBytes = buildTestTicketPayload();
      const detail = await dispatchToThermalPrinter(testBytes, 'Prueba Victor Duran Work system');
      console.log(`[OK] Ticket de prueba -> ${detail}`);
      sendJson(req, res, 200, { ok: true, detail });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[ERROR] Ticket de prueba -> ${message}`);
      sendJson(req, res, 500, { ok: false, error: message });
    }
    return;
  }

  // Procesar e imprimir ticket enviado desde el sistema POS (local o alojado en Render)
  if (req.method === 'POST' && reqUrl.pathname === '/print') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error leyendo petición';
      sendJson(req, res, 400, { ok: false, error: message });
      return;
    }

    const { title, rawEscPos } = decodePrintJobPayload(body);
    if (!rawEscPos) {
      sendJson(req, res, 400, {
        ok: false,
        error: 'Debes enviar "escposBase64", "ticket", "items" o "plainText".',
      });
      return;
    }

    if (rawEscPos.length === 0) {
      sendJson(req, res, 400, { ok: false, error: 'El buffer de impresión está vacío.' });
      return;
    }

    try {
      const detail = await dispatchToThermalPrinter(rawEscPos, title);
      console.log(`[OK] ${title} (${rawEscPos.length} bytes) -> ${detail}`);
      sendJson(req, res, 200, { ok: true, detail, bytesSent: rawEscPos.length });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[ERROR] ${title} -> ${message}`);
      sendJson(req, res, 500, { ok: false, error: message });
    }
    return;
  }

  sendJson(req, res, 404, {
    ok: false,
    error: 'Ruta no encontrada. Usa GET /health, GET /printers, POST /print o POST /test.',
  });
});

let relayStopped = false;

async function startRenderRelayLoop() {
  if (!CONFIG.renderUrl || !CONFIG.relayKey) return;

  let parsedRenderUrl;
  try {
    parsedRenderUrl = new URL(CONFIG.renderUrl);
    if (parsedRenderUrl.protocol !== 'https:' && parsedRenderUrl.protocol !== 'http:') {
      throw new Error('Protocolo inválido');
    }
  } catch {
    console.error(`[ERROR] RENDER_URL inválida: ${CONFIG.renderUrl}`);
    return;
  }

  const baseRenderUrl = parsedRenderUrl.origin;
  const driverLabel = resolveDriverDescription();
  console.log(` Relay Render: Conectado a ${baseRenderUrl}`);

  while (!relayStopped) {
    try {
      const pollUrl = `${baseRenderUrl}/api/printer-relay/poll?driver=${encodeURIComponent(driverLabel)}`;
      const res = await fetch(pollUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${CONFIG.relayKey}`,
        },
        signal: AbortSignal.timeout(25000),
      });

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          console.error('[ERROR] Relay Render rechazó la clave (--relay-key). Verifica la clave en Configuración de Impresora.');
          await new Promise((r) => setTimeout(r, 8000));
        } else {
          await new Promise((r) => setTimeout(r, 3000));
        }
        continue;
      }

      const data = await res.json();
      const job = data && data.job ? data.job : null;
      if (!job || !job.id) {
        continue;
      }

      const { title, rawEscPos } = decodePrintJobPayload(job);
      let ackBody;
      if (!rawEscPos || rawEscPos.length === 0) {
        ackBody = { jobId: job.id, ok: false, error: 'El trabajo recibido desde Render está vacío.' };
      } else {
        try {
          const detail = await dispatchToThermalPrinter(rawEscPos, title);
          console.log(`[OK][Render Relay] ${title} (${rawEscPos.length} bytes) -> ${detail}`);
          ackBody = { jobId: job.id, ok: true, detail };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.error(`[ERROR][Render Relay] ${title} -> ${message}`);
          ackBody = { jobId: job.id, ok: false, error: message };
        }
      }

      await fetch(`${baseRenderUrl}/api/printer-relay/ack`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${CONFIG.relayKey}`,
        },
        body: JSON.stringify(ackBody),
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    } catch {
      if (!relayStopped) {
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
}

server.listen(CONFIG.port, CONFIG.host, () => {
  console.log('===============================================================');
  console.log(' Victor Duran Work system - Servidor Impresora Térmica USB');
  console.log(` URL local : http://${CONFIG.host}:${CONFIG.port}`);
  console.log(` Modo      : ${CONFIG.mode} (${resolveDriverDescription()})`);
  console.log(` Papel     : ${CONFIG.paperWidth} | Corte automático: ${CONFIG.autoCut ? 'Sí' : 'No'}`);
  console.log(' Render PNA: Habilitado (Access-Control-Allow-Private-Network)');
  console.log(' Endpoints : GET /health | GET /printers | POST /print | POST /test');
  if (CONFIG.renderUrl && CONFIG.relayKey) {
    console.log(` Render URL: ${CONFIG.renderUrl} (Relay remoto activo)`);
  }
  console.log('===============================================================');
  void startRenderRelayLoop();
});

function shutdown(signal) {
  console.log(`\nCerrando servidor de impresora (${signal})...`);
  relayStopped = true;
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
