import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  CheckCircle2,
  Droplets,
  RefreshCw,
  LogOut,
  Search,
  Lock,
  Mail,
  AlertCircle,
  AlertTriangle,
  Clock,
  MapPin,
  ArrowLeft,
  Play,
  CheckCheck,
  UserCheck,
  Banknote,
  Truck,
  BarChart3,
  Plus
} from 'lucide-react';
import KorapayLogo from './KorapayLogo';
import { Machine, MilkDeliveryLog, User } from '../types';

interface AttendantOrder {
  transactionId: string;
  machineId: string;
  machineName: string;
  machineLocation: string;
  town?: string;
  zone?: string;
  phoneNumber: string;
  amount: number;
  mlDispensed: number;
  litres: number;
  status: 'PENDING' | 'PAID' | 'DISPENSED' | 'COMPLETED' | 'FAILED';
  isPinRedeemed: boolean;
  dispensePin?: string;
  mpesaReceiptNumber?: string;
  paymentMethod?: string;
  dispensedVia?: string;
  dispensedBy?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

interface DailyMachineSummary {
  machineId: string;
  machineName: string;
  location: string;
  town: string;
  zone: string;
  stock: number;
  capacity: number;
  pricePerLitre: number;
  lowStockLimit: number;
  status: string;
  isDisabled: boolean;
  mpesaKes: number;
  cardKes: number;
  cashKes: number;
  otherKes: number;
  totalKes: number;
  totalLitres: number;
  completedCount: number;
  milkReceivedLitres: number;
}

interface AttendantPortalResponse {
  machines: Machine[];
  readyOrders: AttendantOrder[];
  dispensingOrders: AttendantOrder[];
  completedToday: AttendantOrder[];
  deliveriesToday: MilkDeliveryLog[];
  dailyByMachine: DailyMachineSummary[];
  mqttConnected: boolean;
  stats: {
    readyCount: number;
    dispensingCount: number;
    completedTodayCount: number;
    litresCompletedToday: number;
    salesKesToday: number;
    cashKesToday: number;
    cardKesToday: number;
    mpesaKesToday: number;
    milkReceivedToday: number;
  };
}

interface AttendantPortalViewProps {
  authToken: string | null;
  user: User | null;
  onLoginSuccess: (token: string, user: User) => void;
  onLogout: () => void;
  onBackToAdminDashboard?: () => void;
}

type AttendantTab = 'dispatch' | 'sales' | 'stock';

export default function AttendantPortalView({
  authToken,
  user,
  onLoginSuccess,
  onLogout,
  onBackToAdminDashboard
}: AttendantPortalViewProps) {
  // Login state when visiting /attendant unauthenticated
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Dispatch workspace state
  const [activeTab, setActiveTab] = useState<AttendantTab>('dispatch');
  const [data, setData] = useState<AttendantPortalResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [selectedMachineFilter, setSelectedMachineFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  // Walk-up cash sale state
  const [cashMachineId, setCashMachineId] = useState<string>('');
  const [cashMode, setCashMode] = useState<'litres' | 'amount'>('litres');
  const [cashLitresInput, setCashLitresInput] = useState<string>('1');
  const [cashAmountInput, setCashAmountInput] = useState<string>('75');
  const [cashPhoneInput, setCashPhoneInput] = useState<string>('');
  const [isSubmittingCash, setIsSubmittingCash] = useState(false);

  // Milk received / restock form state
  const [restockMachineId, setRestockMachineId] = useState<string>('');
  const [restockLitres, setRestockLitres] = useState<string>('');
  const [restockSupplier, setRestockSupplier] = useState<string>('');
  const [restockNotes, setRestockNotes] = useState<string>('');
  const [isSubmittingRestock, setIsSubmittingRestock] = useState(false);

  const loadOrders = useCallback(async (quiet = false) => {
    if (!authToken) return;
    if (!quiet) setIsLoading(true);
    setError(null);

    try {
      const qs = selectedMachineFilter !== 'ALL'
        ? `?machineId=${encodeURIComponent(selectedMachineFilter)}`
        : '';
      const resp = await fetch(`/api/attendant/orders${qs}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload.error || 'Failed to load attendant dispatch queue.');
      }
      setData(payload);
    } catch (err: any) {
      setError(err.message || 'Unable to load orders.');
    } finally {
      setIsLoading(false);
    }
  }, [authToken, selectedMachineFilter]);

  useEffect(() => {
    if (!authToken) return;
    loadOrders(false);

    const interval = setInterval(() => {
      loadOrders(true);
    }, 8000);

    let ws: WebSocket | null = null;
    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (
            msg.type === 'TRANSACTION_CREATED' ||
            msg.type === 'TRANSACTION_UPDATED' ||
            msg.type === 'MACHINES_LIST_UPDATED'
          ) {
            loadOrders(true);
          }
        } catch {
          // ignore malformed ws packet
        }
      };
    } catch {
      // fallback polling already active
    }

    return () => {
      clearInterval(interval);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
  }, [authToken, loadOrders]);

  // Keep form machine selectors initialized to first available assigned machine or active filter
  useEffect(() => {
    const machines = data?.machines || [];
    if (machines.length === 0) return;

    const preferredId =
      selectedMachineFilter !== 'ALL' && machines.some((m) => m.machineId === selectedMachineFilter)
        ? selectedMachineFilter
        : machines[0].machineId;

    if (!cashMachineId || !machines.some((m) => m.machineId === cashMachineId)) {
      setCashMachineId(preferredId);
    }
    if (!restockMachineId || !machines.some((m) => m.machineId === restockMachineId)) {
      setRestockMachineId(preferredId);
    }
  }, [data?.machines, selectedMachineFilter, cashMachineId, restockMachineId]);

  const handleAttendantLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    setLoginError(null);
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail.trim(), password: loginPassword })
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload.error || 'Invalid credentials.');
      }
      onLoginSuccess(payload.token, payload.user);
    } catch (err: any) {
      setLoginError(err.message || 'Sign in failed.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handlePressDispense = async (order: AttendantOrder) => {
    if (!authToken) return;
    setBusyOrderId(order.transactionId);
    setActionMessage(null);

    try {
      const resp = await fetch(`/api/attendant/orders/${encodeURIComponent(order.transactionId)}/dispense`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({})
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload.error || 'Failed to trigger dispense.');
      }
      setActionMessage({
        type: 'success',
        text: payload.mqttConnected
          ? `Dispense started for +${order.phoneNumber} (${order.litres.toFixed(2)}L). Tap Complete Sale once pouring finishes if needed.`
          : `Dispense unlocked for +${order.phoneNumber} (${order.litres.toFixed(2)}L). Tap Complete Sale once milk is handed over.`
      });
      await loadOrders(true);
    } catch (err: any) {
      setActionMessage({ type: 'error', text: err.message || 'Unable to dispense.' });
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleCompleteSale = async (order: AttendantOrder) => {
    if (!authToken) return;
    setBusyOrderId(order.transactionId);
    setActionMessage(null);

    try {
      const resp = await fetch(`/api/attendant/orders/${encodeURIComponent(order.transactionId)}/complete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({})
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload.error || 'Failed to complete sale.');
      }
      setActionMessage({
        type: 'success',
        text: payload.message || `Sale ${order.transactionId} completed.`
      });
      await loadOrders(true);
    } catch (err: any) {
      setActionMessage({ type: 'error', text: err.message || 'Unable to complete sale.' });
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleCashSaleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !cashMachineId) return;
    setIsSubmittingCash(true);
    setActionMessage(null);

    try {
      const bodyPayload: any = {
        machineId: cashMachineId,
        phoneNumber: cashPhoneInput.trim() || undefined
      };
      if (cashMode === 'litres') {
        bodyPayload.litres = Number(cashLitresInput);
      } else {
        bodyPayload.amount = Number(cashAmountInput);
      }

      const resp = await fetch('/api/attendant/cash-sale', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify(bodyPayload)
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload.error || 'Failed to record walk-up cash sale.');
      }
      setActionMessage({
        type: 'success',
        text: payload.message || 'Cash sale completed and dispensed.'
      });
      setCashPhoneInput('');
      await loadOrders(true);
    } catch (err: any) {
      setActionMessage({ type: 'error', text: err.message || 'Unable to process cash sale.' });
    } finally {
      setIsSubmittingCash(false);
    }
  };

  const handleRestockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !restockMachineId) return;
    setIsSubmittingRestock(true);
    setActionMessage(null);

    try {
      const resp = await fetch(`/api/attendant/machines/${encodeURIComponent(restockMachineId)}/restock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          litresAdded: Number(restockLitres),
          supplier: restockSupplier.trim(),
          notes: restockNotes.trim()
        })
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload.error || 'Failed to update milk received.');
      }
      setActionMessage({
        type: 'success',
        text: payload.message || 'Milk delivery recorded and tank balance updated.'
      });
      setRestockLitres('');
      setRestockNotes('');
      await loadOrders(true);
    } catch (err: any) {
      setActionMessage({ type: 'error', text: err.message || 'Unable to update milk stock.' });
    } finally {
      setIsSubmittingRestock(false);
    }
  };

  const filterBySearch = useCallback(
    (orders: AttendantOrder[]) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return orders;
      return orders.filter((o) =>
        o.phoneNumber.toLowerCase().includes(q) ||
        (o.dispensePin || '').toLowerCase().includes(q) ||
        (o.mpesaReceiptNumber || '').toLowerCase().includes(q) ||
        (o.paymentMethod || '').toLowerCase().includes(q) ||
        o.transactionId.toLowerCase().includes(q) ||
        o.machineName.toLowerCase().includes(q)
      );
    },
    [searchQuery]
  );

  const readyOrders = useMemo(() => filterBySearch(data?.readyOrders || []), [data, filterBySearch]);
  const dispensingOrders = useMemo(() => filterBySearch(data?.dispensingOrders || []), [data, filterBySearch]);
  const completedToday = useMemo(() => filterBySearch(data?.completedToday || []), [data, filterBySearch]);

  const formatTime = (iso?: string) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleTimeString('en-KE', {
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const formatCustomerLabel = (phoneNumber: string) => {
    if (!phoneNumber || phoneNumber === 'WALKIN_CASH') return 'Walk-in Cash';
    return phoneNumber.startsWith('+') ? phoneNumber : `+${phoneNumber}`;
  };

  const formatPaymentMethod = (method?: string) => {
    if (method === 'CASH_ATTENDANT') return 'Cash';
    if (method === 'RFID_CASH') return 'RFID Card';
    if (method === 'LOYALTY_POINTS') return 'Points';
    return 'M-Pesa';
  };

  // --------------------------------------------------------------------------
  // UNAUTHENTICATED ATTENDANT SIGN-IN VIEW
  // --------------------------------------------------------------------------
  if (!authToken || !user) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col justify-center py-12 sm:px-6 lg:px-8 relative overflow-hidden font-sans cyber-grid">
        <div className="sm:mx-auto sm:w-full sm:max-w-md relative z-10 px-4">
          <div className="flex justify-center mb-5 drop-shadow-[0_4px_12px_rgba(99,102,241,0.12)]">
            <KorapayLogo variant="login" className="h-[4rem] w-auto" />
          </div>
          <h1 className="text-center text-2xl sm:text-3xl font-black tracking-tight text-slate-900">
            Attendant Dispatch Portal
          </h1>
          <p className="mt-2 text-center text-xs text-indigo-600/80 font-bold tracking-widest uppercase font-mono">
            Dispense · Daily Sales · Milk Receiving
          </p>
        </div>

        <div className="mt-7 sm:mx-auto sm:w-full sm:max-w-md relative z-10 px-4">
          <div className="glass-card py-8 px-6 sm:px-8 shadow-xl shadow-indigo-950/5 rounded-3xl border border-indigo-100 bg-white/85">
            {loginError && (
              <div className="mb-5 rounded-2xl bg-red-50 p-3.5 border border-red-200 text-red-800 text-xs flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                <span>{loginError}</span>
              </div>
            )}

            <form className="space-y-5" onSubmit={handleAttendantLogin}>
              <div>
                <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                  Attendant Email
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-400" />
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="attendant@company.com"
                    className="w-full pl-10 pr-3 py-3 bg-white text-slate-900 placeholder-slate-400 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 text-sm font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-400" />
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-3 py-3 bg-white text-slate-900 placeholder-slate-400 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 text-sm font-medium"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoggingIn}
                className="w-full min-h-[48px] py-3 px-4 rounded-xl text-sm font-black tracking-wide uppercase text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 disabled:opacity-50 transition-all shadow-md hover:shadow-lg cursor-pointer"
              >
                {isLoggingIn ? 'Signing In...' : 'Open Attendant Portal'}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // AUTHENTICATED ATTENDANT WORKSPACE
  // --------------------------------------------------------------------------
  const machines = data?.machines || [];
  const dailyByMachine = data?.dailyByMachine || [];
  const deliveriesToday = data?.deliveriesToday || [];

  const cashMachine = machines.find((m) => m.machineId === cashMachineId) || machines[0];
  const cashPricePerLitre = Number(cashMachine?.pricePerLitre || 75);
  const previewCashLitres =
    cashMode === 'litres'
      ? Number(cashLitresInput || 0)
      : Number(cashAmountInput || 0) / cashPricePerLitre;
  const previewCashAmount =
    cashMode === 'litres'
      ? Math.round(Number(cashLitresInput || 0) * cashPricePerLitre)
      : Math.round(Number(cashAmountInput || 0));

  const restockMachine = machines.find((m) => m.machineId === restockMachineId) || machines[0];
  const restockHeadroom = restockMachine
    ? Math.max(0, Number((restockMachine.capacity - restockMachine.stock).toFixed(1)))
    : 0;
  const lowStockStations = machines.filter((m) => Number(m.stock || 0) <= Number(m.lowStockLimit ?? 15));

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col cyber-grid font-sans">
      {/* Top Header */}
      <header className="border-b border-indigo-100 bg-white/95 backdrop-blur-md sticky top-0 z-20 shadow-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <KorapayLogo variant="full" className="h-5" />
            <div className="hidden sm:flex items-center gap-1.5 pl-3 border-l border-slate-200 text-xs font-bold text-slate-600">
              <UserCheck className="h-4 w-4 text-indigo-600" />
              <span>Attendant Portal</span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {onBackToAdminDashboard && (user.role === 'admin' || user.role === 'operator') && (
              <button
                type="button"
                onClick={onBackToAdminDashboard}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Admin Dashboard</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => loadOrders(false)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-xs font-bold text-indigo-700 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-xs font-bold text-red-600 flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-5">
        {/* Welcome + Station Selector + Search */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Welcome, <span className="text-indigo-600">{user.name}</span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {machines.length === 1
                ? `Assigned Station: ${machines[0].name} (${machines[0].zone || machines[0].location})`
                : 'Serve paid orders, log walk-up cash sales, reconcile daily ATM totals, and record milk deliveries.'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            {machines.length > 1 && (
              <select
                value={selectedMachineFilter}
                onChange={(e) => setSelectedMachineFilter(e.target.value)}
                className="min-h-[44px] px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
              >
                <option value="ALL">All Assigned ATMs ({machines.length})</option>
                {machines.map((m) => (
                  <option key={m.machineId} value={m.machineId}>
                    {m.name} ({m.zone || m.town || m.machineId})
                  </option>
                ))}
              </select>
            )}

            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search phone, PIN, or receipt..."
                className="w-full sm:w-64 min-h-[44px] pl-10 pr-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
              />
            </div>
          </div>
        </div>

        {/* Low Stock Alert Strip if any assigned ATM is near empty */}
        {lowStockStations.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span>
                <strong>Low Milk Warning:</strong>{' '}
                {lowStockStations.map((m) => `${m.name} (${Number(m.stock || 0).toFixed(1)}L left)`).join(', ')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setRestockMachineId(lowStockStations[0].machineId);
                setActiveTab('stock');
              }}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
            >
              Record Milk Delivery
            </button>
          </div>
        )}

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 tabular-nums">
          <div className="glass-card bg-white/90 border border-indigo-100 rounded-2xl p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Waiting Queue</p>
              <p className="text-2xl font-black font-mono text-indigo-700 mt-1">{data?.stats.readyCount ?? 0}</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
              <Clock className="h-5 w-5" />
            </div>
          </div>

          <div className="glass-card bg-white/90 border border-amber-100 rounded-2xl p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Pouring Now</p>
              <p className="text-2xl font-black font-mono text-amber-600 mt-1">{data?.stats.dispensingCount ?? 0}</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600">
              <Droplets className="h-5 w-5" />
            </div>
          </div>

          <div className="glass-card bg-white/90 border border-emerald-100 rounded-2xl p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Daily Sales</p>
              <p className="text-lg sm:text-xl font-black font-mono text-emerald-700 mt-1">
                KES {(data?.stats.salesKesToday ?? 0).toLocaleString()}
              </p>
              <p className="text-[11px] font-semibold text-slate-500">
                {(data?.stats.litresCompletedToday ?? 0).toFixed(2)}L dispensed · {data?.stats.completedTodayCount ?? 0} sales
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
              <BarChart3 className="h-5 w-5" />
            </div>
          </div>

          <div className="glass-card bg-white/90 border border-blue-100 rounded-2xl p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">M-Pesa · Card</p>
              <p className="text-sm sm:text-base font-black font-mono text-blue-700 mt-1">
                KES {(data?.stats.mpesaKesToday ?? 0).toLocaleString()}
              </p>
              <p className="text-[11px] font-semibold text-slate-500">
                Card: KES {(data?.stats.cardKesToday ?? 0).toLocaleString()} · Cash: KES {(data?.stats.cashKesToday ?? 0).toLocaleString()}
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600">
              <Truck className="h-5 w-5" />
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 bg-white/80 p-1.5 rounded-2xl border border-indigo-100 shadow-xs">
          <button
            type="button"
            onClick={() => setActiveTab('dispatch')}
            className={`flex-1 min-w-[150px] min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeTab === 'dispatch'
                ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Play className="h-4 w-4" />
            <span>Dispatch Queue & Cash Sale</span>
            {(data?.stats.readyCount ?? 0) > 0 && (
              <span className={`px-1.5 py-0.5 rounded text-[11px] font-mono ${activeTab === 'dispatch' ? 'bg-white/20 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                {data?.stats.readyCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('sales')}
            className={`flex-1 min-w-[150px] min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeTab === 'sales'
                ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BarChart3 className="h-4 w-4" />
            <span>Daily ATM Sales</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('stock')}
            className={`flex-1 min-w-[150px] min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeTab === 'stock'
                ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Truck className="h-4 w-4" />
            <span>Milk Received & Tank Stock</span>
          </button>
        </div>

        {/* Action feedback banner */}
        {actionMessage && (
          <div
            className={`p-4 rounded-2xl border text-xs font-semibold flex items-center gap-2.5 ${
              actionMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {actionMessage.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-500 shrink-0" />
            )}
            <span>{actionMessage.text}</span>
          </div>
        )}

        {error && (
          <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-red-500 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 1: DISPATCH QUEUE & WALK-UP CASH SALE                        */}
        {/* ================================================================ */}
        {activeTab === 'dispatch' && (
          <div className="space-y-6">
            {/* Section 1: Paid Orders Waiting for Attendant to Press Dispense */}
            <section className="glass-card bg-white/90 border border-indigo-100 rounded-3xl p-5 sm:p-6 shadow-md space-y-4">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">1. Paid Customers Ready to Serve</h2>
                <p className="text-xs text-slate-500">
                  Press Dispense once the customer places their clean container under the ATM nozzle.
                </p>
              </div>

              {readyOrders.length === 0 ? (
                <div className="py-10 px-4 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                  <p className="text-sm font-bold text-slate-700">No Paid Orders Waiting</p>
                  <p className="text-xs text-slate-500 mt-1">
                    New M-Pesa customer orders will appear here automatically as soon as payment arrives.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {readyOrders.map((order) => {
                    const isBusy = busyOrderId === order.transactionId;
                    return (
                      <div
                        key={order.transactionId}
                        className="rounded-2xl border border-indigo-200 bg-white p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="text-xs font-bold text-indigo-600 font-mono">
                                {formatCustomerLabel(order.phoneNumber)}
                              </p>
                              <p className="text-lg font-black text-slate-900 tabular-nums mt-0.5">
                                {order.litres.toFixed(2)} Litres
                                <span className="text-xs font-bold text-slate-500 ml-2">
                                  (KES {order.amount.toLocaleString()})
                                </span>
                              </p>
                            </div>
                            <div className="text-right">
                              <span className="text-xs font-bold text-emerald-700">Paid {formatTime(order.createdAt)}</span>
                              {order.dispensePin && (
                                <p className="text-[11px] font-mono font-bold text-slate-500 mt-0.5">
                                  PIN: {order.dispensePin}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs text-slate-600">
                            <MapPin className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                            <span className="truncate">{order.machineName}</span>
                          </div>

                          {order.mpesaReceiptNumber && (
                            <p className="text-[11px] font-mono text-slate-500">
                              Receipt: <strong className="text-slate-700">{order.mpesaReceiptNumber}</strong>
                            </p>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handlePressDispense(order)}
                          className="w-full min-h-[48px] py-3 px-4 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-extrabold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-md"
                        >
                          {isBusy ? (
                            <>
                              <RefreshCw className="h-4 w-4 animate-spin" />
                              <span>Sending Dispense...</span>
                            </>
                          ) : (
                            <>
                              <Play className="h-4 w-4" />
                              <span>Press to Dispense {order.litres.toFixed(2)}L</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Section 2: Active Dispensing Orders -> Complete Sale */}
            {dispensingOrders.length > 0 && (
              <section className="glass-card bg-white/90 border border-amber-200 rounded-3xl p-5 sm:p-6 shadow-md space-y-4">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">2. Pouring Now — Complete Sale</h2>
                  <p className="text-xs text-slate-500">
                    Dispense command has been sent to the ATM. Orders auto-complete when pouring finishes, or tap Complete Sale once filled.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {dispensingOrders.map((order) => {
                    const isBusy = busyOrderId === order.transactionId;
                    return (
                      <div
                        key={order.transactionId}
                        className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 sm:p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold font-mono text-amber-800">
                              {formatCustomerLabel(order.phoneNumber)}
                            </span>
                            <span className="text-xs font-bold text-amber-700">Dispense Active</span>
                          </div>
                          <p className="text-lg font-black text-slate-900 tabular-nums">
                            {order.litres.toFixed(2)} Litres · KES {order.amount.toLocaleString()}
                          </p>
                          <p className="text-xs text-slate-600">{order.machineName}</p>
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleCompleteSale(order)}
                          className="w-full min-h-[48px] py-3 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
                        >
                          {isBusy ? (
                            <>
                              <RefreshCw className="h-4 w-4 animate-spin" />
                              <span>Completing Sale...</span>
                            </>
                          ) : (
                            <>
                              <CheckCheck className="h-4 w-4" />
                              <span>Complete Sale</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Section 3: Walk-Up Cash Sale & Dispense */}
            <section className="glass-card bg-white/90 border border-indigo-100 rounded-3xl p-5 sm:p-6 shadow-md space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <Banknote className="h-5 w-5 text-emerald-600" />
                    <span>Walk-Up Cash Sale & Dispense</span>
                  </h2>
                  <p className="text-xs text-slate-500">
                    For customers paying cash at the counter: collects cash total separately from M-Pesa, dispenses milk, and updates tank stock.
                  </p>
                </div>
                {cashMachine && (
                  <span className="text-xs font-mono font-bold text-indigo-700">
                    KES {cashMachine.pricePerLitre}/L · {Number(cashMachine.stock || 0).toFixed(1)}L left
                  </span>
                )}
              </div>

              {machines.length === 0 ? (
                <p className="text-xs text-slate-500">No stations assigned to your account.</p>
              ) : (
                <form onSubmit={handleCashSaleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                  <div className="md:col-span-4 space-y-1.5">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      Station ATM
                    </label>
                    <select
                      value={cashMachineId}
                      onChange={(e) => setCashMachineId(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                    >
                      {machines.map((m) => (
                        <option key={m.machineId} value={m.machineId}>
                          {m.name} (KES {m.pricePerLitre}/L)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        {cashMode === 'litres' ? 'Volume (Litres)' : 'Cash Amount (KES)'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setCashMode(cashMode === 'litres' ? 'amount' : 'litres')}
                        className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                      >
                        Switch to {cashMode === 'litres' ? 'KES' : 'Litres'}
                      </button>
                    </div>
                    {cashMode === 'litres' ? (
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        max="200"
                        required
                        value={cashLitresInput}
                        onChange={(e) => setCashLitresInput(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      />
                    ) : (
                      <input
                        type="number"
                        step="1"
                        min="10"
                        max="20000"
                        required
                        value={cashAmountInput}
                        onChange={(e) => setCashAmountInput(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      />
                    )}
                  </div>

                  <div className="md:col-span-3 space-y-1.5">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      Customer Phone (Optional Loyalty)
                    </label>
                    <input
                      type="tel"
                      value={cashPhoneInput}
                      onChange={(e) => setCashPhoneInput(e.target.value)}
                      placeholder="0712... (or leave blank)"
                      className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <button
                      type="submit"
                      disabled={isSubmittingCash || !previewCashLitres || previewCashLitres <= 0}
                      className="w-full min-h-[44px] px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>{isSubmittingCash ? 'Recording...' : 'Record & Pour'}</span>
                    </button>
                  </div>

                  {/* Quick presets + Live calculation line */}
                  <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap gap-2">
                      {cashMode === 'litres'
                        ? [0.5, 1, 2, 5].map((l) => (
                            <button
                              key={l}
                              type="button"
                              onClick={() => setCashLitresInput(String(l))}
                              className={`min-h-[36px] px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                                Number(cashLitresInput) === l
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {l}L
                            </button>
                          ))
                        : [50, 100, 150, 300].map((amt) => (
                            <button
                              key={amt}
                              type="button"
                              onClick={() => setCashAmountInput(String(amt))}
                              className={`min-h-[36px] px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                                Number(cashAmountInput) === amt
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              KES {amt}
                            </button>
                          ))}
                    </div>

                    <p className="text-xs font-mono font-bold text-slate-700 tabular-nums">
                      Will dispense{' '}
                      <span className="text-indigo-700">{Math.max(0, previewCashLitres).toFixed(2)}L</span> for{' '}
                      <span className="text-emerald-700">KES {Math.max(0, previewCashAmount).toLocaleString()}</span>
                    </p>
                  </div>
                </form>
              )}
            </section>
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 2: DAILY ATM SALES & RECONCILIATION                          */}
        {/* ================================================================ */}
        {activeTab === 'sales' && (
          <div className="space-y-6">
            {/* Shift Payment Method & Dispensed Volume Summary */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5 tabular-nums">
              <div className="glass-card bg-white/90 border border-indigo-100 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">M-Pesa Sales</p>
                <p className="text-xl font-black font-mono text-indigo-700 mt-1">
                  KES {(data?.stats.mpesaKesToday ?? 0).toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">Paid via M-Pesa STK</p>
              </div>

              <div className="glass-card bg-white/90 border border-blue-100 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Card Sales</p>
                <p className="text-xl font-black font-mono text-blue-700 mt-1">
                  KES {(data?.stats.cardKesToday ?? 0).toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">RFID tap card sales</p>
              </div>

              <div className="glass-card bg-white/90 border border-emerald-100 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Cash in Hand</p>
                <p className="text-xl font-black font-mono text-emerald-700 mt-1">
                  KES {(data?.stats.cashKesToday ?? 0).toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">Counter cash sales</p>
              </div>

              <div className="glass-card bg-white/90 border border-slate-200 rounded-2xl p-4 shadow-sm">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Sales Today</p>
                <p className="text-xl font-black font-mono text-slate-900 mt-1">
                  KES {(data?.stats.salesKesToday ?? 0).toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  M-Pesa + Card + Cash
                </p>
              </div>

              <div className="glass-card bg-white/90 border border-indigo-100 rounded-2xl p-4 shadow-sm col-span-2 lg:col-span-1">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Litres Dispensed</p>
                <p className="text-xl font-black font-mono text-indigo-700 mt-1">
                  {(data?.stats.litresCompletedToday ?? 0).toFixed(2)} L
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {data?.stats.completedTodayCount ?? 0} completed sales
                </p>
              </div>
            </div>

            {/* Per-ATM Daily Breakdown */}
            <section className="glass-card bg-white/90 border border-indigo-100 rounded-3xl p-5 sm:p-6 shadow-md space-y-4">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">Daily Sales Breakdown by Vending Machine</h2>
                <p className="text-xs text-slate-500">
                  Shows today&apos;s M-Pesa sales, Card (RFID) sales, Cash sales, Total revenue, Litres dispensed, and tank balance for your assigned station(s).
                </p>
              </div>

              {dailyByMachine.length === 0 ? (
                <p className="text-xs text-slate-500">No assigned vending stations found.</p>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <tr>
                        <th className="py-3 px-4">Vending Machine</th>
                        <th className="py-3 px-3 text-right">Sales</th>
                        <th className="py-3 px-3 text-right">Litres Dispensed</th>
                        <th className="py-3 px-3 text-right">M-Pesa</th>
                        <th className="py-3 px-3 text-right">Card</th>
                        <th className="py-3 px-3 text-right">Cash</th>
                        <th className="py-3 px-3 text-right">Total Sales</th>
                        <th className="py-3 px-3 text-right">Milk Recv.</th>
                        <th className="py-3 px-4 text-right">Tank Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums">
                      {dailyByMachine.map((row) => (
                        <tr key={row.machineId} className="hover:bg-indigo-50/40">
                          <td className="py-3 px-4">
                            <p className="font-bold text-slate-900">{row.machineName}</p>
                            <p className="text-[11px] text-slate-500">{row.zone || row.town || row.location}</p>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-semibold">{row.completedCount}</td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-slate-900">
                            {row.totalLitres.toFixed(2)} L
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-indigo-700 font-semibold">
                            KES {row.mpesaKes.toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-blue-700 font-semibold">
                            KES {(row.cardKes || 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-emerald-700 font-semibold">
                            KES {row.cashKes.toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-black text-slate-900">
                            KES {row.totalKes.toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-semibold text-blue-700">
                            +{row.milkReceivedLitres.toFixed(1)} L
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold">
                            <span className={row.stock <= row.lowStockLimit ? 'text-amber-600' : 'text-slate-800'}>
                              {row.stock.toFixed(1)} / {row.capacity} L
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    {dailyByMachine.length > 1 && (
                      <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900 tabular-nums">
                        <tr>
                          <td className="py-3 px-4">All Assigned Stations</td>
                          <td className="py-3 px-3 text-right font-mono">{data?.stats.completedTodayCount ?? 0}</td>
                          <td className="py-3 px-3 text-right font-mono">
                            {(data?.stats.litresCompletedToday ?? 0).toFixed(2)} L
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-indigo-700">
                            KES {(data?.stats.mpesaKesToday ?? 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-blue-700">
                            KES {(data?.stats.cardKesToday ?? 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-emerald-700">
                            KES {(data?.stats.cashKesToday ?? 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-black">
                            KES {(data?.stats.salesKesToday ?? 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-blue-700">
                            +{(data?.stats.milkReceivedToday ?? 0).toFixed(1)} L
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-slate-500">—</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </section>

            {/* Completed Sales Today Ledger */}
            <section className="glass-card bg-white/90 border border-indigo-100 rounded-3xl p-5 sm:p-6 shadow-md space-y-3">
              <h2 className="text-base font-extrabold text-slate-900">
                Completed Sales Today ({completedToday.length})
              </h2>
              {completedToday.length === 0 ? (
                <div className="py-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                  <p className="text-xs text-slate-500">Completed orders for today will appear here.</p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <tr>
                        <th className="py-3 px-4">Time</th>
                        <th className="py-3 px-3">Customer</th>
                        <th className="py-3 px-3">Station</th>
                        <th className="py-3 px-3">Method</th>
                        <th className="py-3 px-3 text-right">Volume</th>
                        <th className="py-3 px-4 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums">
                      {completedToday.map((tx) => (
                        <tr key={tx.transactionId} className="hover:bg-indigo-50/40">
                          <td className="py-3 px-4 font-mono text-slate-500">
                            {formatTime(tx.completedAt || tx.updatedAt)}
                          </td>
                          <td className="py-3 px-3 font-mono font-semibold text-slate-900">
                            {formatCustomerLabel(tx.phoneNumber)}
                          </td>
                          <td className="py-3 px-3 text-slate-600">{tx.machineName}</td>
                          <td className="py-3 px-3 font-bold text-slate-700">
                            {formatPaymentMethod(tx.paymentMethod)}
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-slate-900">{tx.litres.toFixed(2)} L</td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                            KES {tx.amount.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 3: MILK RECEIVED (RESTOCK) & ASSIGNED TANK LEVELS            */}
        {/* ================================================================ */}
        {activeTab === 'stock' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left column: Milk Received Form */}
            <div className="lg:col-span-5 space-y-6">
              {/* Record Milk Quantity Received */}
              <section className="glass-card bg-white/90 border border-indigo-100 rounded-3xl p-5 sm:p-6 shadow-md space-y-4">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <Truck className="h-5 w-5 text-indigo-600" />
                    <span>Update Milk Quantity Received</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Add fresh milk delivered to your assigned ATM tank. Stock syncs immediately to the machine and customer portal.
                  </p>
                </div>

                {machines.length === 0 ? (
                  <p className="text-xs text-slate-500">No ATM station assigned to your account.</p>
                ) : (
                  <form onSubmit={handleRestockSubmit} className="space-y-3.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Assigned ATM Station
                      </label>
                      <select
                        value={restockMachineId}
                        onChange={(e) => setRestockMachineId(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      >
                        {machines.map((m) => (
                          <option key={m.machineId} value={m.machineId}>
                            {m.name} ({Number(m.stock || 0).toFixed(1)}L / {m.capacity}L)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          Milk Quantity Received (Litres)
                        </label>
                        {restockMachine && (
                          <span className="text-[11px] font-mono font-bold text-indigo-600">
                            Max room: {restockHeadroom.toFixed(1)}L
                          </span>
                        )}
                      </div>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        max={restockHeadroom > 0 ? restockHeadroom : 1000}
                        required
                        value={restockLitres}
                        onChange={(e) => setRestockLitres(e.target.value)}
                        placeholder="e.g. 50"
                        className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Supplier / Cooperative (Optional)
                      </label>
                      <input
                        type="text"
                        value={restockSupplier}
                        onChange={(e) => setRestockSupplier(e.target.value)}
                        placeholder="e.g. Kiambu Dairy / Morning Van"
                        className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Delivery Notes (Optional)
                      </label>
                      <input
                        type="text"
                        value={restockNotes}
                        onChange={(e) => setRestockNotes(e.target.value)}
                        placeholder="e.g. Chilled 4°C, seal intact"
                        className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmittingRestock || !restockLitres || Number(restockLitres) <= 0}
                      className="w-full min-h-[46px] py-2.5 px-4 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-xs font-extrabold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
                    >
                      <Plus className="h-4 w-4" />
                      <span>{isSubmittingRestock ? 'Updating Tank...' : 'Add Milk Received'}</span>
                    </button>
                  </form>
                )}
              </section>
            </div>

            {/* Right column: Assigned Tank Levels + Deliveries Today */}
            <div className="lg:col-span-7 space-y-6">
              {/* Assigned ATM Tank Levels */}
              <section className="glass-card bg-white/90 border border-indigo-100 rounded-3xl p-5 shadow-md space-y-3">
                <h2 className="text-sm font-extrabold text-slate-900">Assigned ATM Tank Level</h2>
                {machines.length === 0 ? (
                  <p className="text-xs text-slate-500">No ATM station assigned to your account.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {machines.map((m) => {
                      const pct = m.capacity > 0 ? Math.min(100, Math.round((m.stock / m.capacity) * 100)) : 0;
                      const low = m.stock <= (m.lowStockLimit ?? 15);
                      return (
                        <div key={m.machineId} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">{m.name}</p>
                              <p className="text-[11px] text-slate-500 truncate">{m.zone || m.location}</p>
                            </div>
                            <span
                              className={`text-[11px] font-bold shrink-0 ${
                                m.isDisabled ? 'text-red-600' : m.status === 'online' ? 'text-emerald-600' : 'text-red-500'
                              }`}
                            >
                              {m.isDisabled ? 'Disabled' : m.status === 'online' ? 'Online' : 'Offline'}
                            </span>
                          </div>
                          <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${low ? 'bg-amber-500' : 'bg-indigo-600'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[11px] font-mono font-bold text-slate-600 tabular-nums">
                            <span>{Number(m.stock || 0).toFixed(1)}L / {m.capacity}L</span>
                            <span>KES {m.pricePerLitre}/L</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Today's Milk Deliveries Table */}
              <section className="glass-card bg-white/90 border border-indigo-100 rounded-3xl p-5 shadow-md space-y-3">
                <h2 className="text-sm font-extrabold text-slate-900">
                  Milk Deliveries Recorded Today ({deliveriesToday.length})
                </h2>
                {deliveriesToday.length === 0 ? (
                  <div className="py-7 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                    <p className="text-xs text-slate-500">No milk deliveries logged yet today.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        <tr>
                          <th className="py-2.5 px-3">Time</th>
                          <th className="py-2.5 px-3">Station</th>
                          <th className="py-2.5 px-3 text-right">Received</th>
                          <th className="py-2.5 px-3 text-right">Tank After</th>
                          <th className="py-2.5 px-3">Supplier / Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums">
                        {deliveriesToday.map((d) => (
                          <tr key={d.deliveryId} className="hover:bg-indigo-50/40">
                            <td className="py-2.5 px-3 font-mono text-slate-500">{formatTime(d.createdAt)}</td>
                            <td className="py-2.5 px-3 font-semibold text-slate-900">{d.machineName || d.machineId}</td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700">
                              +{Number(d.litresAdded).toFixed(1)} L
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-700">
                              {Number(d.newStock).toFixed(1)} L
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {[d.supplier, d.notes].filter(Boolean).join(' · ') || d.recordedBy}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
