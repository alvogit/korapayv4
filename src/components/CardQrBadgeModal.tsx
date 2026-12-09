import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { 
  X, Printer, Copy, Check, ExternalLink, 
  Wifi, Droplets, Smartphone, Download
} from 'lucide-react';
import { RFIDCard } from '../types';

interface CardQrBadgeModalProps {
  card: RFIDCard;
  onClose: () => void;
}

export default function CardQrBadgeModal({ card, onClose }: CardQrBadgeModalProps) {
  const [copied, setCopied] = useState(false);

  const cardCode = card.cardNumber || card.cardUid;
  
  // Customer Card Portal Web URL
  const activeUrl = typeof window !== 'undefined' 
    ? `${window.location.origin}/?card=${encodeURIComponent(cardCode)}`
    : `https://korapay.app/?card=${encodeURIComponent(cardCode)}`;

  const handleCopy = () => {
    navigator.clipboard.writeText(activeUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-indigo-100 my-8 animate-scale-in">
        {/* Header */}
        <div className="flex justify-between items-center pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-900 text-base">RFID Card QR Code & Pass</h3>
              <p className="text-xs text-slate-500">Scan with any phone camera to log in, view KES balance, top up & see milk history</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Printable Physical Card Layout Preview */}
        <div className="p-6 bg-slate-100 rounded-3xl border border-slate-200/90 flex flex-col md:flex-row gap-6 items-center justify-center print:p-0 print:bg-white print:border-none">
          {/* Card Front Preview */}
          <div className="w-72 h-44 rounded-2xl bg-gradient-to-tr from-indigo-700 via-indigo-600 to-blue-600 text-white p-4 flex flex-col justify-between shadow-xl relative overflow-hidden shrink-0 border border-indigo-400/30">
            <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full blur-xl pointer-events-none"></div>
            
            <div className="flex justify-between items-start relative z-10">
              <div className="flex items-center gap-1.5">
                <Droplets className="h-4 w-4 text-emerald-300" />
                <span className="font-extrabold text-xs tracking-tight">KORAPAY MILK ATM</span>
              </div>
              <Wifi className="h-4 w-4 rotate-90 text-white/80" />
            </div>

            <div className="relative z-10 my-1">
              <div className="w-8 h-6 bg-amber-300/80 rounded-md border border-amber-400/50 mb-1 flex items-center justify-center text-[7px] text-amber-900 font-bold font-mono">
                CHIP
              </div>
              <p className="text-sm font-mono font-black tracking-widest text-white">{cardCode}</p>
            </div>

            <div className="flex justify-between items-end text-[10px] relative z-10 border-t border-white/20 pt-1.5">
              <div>
                <span className="text-indigo-200 text-[8px] uppercase tracking-wider block">Card Holder</span>
                <span className="font-bold truncate max-w-[120px] block">{card.customerName || 'Customer'}</span>
              </div>
              <div className="text-right">
                <span className="text-indigo-200 text-[8px] uppercase tracking-wider block">RFID Tag UID</span>
                <span className="font-mono text-[9px] text-white/90">{card.cardUid}</span>
              </div>
            </div>
          </div>

          {/* Card Back / Sticker QR Code */}
          <div className="w-72 h-44 rounded-2xl bg-white text-slate-800 p-3.5 flex flex-col justify-between shadow-xl shrink-0 border border-slate-300 relative">
            <div className="flex items-center justify-between pb-1 border-b border-slate-100">
              <div className="flex items-center gap-1">
                <Smartphone className="h-3.5 w-3.5 text-indigo-600" />
                <span className="text-[10px] font-black uppercase text-slate-900">Customer Card Portal</span>
              </div>
              <span className="text-[8px] font-mono text-emerald-600 font-bold">M-PESA TOP-UP</span>
            </div>

            <div className="flex items-center gap-3 my-1">
              <div className="p-1.5 bg-white rounded-xl border border-slate-200 shadow-xs shrink-0">
                <QRCodeSVG
                  value={activeUrl}
                  size={92}
                  level="M"
                  includeMargin={false}
                />
              </div>

              <div className="text-[10px] text-slate-600 space-y-1">
                <p className="font-bold text-slate-900">Scan & Log In:</p>
                <ol className="list-decimal list-inside space-y-0.5 text-[9px] text-slate-600 leading-tight">
                  <li>Scan with camera</li>
                  <li>Log in with Card #</li>
                  <li>View KES & Top up</li>
                  <li>See milk purchase logs!</li>
                </ol>
              </div>
            </div>

            <div className="flex justify-between items-center pt-1 border-t border-slate-100 text-[8px] text-slate-400 font-mono">
              <span>Card: {cardCode}</span>
              <span>24/7 Self-Service</span>
            </div>
          </div>
        </div>

        {/* URL Box & Actions */}
        <div className="mt-5 space-y-3">
          <div className="flex items-center gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
            <span className="text-xs font-mono text-slate-500 truncate flex-1 select-all">{activeUrl}</span>
            <button
              onClick={handleCopy}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 flex items-center gap-1 transition-colors cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <a
              href={activeUrl}
              target="_blank"
              rel="noreferrer"
              className="p-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-700 transition-colors"
              title="Test in new tab"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <p className="text-[11px] text-slate-500">
              💡 Tip: Print this back sticker on adhesive paper and attach it to the customer's RFID card!
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl transition-all shadow-md shadow-indigo-600/10 flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print Card / Sticker</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
