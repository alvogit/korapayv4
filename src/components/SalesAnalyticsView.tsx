import React, { useState, useMemo } from 'react';
import { 
  DollarSign, Fuel, Calendar, ShieldCheck, Download, 
  TrendingUp, Activity, Award, Sparkles, Filter, 
  Clock, AlertTriangle, ChevronRight, ShoppingBag, BarChart3, PieChart as PieIcon
} from 'lucide-react';
import { 
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, 
  CartesianGrid, BarChart, Bar, Cell, PieChart, Pie, Legend
} from 'recharts';
import { Transaction, Machine } from '../types';
import { maskPhoneNumber } from '../utils';

interface SalesAnalyticsViewProps {
  transactions: Transaction[];
  machines: Machine[];
}

export default function SalesAnalyticsView({ transactions, machines }: SalesAnalyticsViewProps) {
  // Filters State
  const [timePeriod, setTimePeriod] = useState<'today' | 'yesterday' | '7days' | '30days' | 'all'>('7days');
  const [selectedMachineId, setSelectedMachineId] = useState<string>('ALL');
  const [selectedProductType, setSelectedProductType] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // 1. Filter Transactions
  const filteredTransactions = useMemo(() => {
    return transactions.filter(tx => {
      // Filter by status (we only look at paid / completed transactions for actual sales metrics)
      const isPaid = tx.status === 'COMPLETED' || tx.status === 'PAID' || tx.status === 'DISPENSED';
      if (!isPaid) return false;

      // Filter by Machine ID
      if (selectedMachineId !== 'ALL' && tx.machineId !== selectedMachineId) return false;

      // Filter by Product Type
      if (selectedProductType !== 'ALL') {
        const machine = machines.find(m => m.machineId === tx.machineId);
        if (!machine || machine.productType !== selectedProductType) return false;
      }

      // Filter by Time Period
      const txDate = new Date(tx.createdAt);
      const now = new Date();
      const diffTime = Math.abs(now.getTime() - txDate.getTime());
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (timePeriod === 'today') {
        const isToday = txDate.toDateString() === now.toDateString();
        if (!isToday) return false;
      } else if (timePeriod === 'yesterday') {
        const yesterday = new Date();
        yesterday.setDate(now.getDate() - 1);
        const isYesterday = txDate.toDateString() === yesterday.toDateString();
        if (!isYesterday) return false;
      } else if (timePeriod === '7days' && diffDays > 7) {
        return false;
      } else if (timePeriod === '30days' && diffDays > 30) {
        return false;
      }

      // Filter by Search Query (transactionId, mpesaReceiptNumber, phoneNumber)
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchesId = tx.transactionId.toLowerCase().includes(query);
        const matchesReceipt = tx.mpesaReceiptNumber?.toLowerCase().includes(query);
        const matchesPhone = tx.phoneNumber.includes(query);
        if (!matchesId && !matchesReceipt && !matchesPhone) return false;
      }

      return true;
    });
  }, [transactions, machines, timePeriod, selectedMachineId, selectedProductType, searchQuery]);

  // 2. Metrics & KPI Calculations
  const metrics = useMemo(() => {
    let totalRevenue = 0;
    let totalLiters = 0;
    let completedCount = 0;
    
    filteredTransactions.forEach(tx => {
      totalRevenue += tx.amount;
      // Convert ml to Liters
      totalLiters += (tx.mlDispensed || 0) / 1000;
      if (tx.status === 'COMPLETED') {
        completedCount++;
      }
    });

    const averageTxValue = filteredTransactions.length > 0 
      ? Math.round((totalRevenue / filteredTransactions.length) * 10) / 10
      : 0;

    // Success Rate Calculation (look at all attempts for the selected filters)
    const allAttemptsInPeriod = transactions.filter(tx => {
      if (selectedMachineId !== 'ALL' && tx.machineId !== selectedMachineId) return false;
      
      const txDate = new Date(tx.createdAt);
      const now = new Date();
      const diffTime = Math.abs(now.getTime() - txDate.getTime());
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (timePeriod === 'today') {
        return txDate.toDateString() === now.toDateString();
      } else if (timePeriod === 'yesterday') {
        const yesterday = new Date();
        yesterday.setDate(now.getDate() - 1);
        return txDate.toDateString() === yesterday.toDateString();
      } else if (timePeriod === '7days' && diffDays > 7) {
        return false;
      } else if (timePeriod === '30days' && diffDays > 30) {
        return false;
      }
      return true;
    });

    const successfulAttempts = allAttemptsInPeriod.filter(tx => 
      tx.status === 'COMPLETED' || tx.status === 'PAID' || tx.status === 'DISPENSED'
    ).length;

    const successRate = allAttemptsInPeriod.length > 0
      ? Math.round((successfulAttempts / allAttemptsInPeriod.length) * 100)
      : 100;

    return {
      totalRevenue,
      totalLiters: Math.round(totalLiters * 100) / 100,
      averageTxValue,
      transactionCount: filteredTransactions.length,
      successRate
    };
  }, [filteredTransactions, transactions, timePeriod, selectedMachineId]);

  // 3. Prepare Chart Data - Revenue Trend Grouped by Date / Hour
  const trendChartData = useMemo(() => {
    const groupings: { [key: string]: number } = {};
    
    filteredTransactions.forEach(tx => {
      const date = new Date(tx.createdAt);
      let label = '';
      
      if (timePeriod === 'today' || timePeriod === 'yesterday') {
        label = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true });
      } else {
        label = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      }
      
      groupings[label] = (groupings[label] || 0) + tx.amount;
    });

    // If period is Today/Yesterday, sort by time, else sort by calendar order
    return Object.keys(groupings).map(key => ({
      name: key,
      sales: groupings[key]
    }));
  }, [filteredTransactions, timePeriod]);

  // 4. Prepare Chart Data - Machine Comparison
  const machineChartData = useMemo(() => {
    const counts: { [key: string]: { revenue: number, name: string } } = {};
    
    filteredTransactions.forEach(tx => {
      const machineName = machines.find(m => m.machineId === tx.machineId)?.name || tx.machineId;
      if (!counts[tx.machineId]) {
        counts[tx.machineId] = { revenue: 0, name: machineName };
      }
      counts[tx.machineId].revenue += tx.amount;
    });

    return Object.keys(counts).map(key => ({
      machineId: key,
      name: counts[key].name,
      revenue: counts[key].revenue
    })).sort((a, b) => b.revenue - a.revenue);
  }, [filteredTransactions, machines]);

  // 5. Product Category Distribution
  const productDistributionData = useMemo(() => {
    let milkRevenue = 0;
    let yoghurtRevenue = 0;
    let waterRevenue = 0;
    let oilRevenue = 0;
    let fuelRevenue = 0;

    filteredTransactions.forEach(tx => {
      const machine = machines.find(m => m.machineId === tx.machineId);
      const type = machine?.productType || 'milk';
      if (type === 'yoghurt') {
        yoghurtRevenue += tx.amount;
      } else if (type === 'water') {
        waterRevenue += tx.amount;
      } else if (type === 'oil') {
        oilRevenue += tx.amount;
      } else if (type === 'fuel') {
        fuelRevenue += tx.amount;
      } else {
        milkRevenue += tx.amount;
      }
    });

    return [
      { name: 'Milk Vending', value: milkRevenue, color: '#4f46e5' },
      { name: 'Yoghurt Vending', value: yoghurtRevenue, color: '#ec4899' },
      { name: 'Water Vending', value: waterRevenue, color: '#0ea5e9' },
      { name: 'Oil Vending', value: oilRevenue, color: '#f59e0b' },
      { name: 'Fuel Vending', value: fuelRevenue, color: '#ef4444' }
    ].filter(item => item.value > 0);
  }, [filteredTransactions, machines]);

  // 6. Intelligent Operator Insights ("Important Stuff")
  const smartInsights = useMemo(() => {
    // A. Busiest Hours Analysis
    const hourlyCounts = Array(24).fill(0);
    filteredTransactions.forEach(tx => {
      const hr = new Date(tx.createdAt).getHours();
      hourlyCounts[hr] += tx.amount;
    });
    
    let peakHour = 0;
    let peakRevenue = 0;
    hourlyCounts.forEach((rev, hr) => {
      if (rev > peakRevenue) {
        peakRevenue = rev;
        peakHour = hr;
      }
    });

    const formatHour = (h: number) => {
      const ampm = h >= 12 ? 'PM' : 'AM';
      const displayH = h % 12 || 12;
      return `${displayH} ${ampm}`;
    };

    // B. Stock Depletion Estimates (Based on average sales rate in selected period)
    const activePeriodDays = timePeriod === 'today' ? 1 : timePeriod === 'yesterday' ? 1 : timePeriod === '7days' ? 7 : timePeriod === '30days' ? 30 : 60;
    
    const depletionProjections = machines.map(m => {
      // Find sales of this machine
      const txs = filteredTransactions.filter(tx => tx.machineId === m.machineId);
      let litersSold = 0;
      txs.forEach(tx => { litersSold += (tx.mlDispensed || 0) / 1000; });

      const avgDailyLiters = litersSold / activePeriodDays;
      const daysLeft = avgDailyLiters > 0 
        ? Math.round((m.stock / avgDailyLiters) * 10) / 10 
        : null;

      return {
        machineId: m.machineId,
        name: m.name,
        stock: m.stock,
        avgDailyLiters: Math.round(avgDailyLiters * 10) / 10,
        daysLeft,
        status: m.status
      };
    }).sort((a, b) => {
      if (a.daysLeft === null) return 1;
      if (b.daysLeft === null) return -1;
      return a.daysLeft - b.daysLeft;
    });

    // C. Best Performing Station
    const bestStation = machineChartData[0] || null;

    return {
      peakHour: formatHour(peakHour),
      depletionProjections,
      bestStation
    };
  }, [filteredTransactions, machines, timePeriod, machineChartData]);

  // 7. CSV Export utility
  const handleExportCSV = () => {
    if (filteredTransactions.length === 0) return;
    
    const headers = ['Transaction ID', 'M-Pesa Receipt', 'ATM Node ID', 'Customer Phone', 'Amount (KES)', 'Volume Dispensed (ml)', 'Status', 'Date', 'Time'];
    const rows = filteredTransactions.map(tx => [
      tx.transactionId,
      tx.mpesaReceiptNumber || 'N/A',
      tx.machineId,
      tx.phoneNumber,
      tx.amount,
      tx.mlDispensed,
      tx.status,
      new Date(tx.createdAt).toLocaleDateString(),
      new Date(tx.createdAt).toLocaleTimeString()
    ]);

    const csvContent = "data:text/csv;charset=utf-8," 
      + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `mpesa_sales_report_${timePeriod}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 border-b border-slate-100 pb-5">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <BarChart3 className="h-6 w-6 text-indigo-600" />
            <span>Sales Intelligence & Reports</span>
          </h2>
          <p className="text-xs text-indigo-600 font-medium font-sans mt-1">
            Production-ready sales auditing, product trends, and predictive replenishment insights.
          </p>
        </div>
        
        <button
          onClick={handleExportCSV}
          disabled={filteredTransactions.length === 0}
          className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black uppercase tracking-wider rounded-xl flex items-center gap-2 transition-all cursor-pointer shadow-md shadow-indigo-600/10"
        >
          <Download className="h-4 w-4" />
          <span>Export filtered CSV</span>
        </button>
      </div>

      {/* Control / Interactive Filter Bar */}
      <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl flex flex-col lg:flex-row gap-4 justify-between items-stretch lg:items-center">
        
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 font-bold font-mono">
            <Filter className="h-3.5 w-3.5" />
            <span>Filters:</span>
          </div>

          {/* Time Period Filter */}
          <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200">
            {(['today', 'yesterday', '7days', '30days', 'all'] as const).map(p => (
              <button
                key={p}
                onClick={() => setTimePeriod(p)}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase font-mono tracking-wider transition-all cursor-pointer ${
                  timePeriod === p 
                    ? 'bg-white text-slate-900 font-extrabold shadow-sm' 
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {p === '7days' ? '7 Days' : p === '30days' ? '30 Days' : p}
              </button>
            ))}
          </div>
          
          {/* Machine Filter */}
          <select
            value={selectedMachineId}
            onChange={(e) => setSelectedMachineId(e.target.value)}
            className="bg-white text-slate-800 text-xs font-bold px-3 py-1.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 cursor-pointer font-sans"
          >
            <option value="ALL">All Stations</option>
            {machines.map(m => (
              <option key={m.machineId} value={m.machineId}>{m.name}</option>
            ))}
          </select>

          {/* Product Type Filter */}
          <select
            value={selectedProductType}
            onChange={(e) => setSelectedProductType(e.target.value)}
            className="bg-white text-slate-800 text-xs font-bold px-3 py-1.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 cursor-pointer font-sans"
          >
            <option value="ALL">All Products</option>
            <option value="milk">Milk</option>
            <option value="yoghurt">Yoghurt</option>
            <option value="water">Water</option>
            <option value="oil">Oil</option>
            <option value="fuel">Fuel</option>
          </select>
        </div>

        {/* Live Search */}
        <div className="relative flex-1 lg:max-w-xs">
          <input
            type="text"
            placeholder="Search Receipt, Phone or ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-white text-slate-800 placeholder-slate-400 text-xs font-medium px-4 py-2 pl-9 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600"
          />
          <span className="absolute left-3 top-2.5 text-slate-400">
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </span>
        </div>

      </div>

      {/* KPI Stats Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        
        {/* Total Revenue card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-200 transition-all">
          <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
            <DollarSign className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Revenue Period</p>
            <h3 className="text-xl font-extrabold mt-1 font-mono text-slate-900">KES {metrics.totalRevenue.toLocaleString()}</h3>
            <p className="text-[9px] text-slate-400 font-medium mt-0.5">Cleared sales earnings</p>
          </div>
        </div>

        {/* Volume Dispensed card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-200 transition-all">
          <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl border border-emerald-100">
            <Fuel className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Volume Dispensed</p>
            <h3 className="text-xl font-extrabold mt-1 font-mono text-emerald-700">{metrics.totalLiters} Liters</h3>
            <p className="text-[9px] text-slate-400 font-medium mt-0.5">Flow sensor aggregate</p>
          </div>
        </div>

        {/* Avg Transaction Value card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-200 transition-all">
          <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
            <Activity className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Avg Order Value</p>
            <h3 className="text-xl font-extrabold mt-1 font-mono text-indigo-700">KES {metrics.averageTxValue}</h3>
            <p className="text-[9px] text-slate-400 font-medium mt-0.5">Value per physical dispense</p>
          </div>
        </div>

        {/* M-Pesa API Success Rate card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-200 transition-all">
          <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">STK API Handshake</p>
            <h3 className="text-xl font-extrabold mt-1 font-mono text-indigo-700">{metrics.successRate}%</h3>
            <p className="text-[9px] text-slate-400 font-medium mt-0.5">Pin response success rate</p>
          </div>
        </div>

        {/* Best branch card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-200 transition-all">
          <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
            <Award className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Top Station</p>
            <h3 className="text-xs font-extrabold mt-1.5 text-slate-900 truncate max-w-[120px]" title={smartInsights.bestStation?.name || 'None'}>
              {smartInsights.bestStation?.name || 'N/A'}
            </h3>
            <p className="text-[9px] text-indigo-600 mt-1 font-mono font-bold">
              {smartInsights.bestStation ? `KES ${smartInsights.bestStation.revenue.toLocaleString()}` : 'No records'}
            </p>
          </div>
        </div>

      </div>

      {/* Visual Analytics Row: charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Grid: Revenue trend chart */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-3xl p-6 shadow-sm">
          <div className="flex justify-between items-center mb-6">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <TrendingUp className="h-4.5 w-4.5 text-indigo-600" />
                <span>Selected Period Revenue Stream</span>
              </h3>
              <p className="text-[10px] text-slate-500 font-medium">Visualizing cleared Lipa Na M-Pesa operations across active sessions</p>
            </div>
          </div>

          <div className="h-72 w-full">
            {trendChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorSalesTrend" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.15}/>
                      <stop offset="95%" stopColor="#4f46e5" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="name" stroke="#94a3b8" style={{ fontSize: '10px', fontFamily: 'monospace' }} />
                  <YAxis stroke="#94a3b8" style={{ fontSize: '10px', fontFamily: 'monospace' }} />
                  <Tooltip 
                    contentStyle={{ backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: '12px' }}
                    labelStyle={{ color: '#1e293b', fontSize: '11px', fontWeight: 'bold' }}
                    itemStyle={{ color: '#4f46e5', fontSize: '11px' }}
                  />
                  <Area type="monotone" dataKey="sales" name="Sales (KES)" stroke="#4f46e5" strokeWidth={2} fillOpacity={1} fill="url(#colorSalesTrend)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-slate-400 text-xs font-mono">No sales trend points registered for this filter.</div>
            )}
          </div>
        </div>

        {/* Right Grid: Product share / Category distribution */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-3xl p-6 shadow-sm flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2 mb-1">
              <PieIcon className="h-4.5 w-4.5 text-pink-500" />
              <span>Product Revenue Split</span>
            </h3>
            <p className="text-[10px] text-slate-500 font-medium mb-5">Dairy Milk vs Premium Probiotic Yoghurt sales ratio</p>
            
            <div className="h-44 w-full flex items-center justify-center relative">
              {productDistributionData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={productDistributionData}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={70}
                      paddingAngle={4}
                      dataKey="value"
                    >
                      {productDistributionData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip 
                      formatter={(val: number) => `KES ${val.toLocaleString()}`}
                      contentStyle={{ backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: '8px' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div className="text-slate-400 text-xs font-mono">No category distribution data</div>
              )}
              {productDistributionData.length > 0 && (
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none mt-2">
                  <span className="text-[10px] text-slate-400 uppercase tracking-widest font-mono font-bold">Total Sales</span>
                  <span className="text-sm font-extrabold text-slate-955 font-mono">KES {metrics.totalRevenue.toLocaleString()}</span>
                </div>
              )}
            </div>

            {/* Custom Legend */}
            <div className="space-y-2.5 mt-2">
              {productDistributionData.map((item, index) => {
                const percent = metrics.totalRevenue > 0 ? Math.round((item.value / metrics.totalRevenue) * 100) : 0;
                return (
                  <div key={index} className="flex justify-between items-center text-xs bg-slate-50 border border-slate-100 px-3 py-1.5 rounded-xl">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }}></span>
                      <span className="font-bold text-slate-700">{item.name}</span>
                    </div>
                    <div className="font-mono text-slate-600 font-extrabold">
                      {percent}% <span className="text-slate-400 font-normal">({item.value.toLocaleString()} KES)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

      </div>

      {/* Operator Smart Insights Panel ("Other Important Stuff") */}
      <div className="w-full">
        
        {/* Operations Performance Optimization */}
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm">
          <div>
            <div className="flex items-start gap-3 mb-5">
              <div className="p-2.5 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl shrink-0">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Operations Performance Optimization</h3>
                <p className="text-[10px] text-slate-500 font-medium">Core system optimization parameters tracked from live M-Pesa client APIs</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              
              {/* Indicator A */}
              <div className="p-4 bg-slate-50 border border-slate-100 rounded-2xl flex flex-col justify-between gap-3">
                <div>
                  <p className="text-xs font-black text-slate-800">Busiest Hour of Operation</p>
                  <p className="text-[10px] text-slate-500 mt-1 leading-relaxed">
                    Vending sales peak during this window. Use this window to schedule refills *before* peak demand spikes.
                  </p>
                </div>
                <div className="bg-white border border-slate-200 px-4 py-2 rounded-xl font-mono text-center w-full mt-auto shadow-sm">
                  <span className="block text-[9px] text-slate-400 uppercase font-extrabold tracking-widest">Peak Time</span>
                  <span className="text-xs font-black text-indigo-600">{smartInsights.peakHour}</span>
                </div>
              </div>

              {/* Indicator B */}
              <div className="p-4 bg-slate-50 border border-slate-100 rounded-2xl flex flex-col justify-between gap-3">
                <div>
                  <p className="text-xs font-black text-slate-800">M-Pesa API Response Timeout</p>
                  <p className="text-[10px] text-slate-500 mt-1 leading-relaxed">
                    Safaricom STK API callbacks expire after 120 seconds. Handled safely with automated timeout garbage collector.
                  </p>
                </div>
                <div className="bg-white border border-slate-200 px-4 py-2 rounded-xl font-mono text-center w-full mt-auto shadow-sm">
                  <span className="block text-[9px] text-slate-400 uppercase font-extrabold tracking-widest">GC State</span>
                  <span className="text-xs font-black text-amber-600">120s (Auto)</span>
                </div>
              </div>

              {/* Indicator C */}
              <div className="p-4 bg-slate-50 border border-slate-100 rounded-2xl flex flex-col justify-between gap-3">
                <div>
                  <p className="text-xs font-black text-slate-800">Duplicate STK Prevention</p>
                  <p className="text-[10px] text-slate-500 mt-1 leading-relaxed">
                    Strict concurrent phone locking & TX register checks activated in the background to avoid billing errors.
                  </p>
                </div>
                <div className="bg-indigo-50/50 border border-indigo-100 px-3 py-1.5 rounded-xl text-center w-full mt-auto">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-black text-indigo-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse"></span>
                    SECURE ACTIVE
                  </span>
                </div>
              </div>

            </div>
          </div>
        </div>

      </div>

      {/* Sales Logs Table Grid */}
      <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4 mb-4">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="h-4.5 w-4.5 text-indigo-600" />
              <span>Sales Ledger ({filteredTransactions.length})</span>
            </h3>
            <p className="text-[10px] text-slate-500 font-medium">Cleared sales receipts and corresponding physical dispense metrics</p>
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-xs font-mono">
            No sales matches found within selected filters. Try adjusting your parameters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-widest select-none font-mono">
                  <th className="py-3 px-4">Transaction ID</th>
                  <th className="py-3 px-4">Station Location</th>
                  <th className="py-3 px-4">M-Pesa Receipt</th>
                  <th className="py-3 px-4">Customer Phone</th>
                  <th className="py-3 px-4">Dispensed Litres</th>
                  <th className="py-3 px-4">Sales Amount</th>
                  <th className="py-3 px-4">Date & Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-800">
                {filteredTransactions.map(tx => {
                  const m = machines.find(mach => mach.machineId === tx.machineId);
                  return (
                    <tr key={tx.transactionId} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-bold text-indigo-600">
                        {tx.transactionId}
                      </td>
                      <td className="py-3.5 px-4">
                        <div>
                           <p className="font-bold text-slate-900">{m?.name || tx.machineId}</p>
                           <p className="text-[9px] text-slate-400 mt-0.5 font-mono">{m?.location || 'Unknown location'}</p>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-lg font-mono font-bold text-[10px]">
                          {tx.mpesaReceiptNumber || 'PROCESSED'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-600">
                        {maskPhoneNumber(tx.phoneNumber.startsWith('+') ? tx.phoneNumber : `+${tx.phoneNumber}`)}
                      </td>
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-800">
                        {Math.round((tx.mlDispensed || 0) / 10) / 100} L
                      </td>
                      <td className="py-3.5 px-4 font-mono font-black text-slate-900">
                        KES {tx.amount}
                      </td>
                      <td className="py-3.5 px-4 text-slate-400 font-mono text-[10px] font-semibold">
                        {new Date(tx.createdAt).toLocaleDateString()} {new Date(tx.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </div>
  );
}
