import React from 'react';
import { ActiveTab, ShiftRecord } from '../types/pos';

interface TopBarProps {
  activeTab: ActiveTab;
  activeShift: ShiftRecord | null;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenShiftModal: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'facturacion', label: 'Facturación' },
  { id: 'inventario', label: 'Inventario' },
  { id: 'registro', label: 'Registro' },
  { id: 'configuracion', label: 'Configuración' },
  { id: 'semanal', label: 'Semanal' },
  { id: 'impresora', label: 'Impresora' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  activeShift,
  onSelectTab,
  onOpenShiftModal,
}) => {
  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      {/* Subtle colorful top accent ribbon */}
      <div
        aria-hidden="true"
        className="h-1 w-full bg-gradient-to-r from-rose-500 via-amber-500 to-sky-500"
      />
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 sm:h-[72px] flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single-element Brand Wordmark */}
        <a
          href="#facturacion"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('facturacion');
          }}
          className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-slate-950 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 rounded"
        >
          Victor Duran Work system
        </a>

        {/* Zone 2: 5 concise single-line navigation buttons with visible borders */}
        <nav
          aria-label="Navegación principal"
          className="hidden md:flex items-center gap-2.5 text-sm font-semibold"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`px-3.5 py-2 rounded-lg border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 ${
                  isActive
                    ? 'bg-rose-50 border-rose-600 text-slate-950 font-bold shadow-xs'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50 hover:border-slate-400 hover:text-slate-950'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenShiftModal}
            className={`px-4 sm:px-5 py-2.5 text-xs sm:text-sm font-bold text-white rounded-lg border active:scale-[0.99] transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
              activeShift
                ? 'bg-emerald-600 border-emerald-800 hover:bg-emerald-700 focus-visible:ring-emerald-600'
                : 'bg-rose-600 border-rose-800 hover:bg-rose-700 focus-visible:ring-rose-600'
            }`}
          >
            {activeShift ? 'Cerrar Turno' : 'Abrir Turno'}
          </button>
        </div>
      </div>

      {/* Compact mobile & tablet navigation row */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden flex items-center gap-1.5 border-t border-slate-200 bg-slate-50/70 px-2 py-2 overflow-x-auto"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`py-1.5 px-3 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-rose-50 border-rose-600 text-slate-950 font-bold'
                  : 'bg-white border-slate-300 text-slate-800 hover:border-slate-400'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
