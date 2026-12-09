import React, { useState, useEffect, useMemo } from 'react';
import { 
  CreditCard, Plus, RefreshCw, Search, ShieldCheck, 
  DollarSign, Phone, User as UserIcon, Droplets,
  Trash2, X, History, Smartphone, Sparkles, CheckCircle2, AlertCircle,
  Globe, Check, Copy, QrCode, Download, ArrowUpDown, Cpu, Clock
} from 'lucide-react';
import { RFIDCard, RFIDTopUpLog, Machine, User, Transaction } from '../types';
import CardQrBadgeModal from './CardQrBadgeModal';

interface RFIDCardsViewProps {
  authToken: string;
  currentUser: User;
  machines: Machine[];
}

export default function RFIDCardsView({ authToken, currentUser, machines }: RFIDCardsViewProps) {
  const [cards, setCards] = useState<RFIDCard[]>([]);
  const [topUpLogs, setTopUpLogs] = useState<RFIDTopUpLog[]>([]);
  const [cardDispenses, setCardDispenses] = useState<Transaction[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'ALL' | 'CUSTOMER' | 'MASTER_ATTENDANT'>('ALL');
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  // Dispenses Filter States
  const [dispenseSearch, setDispenseSearch] = useState('');
  const [dispenseMethodFilter, setDispenseMethodFilter] = useState<'ALL' | 'RFID_CASH' | 'CASH_ATTENDANT'>('ALL');
  const [dispenseMachineFilter, setDispenseMachineFilter] = useState<string>('ALL');

  // Issue / Register New Card Modal
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newCard, setNewCard] = useState({
    cardUid: '',
    cardNumber: '',
    cardType: 'CUSTOMER' as 'CUSTOMER' | 'MASTER_ATTENDANT',
    customerName: '',
    customerPhone: '',
    initialBalance: '0',
    notes: '',
    assignedMachineId: ''
  });

  // Top-Up Modal (Attendant Cash Over Counter)
  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [selectedCardForTopUp, setSelectedCardForTopUp] = useState<RFIDCard | null>(null);
  const [topUpAmount, setTopUpAmount] = useState('200');
  const [topUpPaymentMethod, setTopUpPaymentMethod] = useState<'CASH' | 'MPESA'>('CASH');
  const [topUpNotes, setTopUpNotes] = useState('');

  // Customer Self-Service M-Pesa Top-Up Modal (No Attendant Needed)
  const [showSelfTopUpModal, setShowSelfTopUpModal] = useState(false);
  const [selfTopUpCardId, setSelfTopUpCardId] = useState('');
  const [selfTopUpPhone, setSelfTopUpPhone] = useState('');
  const [selfTopUpAmount, setSelfTopUpAmount] = useState('200');
  const [selfTopUpResult, setSelfTopUpResult] = useState<any>(null);
  const [isSelfTopUpLoading, setIsSelfTopUpLoading] = useState(false);

  // Card QR Code Pass Modal
  const [selectedCardForQr, setSelectedCardForQr] = useState<RFIDCard | null>(null);

  // Active view tab: Cards vs Dispenses Ledger vs Top-up Audit Logs
  const [subTab, setSubTab] = useState<'cards' | 'dispenses' | 'logs'>('cards');

  const fetchRfidData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [cardsRes, logsRes, dispensesRes] = await Promise.all([
        fetch('/api/rfid/cards', { headers: { Authorization: `Bearer ${authToken}` } }),
        fetch('/api/rfid/topup-logs', { headers: { Authorization: `Bearer ${authToken}` } }),
        fetch('/api/rfid/dispenses', { headers: { Authorization: `Bearer ${authToken}` } })
      ]);

      if (!cardsRes.ok) throw new Error('Failed to load RFID cards');
      if (!logsRes.ok) throw new Error('Failed to load RFID top-up logs');

      const cardsData = await cardsRes.json();
      const logsData = await logsRes.json();
      const dispensesData = dispensesRes.ok ? await dispensesRes.json() : [];

      setCards(cardsData);
      setTopUpLogs(logsData);
      setCardDispenses(Array.isArray(dispensesData) ? dispensesData : []);
    } catch (err: any) {
      setError(err.message || 'Error loading RFID data');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRfidData();
  }, [authToken]);

  // Handle Register New RFID Card
  const handleIssueCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    try {
      let formattedPhone = newCard.customerPhone.trim().replace('+', '');
      if (formattedPhone.startsWith('0')) {
        formattedPhone = '254' + formattedPhone.substring(1);
      }

      const res = await fetch('/api/rfid/cards', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          cardUid: newCard.cardUid.trim().toUpperCase(),
          cardNumber: newCard.cardNumber.trim() || undefined,
          cardType: newCard.cardType,
          customerName: newCard.customerName.trim(),
          customerPhone: formattedPhone || undefined,
          initialBalance: Number(newCard.initialBalance) || 0,
          assignedMachineId: newCard.assignedMachineId || undefined,
          notes: newCard.notes.trim()
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to issue card');

      setShowIssueModal(false);
      setNewCard({
        cardUid: '',
        cardNumber: '',
        cardType: 'CUSTOMER',
        customerName: '',
        customerPhone: '',
        initialBalance: '0',
        notes: '',
        assignedMachineId: ''
      });
      await fetchRfidData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle Top-Up
  const handleTopUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCardForTopUp) return;
    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch('/api/rfid/topup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          cardUid: selectedCardForTopUp.cardUid,
          amount: Number(topUpAmount),
          paymentMethod: topUpPaymentMethod,
          notes: topUpNotes
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Top-up failed');

      setShowTopUpModal(false);
      setSelectedCardForTopUp(null);
      setTopUpAmount('200');
      setTopUpNotes('');
      await fetchRfidData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Customer Self-Service M-Pesa Top-Up (Zero Attendant Needed)
  const handleCustomerSelfTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSelfTopUpLoading(true);
    setSelfTopUpResult(null);
    setError(null);

    try {
      let formattedPhone = selfTopUpPhone.trim().replace('+', '');
      if (formattedPhone.startsWith('0')) {
        formattedPhone = '254' + formattedPhone.substring(1);
      }

      const res = await fetch('/api/rfid/self-topup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          cardIdentifier: selfTopUpCardId.trim().toUpperCase(),
          phoneNumber: formattedPhone || undefined,
          amount: Number(selfTopUpAmount)
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Self-service top-up failed');

      setSelfTopUpResult(data);
      await fetchRfidData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSelfTopUpLoading(false);
    }
  };

  // Delete Card
  const handleDeleteCard = async (cardUid: string) => {
    if (!window.confirm(`Are you sure you want to deactivate and remove RFID card [${cardUid}]?`)) return;
    try {
      const res = await fetch(`/api/rfid/cards/${cardUid}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (!res.ok) throw new Error('Failed to delete card');
      await fetchRfidData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  // Filtered Cards
  const filteredCards = cards.filter(c => {
    const matchesSearch = 
      (c.cardNumber && c.cardNumber.toLowerCase().includes(searchQuery.toLowerCase())) ||
      c.cardUid.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (c.customerName && c.customerName.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (c.customerPhone && c.customerPhone.includes(searchQuery));

    const matchesType = filterType === 'ALL' || c.cardType === filterType;
    return matchesSearch && matchesType;
  });

  const totalCustomerFloat = cards
    .filter(c => c.cardType === 'CUSTOMER')
    .reduce((sum, c) => sum + (c.balance || 0), 0);

  const totalDispensedLitres = cards.reduce((sum, c) => sum + (c.totalDispensedLitres || 0), 0);

  // Filtered Dispenses for Cash & RFID Wallets
  const filteredDispenses = useMemo(() => {
    return cardDispenses.filter(t => {
      const q = dispenseSearch.toLowerCase();
      const matchesSearch = 
        t.transactionId.toLowerCase().includes(q) ||
        (t.rfidCardUid && t.rfidCardUid.toLowerCase().includes(q)) ||
        (t.phoneNumber && t.phoneNumber.includes(q)) ||
        t.machineId.toLowerCase().includes(q);

      const matchesMethod = 
        dispenseMethodFilter === 'ALL' || 
        (dispenseMethodFilter === 'RFID_CASH' && (t.paymentMethod === 'RFID_CASH' || t.dispensedVia === 'RFID_TAP')) ||
        (dispenseMethodFilter === 'CASH_ATTENDANT' && (t.paymentMethod === 'CASH_ATTENDANT' || t.paymentMethod === 'CASH'));

      const matchesMachine = dispenseMachineFilter === 'ALL' || t.machineId === dispenseMachineFilter;

      return matchesSearch && matchesMethod && matchesMachine;
    });
  }, [cardDispenses, dispenseSearch, dispenseMethodFilter, dispenseMachineFilter]);

  const totalDispenseRevenue = useMemo(() => {
    return filteredDispenses.reduce((acc, t) => acc + (t.amount || 0), 0);
  }, [filteredDispenses]);

  const totalDispenseVolumeLitres = useMemo(() => {
    return (filteredDispenses.reduce((acc, t) => acc + (t.mlDispensed || 0), 0) / 1000).toFixed(1);
  }, [filteredDispenses]);

  const handleExportDispensesCSV = () => {
    if (filteredDispenses.length === 0) return;
    const headers = ['Transaction ID', 'Method', 'Card UID / Attendant', 'Customer Phone', 'Machine ID', 'Amount (KES)', 'Dispensed (ml)', 'Status', 'Date'];
    const rows = filteredDispenses.map(t => [
      t.transactionId,
      t.paymentMethod || 'RFID_CASH',
      t.rfidCardUid || 'N/A',
      t.phoneNumber || 'N/A',
      t.machineId,
      t.amount,
      t.mlDispensed || 0,
      t.status,
      new Date(t.createdAt).toISOString()
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `card_cash_dispenses_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6 animate-fade-in font-sans">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 bg-white p-6 rounded-3xl border border-indigo-100 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
              <CreditCard className="h-5 w-5" />
            </span>
            <h2 className="text-xl font-black text-slate-900">Cash Customer & RFID Wallet Hub</h2>
          </div>
          <p className="text-xs text-indigo-600 font-medium font-mono mt-1">
            Empower walk-in cash customers to dispense milk via reusable RFID cards or Master Attendant cards.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setError(null);
              setSelfTopUpResult(null);
              setSelfTopUpCardId('');
              setSelfTopUpPhone('');
              setShowSelfTopUpModal(true);
            }}
            className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 text-white text-xs font-black uppercase tracking-wider rounded-xl hover:from-emerald-500 hover:to-teal-500 transition-all cursor-pointer flex items-center gap-2 shadow-md shadow-emerald-600/10"
          >
            <Smartphone className="h-4 w-4" />
            <span>Customer Self-Top-Up</span>
          </button>

          {cards.length > 0 && (
            <button
              onClick={() => {
                const firstCust = cards.find(c => c.cardType === 'CUSTOMER') || cards[0];
                if (firstCust) setSelectedCardForQr(firstCust);
              }}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-bold uppercase tracking-wider rounded-xl transition-all cursor-pointer flex items-center gap-1.5"
              title="View & Print Card QR Code Pass"
            >
              <QrCode className="h-4 w-4 text-indigo-600" />
              <span>Card QR Passes</span>
            </button>
          )}

          <button
            onClick={() => {
              setError(null);
              setShowIssueModal(true);
            }}
            className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-black uppercase tracking-wider rounded-xl hover:from-indigo-500 hover:to-blue-500 transition-all cursor-pointer flex items-center gap-2 shadow-md shadow-indigo-600/10"
          >
            <Plus className="h-4 w-4" />
            <span>Issue RFID Card</span>
          </button>

          <button
            onClick={fetchRfidData}
            disabled={isLoading}
            className="p-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 rounded-xl transition-colors cursor-pointer"
            title="Refresh RFID Records"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin text-indigo-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* KPI Overview Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
          <div className="p-3 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl">
            <CreditCard className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">Active Cards</p>
            <h4 className="text-xl font-extrabold text-slate-900 mt-1">{cards.length}</h4>
            <p className="text-[9px] text-slate-500">
              {cards.filter(c => c.cardType === 'CUSTOMER').length} Customer · {cards.filter(c => c.cardType === 'MASTER_ATTENDANT').length} Master
            </p>
          </div>
        </div>

        <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
          <div className="p-3 bg-emerald-50 text-emerald-600 border border-emerald-100 rounded-xl">
            <DollarSign className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">Prepaid Cash Float</p>
            <h4 className="text-xl font-extrabold text-emerald-600 mt-1">KES {totalCustomerFloat.toLocaleString()}</h4>
            <p className="text-[9px] text-slate-500">Stored on customer cards</p>
          </div>
        </div>

        <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
          <div className="p-3 bg-blue-50 text-blue-600 border border-blue-100 rounded-xl">
            <Droplets className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">RFID Vended Milk</p>
            <h4 className="text-xl font-extrabold text-blue-600 mt-1">{totalDispensedLitres.toFixed(1)} L</h4>
            <p className="text-[9px] text-slate-500">Dispensed via tap</p>
          </div>
        </div>

        <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
          <div className="p-3 bg-amber-50 text-amber-600 border border-amber-100 rounded-xl">
            <History className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">Cash Top-ups</p>
            <h4 className="text-xl font-extrabold text-amber-600 mt-1">{topUpLogs.length}</h4>
            <p className="text-[9px] text-slate-500">Over-the-counter loads</p>
          </div>
        </div>
      </div>

      {/* Subtab Navigation */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setSubTab('cards')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              subTab === 'cards' 
                ? 'bg-indigo-600 text-white shadow-sm' 
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            Registered Cards ({cards.length})
          </button>
          <button
            onClick={() => setSubTab('dispenses')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              subTab === 'dispenses' 
                ? 'bg-indigo-600 text-white shadow-sm' 
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            Card & Cash Dispenses ({cardDispenses.length})
          </button>
          <button
            onClick={() => setSubTab('logs')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              subTab === 'logs' 
                ? 'bg-indigo-600 text-white shadow-sm' 
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            Cash Top-up Ledger ({topUpLogs.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-red-500 hover:text-red-700 font-bold">×</button>
        </div>
      )}

      {/* SUBTAB 1: CARDS MANAGEMENT */}
      {subTab === 'cards' && (
        <div className="space-y-4">
          {/* Search & Filter Bar */}
          <div className="flex flex-col sm:flex-row gap-3 justify-between items-center bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search card UID, number, or customer name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 font-medium"
              />
            </div>

            <div className="flex items-center gap-1.5 w-full sm:w-auto">
              <span className="text-[10px] font-bold text-slate-400 uppercase font-mono">Filter:</span>
              <button
                onClick={() => setFilterType('ALL')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  filterType === 'ALL' ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                All ({cards.length})
              </button>
              <button
                onClick={() => setFilterType('CUSTOMER')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  filterType === 'CUSTOMER' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Customer ({cards.filter(c => c.cardType === 'CUSTOMER').length})
              </button>
              <button
                onClick={() => setFilterType('MASTER_ATTENDANT')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  filterType === 'MASTER_ATTENDANT' ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Attendant ({cards.filter(c => c.cardType === 'MASTER_ATTENDANT').length})
              </button>
            </div>
          </div>

          {/* Cards Table */}
          {filteredCards.length === 0 ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center text-slate-400 text-xs font-mono">
              <CreditCard className="h-10 w-10 text-slate-300 mx-auto mb-3" />
              <p className="font-bold text-slate-600">No RFID cards found matching your query.</p>
              <p className="mt-1">Click "Issue RFID Card" above to register a physical card or keychain fob.</p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50/90 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-wider font-mono">
                    <tr>
                      <th className="py-3.5 px-4">Customer / Holder</th>
                      <th className="py-3.5 px-3">Card & UID</th>
                      <th className="py-3.5 px-3">Card Type</th>
                      <th className="py-3.5 px-3 text-right">Stored Balance</th>
                      <th className="py-3.5 px-3 text-right">Dispensed</th>
                      <th className="py-3.5 px-3">Last Tap</th>
                      <th className="py-3.5 px-3 text-center">Status</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredCards.map((card) => {
                      const isMaster = card.cardType === 'MASTER_ATTENDANT';
                      const initials = (card.customerName || 'U').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
                      const approxLitres = ((card.balance || 0) / 70).toFixed(1);

                      return (
                        <tr 
                          key={card.cardUid} 
                          className={`hover:bg-slate-50/90 transition-colors ${
                            isMaster ? 'bg-amber-50/20' : ''
                          }`}
                        >
                          {/* Customer / Holder */}
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 border shadow-xs ${
                                isMaster 
                                  ? 'bg-amber-100 text-amber-900 border-amber-200' 
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-100'
                              }`}>
                                {initials}
                              </div>
                              <div className="min-w-0">
                                <p className="font-extrabold text-slate-900 text-xs">
                                  {card.customerName || (isMaster ? 'Station Attendant' : 'Anonymous Customer')}
                                </p>
                                {card.customerPhone ? (
                                  <p className="text-[11px] text-slate-500 font-mono flex items-center gap-1 mt-0.5">
                                    <Phone className="h-3 w-3 text-slate-400" />
                                    <span>{card.customerPhone}</span>
                                  </p>
                                ) : (
                                  <p className="text-[10px] text-slate-400 italic">No phone attached</p>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Card & UID */}
                          <td className="py-3 px-3">
                            <div className="space-y-0.5">
                              <span className="font-black text-slate-900 font-mono text-xs bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md inline-block">
                                {card.cardNumber || card.cardUid}
                              </span>
                              <div className="flex items-center gap-1 text-[10px] text-slate-400 font-mono">
                                <span>UID: {card.cardUid}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(card.cardUid);
                                    setCopiedUid(card.cardUid);
                                    setTimeout(() => setCopiedUid(null), 1500);
                                  }}
                                  className="hover:text-slate-700 transition-colors cursor-pointer"
                                  title="Copy Card UID"
                                >
                                  {copiedUid === card.cardUid ? (
                                    <Check className="h-3 w-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3 w-3 text-slate-400" />
                                  )}
                                </button>
                              </div>
                            </div>
                          </td>

                          {/* Card Type */}
                          <td className="py-3 px-3">
                            <span className={`inline-block px-2.5 py-1 rounded-md text-xs font-bold ${
                              isMaster 
                                ? 'bg-amber-100 text-amber-800 border border-amber-200' 
                                : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            }`}>
                              {isMaster ? 'Attendant' : 'Customer'}
                            </span>
                          </td>

                          {/* Stored Balance */}
                          <td className="py-3 px-3 text-right">
                            <div>
                              <span className="font-black text-slate-900 font-mono text-sm block">
                                {isMaster ? 'UNLIMITED' : `KES ${(card.balance || 0).toLocaleString()}`}
                              </span>
                              {!isMaster && (
                                <span className="text-[10px] text-emerald-700 font-mono font-semibold">
                                  ~{approxLitres}L Milk
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Dispensed */}
                          <td className="py-3 px-3 text-right font-mono font-bold">
                            <span className="text-blue-600 text-xs">{card.totalDispensedLitres || 0} L</span>
                          </td>

                          {/* Last Tap */}
                          <td className="py-3 px-3 text-slate-500 text-[11px] font-mono">
                            {card.lastTappedAt ? (
                              new Date(card.lastTappedAt).toLocaleDateString('en-KE', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit'
                              })
                            ) : (
                              <span className="text-slate-400 italic">Never</span>
                            )}
                          </td>

                          {/* Status */}
                          <td className="py-3 px-3 text-center">
                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              card.status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : card.status === 'BLOCKED'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${
                                card.status === 'ACTIVE' ? 'bg-emerald-500' : 'bg-rose-500'
                              }`} />
                              <span>{card.status}</span>
                            </span>
                          </td>

                          {/* Actions: Only Delete Button */}
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end">
                              <button
                                onClick={() => handleDeleteCard(card.cardUid)}
                                className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-xl transition-colors cursor-pointer"
                                title="Delete Card"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: CARD & CASH DISPENSES LEDGER */}
      {subTab === 'dispenses' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <CreditCard className="h-5 w-5 text-indigo-600" />
                <span>Card & Cash Dispense Ledger</span>
              </h3>
              <p className="text-xs text-indigo-600 font-medium">
                Live audit of walk-in sales dispensed via customer RFID card taps and attendant cash triggers.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={fetchRfidData}
                disabled={isLoading}
                className="p-2.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl transition-all cursor-pointer text-xs font-bold inline-flex items-center gap-2 font-mono"
                title="Refresh Records"
              >
                <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin text-indigo-600' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>

              <button
                type="button"
                disabled={filteredDispenses.length === 0}
                onClick={handleExportDispensesCSV}
                className="px-3.5 py-2.5 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl transition-all font-black text-xs inline-flex items-center gap-2 cursor-pointer shadow-md shadow-indigo-600/10"
              >
                <Download className="h-4 w-4 stroke-[3px]" />
                <span>Export CSV</span>
              </button>
            </div>
          </div>

          {/* Quick Stats Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-slate-50 border border-slate-200/80 p-3.5 rounded-2xl flex items-center justify-between">
              <div>
                <p className="text-[10px] font-mono font-bold text-slate-400 uppercase">Filtered Dispenses</p>
                <h4 className="text-lg font-black text-slate-900 mt-0.5">{filteredDispenses.length}</h4>
              </div>
              <span className="p-2 bg-indigo-100 text-indigo-700 rounded-xl">
                <CreditCard className="h-4 w-4" />
              </span>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 p-3.5 rounded-2xl flex items-center justify-between">
              <div>
                <p className="text-[10px] font-mono font-bold text-slate-400 uppercase">Volume Dispensed</p>
                <h4 className="text-lg font-black text-blue-600 mt-0.5">{totalDispenseVolumeLitres} L</h4>
              </div>
              <span className="p-2 bg-blue-100 text-blue-700 rounded-xl">
                <Droplets className="h-4 w-4" />
              </span>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 p-3.5 rounded-2xl flex items-center justify-between">
              <div>
                <p className="text-[10px] font-mono font-bold text-slate-400 uppercase">Revenue Collected</p>
                <h4 className="text-lg font-black text-emerald-600 mt-0.5">KES {totalDispenseRevenue.toLocaleString()}</h4>
              </div>
              <span className="p-2 bg-emerald-100 text-emerald-700 rounded-xl">
                <DollarSign className="h-4 w-4" />
              </span>
            </div>
          </div>

          {/* Filters & Search Row */}
          <div className="flex flex-col md:flex-row gap-3 justify-between items-stretch md:items-center bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search transaction ID, card UID, phone number..."
                value={dispenseSearch}
                onChange={(e) => setDispenseSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 font-medium"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setDispenseMethodFilter('ALL')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    dispenseMethodFilter === 'ALL' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  All ({cardDispenses.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDispenseMethodFilter('RFID_CASH')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    dispenseMethodFilter === 'RFID_CASH' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  💳 RFID Taps ({cardDispenses.filter(t => t.paymentMethod === 'RFID_CASH' || t.dispensedVia === 'RFID_TAP').length})
                </button>
                <button
                  type="button"
                  onClick={() => setDispenseMethodFilter('CASH_ATTENDANT')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    dispenseMethodFilter === 'CASH_ATTENDANT' ? 'bg-amber-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  💵 Cash Attendant ({cardDispenses.filter(t => t.paymentMethod === 'CASH_ATTENDANT' || t.paymentMethod === 'CASH').length})
                </button>
              </div>

              {machines.length > 0 && (
                <select
                  value={dispenseMachineFilter}
                  onChange={(e) => setDispenseMachineFilter(e.target.value)}
                  className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer font-mono"
                >
                  <option value="ALL">All ATM Stations</option>
                  {machines.map(m => (
                    <option key={m.machineId} value={m.machineId}>
                      {m.name} ({m.machineId})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Table */}
          {filteredDispenses.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs font-mono space-y-2">
              <CreditCard className="h-8 w-8 mx-auto text-slate-300 stroke-[1.5]" />
              <p>No card or cash dispense transactions recorded yet.</p>
              <p className="text-[11px] text-slate-400">Transactions will automatically appear here when customers tap RFID cards or purchase via cash attendants.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-widest font-mono select-none">
                    <th className="py-3 px-4">Transaction ID</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4">Card / Attendant</th>
                    <th className="py-3 px-4">ATM Machine</th>
                    <th className="py-3 px-4">Customer Phone</th>
                    <th className="py-3 px-4">Dispensed</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {filteredDispenses.map((t) => {
                    const machine = machines.find(m => m.machineId === t.machineId);
                    const matchingCard = cards.find(c => c.cardUid === t.rfidCardUid || (c.cardNumber && c.cardNumber === t.rfidCardUid));
                    const isRfid = t.paymentMethod === 'RFID_CASH' || t.dispensedVia === 'RFID_TAP';
                    const litres = (t.mlDispensed ? t.mlDispensed / 1000 : 0).toFixed(2);

                    return (
                      <tr key={t.transactionId} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4 font-mono font-bold text-indigo-600">
                          {t.transactionId}
                        </td>
                        <td className="py-3 px-4">
                          {isRfid ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg font-mono font-bold text-[10px]">
                              💳 RFID Tap
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-lg font-mono font-bold text-[10px]">
                              💵 Cash Attendant
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-col">
                            <span className="font-mono font-bold text-slate-800 text-[11px]">
                              {t.rfidCardUid || 'Counter Direct'}
                            </span>
                            {matchingCard?.customerName && (
                              <span className="text-[10px] text-indigo-600 font-medium">
                                {matchingCard.customerName}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5">
                            <Cpu className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                            <div>
                              <p className="font-bold text-slate-800 leading-none">{machine?.name || t.machineId}</p>
                              <p className="text-[9px] text-slate-400 font-mono font-bold mt-0.5">{t.machineId}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600">
                          {t.phoneNumber || 'Walk-in'}
                        </td>
                        <td className="py-3 px-4 font-mono font-bold text-blue-600">
                          {litres} L <span className="text-[10px] text-slate-400">({t.mlDispensed || 0} ml)</span>
                        </td>
                        <td className="py-3 px-4 font-mono font-black text-slate-800">
                          KES {t.amount}
                        </td>
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            {t.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-400 font-mono text-[10px]">
                          {new Date(t.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: CASH TOP-UP AUDIT LOGS */}
      {subTab === 'logs' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm">
          <div className="flex justify-between items-center mb-4">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Over-the-Counter Cash Top-up Ledger</h3>
              <p className="text-[10px] text-slate-500 font-medium">Complete audit trail of cash collected by attendants to recharge RFID cards.</p>
            </div>
          </div>

          {topUpLogs.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs font-mono">
              No cash top-ups logged yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-widest font-mono">
                    <th className="py-3 px-4">Log ID</th>
                    <th className="py-3 px-4">Card UID</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4">Attendant</th>
                    <th className="py-3 px-4">Time</th>
                    <th className="py-3 px-4">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {topUpLogs.map((log) => (
                    <tr key={log.topUpId} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-indigo-600">{log.topUpId}</td>
                      <td className="py-3 px-4 font-mono font-bold">{log.cardUid}</td>
                      <td className="py-3 px-4 font-mono font-black text-emerald-600">KES {log.amount}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase bg-slate-100 text-slate-700 border border-slate-200">
                          {log.paymentMethod}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-medium">{log.performedBy}</td>
                      <td className="py-3 px-4 text-slate-400 font-mono text-[10px]">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-slate-500 text-[11px]">{log.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* -------------------------------------------------------------
          MODAL: ISSUE NEW RFID CARD
          ------------------------------------------------------------- */}
      {showIssueModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-lg p-6 shadow-2xl relative text-left">
            <button
              onClick={() => setShowIssueModal(false)}
              className="absolute top-4 right-4 p-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-400 hover:text-slate-600 rounded-lg transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="p-3 bg-indigo-50 text-indigo-600 rounded-2xl border border-indigo-100">
                <CreditCard className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">Issue / Register RFID Card</h3>
                <p className="text-xs text-indigo-600 font-medium">Link a physical RFID card or keychain tag to a customer wallet or attendant.</p>
              </div>
            </div>

            <form onSubmit={handleIssueCard} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Card UID / Tag Hex Code*
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 04A1B2C3D4"
                    value={newCard.cardUid}
                    onChange={(e) => setNewCard({ ...newCard, cardUid: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Display Card Number
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. KORA-8842"
                    value={newCard.cardNumber}
                    onChange={(e) => setNewCard({ ...newCard, cardNumber: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                  Card Type / Usage Role*
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setNewCard({ ...newCard, cardType: 'CUSTOMER' })}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                      newCard.cardType === 'CUSTOMER'
                        ? 'border-indigo-600 bg-indigo-50/50 text-indigo-900 font-bold'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-black text-xs">Customer Prepaid Card</div>
                    <p className="text-[10px] text-slate-500 mt-0.5">Prepaid cash wallet for frequent milk customers.</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setNewCard({ ...newCard, cardType: 'MASTER_ATTENDANT' })}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                      newCard.cardType === 'MASTER_ATTENDANT'
                        ? 'border-amber-600 bg-amber-50/50 text-amber-900 font-bold'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-black text-xs">Master Attendant Card</div>
                    <p className="text-[10px] text-slate-500 mt-0.5">Attendant card to dispense for walk-in cash customers.</p>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Customer Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Mama Kevin"
                    value={newCard.customerName}
                    onChange={(e) => setNewCard({ ...newCard, customerName: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 0712345678"
                    value={newCard.customerPhone}
                    onChange={(e) => setNewCard({ ...newCard, customerPhone: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono"
                  />
                </div>
              </div>

              {newCard.cardType === 'CUSTOMER' && (
                <div>
                  <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-1 font-mono">
                    Initial Cash Loaded (KES)
                  </label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 200"
                    value={newCard.initialBalance}
                    onChange={(e) => setNewCard({ ...newCard, initialBalance: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-xl text-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-100 focus:border-emerald-600 font-mono font-bold"
                  />
                </div>
              )}

              {newCard.cardType === 'CUSTOMER' ? (
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Machine Compatibility & Network Access
                  </label>
                  <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-start gap-2.5">
                    <Globe className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-extrabold text-emerald-950">Universal Roaming (Any Milk ATM)</p>
                      <p className="text-[11px] text-emerald-800 mt-0.5 leading-relaxed">
                        This customer card will work seamlessly on all {machines.length} milk ATMs in your fleet with zero machine locking.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Assigned Primary ATM Station (Optional)
                  </label>
                  <select
                    value={newCard.assignedMachineId}
                    onChange={(e) => setNewCard({ ...newCard, assignedMachineId: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600"
                  >
                    <option value="">-- All Stations (Universal Attendant) --</option>
                    {machines.map(m => (
                      <option key={m.machineId} value={m.machineId}>
                        {m.name} ({m.location})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowIssueModal(false)}
                  className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-xl hover:from-indigo-500 hover:to-blue-500 transition-all font-black uppercase tracking-wider shadow-md shadow-indigo-600/10 cursor-pointer"
                >
                  {isSubmitting ? 'Registering...' : 'Save & Issue Card'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* -------------------------------------------------------------
          MODAL: CASH TOP-UP
          ------------------------------------------------------------- */}
      {showTopUpModal && selectedCardForTopUp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md p-6 shadow-2xl relative text-left">
            <button
              onClick={() => setShowTopUpModal(false)}
              className="absolute top-4 right-4 p-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-400 hover:text-slate-600 rounded-lg transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="p-3 bg-emerald-50 text-emerald-600 rounded-2xl border border-emerald-100">
                <DollarSign className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">Recharge RFID Card Balance</h3>
                <p className="text-xs text-emerald-600 font-medium">Receive cash at kiosk counter and credit customer card instantly.</p>
              </div>
            </div>

            <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 mb-4 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">Card:</span>
                <span className="font-bold text-slate-800">{selectedCardForTopUp.cardNumber || selectedCardForTopUp.cardUid}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Customer:</span>
                <span className="font-bold text-slate-800">{selectedCardForTopUp.customerName || 'Anonymous'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Current Balance:</span>
                <span className="font-black text-slate-900 font-mono">KES {selectedCardForTopUp.balance}</span>
              </div>
            </div>

            <form onSubmit={handleTopUpSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                  Top-Up Amount (KES)*
                </label>
                <div className="grid grid-cols-4 gap-2 mb-2">
                  {['100', '200', '500', '1000'].map(val => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTopUpAmount(val)}
                      className={`py-1.5 rounded-xl border text-xs font-mono font-bold transition-all cursor-pointer ${
                        topUpAmount === val 
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800 font-black' 
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      +{val}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  required
                  min="10"
                  value={topUpAmount}
                  onChange={(e) => setTopUpAmount(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-100 focus:border-emerald-600 font-mono font-bold text-sm"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                  Payment Method Received
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setTopUpPaymentMethod('CASH')}
                    className={`p-2.5 rounded-xl border text-center font-bold transition-all cursor-pointer ${
                      topUpPaymentMethod === 'CASH'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Cash in Hand
                  </button>
                  <button
                    type="button"
                    onClick={() => setTopUpPaymentMethod('MPESA')}
                    className={`p-2.5 rounded-xl border text-center font-bold transition-all cursor-pointer ${
                      topUpPaymentMethod === 'MPESA'
                        ? 'border-teal-600 bg-teal-50 text-teal-900'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    M-Pesa to Attendant
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                  Audit Notes (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Cash received by John at kiosk desk"
                  value={topUpNotes}
                  onChange={(e) => setTopUpNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-100 focus:border-emerald-600"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowTopUpModal(false)}
                  className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-xl hover:from-emerald-500 hover:to-teal-500 transition-all font-black uppercase tracking-wider shadow-md shadow-emerald-600/10 cursor-pointer"
                >
                  {isSubmitting ? 'Processing...' : `Confirm Top-Up (KES ${topUpAmount})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: CUSTOMER SELF-SERVICE M-PESA TOP-UP (ZERO ATTENDANT NEEDED) */}
      {showSelfTopUpModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-emerald-100 animate-scale-in">
            <div className="flex justify-between items-center mb-4">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl border border-emerald-100">
                  <Smartphone className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base">Customer Self-Service Top-Up</h3>
                  <p className="text-[10px] text-emerald-600 font-mono font-bold">Direct M-Pesa Recharge · No Attendant Required</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowSelfTopUpModal(false);
                  setSelfTopUpResult(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {selfTopUpResult ? (
              <div className="space-y-4 py-2">
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-center space-y-2">
                  <div className="w-12 h-12 bg-emerald-600 text-white rounded-full flex items-center justify-center mx-auto shadow-md shadow-emerald-600/20">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                  <h4 className="font-extrabold text-emerald-950 text-sm">M-Pesa STK Prompt Dispatched!</h4>
                  <p className="text-xs text-emerald-800 leading-relaxed">
                    {selfTopUpResult.message || 'M-Pesa STK push initiated successfully.'}
                  </p>
                  <div className="bg-white/80 p-3 rounded-xl border border-emerald-100 text-xs font-mono space-y-1 mt-2">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Card:</span>
                      <span className="font-bold text-slate-900">{selfTopUpResult.card?.cardNumber || selfTopUpResult.card?.cardUid}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Updated Balance:</span>
                      <span className="font-black text-emerald-600 text-sm">KES {selfTopUpResult.card?.balance}</span>
                    </div>
                  </div>
                </div>

                <div className="p-3 bg-blue-50 border border-blue-100 rounded-xl text-[11px] text-blue-800 flex items-start gap-2">
                  <Sparkles className="h-4 w-4 shrink-0 text-blue-600 mt-0.5" />
                  <span>The card is now funded! The customer can simply tap their RFID card on any Korapay ATM nozzle to dispense milk 24/7.</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowSelfTopUpModal(false);
                    setSelfTopUpResult(null);
                  }}
                  className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-all cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleCustomerSelfTopUp} className="space-y-4 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Select or Enter RFID Card Number / Tag UID*
                  </label>
                  {cards.filter(c => c.cardType === 'CUSTOMER').length > 0 && (
                    <select
                      value={selfTopUpCardId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelfTopUpCardId(val);
                        const found = cards.find(c => c.cardNumber === val || c.cardUid === val);
                        if (found && found.customerPhone) {
                          setSelfTopUpPhone(found.customerPhone);
                        }
                      }}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 mb-2 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono text-xs cursor-pointer"
                    >
                      <option value="">-- Choose from your customer cards or enter below --</option>
                      {cards.filter(c => c.cardType === 'CUSTOMER').map(c => (
                        <option key={c.cardUid} value={c.cardNumber || c.cardUid}>
                          {c.cardNumber || c.cardUid} — {c.customerName || 'Anonymous'} (Balance: KES {c.balance})
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="text"
                    required
                    placeholder="e.g. KORA-8842 or 04B32A892F"
                    value={selfTopUpCardId}
                    onChange={(e) => setSelfTopUpCardId(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-100 focus:border-emerald-600 font-mono uppercase"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Customer M-Pesa Phone Number*
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Enter phone (e.g. 07XXXXXXXX or 254XXXXXXXX)"
                    value={selfTopUpPhone}
                    onChange={(e) => setSelfTopUpPhone(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-100 focus:border-emerald-600 font-mono"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">
                    The STK Push PIN prompt will pop up on this phone directly.
                  </p>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                    Top-Up Amount (KES)*
                  </label>
                  <div className="grid grid-cols-4 gap-2 mb-2">
                    {['50', '100', '200', '500'].map(val => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setSelfTopUpAmount(val)}
                        className={`py-1.5 rounded-xl border text-xs font-mono font-bold transition-all cursor-pointer ${
                          selfTopUpAmount === val 
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800 font-black' 
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        +{val}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    required
                    min="10"
                    value={selfTopUpAmount}
                    onChange={(e) => setSelfTopUpAmount(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-100 focus:border-emerald-600 font-mono font-bold text-sm"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowSelfTopUpModal(false)}
                    className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSelfTopUpLoading}
                    className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-xl hover:from-emerald-500 hover:to-teal-500 transition-all font-black uppercase tracking-wider shadow-md shadow-emerald-600/10 cursor-pointer flex items-center gap-2"
                  >
                    {isSelfTopUpLoading ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        <span>Sending Prompt...</span>
                      </>
                    ) : (
                      <>
                        <Smartphone className="h-3.5 w-3.5" />
                        <span>Send M-Pesa Prompt</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL 4: CARD QR CODE PASS & PRINT BADGE */}
      {selectedCardForQr && (
        <CardQrBadgeModal
          card={selectedCardForQr}
          onClose={() => setSelectedCardForQr(null)}
        />
      )}
    </div>
  );
}
