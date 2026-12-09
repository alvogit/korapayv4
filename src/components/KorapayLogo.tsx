import React from 'react';
// @ts-ignore
import korapayLogoImg from '../assets/images/korapay_logo_1781780302491.jpg';

interface KorapayLogoProps {
  variant?: 'full' | 'icon' | 'login';
  className?: string;
}

export default function KorapayLogo({ variant = 'full', className = 'h-8' }: KorapayLogoProps) {
  if (variant === 'icon') {
    return (
      <div className="flex items-center justify-center p-1 rounded-xl bg-[#033B20] border border-emerald-950/40 shadow-sm transition-transform hover:scale-105 duration-200">
        <svg
          viewBox="0 0 100 100"
          className={`${className} shrink-0`}
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          id="korapay-logo-icon-svg"
        >
          <defs>
            <linearGradient id="korapay-arrow-grad-icon" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#10b981" />
              <stop offset="50%" stopColor="#34d399" />
              <stop offset="100%" stopColor="#059669" />
            </linearGradient>
          </defs>
          <path
            d="M 50,15 A 35,35 0 0,1 85,50 L 92,50 L 80,63 L 68,50 L 75,50 A 25,25 0 0,0 50,25"
            fill="url(#korapay-arrow-grad-icon)"
          />
          <path
            d="M 50,85 A 35,35 0 0,1 15,50 L 8,50 L 20,37 L 32,50 L 25,50 A 25,25 0 0,0 50,75"
            fill="url(#korapay-arrow-grad-icon)"
          />
          <circle cx="50" cy="50" r="12" fill="#047857" opacity="0.15" />
        </svg>
      </div>
    );
  }

  if (variant === 'login') {
    return (
      <div 
        id="korapay-branding-banner" 
        className="bg-[#033B20] p-1 rounded-2xl flex items-center justify-center border border-emerald-900/60 shadow-xl shadow-emerald-950/25 select-none transition-all duration-300 transform hover:scale-[1.01]"
      >
        <img
          src={korapayLogoImg}
          alt="KoraPay Logo"
          referrerPolicy="no-referrer"
          className="h-28 max-w-full rounded-xl object-contain object-center scale-[1.05]"
        />
      </div>
    );
  }

  // Standard horizontally fitting variant (for full sidebar when expanded)
  return (
    <div className="flex items-center justify-start select-none font-sans overflow-hidden" id="korapay-brand-text-full">
      <img
        src={korapayLogoImg}
        alt="KoraPay Brand"
        referrerPolicy="no-referrer"
        className="h-7 w-auto object-contain rounded-lg"
      />
    </div>
  );
}
