import React, { useState, useEffect } from 'react';
import { 
  Award, Gift, Users, Search, RefreshCw, PlayCircle, 
  CheckCircle2, AlertCircle, Clock, Settings, TrendingUp, 
  Coins, Sparkles, Filter, ArrowUpRight, ArrowDownRight,
  ShieldCheck, Check, HeartHandshake, UserCheck, Edit2
} from 'lucide-react';
import { Customer, LoyaltyLog, User } from '../types';

interface CustomerLoyaltyViewProps {
  authToken: string;
  currentUser: User;
}

interface LoyaltyConfigState {
  pointsPerKes: number;
  redemptionKesPerPoint: number;
  dormantDaysThreshold: number;
  dormantBonusPoints: number;
  autoFollowUpEnabled: boolean;
}

export default function CustomerLoyaltyView({ authToken, currentUser }: CustomerLoyaltyViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<'members' | 'retention' | 'logs' | 'settings'>('members');

  // Customer State
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'DORMANT'>('ALL');

  // Name Editing Modal State
  const [nameModalCustomer, setNameModalCustomer] = useState<Customer | null>(null);
  const [editFirstName, setEditFirstName] = useState('');
  const [editFullName, setEditFullName] = useState('');
  const [isSavingName, setIsSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  // Dormant / Retention State
  const [dormantInfo, setDormantInfo] = useState<{ thresholdDays: number; dormantCount: number; customers: Customer[] }>({
    thresholdDays: 7,
    dormantCount: 0,
    customers: []
  });
  const [campaignDays, setCampaignDays] = useState('7');
  const [campaignBonus, setCampaignBonus] = useState('20');
  const [isCampaignRunning, setIsCampaignRunning] = useState(false);
  const [campaignResult, setCampaignResult] = useState<any | null>(null);

  // Loyalty Points Logs State
  const [loyaltyLogs, setLoyaltyLogs] = useState<LoyaltyLog[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [logSearch, setLogSearch] = useState('');
  const [logTypeFilter, setLogTypeFilter] = useState<string>('ALL');

  // Loyalty Config State
  const [config, setConfig] = useState<LoyaltyConfigState>({
    pointsPerKes: 0.1,
    redemptionKesPerPoint: 1.0,
    dormantDaysThreshold: 7,
    dormantBonusPoints: 20,
    autoFollowUpEnabled: true
  });
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [configSuccessMsg, setConfigSuccessMsg] = useState<string | null>(null);

  // Manual Points Adjustment Modal State
  const [pointsModalCustomer, setPointsModalCustomer] = useState<Customer | null>(null);
  const [pointsDelta, setPointsDelta] = useState('10');
  const [pointsReason, setPointsReason] = useState('Customer service goodwill');
  const [isSubmittingAdjustment, setIsSubmittingAdjustment] = useState(false);
  const [adjustmentError, setAdjustmentError] = useState<string | null>(null);

  // Fetch initial data
  useEffect(() => {
    fetchCustomers();
    fetchLoyaltyLogs();
    fetchConfig();
  }, [authToken]);

  const fetchCustomers = async () => {
    setIsLoadingCustomers(true);
    try {
      const [custRes, dormantRes] = await Promise.all([
        fetch('/api/customers', { headers: { 'Authorization': `Bearer ${authToken}` } }),
        fetch('/api/customers/dormant?days=7', { headers: { 'Authorization': `Bearer ${authToken}` } })
      ]);
      if (custRes.ok) setCustomers(await custRes.json());
      if (dormantRes.ok) setDormantInfo(await dormantRes.json());
    } catch (err) {
      console.error('Failed to load customers:', err);
    } finally {
      setIsLoadingCustomers(false);
    }
  };

  const fetchLoyaltyLogs = async () => {
    setIsLoadingLogs(true);
    try {
      const res = await fetch('/api/loyalty/logs?limit=150', {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        setLoyaltyLogs(await res.json());
      }
    } catch (err) {
      console.error('Failed to load loyalty logs:', err);
    } finally {
      setIsLoadingLogs(false);
    }
  };

  const fetchConfig = async () => {
    try {
      const res = await fetch('/api/whatsapp/config', {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setConfig({
          pointsPerKes: data.pointsPerKes ?? 0.1,
          redemptionKesPerPoint: data.redemptionKesPerPoint ?? 1.0,
          dormantDaysThreshold: data.dormantDaysThreshold ?? 7,
          dormantBonusPoints: data.dormantBonusPoints ?? 20,
          autoFollowUpEnabled: data.autoFollowUpEnabled ?? true
        });
      }
    } catch (err) {
      console.error('Failed to load config:', err);
    }
  };

  // Run Dormant Customer Win-back Campaign
  const handleRunRetentionCampaign = async () => {
    setIsCampaignRunning(true);
    setCampaignResult(null);
    try {
      const res = await fetch('/api/customers/retention/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          daysThreshold: Number(campaignDays) || 7,
          bonusPoints: Number(campaignBonus) || 20
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to trigger campaign');
      setCampaignResult(data.data);
      fetchCustomers();
      fetchLoyaltyLogs();
    } catch (err: any) {
      alert(`Campaign failed: ${err.message}`);
    } finally {
      setIsCampaignRunning(false);
    }
  };

  // Adjust Points manually
  const handleAdjustPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pointsModalCustomer) return;
    setIsSubmittingAdjustment(true);
    setAdjustmentError(null);
    try {
      const res = await fetch('/api/customers/points', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          phoneNumber: pointsModalCustomer.phoneNumber,
          pointsDelta: Number(pointsDelta),
          reason: pointsReason || 'Manual adjustment',
          type: 'ADMIN_ADJUST'
        })
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to adjust points');
      }
      setPointsModalCustomer(null);
      fetchCustomers();
      fetchLoyaltyLogs();
    } catch (err: any) {
      setAdjustmentError(err.message);
    } finally {
      setIsSubmittingAdjustment(false);
    }
  };

  // Save Customer First Name / Full Name
  const handleSaveCustomerName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameModalCustomer) return;
    setIsSavingName(true);
    setNameError(null);
    try {
      const cleanFirst = editFirstName.trim();
      const cleanFull = editFullName.trim();
      const res = await fetch('/api/customers/name', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          phoneNumber: nameModalCustomer.phoneNumber,
          firstName: cleanFirst,
          name: cleanFull || cleanFirst
        })
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to update customer name');
      }
      setNameModalCustomer(null);
      fetchCustomers();
    } catch (err: any) {
      setNameError(err.message);
    } finally {
      setIsSavingName(false);
    }
  };

  // Save Loyalty Program Configuration
  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingConfig(true);
    setConfigSuccessMsg(null);
    try {
      const res = await fetch('/api/whatsapp/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify(config)
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save loyalty settings');
      }
      setConfigSuccessMsg('Loyalty program rules saved & synced to ESP32 Milk ATM via MQTT!');
      setTimeout(() => setConfigSuccessMsg(null), 5000);
    } catch (err: any) {
      setConfigSuccessMsg(null);
      console.error('Save loyalty config failed:', err.message);
    } finally {
      setIsSavingConfig(false);
    }
  };

  // Computed metrics
  const totalPoints = customers.reduce((acc, c) => acc + (c.pointsBalance || 0), 0);
  const totalRevenueGenerated = customers.reduce((acc, c) => acc + (c.totalSpent || 0), 0);
  const totalLitresDispensed = customers.reduce((acc, c) => acc + (c.totalLitres || 0), 0);
  const estRedemptionValueKes = totalPoints * config.redemptionKesPerPoint;

  // Filtered Customers
  const filteredCustomers = customers.filter(c => {
    const matchesSearch = !customerSearch.trim() || 
      c.phoneNumber.includes(customerSearch.trim()) || 
      (c.name && c.name.toLowerCase().includes(customerSearch.trim().toLowerCase()));

    const daysInactive = c.lastPurchaseDate 
      ? Math.floor((Date.now() - new Date(c.lastPurchaseDate).getTime()) / 86400_000)
      : null;
    const isDormant = daysInactive !== null ? daysInactive >= config.dormantDaysThreshold : true;

    if (statusFilter === 'ACTIVE' && isDormant) return false;
    if (statusFilter === 'DORMANT' && !isDormant) return false;

    return matchesSearch;
  });

  // Filtered Loyalty Logs
  const filteredLogs = loyaltyLogs.filter(log => {
    const matchesType = logTypeFilter === 'ALL' || log.type === logTypeFilter;
    const matchesSearch = !logSearch || 
      log.phoneNumber.includes(logSearch) || 
      (log.reason && log.reason.toLowerCase().includes(logSearch.toLowerCase())) ||
      (log.transactionId && log.transactionId.toLowerCase().includes(logSearch.toLowerCase()));
    return matchesType && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* Top Banner & Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm relative overflow-hidden">
        <div className="absolute -right-10 -bottom-10 w-72 h-72 bg-gradient-to-br from-amber-500/10 via-amber-400/5 to-transparent rounded-full blur-3xl pointer-events-none"></div>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6 relative">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-600 flex items-center justify-center text-white shadow-md shadow-amber-500/25">
                <Award className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-xl font-black text-slate-900 tracking-tight">Customer Loyalty & Rewards</h1>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                    <Sparkles className="w-3 h-3 text-amber-500" />
                    Points Program Active
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Customer reward points, automated dormant retention bonuses, and points redemption controls
                </p>
              </div>
            </div>
          </div>

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-center">
              <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">Members</span>
              <span className="text-base font-black text-slate-800">{customers.length}</span>
            </div>
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-center">
              <span className="text-[10px] uppercase font-bold text-emerald-700 block font-mono">Active</span>
              <span className="text-base font-black text-emerald-700">{customers.length - dormantInfo.dormantCount}</span>
            </div>
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-3.5 py-2.5 text-center">
              <span className="text-[10px] uppercase font-bold text-amber-700 block font-mono">Dormant (7d+)</span>
              <span className="text-base font-black text-amber-700">{dormantInfo.dormantCount}</span>
            </div>
            <div className="bg-amber-500/10 border border-amber-300 rounded-xl px-3.5 py-2.5 text-center">
              <span className="text-[10px] uppercase font-bold text-amber-800 block font-mono">Total Points</span>
              <span className="text-base font-black text-amber-900">{totalPoints.toLocaleString()} pts</span>
            </div>
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="flex items-center gap-1 mt-6 border-b border-slate-200 pt-1">
          <button
            onClick={() => setActiveSubTab('members')}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold transition-all border-b-2 cursor-pointer ${
              activeSubTab === 'members'
                ? 'border-amber-600 text-amber-700 bg-amber-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-t-lg'
            }`}
          >
            <Users className="h-4 w-4" />
            <span>Customer Members & Ledger</span>
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-slate-200 text-slate-700">
              {customers.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('retention')}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold transition-all border-b-2 cursor-pointer ${
              activeSubTab === 'retention'
                ? 'border-amber-600 text-amber-700 bg-amber-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-t-lg'
            }`}
          >
            <HeartHandshake className="h-4 w-4" />
            <span>Retention & Win-Back</span>
            {dormantInfo.dormantCount > 0 && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-amber-500 text-white">
                {dormantInfo.dormantCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveSubTab('logs')}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold transition-all border-b-2 cursor-pointer ${
              activeSubTab === 'logs'
                ? 'border-amber-600 text-amber-700 bg-amber-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-t-lg'
            }`}
          >
            <Clock className="h-4 w-4" />
            <span>Points Audit Trail</span>
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-slate-200 text-slate-700">
              {loyaltyLogs.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('settings')}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold transition-all border-b-2 cursor-pointer ${
              activeSubTab === 'settings'
                ? 'border-amber-600 text-amber-700 bg-amber-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-t-lg'
            }`}
          >
            <Settings className="h-4 w-4" />
            <span>Loyalty Rules & Settings</span>
          </button>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 1. MEMBERS & POINTS LEDGER SUB-TAB */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'members' && (
        <div className="space-y-4">
          {/* Quick Summary Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 font-mono">Redemption Reserve Value</span>
                <div className="text-lg font-black text-slate-800 mt-0.5">KES {estRedemptionValueKes.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</div>
                <span className="text-[11px] text-slate-500">Based on 1 pt = KES {config.redemptionKesPerPoint}</span>
              </div>
              <div className="h-10 w-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <Coins className="h-5 w-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 font-mono">Member Lifetime Spend</span>
                <div className="text-lg font-black text-slate-800 mt-0.5">KES {totalRevenueGenerated.toLocaleString()}</div>
                <span className="text-[11px] text-slate-500">{totalLitresDispensed.toFixed(1)} Litres dispensed to members</span>
              </div>
              <div className="h-10 w-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <TrendingUp className="h-5 w-5" />
              </div>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 font-mono">Points Issuance Rate</span>
                <div className="text-lg font-black text-slate-800 mt-0.5">{(config.pointsPerKes * 100).toFixed(0)} pts / 100 KES</div>
                <span className="text-[11px] text-slate-500">Auto-credited upon milk dispense</span>
              </div>
              <div className="h-10 w-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Gift className="h-5 w-5" />
              </div>
            </div>
          </div>

          {/* Members Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Users className="h-4 w-4 text-slate-500" />
                <h3 className="text-sm font-bold text-slate-800">Customer Directory & Points Ledger</h3>
                <div className="flex items-center gap-1">
                  {(['ALL', 'ACTIVE', 'DORMANT'] as const).map((filter) => (
                    <button
                      key={filter}
                      onClick={() => setStatusFilter(filter)}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded-lg cursor-pointer transition-all ${
                        statusFilter === filter
                          ? 'bg-amber-500 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {filter}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    placeholder="Search phone or member name..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={fetchCustomers}
                  disabled={isLoadingCustomers}
                  className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-600 cursor-pointer disabled:opacity-50"
                  title="Refresh"
                >
                  <RefreshCw className={`h-4 w-4 ${isLoadingCustomers ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-400 uppercase font-mono text-[10px] border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Customer Member</th>
                    <th className="py-3 px-4">Phone Number</th>
                    <th className="py-3 px-4">Points Balance</th>
                    <th className="py-3 px-4">Total Spent</th>
                    <th className="py-3 px-4">Volume</th>
                    <th className="py-3 px-4">Last Purchase</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        {isLoadingCustomers ? 'Loading customer accounts...' : 'No loyalty members matching your search.'}
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((cust) => {
                      const daysInactive = cust.lastPurchaseDate 
                        ? Math.floor((Date.now() - new Date(cust.lastPurchaseDate).getTime()) / 86400_000)
                        : null;
                      const isDormant = daysInactive !== null ? daysInactive >= config.dormantDaysThreshold : true;

                      return (
                        <tr key={cust.phoneNumber} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4">
                            {cust.firstName ? (
                              <div>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-extrabold text-slate-900 text-sm tracking-tight">{cust.firstName}</span>
                                  <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                                    M-Pesa First Name
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setNameModalCustomer(cust);
                                      setEditFirstName(cust.firstName || '');
                                      setEditFullName(cust.name || '');
                                      setNameError(null);
                                    }}
                                    className="text-slate-300 hover:text-amber-600 transition-colors cursor-pointer p-0.5"
                                    title="Edit Customer Name"
                                  >
                                    <Edit2 className="h-3 w-3" />
                                  </button>
                                </div>
                                {cust.name && cust.name !== cust.firstName && !cust.name.startsWith('Customer +') && (
                                  <div className="text-[11px] text-slate-500 font-medium">{cust.name}</div>
                                )}
                                <div className="text-[10px] text-slate-400">
                                  Member since {new Date(cust.createdAt || Date.now()).toLocaleDateString()}
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-slate-800">{cust.name || `Customer +${cust.phoneNumber.slice(-4)}`}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setNameModalCustomer(cust);
                                      setEditFirstName(cust.firstName || '');
                                      setEditFullName(cust.name && !cust.name.startsWith('Customer +') ? cust.name : '');
                                      setNameError(null);
                                    }}
                                    className="text-[10px] font-bold text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200 flex items-center gap-1 cursor-pointer transition-colors"
                                    title="Set Customer Name"
                                  >
                                    <Edit2 className="h-2.5 w-2.5" />
                                    <span>Set Name</span>
                                  </button>
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  Captured automatically on next M-Pesa callback
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-600">
                            +{cust.phoneNumber}
                          </td>
                          <td className="py-3 px-4">
                            <span className="inline-flex items-center gap-1 font-bold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-lg border border-amber-200">
                              <Award className="h-3 w-3 text-amber-600" />
                              {cust.pointsBalance || 0} pts
                            </span>
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-700">
                            KES {(cust.totalSpent || 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-600">
                            {(cust.totalLitres || 0).toFixed(1)} L
                          </td>
                          <td className="py-3 px-4 text-slate-500">
                            {cust.lastPurchaseDate 
                              ? new Date(cust.lastPurchaseDate).toLocaleDateString()
                              : 'No purchase recorded'}
                          </td>
                          <td className="py-3 px-4">
                            {isDormant ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                Dormant ({daysInactive !== null ? `${daysInactive}d` : '30d+'})
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Active ({daysInactive}d ago)
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {currentUser.role === 'admin' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setPointsModalCustomer(cust);
                                  setPointsDelta('10');
                                  setPointsReason('Loyalty goodwill bonus');
                                  setAdjustmentError(null);
                                }}
                                className="px-2.5 py-1 text-[11px] font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200 cursor-pointer transition-colors"
                              >
                                Adjust Points
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400 font-medium">Read-only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 2. RETENTION & WIN-BACK CAMPAIGNS SUB-TAB */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'retention' && (
        <div className="space-y-6">
          {/* Win-Back Campaign Trigger Banner */}
          <div className="bg-gradient-to-r from-slate-900 via-amber-950 to-slate-900 rounded-2xl p-6 text-white shadow-md relative overflow-hidden border border-slate-800">
            <div className="absolute top-0 right-0 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl pointer-events-none"></div>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative">
              <div className="space-y-2 max-w-xl">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold">
                  <Award className="h-3.5 w-3.5" />
                  <span>Dormant Retention & Re-Engagement</span>
                </div>
                <h2 className="text-xl font-black tracking-tight">
                  Win-Back Inactive Customers with Bonus Points
                </h2>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Automatically reward customers who have not visited the milk ATM in {campaignDays}+ days. 
                  Awarding bonus points incentivizes immediate repeat visits and refills.
                </p>
              </div>

              {/* Trigger Form (Admin only) */}
              {currentUser.role === 'admin' ? (
                <div className="bg-white/10 backdrop-blur-md p-4 rounded-xl border border-white/20 flex flex-col sm:flex-row items-center gap-3">
                  <div>
                    <label className="text-[10px] text-amber-200 uppercase font-mono block">Inactivity Days</label>
                    <input
                      type="number"
                      value={campaignDays}
                      onChange={(e) => setCampaignDays(e.target.value)}
                      className="w-20 bg-white/20 border border-white/30 rounded-lg px-2.5 py-1.5 text-xs text-white font-bold focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-amber-200 uppercase font-mono block">Bonus Points</label>
                    <input
                      type="number"
                      value={campaignBonus}
                      onChange={(e) => setCampaignBonus(e.target.value)}
                      className="w-20 bg-white/20 border border-white/30 rounded-lg px-2.5 py-1.5 text-xs text-white font-bold focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleRunRetentionCampaign}
                    disabled={isCampaignRunning}
                    className="mt-3 sm:mt-0 flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs rounded-xl shadow-lg transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isCampaignRunning ? <RefreshCw className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
                    <span>{isCampaignRunning ? 'Awarding Points...' : 'Award Bonus Points Now'}</span>
                  </button>
                </div>
              ) : (
                <div className="bg-white/10 backdrop-blur-md p-3.5 rounded-xl border border-white/20 text-xs text-amber-200 font-semibold">
                  Platform Admin access required to launch fleet-wide bonus campaigns.
                </div>
              )}
            </div>

            {/* Campaign Result Toast / Card */}
            {campaignResult && (
              <div className="mt-4 p-4 rounded-xl bg-slate-900/90 border border-amber-500/40 text-xs">
                <div className="font-bold text-amber-300 mb-1 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span>Retention Campaign Executed Successfully!</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-slate-200 text-[11px] mt-2">
                  <div>Dormant Found: <strong>{campaignResult.totalDormantFound}</strong></div>
                  <div>Members Re-engaged: <strong>{campaignResult.followedUpCount}</strong></div>
                  <div>Bonus Points Deposited: <strong>+{campaignResult.bonusPointsAwardedTotal} pts</strong></div>
                </div>
              </div>
            )}
          </div>

          {/* Dormant Members List */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HeartHandshake className="h-4 w-4 text-amber-500" />
                <h3 className="text-sm font-bold text-slate-800">Dormant Members Eligible for Retention ({dormantInfo.dormantCount})</h3>
              </div>
              <span className="text-xs text-slate-500">Threshold: {dormantInfo.thresholdDays}+ days inactive</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-400 uppercase font-mono text-[10px] border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Phone Number</th>
                    <th className="py-3 px-4">Current Points</th>
                    <th className="py-3 px-4">Total Spent</th>
                    <th className="py-3 px-4">Last Purchase</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dormantInfo.customers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        🎉 Great job! No dormant customers detected under the current threshold.
                      </td>
                    </tr>
                  ) : (
                    dormantInfo.customers.map((c) => (
                      <tr key={c.phoneNumber} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-bold text-slate-800">{c.name || 'Customer'}</td>
                        <td className="py-3 px-4 font-mono text-slate-600">+{c.phoneNumber}</td>
                        <td className="py-3 px-4 font-bold text-amber-700">{c.pointsBalance || 0} pts</td>
                        <td className="py-3 px-4 text-slate-700">KES {(c.totalSpent || 0).toLocaleString()}</td>
                        <td className="py-3 px-4 text-slate-500">
                          {c.lastPurchaseDate ? new Date(c.lastPurchaseDate).toLocaleDateString() : 'Never'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {currentUser.role === 'admin' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setPointsModalCustomer(c);
                                setPointsDelta('20');
                                setPointsReason('Dormant win-back incentive');
                                setAdjustmentError(null);
                              }}
                              className="text-xs font-bold text-amber-700 hover:text-amber-800 hover:underline cursor-pointer"
                            >
                              Gift Points
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">Admin only</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 3. POINTS AUDIT TRAIL SUB-TAB */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'logs' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden space-y-4">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-bold text-slate-800">Loyalty Points Transaction Ledger</h3>
              <div className="flex items-center gap-1">
                {(['ALL', 'EARN', 'REDEEM', 'BONUS_FOLLOWUP', 'ADMIN_ADJUST'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setLogTypeFilter(t)}
                    className={`px-2.5 py-1 text-[10px] font-bold rounded-lg cursor-pointer transition-all ${
                      logTypeFilter === t
                        ? 'bg-amber-500 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter phone or reason..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={fetchLoyaltyLogs}
                disabled={isLoadingLogs}
                className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-600 cursor-pointer disabled:opacity-50"
                title="Refresh"
              >
                <RefreshCw className={`h-4 w-4 ${isLoadingLogs ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-400 uppercase font-mono text-[10px] border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Date / Time</th>
                  <th className="py-3 px-4">Phone Number</th>
                  <th className="py-3 px-4">Action Type</th>
                  <th className="py-3 px-4">Points Delta</th>
                  <th className="py-3 px-4">Balance After</th>
                  <th className="py-3 px-4">Reason / Notes</th>
                  <th className="py-3 px-4">Tx ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      {isLoadingLogs ? 'Loading loyalty ledger...' : 'No loyalty points transactions recorded yet.'}
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((l, idx) => {
                    const isCredit = l.points > 0;
                    return (
                      <tr key={l.logId || idx} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 text-slate-400 font-mono text-[11px] whitespace-nowrap">
                          {new Date(l.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600">
                          +{l.phoneNumber}
                        </td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            l.type === 'EARN'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : l.type === 'REDEEM'
                              ? 'bg-purple-50 text-purple-700 border border-purple-200'
                              : l.type === 'BONUS_FOLLOWUP'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}>
                            {l.type}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-black">
                          <span className={`inline-flex items-center gap-0.5 ${isCredit ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {isCredit ? '+' : ''}{l.points} pts
                          </span>
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-800">
                          {l.balanceAfter} pts
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {l.reason || 'Loyalty transaction'}
                        </td>
                        <td className="py-3 px-4 font-mono text-[10px] text-slate-400">
                          {l.transactionId || '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 4. LOYALTY RULES & SETTINGS SUB-TAB */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'settings' && (
        <form onSubmit={handleSaveConfig} className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                <Gift className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Loyalty Program Rules & Rewards Parameters</h3>
                <p className="text-xs text-slate-500">Configure how customers accumulate, redeem, and retain loyalty points</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
            <div className="space-y-4">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                <label className="font-bold text-slate-800 block">Points Earned per KES Spent</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={config.pointsPerKes}
                    onChange={(e) => setConfig({ ...config, pointsPerKes: parseFloat(e.target.value) || 0.1 })}
                    className="w-32 px-3 py-2 rounded-xl bg-white border border-slate-300 font-bold text-sm focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                  />
                  <span className="text-slate-600 font-semibold">points per 1 KES</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Example: 0.10 means a customer spending KES 100 on milk receives <strong>10 Loyalty Points</strong>.
                </p>
              </div>

              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                <label className="font-bold text-slate-800 block">Redemption Cash Value (KES per Point)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={config.redemptionKesPerPoint}
                    onChange={(e) => setConfig({ ...config, redemptionKesPerPoint: parseFloat(e.target.value) || 1.0 })}
                    className="w-32 px-3 py-2 rounded-xl bg-white border border-slate-300 font-bold text-sm focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                  />
                  <span className="text-slate-600 font-semibold">KES per 1 point</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Example: 1.0 means 50 points can be redeemed for <strong>KES 50 worth of milk</strong>.
                </p>
              </div>
            </div>

            <div className="space-y-4">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                <label className="font-bold text-slate-800 block">Dormant Customer Inactivity Threshold</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    value={config.dormantDaysThreshold}
                    onChange={(e) => setConfig({ ...config, dormantDaysThreshold: parseInt(e.target.value) || 7 })}
                    className="w-32 px-3 py-2 rounded-xl bg-white border border-slate-300 font-bold text-sm focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                  />
                  <span className="text-slate-600 font-semibold">Days without purchase</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Customers who haven't refilled milk for this number of days are marked as Dormant and eligible for win-back bonus points.
                </p>
              </div>

              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                <label className="font-bold text-slate-800 block">Win-Back Retention Bonus Points</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    value={config.dormantBonusPoints}
                    onChange={(e) => setConfig({ ...config, dormantBonusPoints: parseInt(e.target.value) || 20 })}
                    className="w-32 px-3 py-2 rounded-xl bg-white border border-slate-300 font-bold text-sm focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
                  />
                  <span className="text-slate-600 font-semibold">Bonus Points</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Default bonus points deposited to re-engage inactive customers in retention campaigns.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-2 space-y-3">
            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-amber-50/40 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoFollowUpEnabled}
                onChange={(e) => setConfig({ ...config, autoFollowUpEnabled: e.target.checked })}
                className="rounded text-amber-600 focus:ring-amber-500 h-4 w-4"
              />
              <div>
                <span className="font-bold text-xs text-slate-800 block">Automated Dormancy Tracking</span>
                <span className="text-[11px] text-slate-500">Automatically flag accounts that cross the inactivity threshold so they appear in retention queues</span>
              </div>
            </label>

            {/* SMS Leopard OTP Gateway Card */}
            <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="h-6 w-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center text-xs font-bold">
                    🐆
                  </div>
                  <span className="font-bold text-xs text-slate-900">SMS Leopard OTP Gateway Protection</span>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  Active
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                When customers redeem loyalty points on the ATM keypad, a secure 4-digit verification code is automatically dispatched to their phone via <strong>SMS Leopard</strong>. The ATM will only pour milk after the customer enters the correct OTP code on the keypad.
              </p>
              <div className="text-[10px] text-slate-500 flex items-center gap-2 pt-1 font-mono">
                <span>Sender ID: <strong className="text-slate-800">KORAPAY</strong></span>
                <span>•</span>
                <span>Provider: <strong className="text-slate-800">SMS Leopard API (api.smsleopard.com)</strong></span>
              </div>
            </div>
          </div>

          {/* Submit Bar */}
          <div className="flex items-center justify-between pt-4 border-t border-slate-100">
            {configSuccessMsg ? (
              <div className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>{configSuccessMsg}</span>
              </div>
            ) : <div></div>}

            {currentUser.role === 'admin' ? (
              <button
                type="submit"
                disabled={isSavingConfig}
                className="px-6 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs rounded-xl shadow-sm transition-all cursor-pointer disabled:opacity-50 flex items-center gap-2"
              >
                {isSavingConfig ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                <span>{isSavingConfig ? 'Saving Changes...' : 'Save Loyalty Settings'}</span>
              </button>
            ) : (
              <span className="text-xs font-semibold text-slate-500">
                Only Super Admins can modify platform loyalty parameters.
              </span>
            )}
          </div>
        </form>
      )}

      {/* Adjust Points Modal */}
      {pointsModalCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Award className="h-4 w-4 text-amber-600" />
                <span>Adjust Customer Points</span>
              </h3>
              <button
                onClick={() => setPointsModalCustomer(null)}
                className="text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl text-xs space-y-1">
              <div>Customer: <strong>{pointsModalCustomer.name || 'Anonymous Customer'}</strong></div>
              <div>Phone: <span className="font-mono">+{pointsModalCustomer.phoneNumber}</span></div>
              <div>Current Balance: <strong className="text-amber-700">{pointsModalCustomer.pointsBalance || 0} pts</strong></div>
            </div>

            {adjustmentError && (
              <div className="p-2.5 rounded-xl bg-red-50 text-red-700 text-xs border border-red-200 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{adjustmentError}</span>
              </div>
            )}

            <form onSubmit={handleAdjustPoints} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Points Adjustment (+ to reward, - to deduct)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={pointsDelta}
                    onChange={(e) => setPointsDelta(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-bold text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                    required
                  />
                </div>
                <div className="flex gap-1.5 mt-2">
                  {['+10', '+20', '+50', '-10', '-20'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPointsDelta(preset)}
                      className="px-2 py-1 bg-slate-100 hover:bg-slate-200 rounded text-[10px] font-bold text-slate-700 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Reason / Note</label>
                <input
                  type="text"
                  value={pointsReason}
                  onChange={(e) => setPointsReason(e.target.value)}
                  placeholder="e.g. In-store bonus reward"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPointsModalCustomer(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAdjustment}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingAdjustment ? 'Updating...' : 'Save Points'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Customer First Name / Full Name Modal */}
      {nameModalCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Edit2 className="h-4 w-4 text-amber-600" />
                <span>Customer Member Name</span>
              </h3>
              <button
                onClick={() => setNameModalCustomer(null)}
                className="text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl text-xs space-y-1">
              <div>Phone: <span className="font-mono font-bold text-slate-800">+{nameModalCustomer.phoneNumber}</span></div>
              <div>Current Name: <strong>{nameModalCustomer.name || 'Anonymous Customer'}</strong></div>
              <p className="text-[10px] text-slate-500">
                First names captured from Safaricom M-Pesa callbacks automatically appear here. You can also assign or edit names directly.
              </p>
            </div>

            {nameError && (
              <div className="p-2.5 rounded-xl bg-red-50 text-red-700 text-xs border border-red-200 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{nameError}</span>
              </div>
            )}

            <form onSubmit={handleSaveCustomerName} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  First Name <span className="text-amber-600 font-normal">(Primary display in table)</span>
                </label>
                <input
                  type="text"
                  value={editFirstName}
                  onChange={(e) => setEditFirstName(e.target.value)}
                  placeholder="e.g. John, Grace, Peter"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-bold text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Full Name (Optional)</label>
                <input
                  type="text"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  placeholder="e.g. Grace Mwangi"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNameModalCustomer(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingName}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black cursor-pointer disabled:opacity-50"
                >
                  {isSavingName ? 'Saving...' : 'Save Name'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
