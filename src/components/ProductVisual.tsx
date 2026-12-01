import React, { useEffect, useState } from 'react';
import { ProductCategory } from '../types/pos';

interface ProductVisualProps {
  name: string;
  category: ProductCategory;
  imageUrl?: string;
  className?: string;
}

const CATEGORY_PALETTE: Record<ProductCategory, { bg: string; stroke: string; fill: string }> = {
  popsicle: { bg: 'bg-rose-50', stroke: '#be123c', fill: '#fecdd3' },
  candy: { bg: 'bg-amber-50', stroke: '#b45309', fill: '#fde68a' },
  postres: { bg: 'bg-violet-50', stroke: '#6d28d9', fill: '#ddd6fe' },
};

export const ProductVisual: React.FC<ProductVisualProps> = ({
  name,
  category,
  imageUrl,
  className = 'w-full h-32',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const palette = CATEGORY_PALETTE[category] || CATEGORY_PALETTE.popsicle;

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  if (imageUrl && !imgFailed) {
    return (
      <div className={`relative overflow-hidden bg-slate-100 ${className}`}>
        <img
          src={imageUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`flex items-center justify-center ${palette.bg} ${className}`}
      aria-hidden="true"
    >
      {category === 'popsicle' ? (
        <svg viewBox="0 0 64 64" className="w-14 h-14">
          <rect
            x="20"
            y="8"
            width="24"
            height="34"
            rx="12"
            fill={palette.fill}
            stroke={palette.stroke}
            strokeWidth="2.2"
          />
          <path
            d="M27 16v18M37 16v18"
            stroke={palette.stroke}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.6"
          />
          <rect
            x="29"
            y="42"
            width="6"
            height="14"
            rx="3"
            fill="#fff"
            stroke={palette.stroke}
            strokeWidth="2.2"
          />
        </svg>
      ) : category === 'postres' ? (
        <svg viewBox="0 0 64 64" className="w-14 h-14">
          <path
            d="M18 32h28l-4 20H22L18 32z"
            fill="#fff"
            stroke={palette.stroke}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M16 32c0-7 7-12 16-12s16 5 16 12H16z"
            fill={palette.fill}
            stroke={palette.stroke}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <circle
            cx="32"
            cy="15"
            r="4"
            fill="#fda4af"
            stroke={palette.stroke}
            strokeWidth="2"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 64 64" className="w-14 h-14">
          <circle
            cx="32"
            cy="24"
            r="14"
            fill={palette.fill}
            stroke={palette.stroke}
            strokeWidth="2.2"
          />
          <path
            d="M24 24c0-4.4 3.6-8 8-8s8 3.6 8 8-3.6 8-8 8"
            fill="none"
            stroke={palette.stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M32 38v18"
            stroke={palette.stroke}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      )}
    </div>
  );
};
