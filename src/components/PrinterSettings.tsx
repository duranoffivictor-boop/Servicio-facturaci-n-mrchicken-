import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Cable,
  CheckCircle2,
  Copy,
  Download,
  Globe,
  Monitor,
  Printer,
  RefreshCw,
  Terminal,
  Unplug,
  Usb,
} from 'lucide-react';
import {
  BusinessSettings,
  ConnectedHardwarePrinter,
  Invoice,
  PrinterConnectionMode,
  PrinterPaperWidth,
} from '../types/pos';
import {
  checkPythonBridgeHealth,
  generatePythonBridgeScript,
  getRenderRelayConfig,
  isWebSerialSupported,
  isWebUsbSupported,
  rotateRenderRelayKey,
} from '../utils/printerService';
import { ReceiptPreview } from './ReceiptPreview';

interface PrinterSettingsProps {
  settings: BusinessSettings;
  connectedPrinter: ConnectedHardwarePrinter | null;
  onUpdateSettings: (next: BusinessSettings) => void;
  onConnectWebUsb: () => Promise<void>;
  onConnectWebSerial: (baudRate: number) => Promise<void>;
  onDisconnectHardware: () => Promise<void>;
  onPrintTestPage: () => Promise<void>;
  onGetAuthHeaders: () => Promise<Record<string, string>>;
}

export const PrinterSettings: React.FC<PrinterSettingsProps> = ({
  settings,
  connectedPrinter,
  onUpdateSettings,
  onConnectWebUsb,
  onConnectWebSerial,
  onDisconnectHardware,
  onPrintTestPage,
  onGetAuthHeaders,
}) => {
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [relayKey, setRelayKey] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);

  const webOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://tu-app.onrender.com';

  useEffect(() => {
    if (settings.printerMode !== 'python_bridge' || !settings.useRenderRelay || relayKey) return;
    let active = true;
    void (async () => {
      try {
        const headers = await onGetAuthHeaders();
        const cfg = await getRenderRelayConfig(headers);
        if (active) setRelayKey(cfg.relayKey);
      } catch {
        // Ignore silent prefetch errors; user can verify explicitly
      }
    })();
    return () => {
      active = false;
    };
  }, [settings.printerMode, settings.useRenderRelay, relayKey, onGetAuthHeaders]);

  const webUsbAvailable = isWebUsbSupported();
  const webSerialAvailable = isWebSerialSupported();

  const sampleInvoice: Invoice = useMemo(
    () => ({
      id: 'sample-preview',
      folio: `${settings.folioPrefix}-${String(settings.nextFolioNumber).padStart(5, '0')}`,
      createdAt: new Date().toISOString(),
      customer: {
        id: 'cust-sample',
        name: 'Consumidor Final',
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
          quantity: 2,
          unitPrice: 28,
          discountPercent: 0,
          lineTotal: 56,
        },
        {
          productId: 'prod-10',
          sku: 'GOL-201',
          name: 'Gomitas Ácidas Surtidas',
          category: 'candy',
          unit: 'Bolsa 150g',
          quantity: 1,
          unitPrice: 25,
          discountPercent: 0,
          lineTotal: 25,
        },
      ],
      subtotal: 81,
      globalDiscountPercent: 0,
      discountAmount: 0,
      taxEnabled: false,
      taxRate: 0,
      taxAmount: 0,
      total: 81,
      paymentMethod: 'efectivo',
      amountPaid: 81,
      changeAmount: 0,
      notes: '',
      ownerName: 'Azira Arcia',
      status: 'emitida',
      printedVia: settings.printerMode,
    }),
    [settings]
  );

  const handleModeSelect = (mode: PrinterConnectionMode) => {
    onUpdateSettings({ ...settings, printerMode: mode });
    setStatusMessage(null);
  };

  const handleConnectUsb = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      await onConnectWebUsb();
      onUpdateSettings({ ...settings, printerMode: 'webusb' });
      setStatusMessage({
        type: 'success',
        text: 'Impresora USB conectada correctamente y lista para comandos ESC/POS.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo vincular la impresora USB.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectSerial = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      await onConnectWebSerial(settings.serialBaudRate);
      onUpdateSettings({ ...settings, printerMode: 'webserial' });
      setStatusMessage({
        type: 'success',
        text: 'Puerto Serial / Bluetooth conectado correctamente.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'No se pudo abrir el puerto Serial / Bluetooth.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestPythonBridge = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      if (settings.useRenderRelay) {
        const headers = await onGetAuthHeaders();
        const cfg = await getRenderRelayConfig(headers);
        setRelayKey(cfg.relayKey);
        if (cfg.online) {
          setStatusMessage({
            type: 'success',
            text: `Relay Render conectado con tu PC (${cfg.driver || 'USB listo'}).`,
          });
        } else {
          setStatusMessage({
            type: 'error',
            text: 'Tu navegador está listo en Render, pero aún no se conecta ninguna PC con el comando node server.js --render-url ...',
          });
        }
      } else {
        const info = await checkPythonBridgeHealth(settings.pythonBridgeUrl);
        setStatusMessage({
          type: 'success',
          text: `Servidor local conectado (${info.driver || 'activo'}) en ${settings.pythonBridgeUrl}.`,
        });
      }
    } catch {
      setStatusMessage({
        type: 'error',
        text: settings.useRenderRelay
          ? 'No se pudo consultar el estado del relay en Render.'
          : `No se detectó el servidor local en ${settings.pythonBridgeUrl}. Ejecuta node server.js en tu PC.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRotateRelayKey = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const headers = await onGetAuthHeaders();
      const res = await rotateRenderRelayKey(headers);
      setRelayKey(res.relayKey);
      setStatusMessage({
        type: 'success',
        text: 'Se generó una nueva clave de enlace. Actualiza el comando en tu PC.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo regenerar la clave.',
      });
    } finally {
      setBusy(false);
    }
  };

  const relayCommand = `node server.js --render-url ${webOrigin} --relay-key ${relayKey || '<CARGANDO_CLAVE>'}`;

  const handleCopyRelayCommand = async () => {
    try {
      await navigator.clipboard.writeText(relayCommand);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadNodeServer = () => {
    const a = document.createElement('a');
    a.href = '/api/printer-server.js';
    a.download = 'server.js';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadPythonScript = () => {
    const script = generatePythonBridgeScript();
    const blob = new Blob([script], { type: 'text/x-python;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'victor_duran_printer_bridge.py';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleTestPrint = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      await onPrintTestPage();
      setStatusMessage({
        type: 'success',
        text: 'Orden de impresión de prueba enviada.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al enviar la prueba de impresión.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-950 tracking-tight">
            Conexión de Impresora y Facturación
          </h1>
          <p className="text-sm font-medium text-slate-700 mt-1">
            Conecta impresoras térmicas (58mm / 80mm), servidor local USB (`server.js`) o impresoras de escritorio (Carta / A4).
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleTestPrint}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap self-start sm:self-auto"
        >
          <Printer className="w-4 h-4" />
          Imprimir Página de Prueba
        </button>
      </div>

      {statusMessage && (
        <div
          role="status"
          className={`flex items-center gap-2.5 px-4 py-3.5 rounded-xl border text-sm font-semibold ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-rose-50 border-rose-300 text-rose-950'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-start">
        {/* Left: Hardware & Business Config (7 cols) */}
        <div className="lg:col-span-7 space-y-7">
          {/* Connection Mode Card */}
          <section className="bg-white border border-slate-300 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-950">
                1. Modo de conexión con impresora
              </h2>
              {connectedPrinter && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-emerald-800">
                    Conectada: {connectedPrinter.label}
                  </span>
                  <button
                    type="button"
                    onClick={onDisconnectHardware}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-rose-800 bg-rose-50 border border-rose-300 hover:bg-rose-100 rounded-md"
                  >
                    <Unplug className="w-3.5 h-3.5" />
                    Desconectar
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => handleModeSelect('navegador')}
                className={`p-4 text-left rounded-xl border transition-all ${
                  settings.printerMode === 'navegador'
                    ? 'border-slate-950 bg-slate-950 text-white'
                    : 'border-slate-300 bg-white text-slate-950 hover:bg-slate-50 hover:border-slate-400'
                }`}
              >
                <Monitor className="w-5 h-5 mb-2" />
                <p className="text-sm font-bold">Sistema / USB / Wi-Fi</p>
                <p
                  className={`text-xs mt-1 leading-snug ${
                    settings.printerMode === 'navegador' ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  Usa cualquier impresora instalada en Windows, Mac o Android mediante el diálogo del sistema.
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleModeSelect('webusb')}
                className={`p-4 text-left rounded-xl border transition-all ${
                  settings.printerMode === 'webusb'
                    ? 'border-slate-950 bg-slate-950 text-white'
                    : 'border-slate-300 bg-white text-slate-950 hover:bg-slate-50 hover:border-slate-400'
                }`}
              >
                <Usb className="w-5 h-5 mb-2" />
                <p className="text-sm font-bold">Directa USB (WebUSB)</p>
                <p
                  className={`text-xs mt-1 leading-snug ${
                    settings.printerMode === 'webusb' ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  Impresión instantánea ESC/POS en térmicas USB (Epson, Star, Xprinter, Bixolon).
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleModeSelect('webserial')}
                className={`p-4 text-left rounded-xl border transition-all ${
                  settings.printerMode === 'webserial'
                    ? 'border-slate-950 bg-slate-950 text-white'
                    : 'border-slate-300 bg-white text-slate-950 hover:bg-slate-50 hover:border-slate-400'
                }`}
              >
                <Cable className="w-5 h-5 mb-2" />
                <p className="text-sm font-bold">Serial / Bluetooth COM</p>
                <p
                  className={`text-xs mt-1 leading-snug ${
                    settings.printerMode === 'webserial' ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  Impresoras térmicas portátiles Bluetooth SPP o puerto serial RS-232/COM.
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleModeSelect('python_bridge')}
                className={`p-4 text-left rounded-xl border transition-all ${
                  settings.printerMode === 'python_bridge'
                    ? 'border-slate-950 bg-slate-950 text-white'
                    : 'border-slate-300 bg-white text-slate-950 hover:bg-slate-50 hover:border-slate-400'
                }`}
              >
                <Terminal className="w-5 h-5 mb-2" />
                <p className="text-sm font-bold">Servidor Local USB (server.js / Python)</p>
                <p
                  className={`text-xs mt-1 leading-snug ${
                    settings.printerMode === 'python_bridge' ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  Ejecuta server.js con Node.js (o Python) para imprimir directo por USB ESC/POS o LAN sin diálogos.
                </p>
              </button>
            </div>

            {settings.printerMode === 'webusb' && (
              <div className="p-4 bg-slate-50 border border-slate-300 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-800 space-y-1">
                  <p className="font-bold text-slate-950">Vinculación directa por WebUSB</p>
                  <p>
                    {webUsbAvailable
                      ? 'Conecta tu impresora térmica por cable USB y haz clic en Vincular Impresora USB.'
                      : 'WebUSB requiere Google Chrome o Microsoft Edge en ventana directa.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConnectUsb}
                  className="px-4 py-2 text-xs font-bold text-white bg-slate-900 border border-slate-950 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                >
                  Vincular Impresora USB
                </button>
              </div>
            )}

            {settings.printerMode === 'webserial' && (
              <div className="p-4 bg-slate-50 border border-slate-300 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-800 space-y-1 flex-1">
                  <p className="font-bold text-slate-950">Puerto Serial / Bluetooth COM</p>
                  <p>
                    {webSerialAvailable
                      ? 'Selecciona la velocidad (baudios) de tu impresora y elige el puerto COM.'
                      : 'Web Serial requiere Chrome o Edge.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={settings.serialBaudRate}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        serialBaudRate: Number(e.target.value),
                      })
                    }
                    aria-label="Velocidad en baudios"
                    className="px-2.5 py-2 text-xs font-mono font-bold text-slate-950 bg-white border border-slate-300 rounded-lg"
                  >
                    <option value={9600}>9600 bps</option>
                    <option value={19200}>19200 bps</option>
                    <option value={38400}>38400 bps</option>
                    <option value={115200}>115200 bps</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleConnectSerial}
                    className="px-4 py-2 text-xs font-bold text-white bg-slate-900 border border-slate-950 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                  >
                    Conectar Puerto
                  </button>
                </div>
              </div>
            )}

            {settings.printerMode === 'python_bridge' && (
              <div className="p-4 bg-slate-50 border border-slate-300 rounded-lg space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-slate-800 space-y-1">
                    <p className="font-bold text-slate-950">
                      Servidor USB Térmico (server.js) · Compatible con Render
                    </p>
                    <p>
                      Ejecuta <code className="font-mono font-bold text-slate-950">node server.js</code> en la computadora conectada a tu impresora térmica USB.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleDownloadNodeServer}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-slate-900 border border-slate-950 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Descargar server.js
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadPythonScript}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Script Python (.py)
                    </button>
                  </div>
                </div>

                {/* Local Direct vs Render Relay Switch */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, useRenderRelay: false })}
                    className={`p-3 text-left rounded-lg border transition-colors ${
                      !settings.useRenderRelay
                        ? 'border-rose-700 bg-rose-50 text-slate-950'
                        : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold text-xs">
                      <Terminal className="w-4 h-4 text-rose-700" />
                      Directo en esta PC (127.0.0.1:5055)
                    </div>
                    <p className="text-[11px] text-slate-700 mt-1">
                      Usa Render en Chrome/Edge de la misma PC conectada por USB.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, useRenderRelay: true })}
                    className={`p-3 text-left rounded-lg border transition-colors ${
                      settings.useRenderRelay
                        ? 'border-rose-700 bg-rose-50 text-slate-950'
                        : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold text-xs">
                      <Globe className="w-4 h-4 text-rose-700" />
                      Relay vía Render (Cualquier dispositivo)
                    </div>
                    <p className="text-[11px] text-slate-700 mt-1">
                      Imprime desde celular, tablet o PC pasando por tu servidor en Render.
                    </p>
                  </button>
                </div>

                {!settings.useRenderRelay ? (
                  <>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="url"
                        value={settings.pythonBridgeUrl}
                        onChange={(e) =>
                          onUpdateSettings({ ...settings, pythonBridgeUrl: e.target.value })
                        }
                        placeholder="http://127.0.0.1:5055"
                        className="flex-1 px-3 py-2 text-xs font-mono font-semibold text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-rose-500"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleTestPythonBridge}
                        className="px-4 py-2 text-xs font-bold text-slate-950 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                      >
                        Verificar Conexión Local
                      </button>
                    </div>

                    <pre className="p-3.5 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto">
                      {`# En la computadora conectada a la impresora USB:\nnode server.js\n# Con nombre de impresora o ID USB específico:\nnode server.js --printer "EPSON TM-T20III"\nnode server.js --usb-vid 0x04b8 --usb-pid 0x0e15`}
                    </pre>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleTestPythonBridge}
                        className="px-4 py-2 text-xs font-bold text-slate-950 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                      >
                        Verificar Conexión Render
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyRelayCommand()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-950 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {copiedCmd ? 'Copiado' : 'Copiar comando'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRotateRelayKey()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Regenerar clave
                      </button>
                    </div>

                    <pre className="p-3.5 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto">
                      {`# Ejecuta este comando en la PC donde está conectada la impresora USB:\n${relayCommand}`}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Paper Width & Print Behavior */}
          <section className="bg-white border border-slate-300 rounded-xl p-6 space-y-5">
            <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-950">
              2. Formato de papel y comportamiento
            </h2>

            <div className="grid grid-cols-3 gap-3.5">
              {(
                [
                  { id: '58mm', title: 'Ticket 58 mm', desc: 'Térmica portátil / compacta' },
                  { id: '80mm', title: 'Ticket 80 mm', desc: 'Térmica estándar de mostrador' },
                  { id: 'carta', title: 'Carta / A4', desc: 'Factura formal hoja completa' },
                ] as Array<{ id: PrinterPaperWidth; title: string; desc: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, paperWidth: opt.id })}
                  className={`p-3.5 text-left rounded-lg border transition-colors ${
                    settings.paperWidth === opt.id
                      ? 'border-rose-700 bg-rose-50 text-slate-950'
                      : 'border-slate-300 bg-white text-slate-950 hover:bg-slate-50 hover:border-slate-400'
                  }`}
                >
                  <p className="text-sm font-bold text-slate-950">{opt.title}</p>
                  <p className="text-xs font-medium text-slate-700 mt-0.5">{opt.desc}</p>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1 text-xs">
              <label className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-300 rounded-lg cursor-pointer">
                <span className="font-semibold text-slate-950">
                  Imprimir automáticamente al facturar
                </span>
                <input
                  type="checkbox"
                  checked={settings.autoPrintOnSale}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, autoPrintOnSale: e.target.checked })
                  }
                  className="w-4 h-4 accent-rose-600 rounded"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-300 rounded-lg cursor-pointer">
                <span className="font-semibold text-slate-950">
                  Corte automático de papel (ESC/POS)
                </span>
                <input
                  type="checkbox"
                  checked={settings.autoCutEscPos}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, autoCutEscPos: e.target.checked })
                  }
                  className="w-4 h-4 accent-rose-600 rounded"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-300 rounded-lg cursor-pointer">
                <span className="font-semibold text-slate-950">
                  Abrir cajón de dinero al imprimir
                </span>
                <input
                  type="checkbox"
                  checked={settings.openCashDrawerOnPrint}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, openCashDrawerOnPrint: e.target.checked })
                  }
                  className="w-4 h-4 accent-rose-600 rounded"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-300 rounded-lg cursor-pointer">
                <span className="font-semibold text-slate-950">
                  Mostrar nombre comercial destacado
                </span>
                <input
                  type="checkbox"
                  checked={settings.showLogoOnTicket}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, showLogoOnTicket: e.target.checked })
                  }
                  className="w-4 h-4 accent-rose-600 rounded"
                />
              </label>
            </div>
          </section>

          {/* Business Details */}
          <section className="bg-white border border-slate-300 rounded-xl p-6 space-y-5">
            <h2 className="font-display text-lg sm:text-xl font-extrabold text-slate-950">
              3. Encabezado fiscal, moneda y folios
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <label className="block">
                <span className="font-bold text-slate-900">Nombre del negocio</span>
                <input
                  type="text"
                  value={settings.businessName}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, businessName: e.target.value })
                  }
                  className="mt-1.5 w-full px-3 py-2.5 text-sm font-medium text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>
              <label className="block">
                <span className="font-bold text-slate-900">Giro / Subtítulo</span>
                <input
                  type="text"
                  value={settings.tagline}
                  onChange={(e) => onUpdateSettings({ ...settings, tagline: e.target.value })}
                  className="mt-1.5 w-full px-3 py-2.5 text-sm font-medium text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>
              <label className="block">
                <span className="font-bold text-slate-900">NIT / RNC / RFC</span>
                <input
                  type="text"
                  value={settings.taxId}
                  onChange={(e) => onUpdateSettings({ ...settings, taxId: e.target.value })}
                  className="mt-1.5 w-full px-3 py-2.5 text-sm font-medium text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>
              <label className="block">
                <span className="font-bold text-slate-900">Dirección de sucursal</span>
                <input
                  type="text"
                  value={settings.address}
                  onChange={(e) => onUpdateSettings({ ...settings, address: e.target.value })}
                  className="mt-1.5 w-full px-3 py-2.5 text-sm font-medium text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <label className="block">
                <span className="font-bold text-slate-900">Moneda</span>
                <input
                  type="text"
                  value={settings.currencySymbol}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, currencySymbol: e.target.value || 'C$' })
                  }
                  className="mt-1.5 w-full px-3 py-2.5 font-mono text-sm font-bold text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>
              <label className="block">
                <span className="font-bold text-slate-900">Prefijo folio</span>
                <input
                  type="text"
                  value={settings.folioPrefix}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      folioPrefix: e.target.value.toUpperCase() || 'FAC',
                    })
                  }
                  className="mt-1.5 w-full px-3 py-2.5 font-mono text-sm font-bold text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>
              <label className="block">
                <span className="font-bold text-slate-900">Próximo folio</span>
                <input
                  type="number"
                  min={1}
                  value={settings.nextFolioNumber}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      nextFolioNumber: Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  className="mt-1.5 w-full px-3 py-2.5 font-mono text-sm font-bold text-slate-950 bg-slate-50 border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:bg-white focus:border-rose-500"
                />
              </label>
            </div>

            <label className="block text-xs">
              <span className="font-bold text-slate-900">Mensaje al pie del ticket</span>
              <input
                type="text"
                value={settings.footerMessage}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, footerMessage: e.target.value })
                }
                className="mt-1.5 w-full px-3 py-2.5 text-sm font-medium text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-rose-500"
              />
            </label>
          </section>
        </div>

        {/* Right: Live Ticket Preview (5 cols) */}
        <aside className="lg:col-span-5 bg-slate-100 border border-slate-300 rounded-xl p-6 lg:sticky lg:top-24">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-lg font-extrabold text-slate-950">
              Vista previa de impresión ({settings.paperWidth})
            </h2>
            <span className="text-xs font-semibold text-slate-700">Actualización en vivo</span>
          </div>
          <div className="overflow-x-auto py-2">
            <ReceiptPreview invoice={sampleInvoice} settings={settings} />
          </div>
        </aside>
      </div>
    </div>
  );
};
