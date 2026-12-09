import React, { useState, useEffect } from 'react';
import { 
  Calendar, Search, Filter, RefreshCw, DollarSign, 
  Cpu, Phone, CheckCircle2, AlertCircle, Clock, 
  HelpCircle, Activity, Download, ArrowUpDown, ChevronLeft, ChevronRight,
  Database, Smartphone
} from 'lucide-react';
import { Transaction, Machine } from '../types';
import { maskPhoneNumber } from '../utils';

interface TransactionHistoryProps {
  authToken: string;
  initialMachines?: Machine[];
  userRole?: string;
}

export default function TransactionHistory({ authToken, initialMachines, userRole }: TransactionHistoryProps) {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [machines, setMachines] = useState<Machine[]>(initialMachines || []);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filter States
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [machineFilter, setMachineFilter] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  
  // Sort State
  const [sortField, setSortField] = useState<'createdAt' | 'amount' | 'mlDispensed'>('createdAt');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 8;

  const fetchTransactionsAndMachines = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const headers = { 'Authorization': `Bearer ${authToken}` };
      
      const requests: [Promise<Response>, Promise<Response>?] = [
        fetch('/api/transactions', { headers })
      ];

      // If we don't have initial machines list, fetch it too
      if (!initialMachines || initialMachines.length === 0) {
        requests.push(fetch('/api/machines', { headers }));
      }

      const [txsRes, machinesRes] = await Promise.all(requests);

      if (!txsRes.ok) {
        throw new Error(`Failed to fetch transactions (${txsRes.status})`);
      }

      const txsData = await txsRes.json();
      // Only include M-Pesa transactions in the M-Pesa Payment Ledger (Cash & RFID taps live in Cash & RFID Wallets)
      const mpesaTxs = (Array.isArray(txsData) ? txsData : []).filter((t: any) => 
        t.paymentMethod !== 'RFID_CASH' && 
        t.paymentMethod !== 'CASH_ATTENDANT' && 
        t.paymentMethod !== 'CASH' &&
        t.dispensedVia !== 'RFID_TAP'
      );
      setTransactions(mpesaTxs);

      if (machinesRes) {
        if (machinesRes.ok) {
          const machinesData = await machinesRes.json();
          setMachines(machinesData);
        } else {
          console.warn('Could not populate machines list for filtering list.');
        }
      }
    } catch (err: any) {
      console.error('[TransactionHistory Fetch Error]', err);
      setError(err.message || 'Unable to load payment history logs. Make sure the server is healthy.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchTransactionsAndMachines();
  }, [authToken]);

  // Handle Sort Toggle
  const handleSort = (field: 'createdAt' | 'amount' | 'mlDispensed') => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
    setCurrentPage(1);
  };

  // Clear filters
  const handleClearFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setMachineFilter('ALL');
    setStartDate('');
    setEndDate('');
    setCurrentPage(1);
  };

  // Main Filter Logic
  const filteredTransactions = transactions.filter(t => {
    // 1. Text Search query (Transaction ID, Receipt Number, Phone Number)
    const normalizedSearch = search.toLowerCase();
    const matchesSearch = 
      t.transactionId.toLowerCase().includes(normalizedSearch) ||
      (t.mpesaReceiptNumber || '').toLowerCase().includes(normalizedSearch) ||
      t.phoneNumber.includes(normalizedSearch);

    // 2. Status Selector Filter
    const matchesStatus = statusFilter === 'ALL' || t.status === statusFilter;

    // 3. Machine ID Filter
    const matchesMachine = machineFilter === 'ALL' || t.machineId === machineFilter;

    // 4. Date Range Filter
    let matchesDate = true;
    if (startDate || endDate) {
      const txTime = new Date(t.createdAt).getTime();
      
      if (startDate) {
        const startMs = new Date(startDate + 'T00:00:00').getTime();
        if (txTime < startMs) matchesDate = false;
      }
      
      if (endDate) {
        // Include the entire end day
        const endMs = new Date(endDate + 'T23:59:59').getTime();
        if (txTime > endMs) matchesDate = false;
      }
    }

    return matchesSearch && matchesStatus && matchesMachine && matchesDate;
  });

  // Sort Logic
  const sortedTransactions = [...filteredTransactions].sort((a, b) => {
    let rawA: any;
    let rawB: any;

    if (sortField === 'createdAt') {
      rawA = new Date(a.createdAt).getTime();
      rawB = new Date(b.createdAt).getTime();
    } else {
      rawA = a[sortField] || 0;
      rawB = b[sortField] || 0;
    }

    if (rawA < rawB) return sortDirection === 'asc' ? -1 : 1;
    if (rawA > rawB) return sortDirection === 'asc' ? 1 : -1;
    return 0;
  });

  // Pagination bounds
  const totalItems = sortedTransactions.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage) || 1;
  const paginatedTransactions = sortedTransactions.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  // Run-time Live Aggregations / Metrics for Filtered Dataset
  const statsFiltered = React.useMemo(() => {
    const totalAmount = filteredTransactions.reduce((acc, t) => acc + (t.status === 'COMPLETED' || t.status === 'PAID' || t.status === 'DISPENSED' ? t.amount : 0), 0);
    const totalVolume = filteredTransactions.reduce((acc, t) => acc + (t.mlDispensed || 0), 0);
    const completedCount = filteredTransactions.filter(t => t.status === 'COMPLETED' || t.status === 'DISPENSED').length;
    const successRate = filteredTransactions.length > 0 
      ? Math.round((completedCount / filteredTransactions.length) * 100) 
      : 0;

    const saasTxCount = filteredTransactions.filter(t => t.status === 'COMPLETED' || t.status === 'PAID' || t.status === 'DISPENSED').length;
    const saasFeesCollected = saasTxCount * 3.0;

    return {
      totalAmount,
      totalVolumeLitres: (totalVolume / 1000).toFixed(2),
      successRate,
      totalCount: filteredTransactions.length,
      saasTxCount,
      saasFeesCollected
    };
  }, [filteredTransactions]);

  // Export current view data as simple CSV helper
  const handleExportCSV = () => {
    if (filteredTransactions.length === 0) return;
    
    const headers = ['Transaction ID', 'Machine ID', 'Mpesa Receipt', 'Phone Number', 'Amount (KES)', 'Status', 'Dispensed (ml)', 'Date'];
    const rows = filteredTransactions.map(t => [
      t.transactionId,
      t.machineId,
      t.mpesaReceiptNumber || 'N/A',
      t.phoneNumber,
      t.amount,
      t.status,
      t.mlDispensed || 0,
      new Date(t.createdAt).toISOString()
    ]);

    const csvContent = "data:text/csv;charset=utf-8," 
      + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `payment_audit_export_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      
      {/* Tab Branding Title Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            <Database className="h-5 w-5 text-indigo-600" />
            <span>M-Pesa Payments Ledger</span>
          </h2>
          <p className="text-xs text-indigo-600 font-medium font-sans">
            Audit verified Lipa Na M-Pesa STK Push payments, Safaricom receipt codes, and automated machine vending triggers.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button 
            type="button"
            onClick={fetchTransactionsAndMachines}
            className="p-2.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl transition-all cursor-pointer shadow-sm text-xs font-bold inline-flex items-center gap-2 font-mono"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh Data</span>
          </button>

          <button 
            type="button"
            disabled={filteredTransactions.length === 0}
            onClick={handleExportCSV}
            className="px-3.5 py-2.5 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl transition-all font-black text-xs inline-flex items-center gap-2 cursor-pointer shadow-md shadow-indigo-600/10"
          >
            <Download className="h-4 w-4 stroke-[3px]" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Dynamic aggregation summary cards of current selection */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm hover:border-indigo-150 transition-colors">
          <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider font-mono">Filtered Records</p>
          <div className="flex items-baseline gap-1.5 mt-2">
            <h4 className="text-lg font-black text-slate-900 font-mono">{statsFiltered.totalCount}</h4>
            <span className="text-[10px] text-slate-400 font-bold font-mono">of {transactions.length} items</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm hover:border-indigo-150 transition-colors">
          <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider font-mono">Revenue Generated</p>
          <div className="flex items-baseline gap-1 mt-2">
            <span className="text-xs font-bold text-slate-450 font-mono">KES</span>
            <h4 className="text-lg font-black text-indigo-600 font-mono">{statsFiltered.totalAmount.toLocaleString()}</h4>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm hover:border-indigo-150 transition-colors">
          <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider font-mono">Volume Dispensed</p>
          <div className="flex items-baseline gap-1 mt-2">
            <h4 className="text-lg font-black text-slate-900 font-mono">{statsFiltered.totalVolumeLitres}</h4>
            <span className="text-[10px] text-slate-400 font-bold font-mono">Litres</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm hover:border-indigo-150 transition-colors">
          <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider font-mono">Terminal Succ. rate</p>
          <div className="flex items-baseline gap-1.5 mt-2">
            <h4 className="text-lg font-black text-emerald-700 font-mono">{statsFiltered.successRate}%</h4>
            <span className="text-[9px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded font-black uppercase font-mono tracking-widest leading-none">Healthy</span>
          </div>
        </div>

        <div className="bg-indigo-50/50 border border-indigo-200 rounded-2xl p-4 shadow-sm hover:border-indigo-350 transition-colors">
          <p className="text-[10px] font-extrabold text-indigo-600 uppercase tracking-wider font-mono">Transaction Fees</p>
          <div className="flex items-baseline gap-1 mt-2">
            <span className="text-xs font-bold text-indigo-500 font-mono">KES</span>
            <h4 className="text-lg font-black text-indigo-700 font-mono">{statsFiltered.saasFeesCollected.toLocaleString(undefined, { minimumFractionDigits: 2 })}</h4>
          </div>
        </div>
      </div>

      {/* Advanced Filter Toolbox */}
      <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 text-slate-900 text-xs font-bold">
            <Filter className="h-4 w-4 text-indigo-600" />
            <span>Search & Criteria Filters</span>
          </div>
          {(search || statusFilter !== 'ALL' || machineFilter !== 'ALL' || startDate || endDate) && (
            <button
              onClick={handleClearFilters}
              className="text-[11px] text-indigo-600 hover:text-indigo-800 font-mono font-bold transition-colors cursor-pointer"
            >
              Clear All Filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          {/* Text Search input */}
          <div className="md:col-span-4 space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block font-mono">Reference Search</label>
            <div className="relative">
              <input
                type="text"
                placeholder="ID, receipt, or phone..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
                className="w-full pl-8 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 font-bold placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono"
              />
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            </div>
          </div>

          {/* Payment Status */}
          <div className="md:col-span-2 space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block font-mono">Payment Status</label>
            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 font-bold focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 cursor-pointer"
            >
              <option value="ALL">All Statuses</option>
              <option value="REQUESTED">REQUESTED</option>
              <option value="PENDING">PENDING</option>
              <option value="PAID">PAID</option>
              <option value="DISPENSED">DISPENSED</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="FAILED">FAILED</option>
            </select>
          </div>

          {/* Machine Filter select */}
          <div className="md:col-span-2 space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block font-mono">Station Unit</label>
            <select
              value={machineFilter}
              onChange={(e) => { setMachineFilter(e.target.value); setCurrentPage(1); }}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 font-bold focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 cursor-pointer"
            >
              <option value="ALL">All Stations</option>
              {machines.map(m => (
                <option key={m.machineId} value={m.machineId}>{m.name || m.machineId}</option>
              ))}
            </select>
          </div>

          {/* Start Date */}
          <div className="md:col-span-2 space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block font-mono">From Date</label>
            <div className="relative">
              <input
                type="date"
                value={startDate}
                onChange={(e) => { setStartDate(e.target.value); setCurrentPage(1); }}
                className="w-full pl-3 pr-2 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 cursor-pointer"
              />
            </div>
          </div>

          {/* End Date */}
          <div className="md:col-span-2 space-y-1">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block font-mono">To Date</label>
            <div className="relative">
              <input
                type="date"
                value={endDate}
                onChange={(e) => { setEndDate(e.target.value); setCurrentPage(1); }}
                className="w-full pl-3 pr-2 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 cursor-pointer"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Data Presentation Layout */}
      {error && (
        <div className="p-4 bg-red-50 border border-red-250 rounded-2xl flex gap-3 text-red-700 text-xs font-mono">
          <AlertCircle className="h-5 w-5 text-red-600 shrink-0" />
          <p className="font-bold">{error}</p>
        </div>
      )}

      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-3xl h-80 flex flex-col items-center justify-center gap-3 shadow-sm">
          <svg className="animate-spin h-7 w-7 text-indigo-600" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          <span className="text-xs text-slate-500 font-bold font-mono">Synchronizing transaction ledger audits...</span>
        </div>
      ) : filteredTransactions.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-3xl h-80 flex flex-col items-center justify-center gap-2 text-center p-6 shadow-sm">
          <div className="h-10 w-10 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-center text-slate-400">
            <Filter className="h-5 w-5" />
          </div>
          <h3 className="text-xs font-bold text-slate-900 mt-2">No Matching Transactions</h3>
          <p className="text-[10px] text-slate-500 max-w-xs font-medium">
            We couldn't locate any payment logs matching your exact filters. Try updating your criteria or date ranges.
          </p>
          <button 
            onClick={handleClearFilters}
            className="mt-3.5 px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-all cursor-pointer font-mono"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-widest select-none font-mono">
                  <th className="py-3.5 px-4">Transaction ID</th>
                  <th className="py-3.5 px-4">Station ID</th>
                  <th className="py-3.5 px-4">M-Pesa Receipt</th>
                  <th className="py-3.5 px-4">Customer Phone</th>
                  <th className="py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors" onClick={() => handleSort('amount')}>
                    <div className="flex items-center gap-1">
                      <span>Amount</span>
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="py-3.5 px-4 font-mono">SaaS Fee</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors" onClick={() => handleSort('mlDispensed')}>
                    <div className="flex items-center gap-1">
                      <span>Dispensed</span>
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors" onClick={() => handleSort('createdAt')}>
                    <div className="flex items-center gap-1">
                      <span>Timestamp</span>
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {paginatedTransactions.map(t => {
                  const mName = machines.find(m => m.machineId === t.machineId)?.name || t.machineId;
                  return (
                    <tr key={t.transactionId} className="hover:bg-slate-50 transition-colors">
                      {/* Transaction ID */}
                      <td className="py-3.5 px-4 font-mono font-bold text-indigo-600">
                        {t.transactionId}
                      </td>

                      {/* Machine info */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          <Cpu className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <div>
                            <p className="font-bold text-slate-900 leading-none">{mName}</p>
                            {userRole === 'admin' && (
                              <p className="text-[9px] text-slate-400 font-mono font-bold mt-0.5">{t.machineId}</p>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* M-Pesa Receipt Code */}
                      <td className="py-3.5 px-4 font-mono">
                        {t.mpesaReceiptNumber ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg font-mono font-bold text-xs">
                            <Smartphone className="h-3 w-3 text-emerald-600 shrink-0" />
                            <span>{t.mpesaReceiptNumber}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-400 italic text-[10px] font-medium font-mono">
                            <Clock className="h-3 w-3 text-slate-400" />
                            Awaiting Push callback
                          </span>
                        )}
                      </td>

                      {/* Phone number */}
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-600">
                        <div className="flex items-center gap-1.5 select-all">
                          <Phone className="h-3 w-3 text-slate-400" />
                          <span>{maskPhoneNumber(t.phoneNumber.startsWith('+') ? t.phoneNumber : `+${t.phoneNumber}`)}</span>
                        </div>
                      </td>

                      {/* Amount */}
                      <td className="py-3.5 px-4 font-mono font-black text-slate-900">
                        KES {t.amount}
                      </td>

                      {/* SaaS Fee */}
                      <td className="py-3.5 px-4 font-mono font-bold">
                        {t.status === 'COMPLETED' || t.status === 'PAID' || t.status === 'DISPENSED' ? (
                          <span className="text-indigo-600 font-extrabold">KES 3.00</span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <div>
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                            t.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                            t.status === 'PAID' ? 'bg-teal-50 text-teal-700 border-teal-200' :
                            t.status === 'PENDING' ? 'bg-amber-50 text-amber-700 border-amber-200 animate-pulse' :
                            t.status === 'FAILED' ? 'bg-red-50 text-red-700 border-red-200' :
                            'bg-slate-50 text-slate-700 border-slate-200'
                          }`}>
                            <span className={`w-1 h-1 rounded-full ${
                              t.status === 'COMPLETED' ? 'bg-emerald-500' :
                              t.status === 'PAID' ? 'bg-teal-500' :
                              t.status === 'PENDING' ? 'bg-amber-500' :
                              t.status === 'FAILED' ? 'bg-red-500' :
                              'bg-slate-400'
                            }`} />
                            {t.status}
                          </span>
                          {t.errorReason && (
                            <p className="text-[9px] text-red-550 font-bold mt-0.5 truncate max-w-[150px]" title={t.errorReason}>{t.errorReason}</p>
                          )}
                        </div>
                      </td>

                      {/* Volume Dispensed */}
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-700">
                        {t.mlDispensed ? `${t.mlDispensed}ml` : <span className="text-slate-400">-</span>}
                      </td>

                      {/* Date */}
                      <td className="py-3.5 px-4 text-slate-400 font-mono text-[10px] font-semibold">
                        {new Date(t.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Custom Elegant Table Pagination footer */}
          <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex items-center justify-between text-xs text-slate-500 font-mono">
            <span className="font-medium">
              Showing <b className="text-slate-800">{Math.min(totalItems, (currentPage - 1) * itemsPerPage + 1)}-{Math.min(totalItems, currentPage * itemsPerPage)}</b> of <b className="text-slate-800">{totalItems}</b> items
            </span>

            <div className="flex items-center gap-1 text-xs font-bold">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                className="p-1 px-2.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer inline-flex items-center gap-1 rounded-lg"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Prev</span>
              </button>

              <div className="px-2.5 text-slate-700 font-bold">
                Page {currentPage} of {totalPages}
              </div>

              <button
                type="button"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                className="p-1 px-2.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer inline-flex items-center gap-1 rounded-lg"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
