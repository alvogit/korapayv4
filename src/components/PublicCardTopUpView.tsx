import React, { useState, useEffect, useCallback } from 'react';
import {
  CreditCard, Smartphone, CheckCircle2, RefreshCw,
  Wifi, ArrowRight, AlertCircle, LogOut,
  Clock, Phone, Navigation, Globe
} from 'lucide-react';
import KorapayLogo from './KorapayLogo';

interface PublicCardTopUpViewProps {
  initialCardIdentifier?: string;
  initialAtmId?: string;
  initialMode?: 'order' | 'card';
}

interface PublicStation {
  machineId: string;
  name: string;
  location: string;
  town: string;
  zone: string;
  latitude: number | null;
  longitude: number | null;
  serviceRadiusKm: number;
  distanceKm: number | null;
  withinServiceArea: boolean | null;
  productType: string;
  pricePerLitre: number;
  stock: number;
  capacity: number;
  status: 'online' | 'offline';
  isDisabled: boolean;
}

interface AreaOption {
  town: string;
  zone: string;
  count: number;
}

interface CardData {
  cardUid: string;
  cardNumber: string;
  cardType: string;
  customerName: string;
  customerPhone?: string;
  balance: number;
  status: string;
  totalDispensedLitres: number;
  lastTappedAt?: string;
  createdAt?: string;
}

interface TransactionItem {
  transactionId: string;
  amount: number;
  mlDispensed: number;
  machineId: string;
  machineName?: string;
  machineLocation?: string;
  pricePerLitre?: number;
  status: string;
  createdAt: string;
  paymentMethod?: string;
}

interface TopUpItem {
  topUpId: string;
  amount: number;
  paymentMethod: string;
  performedBy: string;
  notes?: string;
  createdAt: string;
}

interface LoyaltyInfo {
  pointsBalance: number;
  totalSpent: number;
  totalLitres: number;
}

interface ActiveOrderState {
  transactionId: string;
  orderStatusToken: string;
  status: 'PENDING' | 'PAID' | 'DISPENSED' | 'COMPLETED' | 'FAILED';
  isPinRedeemed?: boolean;
  dispensedVia?: string;
  machineId: string;
  machineName: string;
  location: string;
  town?: string;
  zone?: string;
  amount: number;
  mlDispensed: number;
  dispensePin?: string;
  errorReason?: string;
}

interface ActiveCardTopUpState {
  topUpId: string;
  checkoutRequestId?: string;
  amount: number;
  phoneNumber: string;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  mpesaReceiptNumber?: string;
  errorReason?: string;
}

export default function PublicCardTopUpView({
  initialCardIdentifier = '',
  initialAtmId = '',
  initialMode = 'order'
}: PublicCardTopUpViewProps) {
  const [portalMode, setPortalMode] = useState<'order' | 'card'>(
    initialCardIdentifier ? 'card' : initialMode
  );

  // --------------------------------------------------------------------------
  // CARDLESS ORDERING STATES (Cascading Town -> Estate -> ATM Location dropdowns)
  // --------------------------------------------------------------------------
  const [stations, setStations] = useState<PublicStation[]>([]);
  const [areas, setAreas] = useState<AreaOption[]>([]);
  const [isLoadingStations, setIsLoadingStations] = useState(false);
  const [stationError, setStationError] = useState<string | null>(null);

  const [selectedTown, setSelectedTown] = useState('');
  const [selectedZone, setSelectedZone] = useState('');
  const [selectedStation, setSelectedStation] = useState<PublicStation | null>(null);
  const [appliedInitialAtm, setAppliedInitialAtm] = useState(false);
  const [orderUnit, setOrderUnit] = useState<'litres' | 'kes'>('litres');
  const [orderLitres, setOrderLitres] = useState('1');
  const [orderAmountKes, setOrderAmountKes] = useState('70');
  const [orderPhone, setOrderPhone] = useState('');
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<ActiveOrderState | null>(null);

  // --------------------------------------------------------------------------
  // KORACARD SELF-SERVICE PORTAL STATES
  // --------------------------------------------------------------------------
  const [loginCardNumber, setLoginCardNumber] = useState(initialCardIdentifier || '');
  const [loginPhone, setLoginPhone] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [activeCard, setActiveCard] = useState<CardData | null>(null);
  const [portalToken, setPortalToken] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [topUps, setTopUps] = useState<TopUpItem[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltyInfo | null>(null);
  const [isLoadingPortal, setIsLoadingPortal] = useState(false);

  const [activeTab, setActiveTab] = useState<'history' | 'topup' | 'topup-logs'>('history');

  const [topUpAmount, setTopUpAmount] = useState('200');
  const [topUpPhone, setTopUpPhone] = useState('');
  const [isSubmittingTopUp, setIsSubmittingTopUp] = useState(false);
  const [activeTopUp, setActiveTopUp] = useState<ActiveCardTopUpState | null>(null);
  const [topUpError, setTopUpError] = useState<string | null>(null);

  useEffect(() => {
    if (initialCardIdentifier) {
      setLoginCardNumber(initialCardIdentifier);
      setPortalMode('card');
    }
  }, [initialCardIdentifier]);

  useEffect(() => {
    if (initialAtmId) {
      setAppliedInitialAtm(false);
      setPortalMode('order');
    }
  }, [initialAtmId]);

  const fetchStations = useCallback(async (opts?: {
    town?: string;
    zone?: string;
    atm?: string;
    areasOnly?: boolean;
  }) => {
    setIsLoadingStations(true);
    setStationError(null);
    try {
      const params = new URLSearchParams();
      if (opts?.areasOnly) {
        params.set('areasOnly', '1');
      } else if (opts?.atm) {
        params.set('atm', opts.atm);
      } else {
        if (opts?.town) params.set('town', opts.town);
        if (opts?.zone) params.set('zone', opts.zone);
      }

      const res = await fetch(`/api/public/stations?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not load ATM stations');
      }

      const loadedStations: PublicStation[] = opts?.areasOnly ? [] : (data.stations || []);
      setStations(loadedStations);
      if (data.areas) {
        setAreas(data.areas);
      }

      if (opts?.atm && loadedStations.length > 0) {
        const matched = loadedStations[0];
        if (matched.town) setSelectedTown(matched.town);
        if (matched.zone) setSelectedZone(matched.zone);
        setSelectedStation(matched);
        return;
      }

      setSelectedStation((prev) => {
        if (loadedStations.length === 0) return null;
        if (prev) {
          const stillExists = loadedStations.find((s) => s.machineId === prev.machineId);
          if (stillExists) return stillExists;
        }
        if (loadedStations.length === 1) {
          return loadedStations[0];
        }
        return null;
      });
    } catch (err: any) {
      setStationError(err.message || 'Unable to load ATM locations.');
    } finally {
      setIsLoadingStations(false);
    }
  }, []);

  useEffect(() => {
    if (portalMode !== 'order') return;
    if (selectedTown && selectedZone) {
      fetchStations({ town: selectedTown, zone: selectedZone });
    } else if (initialAtmId && !appliedInitialAtm) {
      setAppliedInitialAtm(true);
      fetchStations({ atm: initialAtmId });
    } else {
      setStations([]);
      setSelectedStation(null);
      fetchStations({ areasOnly: true });
    }
  }, [portalMode, selectedTown, selectedZone, initialAtmId, appliedInitialAtm, fetchStations]);

  // Poll live order status through payment, attendant dispense, and completion
  useEffect(() => {
    if (!activeOrder) return;
    if (activeOrder.status !== 'PENDING' && activeOrder.status !== 'PAID' && activeOrder.status !== 'DISPENSED') {
      return;
    }

    let attempts = 0;
    const interval = setInterval(async () => {
      attempts += 1;
      if (attempts > 120) {
        clearInterval(interval);
        return;
      }
      try {
        const res = await fetch(
          `/api/public/order/${encodeURIComponent(activeOrder.transactionId)}?token=${encodeURIComponent(activeOrder.orderStatusToken)}`
        );
        if (!res.ok) return;
        const data = await res.json();
        setActiveOrder((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            status: data.status,
            isPinRedeemed: Boolean(data.isPinRedeemed),
            dispensedVia: data.dispensedVia || prev.dispensedVia,
            mlDispensed: data.mlDispensed || prev.mlDispensed,
            dispensePin: data.dispensePin || prev.dispensePin,
            errorReason: data.errorReason
          };
        });
        if (data.status === 'COMPLETED' || data.status === 'FAILED') {
          clearInterval(interval);
        }
      } catch {
        // Ignore transient network poll failures
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [activeOrder]);

  // Poll live Koracard M-Pesa STK top-up status; balance only updates after Safaricom confirms payment
  useEffect(() => {
    if (!activeTopUp || activeTopUp.status !== 'PENDING' || !portalToken || !activeCard) {
      return;
    }

    let attempts = 0;
    const interval = setInterval(async () => {
      attempts += 1;
      if (attempts > 65) {
        clearInterval(interval);
        setActiveTopUp((prev) =>
          prev && prev.status === 'PENDING'
            ? {
                ...prev,
                status: 'FAILED',
                errorReason: 'M-Pesa confirmation timed out. If money was deducted, tap Refresh above to check your balance.'
              }
            : prev
        );
        return;
      }

      try {
        const res = await fetch(`/api/rfid/customer/topup/${encodeURIComponent(activeTopUp.topUpId)}`, {
          headers: { Authorization: `Bearer ${portalToken}` }
        });
        if (!res.ok) return;
        const data = await res.json();

        if (data.status === 'COMPLETED') {
          clearInterval(interval);
          setActiveTopUp((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'COMPLETED',
                  mpesaReceiptNumber: data.mpesaReceiptNumber || ''
                }
              : prev
          );
          await loadCardPortal(activeCard.cardNumber || activeCard.cardUid, portalToken);
        } else if (data.status === 'FAILED') {
          clearInterval(interval);
          setActiveTopUp((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'FAILED',
                  errorReason: data.errorReason || 'M-Pesa payment was cancelled or failed.'
                }
              : prev
          );
        }
      } catch {
        // ignore transient poll error
      }
    }, 2000);

    return () => clearInterval(interval);
  }, [activeTopUp?.topUpId, activeTopUp?.status, portalToken, activeCard]);

  const distinctTowns = Array.from(new Set(areas.map((a) => a.town).filter(Boolean))).sort();
  const zonesForTown = areas
    .filter((a) => selectedTown && a.town.toLowerCase() === selectedTown.toLowerCase())
    .map((a) => a.zone)
    .filter((z, idx, arr) => z && arr.indexOf(z) === idx);

  const selectedPrice = selectedStation?.pricePerLitre || 70;
  const computedOrderKes = orderUnit === 'litres'
    ? Math.max(10, Math.round((Number(orderLitres) || 0) * selectedPrice))
    : Math.max(0, Math.round(Number(orderAmountKes) || 0));
  const computedOrderLitres = orderUnit === 'litres'
    ? Number(orderLitres) || 0
    : Number(((Number(orderAmountKes) || 0) / selectedPrice).toFixed(2));

  const handlePlaceCardlessOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStation) {
      setOrderError('Please select your Town, Estate, and ATM Location first.');
      return;
    }
    if (!orderPhone.trim()) {
      setOrderError('Enter your Safaricom M-Pesa phone number.');
      return;
    }

    setIsPlacingOrder(true);
    setOrderError(null);

    try {
      const payload: Record<string, any> = {
        machineId: selectedStation.machineId,
        phoneNumber: orderPhone.trim()
      };

      if (orderUnit === 'litres') {
        payload.litres = Number(orderLitres);
      } else {
        payload.amount = Number(orderAmountKes);
      }

      if (selectedTown) {
        payload.expectedTown = selectedTown;
      }
      if (selectedZone) {
        payload.expectedZone = selectedZone;
      }

      const res = await fetch('/api/public/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not start M-Pesa checkout');
      }

      setActiveOrder({
        transactionId: data.transactionId,
        orderStatusToken: data.orderStatusToken,
        status: 'PENDING',
        machineId: data.machineId,
        machineName: data.machineName,
        location: data.location,
        town: data.town,
        zone: data.zone,
        amount: data.amount,
        mlDispensed: Math.round((data.estimatedLitres || 0) * 1000)
      });
    } catch (err: any) {
      setOrderError(err.message || 'Order failed. Please try again.');
    } finally {
      setIsPlacingOrder(false);
    }
  };

  // --------------------------------------------------------------------------
  // KORACARD PORTAL HANDLERS
  // --------------------------------------------------------------------------
  const loadCardPortal = async (identifier: string, tokenOverride?: string) => {
    const tokenToUse = tokenOverride || portalToken;
    if (!identifier.trim() || !tokenToUse) return;
    setIsLoadingPortal(true);
    setLoginError(null);

    try {
      const res = await fetch(`/api/rfid/customer/portal/${encodeURIComponent(identifier.trim().toUpperCase())}`, {
        headers: {
          Authorization: `Bearer ${tokenToUse}`
        }
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Card not found');
      }

      setActiveCard(data.card);
      setTransactions(data.transactions || []);
      setTopUps(data.topUps || []);
      setLoyalty(data.loyalty || null);

      if (data.card.customerPhone && !topUpPhone) {
        setTopUpPhone(data.card.customerPhone);
      }
    } catch (err: any) {
      setLoginError(err.message || 'Unable to access card portal');
      setPortalToken(null);
      setActiveCard(null);
    } finally {
      setIsLoadingPortal(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginCardNumber.trim()) {
      setLoginError('Please enter your Koracard Number (e.g. KORA-8801) or Tag UID');
      return;
    }

    setIsLoggingIn(true);
    setLoginError(null);

    try {
      const res = await fetch('/api/rfid/customer/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cardNumber: loginCardNumber.trim().toUpperCase(),
          phone: loginPhone.trim()
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Login failed');
      }

      setPortalToken(data.portalToken);
      await loadCardPortal(data.card.cardNumber || data.card.cardUid, data.portalToken);
    } catch (err: any) {
      setLoginError(err.message || 'Error signing into card portal');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogoutCard = () => {
    setPortalToken(null);
    setActiveCard(null);
    setTransactions([]);
    setTopUps([]);
    setLoyalty(null);
    setActiveTopUp(null);
    setTopUpError(null);
  };

  const handleRefresh = () => {
    if (activeCard) {
      loadCardPortal(activeCard.cardNumber || activeCard.cardUid);
    }
  };

  const handleTopUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCard) return;

    const phone = (topUpPhone || activeCard.customerPhone || '').trim();
    if (!phone) {
      setTopUpError('Please enter your M-Pesa phone number');
      return;
    }

    const numAmount = Number(topUpAmount);
    if (!numAmount || numAmount < 10) {
      setTopUpError('Minimum top-up amount is KES 10');
      return;
    }

    setIsSubmittingTopUp(true);
    setTopUpError(null);
    setActiveTopUp(null);

    try {
      let formattedPhone = phone.replace('+', '').replace(/\s+/g, '').trim();
      if (formattedPhone.startsWith('0')) {
        formattedPhone = '254' + formattedPhone.substring(1);
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (portalToken) {
        headers.Authorization = `Bearer ${portalToken}`;
      }

      const res = await fetch('/api/rfid/self-topup', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          cardIdentifier: activeCard.cardNumber || activeCard.cardUid,
          phoneNumber: formattedPhone,
          amount: numAmount
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not initiate M-Pesa STK Push');
      }

      // Payment is PENDING — wait for Safaricom callback confirmation before crediting card
      setActiveTopUp({
        topUpId: data.topUpId,
        checkoutRequestId: data.checkoutRequestId,
        amount: numAmount,
        phoneNumber: formattedPhone,
        status: 'PENDING'
      });
    } catch (err: any) {
      setTopUpError(err.message || 'Error initiating M-Pesa STK Push');
    } finally {
      setIsSubmittingTopUp(false);
    }
  };

  // --------------------------------------------------------------------------
  // RENDER A: AUTHENTICATED KORACARD DASHBOARD
  // --------------------------------------------------------------------------
  if (portalMode === 'card' && activeCard) {
    const approxLitres = activeCard.balance > 0 ? (activeCard.balance / 70).toFixed(1) : '0.0';

    return (
      <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col justify-between font-sans cyber-grid selection:bg-indigo-500/20 selection:text-indigo-900 relative overflow-x-hidden">
        <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] bg-indigo-500/5 rounded-full blur-[140px] pointer-events-none" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[60%] h-[60%] bg-blue-500/5 rounded-full blur-[160px] pointer-events-none" />

        <header className="border-b border-indigo-100 bg-white/80 backdrop-blur-md sticky top-0 z-30">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
            <KorapayLogo variant="full" />

            <div className="flex items-center gap-3 shrink-0">
              <button
                onClick={handleRefresh}
                disabled={isLoadingPortal}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-xl transition-colors cursor-pointer"
                title="Refresh card details"
              >
                <RefreshCw className={`h-4 w-4 ${isLoadingPortal ? 'animate-spin text-indigo-600' : ''}`} />
              </button>
              <button
                onClick={handleLogoutCard}
                className="min-h-[40px] flex items-center gap-1.5 text-xs text-red-700 hover:text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 px-3.5 py-2 rounded-xl transition-colors cursor-pointer font-semibold whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Switch Card</span>
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1 relative z-10">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-black tracking-tight text-slate-900">Hello, {activeCard.customerName || 'Valued Customer'}</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Card {activeCard.cardNumber || activeCard.cardUid}
                {activeCard.customerPhone ? ` · +${activeCard.customerPhone}` : ''}
                {' · '}Accepted at every Korapay Milk ATM
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                handleLogoutCard();
                setPortalMode('order');
              }}
              className="min-h-[44px] px-4 py-2 bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 w-fit shadow-xs"
            >
              Order Without Card Instead
            </button>
          </div>

          <div className="rounded-3xl p-6 bg-gradient-to-br from-indigo-600 via-blue-600 to-indigo-800 text-white shadow-xl shadow-indigo-950/15 border border-indigo-500/30">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs text-indigo-100 font-semibold uppercase tracking-wider font-mono">Active Prepaid Card</p>
                <h2 className="text-2xl sm:text-3xl font-black font-mono tracking-wider text-white mt-1 tabular-nums">
                  {activeCard.cardNumber || activeCard.cardUid}
                </h2>
              </div>
              <Wifi className="h-5 w-5 rotate-90 text-indigo-200" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-5 mt-5 border-t border-white/20">
              <div>
                <p className="text-xs text-indigo-100">Stored Balance</p>
                <p className="text-2xl sm:text-3xl font-black font-mono text-emerald-300 tabular-nums mt-0.5">
                  KES {activeCard.balance.toLocaleString()}
                </p>
                <p className="text-xs text-indigo-100/80 mt-0.5 tabular-nums">Approx. {approxLitres}L milk ready</p>
              </div>
              <div>
                <p className="text-xs text-indigo-100">Total Dispensed</p>
                <p className="text-2xl font-black font-mono text-white tabular-nums mt-0.5">
                  {(activeCard.totalDispensedLitres || 0).toFixed(1)} L
                </p>
                <p className="text-xs text-indigo-100/80 mt-0.5">Lifetime volume</p>
              </div>
              <div>
                <p className="text-xs text-indigo-100">Loyalty Points</p>
                <p className="text-2xl font-black font-mono text-amber-300 tabular-nums mt-0.5">
                  {loyalty?.pointsBalance || 0} pts
                </p>
                <p className="text-xs text-indigo-100/80 mt-0.5 tabular-nums">Worth KES {loyalty?.pointsBalance || 0} discount</p>
              </div>
            </div>
          </div>

          <div className="flex bg-white/90 p-1.5 rounded-2xl gap-1 border border-indigo-100 shadow-sm">
            <button
              onClick={() => setActiveTab('history')}
              className={`flex-1 min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === 'history'
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Clock className="h-4 w-4" />
              <span>Milk History ({transactions.length})</span>
            </button>

            <button
              onClick={() => setActiveTab('topup')}
              className={`flex-1 min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === 'topup'
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Smartphone className="h-4 w-4" />
              <span>Top Up KES</span>
            </button>

            <button
              onClick={() => setActiveTab('topup-logs')}
              className={`flex-1 min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === 'topup-logs'
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <CreditCard className="h-4 w-4" />
              <span>Recharges ({topUps.length})</span>
            </button>
          </div>

          {activeTab === 'history' && (
            <div className="glass-card bg-white/85 border border-indigo-100 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl shadow-indigo-950/5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Previous Milk Purchases</h3>
                  <p className="text-xs text-slate-500">Every time this card was tapped at an ATM dispenser.</p>
                </div>
                <button
                  onClick={() => setActiveTab('topup')}
                  className="min-h-[40px] text-xs font-bold bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white px-4 py-2 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
                >
                  Top Up Now
                </button>
              </div>

              {transactions.length === 0 ? (
                <div className="text-center py-10 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200 space-y-2">
                  <h4 className="font-bold text-slate-900 text-sm">No Milk Purchases Recorded Yet</h4>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Top up your card balance and tap it at any Korapay milk ATM sensor to pour fresh milk.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <tr>
                        <th className="py-3 px-4">Date & Time</th>
                        <th className="py-3 px-3">Volume</th>
                        <th className="py-3 px-3">ATM Station</th>
                        <th className="py-3 px-3 text-right">Amount</th>
                        <th className="py-3 px-4 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums">
                      {transactions.map((tx) => {
                        const litresFormatted = (tx.mlDispensed / 1000).toFixed(2);
                        const dateStr = new Date(tx.createdAt).toLocaleDateString('en-KE', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit'
                        });
                        return (
                          <tr key={tx.transactionId} className="hover:bg-indigo-50/40">
                            <td className="py-3 px-4 font-mono text-slate-500">{dateStr}</td>
                            <td className="py-3 px-3 font-bold text-slate-900">{litresFormatted} L</td>
                            <td className="py-3 px-3 text-slate-700">{tx.machineName || tx.machineId}</td>
                            <td className="py-3 px-3 text-right font-mono font-bold text-red-600">- KES {tx.amount.toLocaleString()}</td>
                            <td className="py-3 px-4 text-right text-emerald-600 font-semibold">Dispensed</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'topup' && (
            <div className="glass-card bg-white/85 border border-indigo-100 rounded-3xl p-6 space-y-5 shadow-xl shadow-indigo-950/5">
              <div>
                <h3 className="text-base font-bold text-slate-900">Recharge Card Balance</h3>
                <p className="text-xs text-slate-500">
                  Send an M-Pesa STK prompt to your phone. Your balance updates automatically after you enter your M-Pesa PIN.
                </p>
              </div>

              {activeTopUp?.status === 'PENDING' && (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-amber-900 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-amber-800 text-sm">
                    <RefreshCw className="h-4 w-4 animate-spin shrink-0 text-amber-600" />
                    <span>Waiting for M-Pesa PIN Confirmation</span>
                  </div>
                  <p className="text-xs leading-relaxed text-amber-800">
                    Check your phone (<strong>+{activeTopUp.phoneNumber}</strong>) and enter your M-Pesa PIN to pay{' '}
                    <strong>KES {activeTopUp.amount.toLocaleString()}</strong>. Your card balance will update as soon as payment is confirmed.
                  </p>
                </div>
              )}

              {activeTopUp?.status === 'COMPLETED' && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-900 space-y-2.5">
                  <div className="flex items-center gap-2 font-bold text-emerald-800 text-sm">
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                    <span>Payment Confirmed — KES {activeTopUp.amount.toLocaleString()} Credited!</span>
                  </div>
                  <p className="text-xs leading-relaxed text-emerald-800">
                    Your Koracard balance is now updated to{' '}
                    <strong className="font-mono">KES {activeCard.balance.toLocaleString()}</strong>.
                    {activeTopUp.mpesaReceiptNumber ? ` Receipt: ${activeTopUp.mpesaReceiptNumber}` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTopUp(null)}
                    className="min-h-[38px] px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Make Another Top-Up
                  </button>
                </div>
              )}

              {activeTopUp?.status === 'FAILED' && (
                <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-red-900 space-y-2.5">
                  <div className="flex items-center gap-2 font-bold text-red-800 text-sm">
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                    <span>Payment Not Completed</span>
                  </div>
                  <p className="text-xs leading-relaxed text-red-700">
                    {activeTopUp.errorReason || 'M-Pesa request was cancelled or expired. Your card balance was not changed.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTopUp(null)}
                    className="min-h-[38px] px-4 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Try Again
                  </button>
                </div>
              )}

              {topUpError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-800 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-red-500 shrink-0" />
                  <span>{topUpError}</span>
                </div>
              )}

              {(!activeTopUp || activeTopUp.status !== 'PENDING') && activeTopUp?.status !== 'COMPLETED' && (
                <form onSubmit={handleTopUpSubmit} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-2">
                      Recharge Amount (KES)
                    </label>
                    <div className="grid grid-cols-4 gap-2 mb-2.5">
                      {['50', '100', '200', '500'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setTopUpAmount(preset)}
                          className={`min-h-[44px] rounded-xl font-bold font-mono text-xs transition-colors cursor-pointer ${
                            topUpAmount === preset
                              ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                              : 'bg-white hover:bg-indigo-50 text-slate-700 border border-slate-200'
                          }`}
                        >
                          KES {preset}
                        </button>
                      ))}
                    </div>
                    <input
                      type="number"
                      min="10"
                      max="10000"
                      value={topUpAmount}
                      onChange={(e) => setTopUpAmount(e.target.value)}
                      placeholder="Custom amount (min 10)"
                      className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-slate-900 font-mono font-bold text-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                      M-Pesa Phone Number
                    </label>
                    <input
                      type="tel"
                      required
                      placeholder="e.g. 0712 345 678"
                      value={topUpPhone}
                      onChange={(e) => setTopUpPhone(e.target.value)}
                      className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-slate-900 font-mono text-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmittingTopUp}
                    className="w-full min-h-[48px] py-3 px-4 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-md hover:shadow-lg"
                  >
                    {isSubmittingTopUp ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin" />
                        <span>Sending M-Pesa Prompt...</span>
                      </>
                    ) : (
                      <>
                        <span>Send M-Pesa Prompt (KES {topUpAmount || '0'})</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          )}

          {activeTab === 'topup-logs' && (
            <div className="glass-card bg-white/85 border border-indigo-100 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl shadow-indigo-950/5">
              <div>
                <h3 className="text-base font-bold text-slate-900">Card Top-Up History</h3>
                <p className="text-xs text-slate-500">Deposits credited into your card balance.</p>
              </div>
              {topUps.length === 0 ? (
                <div className="text-center py-8 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                  <p className="text-xs text-slate-500">No recharges recorded yet.</p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <tr>
                        <th className="py-3 px-4">Date & Time</th>
                        <th className="py-3 px-3">Method</th>
                        <th className="py-3 px-3">Handled By</th>
                        <th className="py-3 px-4 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums">
                      {topUps.map((log) => (
                        <tr key={log.topUpId} className="hover:bg-indigo-50/40">
                          <td className="py-3 px-4 font-mono text-slate-500">
                            {new Date(log.createdAt).toLocaleDateString('en-KE', {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </td>
                          <td className="py-3 px-3">{log.paymentMethod}</td>
                          <td className="py-3 px-3 text-slate-500">{log.performedBy}</td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-emerald-600">+ KES {log.amount.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </main>

        <footer className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-4 text-center text-xs text-slate-500 relative z-10">
          Korapay Smart ATM · Card {activeCard.cardNumber || activeCard.cardUid}
        </footer>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // RENDER B: PUBLIC CUSTOMER PORTAL (CARDLESS ORDERING + KORACARD LOGIN)
  // --------------------------------------------------------------------------
  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col font-sans cyber-grid selection:bg-indigo-500/20 selection:text-indigo-900 relative overflow-x-hidden">
      <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] bg-indigo-500/5 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[60%] h-[60%] bg-blue-500/5 rounded-full blur-[160px] pointer-events-none" />

      {/* Strict 3-zone top bar */}
      <header className="border-b border-indigo-100 bg-white/80 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a href="/" className="whitespace-nowrap shrink-0 flex items-center">
            <KorapayLogo variant="full" />
          </a>

          <nav className="hidden sm:flex items-center gap-6 text-xs font-bold text-slate-600">
            <button
              type="button"
              onClick={() => setPortalMode('order')}
              className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                portalMode === 'order' ? 'text-indigo-600 underline underline-offset-4' : 'hover:text-slate-900'
              }`}
            >
              Order Milk
            </button>
            <button
              type="button"
              onClick={() => setPortalMode('card')}
              className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                portalMode === 'card' ? 'text-indigo-600 underline underline-offset-4' : 'hover:text-slate-900'
              }`}
            >
              Koracard Portal
            </button>
          </nav>

          <div className="hidden sm:block w-8 shrink-0" />
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 flex-1 space-y-6 relative z-10">
        {/* Hero Title & Mode Switch */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 [text-wrap:balance]">
              {portalMode === 'order'
                ? 'Order Fresh Milk at Your Nearest ATM'
                : 'Manage Your Prepaid Koracard'}
            </h1>
            <p className="text-sm text-slate-500">
              {portalMode === 'order'
                ? 'Select your town, estate, and ATM location, pay via M-Pesa, and pour right away—no RFID card required.'
                : 'Sign in with your Koracard number to check your balance, top up via M-Pesa, and review purchase history.'}
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-white/90 border border-indigo-100 rounded-2xl shrink-0 w-full md:w-auto shadow-sm">
            <button
              type="button"
              onClick={() => setPortalMode('order')}
              className={`flex-1 md:flex-initial min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                portalMode === 'order'
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              Order Without Card
            </button>
            <button
              type="button"
              onClick={() => setPortalMode('card')}
              className={`flex-1 md:flex-initial min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                portalMode === 'card'
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              Have a Koracard?
            </button>
          </div>
        </div>

        {/* ================================================================ */}
        {/* MODE 1: CARDLESS LOCATION-LOCKED ORDERING                        */}
        {/* ================================================================ */}
        {portalMode === 'order' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN: Step 1 - Town, Estate & ATM Location Dropdowns */}
            <section className="lg:col-span-7 glass-card bg-white/85 border border-indigo-100 rounded-3xl p-5 sm:p-6 space-y-5 shadow-xl shadow-indigo-950/5">
              <div>
                <h2 className="text-base font-bold text-slate-900">01. Select Your Location & ATM</h2>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                    Town / City
                  </label>
                  <select
                    value={selectedTown}
                    onChange={(e) => {
                      setSelectedTown(e.target.value);
                      setSelectedZone('');
                      setSelectedStation(null);
                      setOrderError(null);
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 transition-all"
                  >
                    <option value="">Select Town / City</option>
                    {distinctTowns.map((town) => (
                      <option key={town} value={town}>{town}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                    Estate / Area
                  </label>
                  <select
                    value={selectedZone}
                    disabled={!selectedTown}
                    onChange={(e) => {
                      setSelectedZone(e.target.value);
                      setSelectedStation(null);
                      setOrderError(null);
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 transition-all disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                  >
                    <option value="">{selectedTown ? 'Select Estate / Area' : 'Select Town / City first'}</option>
                    {zonesForTown.map((zone) => (
                      <option key={zone} value={zone}>{zone}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                    ATM Location
                  </label>
                  <select
                    value={selectedStation?.machineId || ''}
                    disabled={!selectedTown || !selectedZone || isLoadingStations}
                    onChange={(e) => {
                      const chosen = stations.find((s) => s.machineId === e.target.value) || null;
                      setSelectedStation(chosen);
                      setOrderError(null);
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 transition-all disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                  >
                    <option value="">
                      {!selectedTown || !selectedZone
                        ? 'Select Town and Estate first'
                        : isLoadingStations
                        ? 'Loading ATMs...'
                        : stations.length === 0
                        ? 'No ATMs available in this estate'
                        : 'Select ATM Location'}
                    </option>
                    {stations.map((station) => {
                      const statusText = station.isDisabled
                        ? 'Maintenance'
                        : station.status === 'online'
                        ? `${station.stock.toFixed(1)}L`
                        : 'Offline';
                      return (
                        <option key={station.machineId} value={station.machineId}>
                          {station.name} — {station.location} (KES {station.pricePerLitre}/L · {statusText})
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              {stationError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-800 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-red-500 shrink-0" />
                  <span>{stationError}</span>
                </div>
              )}
            </section>

            {/* RIGHT COLUMN: Step 2 & 3 - Order Quantity + M-Pesa STK Checkout */}
            <section className="lg:col-span-5 glass-card bg-white/85 border border-indigo-100 rounded-3xl p-5 sm:p-6 space-y-5 shadow-xl shadow-indigo-950/5">
              {activeOrder ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-slate-900">03. Live Order Status</h2>
                    <button
                      type="button"
                      onClick={() => setActiveOrder(null)}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                    >
                      New Order
                    </button>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                    <p className="font-bold text-slate-900 text-sm">{activeOrder.machineName}</p>
                    <p className="text-slate-500">
                      {[activeOrder.zone, activeOrder.town].filter(Boolean).join(', ') || activeOrder.location}
                    </p>
                    <p className="text-indigo-700 font-mono font-bold tabular-nums">
                      KES {activeOrder.amount} · {(activeOrder.mlDispensed / 1000).toFixed(2)}L
                    </p>
                  </div>

                  {activeOrder.status === 'PENDING' && (
                    <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                      <div className="flex items-center gap-2 text-amber-800 font-bold text-sm">
                        <RefreshCw className="h-4 w-4 animate-spin shrink-0 text-amber-600" />
                        <span>Waiting for M-Pesa PIN</span>
                      </div>
                      <p className="text-xs text-amber-800/90 leading-relaxed">
                        Check your phone and approve the Safaricom M-Pesa prompt for KES {activeOrder.amount}. This screen updates automatically as soon as payment arrives.
                      </p>
                    </div>
                  )}

                  {(activeOrder.status === 'PAID' || activeOrder.status === 'DISPENSED' || activeOrder.status === 'COMPLETED') && (
                    <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-3">
                      <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                        <span>
                          {activeOrder.status === 'COMPLETED'
                            ? 'Sale Completed — Milk Dispensed'
                            : activeOrder.isPinRedeemed
                              ? 'Dispensing Your Milk Now'
                              : 'Payment Verified — Show to Attendant'}
                        </span>
                      </div>

                      {activeOrder.dispensePin && activeOrder.status !== 'COMPLETED' && (
                        <div className="p-3.5 bg-white rounded-xl border border-emerald-200 text-center space-y-1 shadow-xs">
                          <p className="text-[11px] font-semibold text-slate-500">Order Refill PIN</p>
                          <p className="text-2xl font-black font-mono tracking-[0.3em] text-indigo-700 tabular-nums">
                            {activeOrder.dispensePin}
                          </p>
                        </div>
                      )}

                      <p className="text-xs text-emerald-900 leading-relaxed">
                        {activeOrder.status === 'COMPLETED'
                          ? 'Thank you for buying fresh milk with Korapay. Loyalty points have been credited to your phone number.'
                          : activeOrder.isPinRedeemed
                            ? `The attendant has started pouring at ${activeOrder.machineName}. Keep your bottle in place until dispensing completes.`
                            : `Place your clean bottle at ${activeOrder.machineName} and share your phone number or PIN with the station attendant — they will press Dispense when you are ready.`}
                      </p>
                    </div>
                  )}

                  {activeOrder.status === 'FAILED' && (
                    <div className="p-4 rounded-2xl bg-red-50 border border-red-200 space-y-2">
                      <div className="flex items-center gap-2 text-red-800 font-bold text-sm">
                        <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                        <span>Payment Not Completed</span>
                      </div>
                      <p className="text-xs text-red-700">{activeOrder.errorReason || 'M-Pesa request was cancelled or expired.'}</p>
                      <button
                        type="button"
                        onClick={() => setActiveOrder(null)}
                        className="min-h-[40px] px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-xl cursor-pointer"
                      >
                        Try Again
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handlePlaceCardlessOrder} className="space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">02. Order & Pay via M-Pesa</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {selectedStation
                        ? `Ordering from ${selectedStation.name} (${selectedStation.zone || selectedStation.location})`
                        : 'Select an ATM station on the left to continue'}
                    </p>
                  </div>

                  {selectedStation && (
                    <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-100 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{selectedStation.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {[selectedStation.zone, selectedStation.town].filter(Boolean).join(', ') || selectedStation.location}
                        </p>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <p className="text-sm font-extrabold font-mono text-indigo-700">KES {selectedStation.pricePerLitre}/L</p>
                      </div>
                    </div>
                  )}

                  {/* Order by Litres or KES */}
                  <div className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setOrderUnit('litres')}
                      className={`flex-1 min-h-[40px] py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                        orderUnit === 'litres' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Order by Litres
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrderUnit('kes')}
                      className={`flex-1 min-h-[40px] py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                        orderUnit === 'kes' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Order by KES
                    </button>
                  </div>

                  {orderUnit === 'litres' ? (
                    <div className="space-y-2.5">
                      <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono">
                        Quantity (Litres)
                      </label>
                      <div className="grid grid-cols-4 gap-2">
                        {['0.5', '1', '2', '5'].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setOrderLitres(preset)}
                            className={`min-h-[44px] rounded-xl font-bold font-mono text-xs transition-colors cursor-pointer ${
                              orderLitres === preset
                                ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                                : 'bg-white hover:bg-indigo-50 text-slate-700 border border-slate-200'
                            }`}
                          >
                            {preset}L
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        step="0.1"
                        min="0.2"
                        max="20"
                        value={orderLitres}
                        onChange={(e) => setOrderLitres(e.target.value)}
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-slate-900 font-mono font-bold text-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono">
                        Amount (KES)
                      </label>
                      <div className="grid grid-cols-4 gap-2">
                        {['20', '50', '100', '200'].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setOrderAmountKes(preset)}
                            className={`min-h-[44px] rounded-xl font-bold font-mono text-xs transition-colors cursor-pointer ${
                              orderAmountKes === preset
                                ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                                : 'bg-white hover:bg-indigo-50 text-slate-700 border border-slate-200'
                            }`}
                          >
                            KES {preset}
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        min="10"
                        max="5000"
                        value={orderAmountKes}
                        onChange={(e) => setOrderAmountKes(e.target.value)}
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-slate-900 font-mono font-bold text-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                      Safaricom M-Pesa Phone Number
                    </label>
                    <div className="relative">
                      <Smartphone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-400" />
                      <input
                        type="tel"
                        required
                        placeholder="0712 345 678"
                        value={orderPhone}
                        onChange={(e) => setOrderPhone(e.target.value)}
                        className="w-full pl-10 pr-4 py-3 bg-white border border-slate-200 rounded-xl text-slate-900 placeholder-slate-400 font-mono text-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      />
                    </div>
                  </div>

                  {/* Summary */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs tabular-nums">
                    <span className="text-slate-600 font-medium">
                      Total for {computedOrderLitres.toFixed(2)}L ({selectedStation?.zone || 'Local rate'})
                    </span>
                    <span className="text-base font-extrabold font-mono text-indigo-700">
                      KES {computedOrderKes.toLocaleString()}
                    </span>
                  </div>

                  {orderError && (
                    <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-800 flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-red-500 shrink-0" />
                      <span>{orderError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={
                      isPlacingOrder ||
                      !selectedStation ||
                      selectedStation.isDisabled ||
                      selectedStation.status !== 'online' ||
                      selectedStation.stock <= 0
                    }
                    className="w-full min-h-[48px] py-3.5 px-4 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-extrabold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:from-slate-200 disabled:to-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed shadow-md hover:shadow-lg"
                  >
                    {isPlacingOrder ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin" />
                        <span>Sending M-Pesa Prompt...</span>
                      </>
                    ) : (
                      <>
                        <span>Pay KES {computedOrderKes.toLocaleString()} via M-Pesa</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>

                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Once paid, the station attendant at {selectedStation?.name || 'your chosen ATM'} will press Dispense when your bottle is ready.
                  </p>
                </form>
              )}
            </section>
          </div>
        )}

        {/* ================================================================ */}
        {/* MODE 2: KORACARD SELF-SERVICE LOGIN                              */}
        {/* ================================================================ */}
        {portalMode === 'card' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 glass-card bg-white/85 border border-indigo-100 rounded-3xl p-6 space-y-5 shadow-xl shadow-indigo-950/5">
              {initialCardIdentifier && (
                <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-900">
                  Card <strong className="font-mono text-emerald-800">{initialCardIdentifier}</strong> detected from QR code. Enter your registered phone to open your wallet.
                </div>
              )}

              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-indigo-600" />
                  <span>Log In with Koracard</span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Enter your Koracard Number to view your KES balance, top up via M-Pesa, and review past refills.
                </p>
              </div>

              {loginError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-800 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-red-500 shrink-0" />
                  <span>{loginError}</span>
                </div>
              )}

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                    Koracard Number or Tag UID
                  </label>
                  <div className="relative">
                    <CreditCard className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-400" />
                    <input
                      type="text"
                      required
                      placeholder="e.g. KORA-8801"
                      value={loginCardNumber}
                      onChange={(e) => setLoginCardNumber(e.target.value.toUpperCase())}
                      className="w-full pl-10 pr-4 py-3 bg-white border border-slate-200 rounded-xl text-slate-900 font-mono font-bold text-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 placeholder:text-slate-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                    Registered Phone Number <span className="text-slate-400 font-normal normal-case tracking-normal font-sans">(required for registered cards)</span>
                  </label>
                  <div className="relative">
                    <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-400" />
                    <input
                      type="tel"
                      placeholder="0712 345 678"
                      value={loginPhone}
                      onChange={(e) => setLoginPhone(e.target.value)}
                      className="w-full pl-10 pr-4 py-3 bg-white border border-slate-200 rounded-xl text-slate-900 font-mono text-sm focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 placeholder:text-slate-400"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoggingIn}
                  className="w-full min-h-[48px] py-3.5 px-4 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-extrabold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-md hover:shadow-lg"
                >
                  {isLoggingIn ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>Accessing Card...</span>
                    </>
                  ) : (
                    <>
                      <span>Log In to Card Portal</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>
            </div>

            <aside className="lg:col-span-5 glass-card bg-white/85 border border-indigo-100 rounded-3xl p-6 space-y-4 shadow-xl shadow-indigo-950/5">
              <div className="flex items-center gap-2 text-indigo-700 font-bold text-sm">
                <Globe className="h-4 w-4 text-indigo-600" />
                <span>No Physical Card Yet?</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                You do not need an RFID card to buy milk from any Korapay ATM. Switch to cardless ordering to pay directly with M-Pesa at your neighborhood ATM.
              </p>
              <button
                type="button"
                onClick={() => setPortalMode('order')}
                className="w-full min-h-[44px] px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200 text-emerald-800 text-xs font-bold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-2 shadow-xs"
              >
                <Navigation className="h-4 w-4 text-emerald-600" />
                <span>Order Milk Without a Card</span>
              </button>
            </aside>
          </div>
        )}
      </main>

      <footer className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 text-center text-xs text-slate-500 relative z-10">
        Korapay Smart ATM · Location-Locked Self-Service Portal
      </footer>
    </div>
  );
}
