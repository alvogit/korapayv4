import React, { useState, useEffect } from 'react';
import { 
  BarChart3, RefreshCw, Layers, Database, MapPin, 
  Settings, LogOut, CheckCircle2, AlertTriangle, AlertCircle, 
  Fuel, DollarSign, Calendar, Sliders, Plus,
  ShieldCheck, HelpCircle, HardDrive, Info, ChevronLeft, ChevronRight,
  ArrowRight, Clock, Cpu, Phone, Menu, X, TrendingUp, Trash2, Power, Activity, Key, Award, CreditCard,
  Wifi, Download, UserCheck
} from 'lucide-react';
import { 
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid 
} from 'recharts';
import { DashboardStats, Transaction, Machine, SystemLog, User } from '../types';
import TransactionHistory from './TransactionHistory';
import { maskPhoneNumber } from '../utils';
import { motion, AnimatePresence } from 'motion/react';
import KorapayLogo from './KorapayLogo';
import SalesAnalyticsView from './SalesAnalyticsView';
import CustomerLoyaltyView from './CustomerLoyaltyView';
import RFIDCardsView from './RFIDCardsView';
import AttendantManagementPanel from './AttendantManagementPanel';

interface DashboardViewProps {
  authToken: string;
  user: User;
  onLogout: () => void;
  onOpenAttendantPortal?: () => void;
}

export default function DashboardView({ authToken, user, onLogout, onOpenAttendantPortal }: DashboardViewProps) {
  const [activeTab, setActiveTab ] = useState<'overview' | 'sales' | 'transactions' | 'machines' | 'attendants' | 'logs' | 'tenants' | 'loyalty' | 'rfid'>('overview');
  const [isSidebarMinimized, setIsSidebarMinimized] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const getGreeting = () => {
    const hr = new Date().getHours();
    if (hr < 12) return 'Good morning';
    if (hr < 18) return 'Good afternoon';
    return 'Good evening';
  };
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [tenants, setTenants] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // SaaS Tenants management configuration
  const [showNewTenantModal, setShowNewTenantModal] = useState(false);
  const [newTenantStep, setNewTenantStep] = useState<1 | 2>(1);
  const [newTenant, setNewTenant] = useState({
    tenantId: '',
    name: '',
    companyEmail: '',
    password: '',
    plan: 'Pro' as 'Basic' | 'Pro' | 'Enterprise',
    status: 'Active' as 'Active' | 'Suspended',
    maxMachines: 5,
    balance: 14200,
    tillNumber: '',
    consumerKey: '',
    consumerSecret: '',
    shortCode: '',
    passKey: ''
  });
  const [showEditTenantModal, setShowEditTenantModal] = useState(false);
  const [editingTenant, setEditingTenant] = useState<any | null>(null);
  const [tenantError, setTenantError] = useState<string | null>(null);

  // Filters for Transactions Tab
  const [txSearch, setTxSearch] = useState('');
  const [txStatusFilter, setTxStatusFilter] = useState('ALL');
  const [txMachineFilter, setTxMachineFilter] = useState('ALL');

  // New Machine Form Modal configuration
  const [showNewMachineModal, setShowNewMachineModal] = useState(false);
  const [newMachine, setNewMachine] = useState({
    machineId: '',
    name: '',
    location: '',
    capacity: 100,
    productType: 'milk' as 'milk' | 'yoghurt' | 'water' | 'oil' | 'fuel',
    pricePerLitre: 70,
    lowStockLimit: 15,
    tenantId: ''
  });
  const [showEditMachineModal, setShowEditMachineModal] = useState(false);
  const [editingMachine, setEditingMachine] = useState<{
    machineId: string;
    name: string;
    location: string;
    capacity: number;
    stock: number;
    productType: 'milk' | 'yoghurt' | 'water' | 'oil' | 'fuel';
    pricePerLitre: number;
    lowStockLimit: number;
    isDisabled?: boolean;
    tenantId?: string;
  } | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [copiedOrderLinkId, setCopiedOrderLinkId] = useState<string | null>(null);

  // Station Attendants management
  const [attendants, setAttendants] = useState<any[]>([]);

  // SaaS Prepaid Wallet top-up state variables
  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState('500');
  const [topUpPhone, setTopUpPhone] = useState('');
  const [topUpTenantId, setTopUpTenantId] = useState<string | null>(null);
  const [isTopUpLoading, setIsTopUpLoading] = useState(false);
  const [topUpError, setTopUpError] = useState<string | null>(null);
  const [topUpSuccessMsg, setTopUpSuccessMsg] = useState<string | null>(null);

  // SaaS Prepaid Wallet manual verifier/claiming states
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [claimCheckoutId, setClaimCheckoutId] = useState('');
  const [claimAmount, setClaimAmount] = useState('500');
  const [isClaimLoading, setIsClaimLoading] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccessMsg, setClaimSuccessMsg] = useState<string | null>(null);

  // Top-Up state machine
  const [topUpStep, setTopUpStep] = useState<'FORM' | 'VERIFYING' | 'CONFIRMED' | 'FAILED'>('FORM');
  const [activeTopUpId, setActiveTopUpId] = useState<string | null>(null);
  const [activeCheckoutRequestId, setActiveCheckoutRequestId] = useState<string | null>(null);

  // Polling hook to verify wallet top-up in real-time
  useEffect(() => {
    let pollInterval: NodeJS.Timeout | null = null;
    
    if (topUpStep === 'VERIFYING' && activeTopUpId) {
      let attempts = 0;
      pollInterval = setInterval(async () => {
        attempts++;
        if (attempts > 60) { // Capped at 120 seconds (60 * 2s)
          setTopUpStep('FAILED');
          setTopUpError('Verification timed out. If you have already made the payment but it did not reflect, please use the "Verify Payment" button on the dashboard to manually claim funds.');
          if (pollInterval) clearInterval(pollInterval);
          return;
        }

        try {
          const resp = await fetch(`/api/wallet-topups/${activeTopUpId}`, {
            headers: { 'Authorization': `Bearer ${authToken}` }
          });
          if (resp.ok) {
            const data = await resp.json();
            if (data.status === 'COMPLETED') {
              setTopUpStep('CONFIRMED');
              setTopUpSuccessMsg(`M-Pesa payment verified! KES ${parseFloat(topUpAmount).toFixed(2)} has been credited to your prepaid wallet float.`);
              await fetchData(0); // Refresh balance
              
              // Automatically close modal and redirect to dashboard after 3.5 seconds
              setTimeout(() => {
                setShowTopUpModal(false);
                setTopUpTenantId(null);
                setTopUpSuccessMsg(null);
                setTopUpError(null);
                setTopUpStep('FORM');
                setActiveTopUpId(null);
                setActiveCheckoutRequestId(null);
              }, 3500);

              if (pollInterval) clearInterval(pollInterval);
            } else if (data.status === 'FAILED') {
              setTopUpStep('FAILED');
              setTopUpError(data.errorReason || 'Transaction was declined or failed.');
              if (pollInterval) clearInterval(pollInterval);
            }
          }
        } catch (err) {
          console.error('Error polling top up status:', err);
        }
      }, 2000);
    }

    return () => {
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [topUpStep, activeTopUpId, authToken, topUpAmount]);

  const handleClaimWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimCheckoutId.trim()) {
      setClaimError('Please enter a valid Safaricom CheckoutRequestID.');
      return;
    }

    const amountNum = parseFloat(claimAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      setClaimError('Please enter a valid positive amount.');
      return;
    }

    setIsClaimLoading(true);
    setClaimError(null);
    setClaimSuccessMsg(null);

    try {
      const response = await fetch('/api/wallet-topups/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          checkoutRequestId: claimCheckoutId.trim(),
          amount: amountNum,
          tenantId: user.tenantId || 'tenant_01'
        })
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Failed to claim/verify prepaid wallet top-up.');
      }

      setClaimSuccessMsg(`M-Pesa transaction successfully verified! KES ${amountNum.toFixed(2)} has been credited to your prepaid wallet float.`);
      
      // Refresh statistics and tenant balance immediately
      await fetchData(0);
      
      // Auto-clear success message and close modal after 3 seconds
      setTimeout(() => {
        setShowClaimModal(false);
        setClaimCheckoutId('');
        setClaimAmount('500');
        setClaimSuccessMsg(null);
      }, 3500);

    } catch (err: any) {
      setClaimError(err.message || 'An error occurred during verification.');
    } finally {
      setIsClaimLoading(false);
    }
  };

  const resetTopUpModal = () => {
    setShowTopUpModal(false);
    setTopUpTenantId(null);
    setTopUpSuccessMsg(null);
    setTopUpError(null);
    setTopUpStep('FORM');
    setActiveTopUpId(null);
    setActiveCheckoutRequestId(null);
  };

  const handleTryAgainTopUp = () => {
    setTopUpStep('FORM');
    setTopUpError(null);
    setTopUpSuccessMsg(null);
    setActiveTopUpId(null);
    setActiveCheckoutRequestId(null);
  };

  const handleTopUpWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topUpTenantId) return;

    const amountNum = parseFloat(topUpAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      setTopUpError('Please enter a valid positive amount.');
      return;
    }

    setIsTopUpLoading(true);
    setTopUpError(null);
    setTopUpSuccessMsg(null);

    try {
      const headers = {
        'Authorization': `Bearer ${authToken}`,
        'Content-Type': 'application/json'
      };
      
      const bodyPayload: any = { amount: amountNum };
      if (user.role !== 'admin') {
        bodyPayload.phoneNumber = topUpPhone;
      }

      const response = await fetch(`/api/tenants/${topUpTenantId}/topup`, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload)
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to top up wallet');
      }

      if (user.role === 'operator') {
        setTopUpStep('VERIFYING');
        setActiveTopUpId(data.topUpId || null);
        setActiveCheckoutRequestId(data.checkoutRequestId || null);
      } else {
        await fetchData(0);
        setShowTopUpModal(false);
        setTopUpAmount('500');
      }
    } catch (err: any) {
      setTopUpError(err.message || 'An error occurred during wallet top up.');
    } finally {
      setIsTopUpLoading(false);
    }
  };

  const fetchData = async (retriesLeft = 3, delayMs = 1200) => {
    try {
      const headers = { 'Authorization': `Bearer ${authToken}` };

      // Parallel data fetching for speedy dashboards
      const [statsRes, txsRes, machinesRes, logsRes, tenantsRes, attendantsRes] = await Promise.all([
        fetch('/api/dashboard/stats', { headers }),
        fetch('/api/transactions', { headers }),
        fetch('/api/machines', { headers }),
        fetch('/api/logs', { headers }),
        fetch('/api/tenants', { headers }),
        user.role === 'admin' ? fetch('/api/attendants', { headers }) : Promise.resolve(null)
      ]);

      if (statsRes.ok && txsRes.ok && machinesRes.ok && logsRes.ok && tenantsRes.ok) {
        setStats(await statsRes.json());
        setTransactions(await txsRes.json());
        setMachines(await machinesRes.json());
        setLogs(await logsRes.json());
        setTenants(await tenantsRes.json());
        if (attendantsRes && attendantsRes.ok) {
          setAttendants(await attendantsRes.json());
        }
        setFetchError(null);
      } else {
        const errorInfo = `stats: ${statsRes.status}, txs: ${txsRes.status}, machines: ${machinesRes.status}, logs: ${logsRes.status}, tenants: ${tenantsRes.status}`;
        throw new Error(`API responded with invalid statuses: ${errorInfo}`);
      }
    } catch (err: any) {
      console.warn(`[API Poll Attempt Fail] ${err.message || err}`);
      if (retriesLeft > 0) {
        console.log(`Auto-retrying operational state fetch in ${delayMs}ms...`);
        setTimeout(() => {
          fetchData(retriesLeft - 1, Math.round(delayMs * 1.5));
        }, delayMs);
      } else {
        setFetchError(err.message || 'Error communicating with the Smart ATM Gateway core. Try again.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(() => {
      fetchData(0); // Poll quietly
    }, 15000);
    return () => clearInterval(interval);
  }, [authToken]);

  const handleCreateMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    // Minor validations
    if (!newMachine.machineId.trim() || !newMachine.name.trim() || !newMachine.location.trim()) {
      setModalError('Kindly fill out all machine configuration fields.');
      return;
    }

    if (user.role === 'admin' && !newMachine.tenantId) {
      setModalError('Please select a tenant/merchant for this ATM.');
      return;
    }

    try {
      const resp = await fetch('/api/machines', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          ...newMachine,
          stock: newMachine.capacity, // Seed fully stocked
          status: 'offline',          // Initially offline awaiting heartbeat
          lastHeartbeat: new Date().toISOString()
        })
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed configuration overwrite.');

      // Refresh data grid
      fetchData();
      setShowNewMachineModal(false);
      // Reset form fields
      setNewMachine({
        machineId: '',
        name: '',
        location: '',
        capacity: 100,
        productType: 'milk',
        pricePerLitre: 70,
        lowStockLimit: 15,
        tenantId: tenants[0]?.tenantId || ''
      });
    } catch (err: any) {
      setModalError(err.message || 'Modal error.');
    }
  };

  const handleUpdateMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMachine) return;
    setModalError(null);

    // Minor validations
    if (!editingMachine.name.trim() || !editingMachine.location.trim()) {
      setModalError('Kindly fill out branch name and location.');
      return;
    }

    try {
      const resp = await fetch('/api/machines', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify(editingMachine)
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed configuration update.');

      // Refresh data grid
      fetchData();
      setShowEditMachineModal(false);
      setEditingMachine(null);
    } catch (err: any) {
      setModalError(err.message || 'Failed to update machine settings.');
    }
  };

  const handleToggleDisable = async (machine: Machine) => {
    try {
      const resp = await fetch('/api/machines', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          ...machine,
          isDisabled: !machine.isDisabled
        })
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to toggle terminal state.');
      fetchData();
    } catch (err: any) {
      console.error('Failed to toggle terminal disabled status:', err);
    }
  };

  const executeDeleteMachine = async (machineId: string) => {
    try {
      const resp = await fetch(`/api/machines/${machineId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${authToken}`
        }
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to delete terminal.');
      fetchData();
    } catch (err: any) {
      console.error('Failed to delete machine:', err);
    }
  };

  const handleDeleteMachineClick = (machineId: string) => {
    if (deleteConfirmId === machineId) {
      executeDeleteMachine(machineId);
      setDeleteConfirmId(null);
    } else {
      setDeleteConfirmId(machineId);
      setTimeout(() => {
        setDeleteConfirmId(prev => prev === machineId ? null : prev);
      }, 4000);
    }
  };

  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    setTenantError(null);
    if (!newTenant.tenantId.trim() || !newTenant.name.trim() || !newTenant.companyEmail.trim() || !newTenant.password.trim() || !newTenant.tillNumber.trim()) {
      setTenantError('Please complete all required Step 1 fields: Tenant ID, Business Name, Email, Password, and Buy Goods Till Number.');
      return;
    }
    setNewTenantStep(2);
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setTenantError(null);
    if (!newTenant.tenantId.trim() || !newTenant.name.trim() || !newTenant.companyEmail.trim() || !newTenant.consumerKey.trim() || !newTenant.consumerSecret.trim() || !newTenant.shortCode.trim() || !newTenant.passKey.trim()) {
      setTenantError('All required business details and Daraja M-Pesa API fields (Consumer Key, Consumer Secret, Shortcode, Passkey) must be filled.');
      return;
    }

    try {
      const resp = await fetch('/api/tenants', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify(newTenant)
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to save tenant');
      fetchData();
      setShowNewTenantModal(false);
      setNewTenantStep(1);
      setNewTenant({
        tenantId: '',
        name: '',
        companyEmail: '',
        password: '',
        plan: 'Pro',
        status: 'Active',
        maxMachines: 5,
        balance: 14200,
        tillNumber: '',
        consumerKey: '',
        consumerSecret: '',
        shortCode: '',
        passKey: ''
      });
    } catch (err: any) {
      setTenantError(err.message || 'Error saving tenant');
    }
  };


  const handleUpdateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTenant) return;
    setTenantError(null);
    try {
      const resp = await fetch('/api/tenants', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify(editingTenant)
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to update tenant');
      fetchData();
      setShowEditTenantModal(false);
      setEditingTenant(null);
    } catch (err: any) {
      setTenantError(err.message || 'Error updating tenant');
    }
  };

  const handleToggleTenantStatus = async (tenant: any) => {
    try {
      const updatedStatus = tenant.status === 'Active' ? 'Suspended' : 'Active';
      const resp = await fetch('/api/tenants', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          ...tenant,
          status: updatedStatus
        })
      });
      if (!resp.ok) throw new Error('Failed to toggle status');
      fetchData();
    } catch (err) {
      console.error('Toggle status error:', err);
    }
  };

  const handleDeleteTenant = async (tenantId: string) => {
    if (!window.confirm(`Are you sure you want to delete tenant ${tenantId}? All associated machines and data configuration access will be impacted.`)) {
      return;
    }
    try {
      const resp = await fetch(`/api/tenants/${tenantId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (!resp.ok) throw new Error('Failed to delete tenant');
      fetchData();
    } catch (err) {
      console.error('Delete tenant error:', err);
    }
  };

  // Pre-calculate PENDING transactions to feed Payments Ledgers badges
  const pendingTxs = transactions.filter(t => t.status === 'PENDING' || t.status === 'REQUESTED');

  return (
    <div id="portal-frame" className="min-h-screen bg-slate-50 text-slate-800 flex flex-col font-sans antialiased selection:bg-indigo-500/20 selection:text-indigo-900">



      {/* 2. MAIN LAYOUT CONTAINER */}
      <div className="flex-1 flex flex-col md:flex-row">
        
        {/* MOBILE NAVIGATION HEADER */}
        <header className="flex md:hidden items-center justify-between px-4 py-3.5 bg-white border-b border-slate-200 sticky top-0 z-40 backdrop-blur-md">
          <div className="flex items-center gap-2">
            <KorapayLogo variant="icon" className="h-6 w-6" />
            <span className="text-xs font-black text-slate-900 tracking-widest uppercase font-mono">Smart ATM Gateway</span>
          </div>
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="p-1.5 bg-slate-100 hover:bg-indigo-50 rounded-xl text-indigo-600 border border-slate-200 transition-all cursor-pointer"
            aria-label="Toggle Menu"
          >
            {isMobileMenuOpen ? <X className="h-4.5 w-4.5" /> : <Menu className="h-4.5 w-4.5" />}
          </button>
        </header>

        {/* MOBILE NAVIGATION DRAWER */}
        <AnimatePresence>
          {isMobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: 'easeInOut' }}
              className="md:hidden border-b border-slate-200 bg-white overflow-hidden"
            >
              <div className="p-4 space-y-4">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">
                  Gateway Portals
                </div>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    onClick={() => { setActiveTab('overview'); setIsMobileMenuOpen(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeTab === 'overview' 
                        ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <BarChart3 className="h-4 w-4 shrink-0" />
                    <span>Dashboard & Analytics</span>
                  </button>

                  <button
                    onClick={() => { setActiveTab('sales'); setIsMobileMenuOpen(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeTab === 'sales' 
                        ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <TrendingUp className="h-4 w-4 shrink-0" />
                    <span>Sales & Analytics Reports</span>
                  </button>

                  <button
                    onClick={() => { setActiveTab('machines'); setIsMobileMenuOpen(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeTab === 'machines' 
                        ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <MapPin className="h-4 w-4 shrink-0" />
                    <span>Smart Vending Stations</span>
                  </button>

                  <button
                    onClick={() => { setActiveTab('transactions'); setIsMobileMenuOpen(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer relative ${
                      activeTab === 'transactions' 
                        ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <Database className="h-4 w-4 shrink-0" />
                    <span>Payments Ledgers</span>
                    {pendingTxs.length > 0 && (
                      <span className="ml-auto font-black px-2 py-0.5 rounded-full text-[9px] bg-indigo-600 text-white">
                        {pendingTxs.length}
                      </span>
                    )}
                  </button>

                  <button
                    onClick={() => { setActiveTab('loyalty'); setIsMobileMenuOpen(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeTab === 'loyalty' 
                        ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 shadow-[0_0_15px_rgba(245,158,11,0.25)] border border-amber-400/20 font-black' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <Award className="h-4 w-4 shrink-0" />
                    <span>Customer Loyalty</span>
                    <span className={`ml-auto font-black px-1.5 py-0.2 rounded text-[8px] ${
                      activeTab === 'loyalty' ? 'bg-amber-900 text-amber-100' : 'bg-amber-100 text-amber-800'
                    }`}>
                      LOYALTY
                    </span>
                  </button>

                  <button
                    onClick={() => { setActiveTab('rfid'); setIsMobileMenuOpen(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeTab === 'rfid' 
                        ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <CreditCard className="h-4 w-4 shrink-0" />
                    <span>Cash & RFID Wallets</span>
                    <span className={`ml-auto font-black px-1.5 py-0.2 rounded text-[8px] ${
                      activeTab === 'rfid' ? 'bg-indigo-800 text-indigo-100' : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      CASH
                    </span>
                  </button>

                  {user.role === 'admin' && (
                    <>
                      <button
                        onClick={() => { setActiveTab('attendants'); setIsMobileMenuOpen(false); }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          activeTab === 'attendants' 
                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <UserCheck className="h-4 w-4 shrink-0" />
                        <span>Station Attendants</span>
                        {attendants.length > 0 && (
                          <span className="ml-auto font-black px-2 py-0.5 rounded-full text-[9px] bg-indigo-600 text-white">
                            {attendants.length}
                          </span>
                        )}
                      </button>

                      <button
                        onClick={() => { setActiveTab('tenants' as any); setIsMobileMenuOpen(false); }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          activeTab === 'tenants' 
                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <Layers className="h-4 w-4 shrink-0" />
                        <span>SaaS Tenants Manager</span>
                      </button>

                      <button
                        onClick={() => { setActiveTab('logs'); setIsMobileMenuOpen(false); }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          activeTab === 'logs' 
                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <HardDrive className="h-4 w-4 shrink-0" />
                        <span>Operational Logs</span>
                      </button>
                    </>
                  )}

                  {onOpenAttendantPortal && (
                    <button
                      type="button"
                      onClick={() => { setIsMobileMenuOpen(false); onOpenAttendantPortal(); }}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 transition-all cursor-pointer"
                    >
                      <UserCheck className="h-4 w-4 shrink-0" />
                      <span>Open Attendant Portal</span>
                    </button>
                  )}
                </div>

                <div className="h-px bg-slate-200"></div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 p-3 rounded-2xl">
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-slate-900 leading-none">{user.name}</p>
                    <p className="text-[10px] text-indigo-600 font-mono font-bold">{user.email}</p>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded font-mono text-[8px] font-bold uppercase tracking-widest mt-1">
                      ● {user.role}
                    </span>
                  </div>

                  <button
                    onClick={() => { onLogout(); setIsMobileMenuOpen(false); }}
                    className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-red-600 bg-red-50 border border-red-200 hover:bg-red-100 transition-all cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        
        {/* SIDE BAR NAVIGATION LINKS - DESKTOP ONLY */}
        <aside className={`hidden md:flex md:flex-col justify-between ${isSidebarMinimized ? 'w-20' : 'w-64'} border-r border-slate-200/80 bg-white/95 backdrop-blur-md p-4 shrink-0 shadow-lg transition-all duration-300 ease-in-out`}>
          <div className="space-y-1">
            {/* KoraPay Premium Brand Section */}
            <div className={`flex items-center gap-2 px-2 mb-6 py-2 border-b border-slate-100 ${isSidebarMinimized ? 'justify-center' : ''}`}>
              {isSidebarMinimized ? (
                <KorapayLogo variant="icon" className="h-7 w-7 animate-pulse hover:scale-105 transition-transform" />
              ) : (
                <KorapayLogo variant="full" className="h-5" />
              )}
            </div>

            {/* Minimizer & Heading Control */}
            <div className={`flex items-center mb-3 ${isSidebarMinimized ? 'justify-center pl-0' : 'justify-between pl-3'}`}>
              <AnimatePresence initial={false} mode="wait">
                {!isSidebarMinimized && (
                  <motion.p
                    key="section-header-text"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.15 }}
                    className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono"
                  >
                    Gateway Portals
                  </motion.p>
                )}
              </AnimatePresence>
              <button
                type="button"
                onClick={() => setIsSidebarMinimized(!isSidebarMinimized)}
                className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                title={isSidebarMinimized ? "Expand Sidebar" : "Minimize Sidebar"}
              >
                {isSidebarMinimized ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
              </button>
            </div>
            
            {/* Gateway Portal Options */}
            <button
              onClick={() => setActiveTab('overview')}
              className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'overview' 
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
              }`}
              title="Dashboard & Analytics"
            >
              <BarChart3 className="h-4 w-4 shrink-0" />
              <AnimatePresence initial={false} mode="wait">
                {!isSidebarMinimized && (
                  <motion.span
                    initial={{ opacity: 0, x: -5 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -5 }}
                    transition={{ duration: 0.1 }}
                    className="whitespace-nowrap ml-3"
                  >
                    Dashboard & Analytics
                  </motion.span>
                )}
              </AnimatePresence>
            </button>

            <button
              onClick={() => setActiveTab('sales')}
              className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'sales' 
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
              }`}
              title="Sales Intelligence"
            >
              <TrendingUp className="h-4 w-4 shrink-0" />
              <AnimatePresence initial={false} mode="wait">
                {!isSidebarMinimized && (
                  <motion.span
                    initial={{ opacity: 0, x: -5 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -5 }}
                    transition={{ duration: 0.1 }}
                    className="whitespace-nowrap ml-3"
                  >
                    Sales Intelligence
                  </motion.span>
                )}
              </AnimatePresence>
            </button>

            <button
              onClick={() => setActiveTab('machines')}
              className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'machines' 
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
              }`}
              title="Smart Vending Stations"
            >
              <MapPin className="h-4 w-4 shrink-0" />
              <AnimatePresence initial={false} mode="wait">
                {!isSidebarMinimized && (
                  <motion.span
                    initial={{ opacity: 0, x: -5 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -5 }}
                    transition={{ duration: 0.1 }}
                    className="whitespace-nowrap ml-3"
                  >
                    Smart Vending Stations
                  </motion.span>
                )}
              </AnimatePresence>
            </button>

            <button
              onClick={() => setActiveTab('transactions')}
              className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1 relative' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'transactions' 
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
              }`}
              title="Payments Ledgers"
            >
              <Database className="h-4 w-4 shrink-0" />
              <AnimatePresence initial={false} mode="wait">
                {!isSidebarMinimized && (
                  <motion.span
                    initial={{ opacity: 0, x: -5 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -5 }}
                    transition={{ duration: 0.1 }}
                    className="whitespace-nowrap ml-3"
                  >
                    Payments Ledgers
                  </motion.span>
                )}
              </AnimatePresence>
              
              {pendingTxs.length > 0 && (
                isSidebarMinimized ? (
                  <span className="absolute -top-1 -right-1 font-black px-1.5 py-0.5 rounded-full text-[8px] bg-indigo-600 text-white border border-white">
                    {pendingTxs.length}
                  </span>
                ) : (
                  <span className={`ml-auto font-black px-2 py-0.5 rounded-full text-[9px] ${
                    activeTab === 'transactions' ? 'bg-indigo-800 text-white' : 'bg-indigo-600 text-white'
                  }`}>
                    {pendingTxs.length}
                  </span>
                )
              )}
            </button>

            <button
              onClick={() => setActiveTab('loyalty')}
              className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1 relative' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'loyalty' 
                  ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 shadow-[0_0_15px_rgba(245,158,11,0.25)] border border-amber-400/20 font-black' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
              }`}
              title="Customer Loyalty & Rewards"
            >
              <Award className="h-4 w-4 shrink-0" />
              <AnimatePresence initial={false} mode="wait">
                {!isSidebarMinimized && (
                  <motion.span
                    initial={{ opacity: 0, x: -5 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -5 }}
                    transition={{ duration: 0.1 }}
                    className="whitespace-nowrap ml-3 flex items-center justify-between flex-1"
                  >
                    <span>Customer Loyalty</span>
                    <span className={`font-black px-1.5 py-0.2 rounded text-[8px] ${
                      activeTab === 'loyalty' ? 'bg-amber-900 text-amber-100' : 'bg-amber-100 text-amber-800'
                    }`}>
                      PTS
                    </span>
                  </motion.span>
                )}
              </AnimatePresence>
            </button>

            <button
              onClick={() => setActiveTab('rfid')}
              className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1 relative' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'rfid' 
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
              }`}
              title="Cash Customer & RFID Wallet Hub"
            >
              <CreditCard className="h-4 w-4 shrink-0" />
              <AnimatePresence initial={false} mode="wait">
                {!isSidebarMinimized && (
                  <motion.span
                    initial={{ opacity: 0, x: -5 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -5 }}
                    transition={{ duration: 0.1 }}
                    className="whitespace-nowrap ml-3 flex items-center justify-between flex-1"
                  >
                    <span>Cash & RFID Wallets</span>
                    <span className={`font-black px-1.5 py-0.2 rounded text-[8px] ${
                      activeTab === 'rfid' ? 'bg-indigo-800 text-indigo-100' : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      CASH
                    </span>
                  </motion.span>
                )}
              </AnimatePresence>
            </button>

            {user.role === 'admin' && (
              <>
                <button
                  onClick={() => setActiveTab('attendants')}
                  className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1 relative' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'attendants' 
                      ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
                  }`}
                  title="Station Attendants"
                >
                  <UserCheck className="h-4 w-4 shrink-0" />
                  <AnimatePresence initial={false} mode="wait">
                    {!isSidebarMinimized && (
                      <motion.span
                        initial={{ opacity: 0, x: -5 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -5 }}
                        transition={{ duration: 0.1 }}
                        className="whitespace-nowrap ml-3 flex items-center justify-between flex-1"
                      >
                        <span>Station Attendants</span>
                        {attendants.length > 0 && (
                          <span className={`font-black px-2 py-0.2 rounded-full text-[9px] ${
                            activeTab === 'attendants' ? 'bg-indigo-800 text-white' : 'bg-indigo-600 text-white'
                          }`}>
                            {attendants.length}
                          </span>
                        )}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </button>

                <button
                  onClick={() => setActiveTab('tenants' as any)}
                  className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'tenants' 
                      ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
                  }`}
                  title="SaaS Tenants Manager"
                >
                  <Layers className="h-4 w-4 shrink-0" />
                  <AnimatePresence initial={false} mode="wait">
                    {!isSidebarMinimized && (
                      <motion.span
                        initial={{ opacity: 0, x: -5 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -5 }}
                        transition={{ duration: 0.1 }}
                        className="whitespace-nowrap ml-3"
                      >
                        SaaS Tenants Manager
                      </motion.span>
                    )}
                  </AnimatePresence>
                </button>

                <button
                  onClick={() => setActiveTab('logs')}
                  className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'logs' 
                      ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-[0_0_15px_rgba(99,102,241,0.25)] border border-indigo-400/20' 
                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
                  }`}
                  title="MQTT Operational Logs"
                >
                  <HardDrive className="h-4 w-4 shrink-0" />
                  <AnimatePresence initial={false} mode="wait">
                    {!isSidebarMinimized && (
                      <motion.span
                        initial={{ opacity: 0, x: -5 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -5 }}
                        transition={{ duration: 0.1 }}
                        className="whitespace-nowrap ml-3"
                      >
                        MQTT Operational Logs
                      </motion.span>
                    )}
                  </AnimatePresence>
                </button>
              </>
            )}
          </div>

          {/* BOTTOM SECTION FOR CORE SETTINGS */}
          <div className="space-y-2 pt-4 border-t border-slate-100">
            {/* Profile Summary Panel */}
            <AnimatePresence initial={false} mode="wait">
              {!isSidebarMinimized ? (
                <motion.div
                  key="user-badge-card"
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.15 }}
                  className="mx-1 p-2.5 bg-slate-50 border border-slate-250 rounded-xl space-y-1 block"
                >
                  <p className="text-[10px] font-bold text-slate-800 truncate">{user.name}</p>
                  <p className="text-[9px] text-indigo-600 font-medium truncate font-mono">{user.email}</p>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded font-mono text-[8px] font-bold uppercase tracking-widest mt-0.5">
                    ● {user.role}
                  </span>
                </motion.div>
              ) : (
                <motion.div
                  key="user-badge-circle"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.1 }}
                  className="mx-auto h-8 w-8 rounded-full bg-indigo-50 border border-indigo-100 flex items-center justify-center text-[10px] text-indigo-700 font-extrabold shadow-sm"
                  title={`${user.name} (${user.role})`}
                >
                  {user.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()}
                </motion.div>
              )}
            </AnimatePresence>

            {onOpenAttendantPortal && (
              <button
                type="button"
                onClick={onOpenAttendantPortal}
                className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 transition-all cursor-pointer`}
                title="Open Attendant Dispatch Portal"
              >
                <UserCheck className="h-4 w-4 shrink-0" />
                {!isSidebarMinimized && (
                  <span className="ml-3 whitespace-nowrap font-bold">Attendant Portal</span>
                )}
              </button>
            )}

            {/* Logout Option */}
            <button
              onClick={onLogout}
              className={`w-full flex items-center ${isSidebarMinimized ? 'justify-center px-1' : 'gap-3 px-3'} py-2.5 rounded-xl text-xs font-bold text-slate-500 hover:text-red-600 hover:bg-red-50 border border-transparent hover:border-red-250 transition-all cursor-pointer`}
              title="Sign Out of Portal"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <AnimatePresence initial={false} mode="wait">
                {!isSidebarMinimized && (
                  <motion.span
                    initial={{ opacity: 0, x: -5 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -5 }}
                    transition={{ duration: 0.1 }}
                    className="ml-3 font-bold"
                  >
                    Sign Out
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
          </div>
        </aside>

        {/* Dynamic Inner Portal View area */}
        <main className="flex-1 bg-slate-50 p-4 sm:p-6 overflow-y-auto">
          {fetchError ? (
            <div className="h-96 flex flex-col items-center justify-center gap-4 text-center max-w-md mx-auto">
              <div className="h-12 w-12 rounded-full bg-red-950/40 flex items-center justify-center border border-red-500/30 text-red-400 shadow-[0_0_15px_rgba(239,68,68,0.15)]">
                <AlertCircle className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">Operational Sync Error</h3>
                <p className="text-[11px] text-indigo-400/60 mt-1 leading-relaxed font-mono">
                  {fetchError}
                </p>
              </div>
              <button
                onClick={() => {
                  setIsLoading(true);
                  setFetchError(null);
                  fetchData();
                }}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm shadow-indigo-600/10 cursor-pointer flex items-center gap-2"
              >
                <RefreshCw className="h-3.5 w-3.5 animate-spin" style={{ animationDuration: '3s' }} />
                <span>Retry Gateway Handshake</span>
              </button>
            </div>
          ) : isLoading ? (
            <div className="h-96 flex flex-col items-center justify-center gap-3">
              <svg className="animate-spin h-8 w-8 text-indigo-400 drop-shadow-[0_0_10px_rgba(99,102,241,0.4)]" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <p className="text-xs text-indigo-400 font-bold font-mono">Connecting to IoT broker metrics stream...</p>
            </div>
          ) : (
            <>
              {/* -----------------------------------------------------------------
                  PORTAL TAB: OVERVIEW
                  ----------------------------------------------------------------- */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  
                  {/* Dynamic Time-based Greeting */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-indigo-500/10 pb-5">
                    <div>
                      <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                        {getGreeting()}, <span className="text-indigo-600">{user.name}</span>
                      </h1>
                      <p className="text-xs text-slate-500 font-medium font-mono mt-1">
                        Welcome back to your Smart ATM Gateway panel. Here's your terminal activity feed today.
                      </p>
                    </div>
                    
                    <div className="flex items-center gap-2 px-3 py-1.5 bg-indigo-50 border border-indigo-100 rounded-xl font-mono text-[10px] text-indigo-700 font-bold self-start sm:self-auto">
                      <Clock className="h-3.5 w-3.5 text-indigo-600" />
                      <span>{new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                    </div>
                  </div>

                  {/* Operator SaaS Tenant Info Banner & SaaS Wallet */}
                  {user.role === 'operator' && tenants[0] && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Left side: SaaS Workspace */}
                      <div className="bg-gradient-to-r from-indigo-50 to-blue-50 border border-indigo-150 p-5 rounded-2xl flex flex-col justify-between gap-4 shadow-sm">
                        <div className="flex items-center gap-3">
                          <div className="h-10 w-10 rounded-xl bg-white border border-indigo-100 flex items-center justify-center text-indigo-600 shadow-sm">
                            <Layers className="h-5 w-5" />
                          </div>
                          <div>
                            <p className="text-[10px] text-indigo-600 font-bold uppercase tracking-widest font-mono">SaaS Client Workspace</p>
                            <h4 className="text-sm font-extrabold text-slate-800 mt-0.5">{tenants[0].name}</h4>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="bg-white px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 font-bold">
                            ATM Quota: <b className="text-indigo-600">{machines.length} / {tenants[0].maxMachines}</b>
                          </span>
                          <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-lg font-bold">
                            ● {tenants[0].status}
                          </span>
                        </div>
                      </div>

                      {/* Right side: Prepaid SaaS Transaction Fee Wallet */}
                      <div className={`border p-5 rounded-2xl flex flex-col justify-between gap-3 shadow-sm transition-all ${
                        (tenants[0].balance || 0) < 3.0
                          ? 'bg-red-50/80 border-red-200'
                          : (tenants[0].balance || 0) < 15.0
                          ? 'bg-amber-50/80 border-amber-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}>
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <div className={`h-9 w-9 rounded-xl flex items-center justify-center shadow-sm ${
                              (tenants[0].balance || 0) < 3.0
                                ? 'bg-red-500 text-white'
                                : (tenants[0].balance || 0) < 15.0
                                ? 'bg-amber-500 text-white'
                                : 'bg-indigo-600 text-white'
                            }`}>
                              <DollarSign className="h-4.5 w-4.5" />
                            </div>
                            <div>
                              <p className="text-[9px] font-bold uppercase tracking-widest font-mono text-slate-500">Prepaid Wallet</p>
                              <div className="flex items-baseline gap-1 mt-0.5">
                                <span className="text-lg font-black text-slate-900 font-mono">KES {(tenants[0].balance || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                <span className="text-[10px] text-slate-500 font-mono">prepaid</span>
                              </div>
                            </div>
                          </div>

                          <button
                            onClick={() => {
                              setTopUpTenantId(tenants[0].tenantId);
                              setTopUpAmount('500');
                              setTopUpError(null);
                              setShowTopUpModal(true);
                            }}
                            className="bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-xs py-1.5 px-3 rounded-xl transition-all shadow-sm flex items-center gap-1 shrink-0"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>Top Up</span>
                          </button>
                        </div>

                        <div className="text-[11px] leading-tight font-medium">
                          {(tenants[0].balance || 0) < 3.0 ? (
                            <div className="text-red-700 flex items-start gap-1.5 font-sans">
                              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-500" />
                              <span><b>Wallet Exhausted!</b> All ATM dispenses are locked until you top up your prepaid  balance. KES 3.00 flat fee per transaction is charged.</span>
                            </div>
                          ) : (tenants[0].balance || 0) < 15.0 ? (
                            <div className="text-amber-700 flex items-start gap-1.5 font-sans">
                              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-500" />
                              <span><b>Low Balance Warning!</b> Please top up soon. ATMs will refuse to dispense if balance falls below KES 3.00.</span>
                            </div>
                          ) : (
                            <p className="text-slate-600 font-mono text-[10px]">
                              ● Transactional fee of <b>KES 3.00</b> is auto-deducted from your prepaid balance per successful M-Pesa dispense.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}


                  
                  {/* Alarm warnings banner */}
                  {stats && stats.lowStockAlerts.length > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex gap-3 text-amber-800 text-xs shadow-md">
                      <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-extrabold text-amber-800 font-mono tracking-wide">System Notice: Low Product Stock Detected</p>
                        <p className="mt-1 text-slate-600">The following Atmospheric machines require physical refill checkups to prevent service interruption:</p>
                        <div className="flex gap-2.5 mt-2.5 flex-wrap">
                          {stats.lowStockAlerts.map(alert => (
                            <span key={alert.machineId} className="bg-white px-2 py-1 rounded-xl border border-slate-200 text-slate-800 font-mono text-[11px] font-bold shadow-sm">
                              {alert.name}: <b className="text-amber-600">{alert.stock}L</b> / {alert.capacity}L
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Operational KPI figures layout */}
                  {stats && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                      
                      <div className="glass-card rounded-2xl border border-indigo-100 bg-white/90 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-300 transition-all duration-300">
                        <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                          <TrendingUp className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Lifetime Revenue</p>
                          <h3 className="text-xl font-extrabold mt-1 font-mono text-slate-900">KES {stats.totalLifetimeRevenue.toLocaleString()}</h3>
                          <p className="text-[9px] text-slate-500 font-medium mt-0.5">Total generated sales</p>
                        </div>
                      </div>

                      <div className="glass-card rounded-2xl border border-indigo-100 bg-white/90 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-300 transition-all duration-300">
                        <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                          <DollarSign className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Revenue Today</p>
                          <h3 className="text-xl font-extrabold mt-1 font-mono text-slate-900">KES {stats.totalSalesToday.toLocaleString()}</h3>
                          <p className="text-[9px] text-slate-500 font-medium mt-0.5">Cleared STK push flow</p>
                        </div>
                      </div>

                      <div className="glass-card rounded-2xl border border-indigo-100 bg-white/90 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-300 transition-all duration-300">
                        <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                          <Fuel className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Dispensed Today</p>
                          <h3 className="text-xl font-extrabold mt-1 font-mono text-slate-900">{stats.totalLitresDispensed} Litres</h3>
                          <p className="text-[9px] text-slate-500 font-medium mt-0.5">Flow metrics monitored</p>
                        </div>
                      </div>

                      <div className="glass-card rounded-2xl border border-indigo-100 bg-white/90 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-300 transition-all duration-300">
                        <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                          <CheckCircle2 className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Active Terminals</p>
                          <h3 className="text-xl font-extrabold mt-1 font-mono text-slate-900">{stats.activeMachines} / {(stats.activeMachines + stats.offlineMachines)}</h3>
                          <p className="text-[9px] text-slate-500 font-medium mt-0.5">Device WebSocket streams</p>
                        </div>
                      </div>

                      <div className="glass-card rounded-2xl border border-indigo-100 bg-white/90 p-5 flex items-center gap-4 relative overflow-hidden shadow-sm hover:border-indigo-300 transition-all duration-300">
                        <div className="p-3 bg-amber-50 text-amber-600 rounded-xl border border-amber-100">
                          <AlertCircle className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Alarms Triggered</p>
                          <h3 className="text-xl font-extrabold mt-1 font-mono text-slate-900">{stats.alertsCount} Alerts</h3>
                          <p className="text-[9px] text-slate-500 font-medium mt-0.5">Low inventory indicators</p>
                        </div>
                      </div>

                    </div>
                  )}

                  {/* SaaS Transaction Billing & Wallet Ledger Card Section */}
                  {stats && (
                    <div className="bg-gradient-to-r from-indigo-50/40 via-indigo-50/10 to-blue-50/30 border border-indigo-100 rounded-3xl p-6 shadow-sm">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
                        <div>
                          <h3 className="text-xs font-black uppercase text-indigo-700 tracking-wider font-mono">Prepaid SaaS Billing & Wallet Ledger</h3>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {user.role === 'admin' 
                              ? "Aggregated multi-tenant transaction billing volume and platform-wide pre-paid wallet floats." 
                              : "Monitor your billed automated dispenses, SaaS transaction fees, and current prepaid wallet balance."}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 bg-white border border-indigo-150 px-3 py-1 rounded-xl text-[10px] font-bold text-indigo-700 font-mono">
                          <span>Billing Rate: KES 3.00 / successful dispense</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {/* Card 1: SaaS Billed Dispenses */}
                        <div className="bg-white border border-slate-150 rounded-2xl p-4 flex items-center gap-3 shadow-xs">
                          <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl">
                            <CheckCircle2 className="h-5 w-5" />
                          </div>
                          <div>
                            <p className="text-[9px] font-bold text-slate-400 uppercase font-mono">Billed successful dispenses</p>
                            <h4 className="text-base font-black text-slate-800 font-mono mt-0.5">{stats.saasTransactionsCount || 0} Transactions</h4>
                          </div>
                        </div>

                        {/* Card 2: Attempted payments */}
                        <div className="bg-white border border-slate-150 rounded-2xl p-4 flex items-center gap-3 shadow-xs">
                          <div className="p-2.5 bg-slate-50 text-slate-500 rounded-xl">
                            <Activity className="h-5 w-5" />
                          </div>
                          <div>
                            <p className="text-[9px] font-bold text-slate-400 uppercase font-mono">Total Attempted Payments</p>
                            <h4 className="text-base font-black text-slate-800 font-mono mt-0.5">{stats.totalTransactionsCount || 0} Attempts</h4>
                          </div>
                        </div>

                        {/* Card 3: SaaS Fees collected/paid */}
                        <div className="bg-white border border-slate-150 rounded-2xl p-4 flex items-center gap-3 shadow-xs">
                          <div className="p-2.5 bg-indigo-50 text-indigo-700 rounded-xl">
                            <DollarSign className="h-5 w-5" />
                          </div>
                          <div>
                            <p className="text-[9px] font-bold text-slate-400 uppercase font-mono">
                              {user.role === 'admin' ? "Total Fees Collected" : "SaaS Fees Paid"}
                            </p>
                            <h4 className="text-base font-black text-indigo-700 font-mono mt-0.5">
                              KES {((stats.saasFeesCollected || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </h4>
                          </div>
                        </div>

                        {/* Card 4: Current Wallet Float */}
                        <div className="bg-indigo-50/30 border border-indigo-200 rounded-2xl p-4 flex items-center gap-3 shadow-xs">
                          <div className="p-2.5 bg-indigo-600 text-white rounded-xl">
                            <Database className="h-5 w-5" />
                          </div>
                          <div className="flex-1">
                            <p className="text-[9px] font-bold text-slate-400 uppercase font-mono">
                              {user.role === 'admin' ? "Total Pre-paid Float" : "Your Prepaid Wallet"}
                            </p>
                            <div className="flex items-center justify-between gap-1 mt-0.5">
                              <h4 className="text-base font-black text-indigo-800 font-mono">
                                KES {((stats.prepaidWalletBalance || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </h4>
                              {user.role === 'operator' && (
                                <div className="flex gap-1.5">
                                  <button
                                    onClick={() => {
                                      setTopUpTenantId(user.tenantId || null);
                                      setTopUpAmount('500');
                                      setTopUpError(null);
                                      setShowTopUpModal(true);
                                    }}
                                    className="px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white font-mono text-[9px] font-extrabold uppercase rounded-lg transition-colors cursor-pointer"
                                  >
                                    Top Up
                                  </button>
                                  <button
                                    onClick={() => {
                                      setClaimCheckoutId('');
                                      setClaimAmount('500');
                                      setClaimError(null);
                                      setClaimSuccessMsg(null);
                                      setShowClaimModal(true);
                                    }}
                                    className="px-2 py-1 bg-amber-500 hover:bg-amber-600 text-white font-mono text-[9px] font-extrabold uppercase rounded-lg transition-colors cursor-pointer"
                                    title="Manually claim/verify pending M-Pesa topup when callback webhook is blocked"
                                  >
                                    Verify Payment
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 12-Hour Revenue Area graph and Machine Breakdown layout */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

                    {/* Left Grid: Recharts graph area */}
                    <div className="lg:col-span-8 glass-card border border-indigo-100 bg-white/90 rounded-3xl p-6 shadow-sm">
                      <div className="flex justify-between items-center mb-6">
                        <div>
                          <h3 className="text-sm font-extrabold text-slate-900">Hourly Revenue Curve</h3>
                          <p className="text-[10px] text-indigo-600 font-medium">Completed Lipa Na M-Pesa operations over last 12-hour session</p>
                        </div>
                        <div className="flex gap-2">
                          <button onClick={fetchData} className="p-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 border border-indigo-100 rounded-lg transition-colors cursor-pointer font-mono">
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="h-64 w-full">
                        {stats && stats.hourlySalesChart.length > 0 ? (
                           <ResponsiveContainer width="100%" height="100%">
                            <AreaChart data={stats.hourlySalesChart} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                              <defs>
                                <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.25}/>
                                  <stop offset="95%" stopColor="#4f46e5" stopOpacity={0}/>
                                </linearGradient>
                              </defs>
                              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                              <XAxis dataKey="hour" stroke="rgba(99, 102, 241, 0.4)" style={{ fontSize: '10px', fontFamily: 'monospace' }} />
                              <YAxis stroke="rgba(99, 102, 241, 0.4)" style={{ fontSize: '10px', fontFamily: 'monospace' }} />
                              <Tooltip 
                                contentStyle={{ backgroundColor: '#ffffff', borderColor: 'rgba(99, 102, 241, 0.2)', borderRadius: '12px', boxShadow: '0 4px 20px rgba(99,102,241,0.08)' }}
                                labelStyle={{ color: '#1e293b', fontSize: '11px', fontWeight: 'bold' }}
                                itemStyle={{ color: '#4f46e5', fontSize: '11px' }}
                              />
                              <Area type="monotone" dataKey="sales" name="Revenue (KES)" stroke="#4f46e5" strokeWidth={2} fillOpacity={1} fill="url(#colorSales)" />
                            </AreaChart>
                          </ResponsiveContainer>
                        ) : (
                          <div className="h-full flex items-center justify-center text-slate-400 text-xs font-mono">No chart records compiled today.</div>
                        )}
                      </div>
                    </div>

                    {/* Right Grid: Individual machines performance ratios */}
                    <div className="lg:col-span-4 glass-card border border-indigo-100 bg-white/90 rounded-3xl p-6 shadow-sm flex flex-col justify-between">
                      <div>
                        <h3 className="text-sm font-extrabold text-slate-900 mb-1">ATM Vending Yields</h3>
                        <p className="text-[10px] text-indigo-600 font-medium mb-5">Dispense performance against active capacities</p>
                        
                        {stats && stats.machinePerformance.map(m => (
                          <div key={m.machineId} className="space-y-1.5 mb-4 last:mb-0">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-slate-800 truncate max-w-[150px]">{m.name}</span>
                              <span className="font-mono text-indigo-600 font-black">KES {m.revenue}</span>
                            </div>
                            
                            {/* Visual Progress percentage representation bar */}
                            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                              <div 
                                className={`h-full rounded-full transition-all duration-1000 ${
                                  m.stockPercent < 20 ? 'bg-amber-500' : 'bg-indigo-600'
                                }`}
                                style={{ width: `${m.stockPercent}%` }}
                              ></div>
                            </div>
                            
                            <div className="flex justify-between items-center text-[9px] text-slate-500 font-medium font-mono">
                              <span>Inventory level: {m.stockPercent}%</span>
                              <span>Volume: {m.volumeDispensed}L dispensed</span>
                            </div>
                          </div>
                        ))}
                      </div>


                    </div>

                  </div>

                  {/* Recent Transactions Snippet */}
                  <div className="glass-card border border-indigo-100 bg-white/90 rounded-3xl p-6 shadow-sm">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-indigo-100 pb-4 mb-4">
                      <div>
                        <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                          <Database className="h-4 w-4 text-indigo-600" />
                          <span>Recent M-Pesa Payments</span>
                        </h3>
                        <p className="text-[10px] text-indigo-600 font-medium">Real-time status tracking of secure Lipa Na M-Pesa push API triggers</p>
                      </div>
                      <button
                        onClick={() => setActiveTab('transactions')}
                        className="px-3.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 border border-indigo-100 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 self-start font-mono"
                      >
                        <span>View Payments Ledger</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {transactions.filter(t => t.paymentMethod !== 'RFID_CASH' && t.paymentMethod !== 'CASH_ATTENDANT' && t.paymentMethod !== 'CASH' && t.dispensedVia !== 'RFID_TAP').length === 0 ? (
                      <div className="py-8 text-center text-slate-400 text-xs font-mono">
                        No M-Pesa payments recorded on our server database yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-widest select-none font-mono">
                              <th className="py-3 px-4">Transaction ID</th>
                              <th className="py-3 px-4">ATM Vending Node</th>
                              <th className="py-3 px-4">M-Pesa Receipt</th>
                              <th className="py-3 px-4">Customer Phone</th>
                              <th className="py-3 px-4">Amount</th>
                              <th className="py-3 px-4">Status</th>
                              <th className="py-3 px-4">Time</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                            {transactions
                              .filter(t => t.paymentMethod !== 'RFID_CASH' && t.paymentMethod !== 'CASH_ATTENDANT' && t.paymentMethod !== 'CASH' && t.dispensedVia !== 'RFID_TAP')
                              .slice(0, 5)
                              .map(t => {
                              const mName = machines.find(m => m.machineId === t.machineId)?.name || t.machineId;
                              return (
                                <tr key={t.transactionId} className="hover:bg-slate-50 transition-colors">
                                  <td className="py-3 px-4 font-mono font-bold text-indigo-600">
                                    {t.transactionId}
                                  </td>
                                  <td className="py-3 px-4">
                                    <div className="flex items-center gap-1.5">
                                      <Cpu className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                                      <div>
                                        <p className="font-bold text-slate-800 leading-none">{mName}</p>
                                        {user.role === 'admin' && (
                                          <p className="text-[9px] text-slate-400 font-mono font-bold mt-0.5">{t.machineId}</p>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-3 px-4">
                                    {t.mpesaReceiptNumber ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg font-mono font-bold text-[10px]">
                                        {t.mpesaReceiptNumber}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-slate-400 italic text-[10px] font-medium font-mono">
                                        <Clock className="h-3 w-3 text-slate-400" />
                                        Awaiting Callback
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 font-mono font-bold text-slate-600">
                                    <div className="flex items-center gap-1">
                                      <Phone className="h-3 w-3 text-slate-400" />
                                      <span>{maskPhoneNumber(t.phoneNumber)}</span>
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 font-mono font-black text-slate-800">
                                    KES {t.amount}
                                  </td>
                                  <td className="py-3 px-4">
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
                                  </td>
                                  <td className="py-3 px-4 text-slate-400 font-mono text-[10px] font-semibold">
                                    {new Date(t.createdAt).toLocaleTimeString()}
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
              )}

              {/* -----------------------------------------------------------------
                  PORTAL TAB: MACHINES LIST
                  ----------------------------------------------------------------- */}
              {activeTab === 'machines' && (
                <div className="space-y-6">
                  
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
                    <div>
                      <h2 className="text-lg font-extrabold text-slate-900">Smart ATM Vending Terminals ({machines.length})</h2>
                      <p className="text-xs text-indigo-600 font-medium">Manage device keys, configurations, locations, and inventory parameters.</p>
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await fetch('/api/firmware/download', {
                              headers: { Authorization: `Bearer ${authToken}` }
                            });
                            if (!res.ok) throw new Error('Firmware download unauthorized');
                            const blob = await res.blob();
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = 'Milk_ATM_ESP32.ino';
                            document.body.appendChild(a);
                            a.click();
                            a.remove();
                            URL.revokeObjectURL(url);
                          } catch (err) {
                            console.error('Firmware download failed:', err);
                          }
                        }}
                        className="px-3.5 py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 hover:border-slate-400 text-xs font-bold rounded-xl flex items-center gap-2 transition-all cursor-pointer shadow-sm"
                        title="Download latest Milk ATM ESP32 Firmware with WiFi + GSM Failover"
                      >
                        <Wifi className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span className="hidden sm:inline">Download Dual WiFi+GSM Firmware</span>
                        <span className="sm:hidden">Firmware</span>
                        <Download className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      </button>

                      {user.role === 'admin' && (
                        <button
                          onClick={() => {
                            setNewMachine(prev => ({
                              ...prev,
                              tenantId: tenants[0]?.tenantId || ''
                            }));
                            setModalError(null);
                            setShowNewMachineModal(true);
                          }}
                          className="px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-xs font-black uppercase tracking-wider rounded-xl flex items-center gap-2 transition-all cursor-pointer shadow-md shadow-indigo-600/10"
                        >
                          <Plus className="h-4 w-4 stroke-[3px]" />
                          Configure New ATM
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Grid list of machines */}
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                    {machines.map(m => {
                      const minutesAgo = Math.round((Date.now() - new Date(m.lastHeartbeat).getTime()) / 60000);
                      const isStale = m.status === 'offline' || minutesAgo > 5;
                      const stockPercent = Math.round((m.stock / m.capacity) * 100);
                      const isDisabled = !!m.isDisabled;

                      return (
                        <div 
                          key={m.machineId} 
                          className={`glass-card border rounded-2xl bg-white/90 p-5 hover:border-indigo-300 transition-all flex flex-col justify-between shadow-md ${
                            isDisabled ? 'border-red-200 opacity-75 bg-red-50/40' : 'border-indigo-100'
                          }`}
                        >
                          <div>
                            <div className="flex items-start justify-between mb-4">
                              <div className="space-y-1">
                                <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                                  <span className={isDisabled ? 'line-through text-slate-400' : 'text-slate-800'}>
                                    {m.name}
                                  </span>
                                  {isDisabled ? (
                                    <span className="px-1.5 py-0.5 rounded bg-red-50 border border-red-200 text-[8px] font-black text-red-700 uppercase tracking-widest font-mono">
                                      Disabled
                                    </span>
                                  ) : (
                                    <span className={`w-2 h-2 rounded-full ${isStale ? 'bg-red-500' : 'bg-emerald-500 shadow-sm shadow-emerald-500/30 animate-pulse'}`}></span>
                                  )}
                                </h3>
                                {user.role === 'admin' && (
                                  <p className="text-[10px] text-slate-500 flex items-center gap-1 font-mono font-bold">
                                    <HardDrive className="h-3 w-3 text-indigo-600" />
                                    ID: {m.machineId}
                                  </p>
                                )}
                                {user.role === 'admin' && (
                                  <p className="text-[10px] text-indigo-600 flex items-center gap-1 font-mono font-black">
                                    ● Merchant: {tenants.find(t => t.tenantId === m.tenantId)?.name || m.tenantId}
                                  </p>
                                )}
                              </div>
                              <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider border ${
                                m.productType === 'milk' ? 'bg-blue-50 text-blue-700 border-blue-100' :
                                m.productType === 'yoghurt' ? 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-100' :
                                m.productType === 'water' ? 'bg-sky-50 text-sky-700 border-sky-100' :
                                m.productType === 'oil' ? 'bg-amber-50 text-amber-700 border-amber-100' :
                                'bg-red-50 text-red-700 border-red-100'
                              }`}>
                                {m.productType}
                              </span>
                            </div>

                            <div className="space-y-3 mt-4">
                              <div className="flex items-center gap-2 text-xs text-slate-600 font-medium">
                                <MapPin className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                                <span className="truncate">{m.location}</span>
                              </div>

                              <div className="h-px bg-slate-100"></div>

                              {/* Inventory indicators */}
                              <div className="space-y-1.5">
                                <div className="flex justify-between items-center text-[10px] font-bold text-slate-500 font-mono">
                                  <span className="flex items-center gap-1">
                                    <Fuel className="h-3.5 w-3.5 text-indigo-600" />
                                    Active Stock Volume
                                  </span>
                                  <span className="font-mono text-slate-700 font-bold">{m.stock}L / {m.capacity}L</span>
                                </div>
                                <div className="h-2.5 w-full bg-slate-100 rounded-full border border-slate-200 overflow-hidden">
                                  <div 
                                    className={`h-full rounded-full transition-all duration-500 ${
                                      isDisabled ? 'bg-gray-400' :
                                      m.stock <= (m.lowStockLimit !== undefined ? m.lowStockLimit : 15) ? 'bg-amber-500 animate-pulse' : 'bg-indigo-600'
                                    }`}
                                    style={{ width: `${Math.min(100, Math.max(0, stockPercent))}%` }}
                                  ></div>
                                </div>

                                <div className="flex justify-between items-center text-[10px] font-mono mt-2 bg-slate-50 border border-slate-250 px-2 py-1 rounded-lg">
                                  <span className="text-slate-500 font-bold">Alert Trigger Threshold:</span>
                                  <span className="text-amber-600 font-black font-mono">{m.lowStockLimit !== undefined ? m.lowStockLimit : 15}L</span>
                                </div>

                                {!isDisabled && m.stock <= (m.lowStockLimit !== undefined ? m.lowStockLimit : 15) && (
                                  <div className="flex items-center gap-1.5 mt-1 text-[10px] text-amber-800 font-bold font-mono border border-amber-200 bg-amber-50 p-1.5 rounded-lg">
                                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                                    <span>LOW STOCK ALERT (Threshold reached)</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-[10px] font-mono">
                            <div className="text-slate-500 font-bold">
                              Rate: <span className="text-slate-800 bg-slate-100 border border-slate-250 font-bold px-1.5 py-0.5 rounded">KES {m.pricePerLitre}/L</span>
                            </div>
                            <div className="text-right font-bold uppercase tracking-wider text-[9px]">
                              {isDisabled ? (
                                <span className="text-red-600 font-bold uppercase">Disabled (Blocked)</span>
                              ) : isStale ? (
                                <span className="text-red-500">Offline</span>
                              ) : (
                                <span className="text-emerald-600">Active telemetry</span>
                              )}
                            </div>
                          </div>

                          <div className="mt-4 pt-3 border-t border-slate-100 flex flex-col gap-2">
                            <div className="flex gap-2 w-full">
                              <button
                                onClick={() => {
                                  setEditingMachine({
                                    machineId: m.machineId,
                                    name: m.name,
                                    location: m.location,
                                    capacity: m.capacity,
                                    stock: m.stock,
                                    productType: m.productType,
                                    pricePerLitre: m.pricePerLitre,
                                    lowStockLimit: m.lowStockLimit !== undefined ? m.lowStockLimit : 15,
                                    isDisabled: !!m.isDisabled,
                                    tenantId: m.tenantId
                                  });
                                  setModalError(null);
                                  setShowEditMachineModal(true);
                                }}
                                className="flex-1 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 border border-indigo-200 text-[10px] font-black uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Sliders className="h-3.5 w-3.5 shrink-0" />
                                Update Station Settings
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const url = `${window.location.origin}/?atm=${encodeURIComponent(m.machineId)}`;
                                  navigator.clipboard?.writeText(url).catch(() => {});
                                  setCopiedOrderLinkId(m.machineId);
                                  setTimeout(() => setCopiedOrderLinkId(null), 2500);
                                }}
                                className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold rounded-xl transition-all cursor-pointer whitespace-nowrap"
                                title="Copy direct QR/customer order link for this ATM"
                              >
                                {copiedOrderLinkId === m.machineId ? 'Copied!' : 'Order Link'}
                              </button>
                            </div>

                            {user.role === 'admin' && (
                              <div className="grid grid-cols-2 gap-2 w-full">
                                <button
                                  type="button"
                                  onClick={() => handleToggleDisable(m)}
                                  className={`py-1.5 rounded-xl border text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                                    isDisabled 
                                      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200' 
                                      : 'bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200'
                                  }`}
                                  title={isDisabled ? "Enable Terminal" : "Disable Terminal"}
                                >
                                  <Power className="h-3.5 w-3.5 shrink-0" />
                                  <span>{isDisabled ? 'Enable ATM' : 'Disable ATM'}</span>
                                </button>
                                
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMachineClick(m.machineId)}
                                  className={`py-1.5 rounded-xl border text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                                    deleteConfirmId === m.machineId
                                      ? 'bg-red-600 text-white border-red-500 animate-pulse'
                                      : 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200'
                                  }`}
                                  title="Delete Completely"
                                >
                                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                  <span>{deleteConfirmId === m.machineId ? 'Confirm Delete?' : 'Delete ATM'}</span>
                                </button>
                              </div>
                            )}
                          </div>

                        </div>
                      );
                    })}
                  </div>



                  {/* Modals configuration layout */}
                  {showNewMachineModal && (
                    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
                      <div className="bg-white border border-slate-200 p-6 rounded-3xl w-full max-w-md shadow-2xl relative text-slate-800 text-left">
                        <h3 className="text-sm font-bold text-slate-900 mb-1">Configure Vending Terminal</h3>
                        <p className="text-xs text-slate-500 mb-4 font-medium">Overwrites or registers physical hardware endpoints within our EMQX MQTT broker.</p>

                        {modalError && (
                          <div className="mb-4 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 flex gap-2">
                            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                            <span>{modalError}</span>
                          </div>
                        )}

                        <form onSubmit={handleCreateMachine} className="space-y-4">
                          {user.role === 'admin' && (
                            <div>
                              <label className="block text-xs font-bold text-indigo-600 uppercase mb-1 font-mono">Assigned Tenant (Partner Merchant)*</label>
                              <select
                                required
                                value={newMachine.tenantId}
                                onChange={(e) => setNewMachine({ ...newMachine, tenantId: e.target.value })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-bold"
                              >
                                <option value="" disabled>-- Select Tenant / Merchant --</option>
                                {tenants.map(t => (
                                  <option key={t.tenantId} value={t.tenantId}>
                                    {t.name} ({t.tenantId})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div>
                            <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Hardware ID (MQTT client ID)*</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g. ATM_NBO_05"
                              value={newMachine.machineId}
                              onChange={(e) => setNewMachine({ ...newMachine, machineId: e.target.value.toUpperCase() })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono font-bold"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">ATM Branch Name*</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g. Kilimani Plaza Milk ATM"
                              value={newMachine.name}
                              onChange={(e) => setNewMachine({ ...newMachine, name: e.target.value })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-medium"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Physical Location*</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g. Kiandutu Market Road, Thika"
                              value={newMachine.location}
                              onChange={(e) => setNewMachine({ ...newMachine, location: e.target.value })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-medium"
                            />
                          </div>

                          <div className="grid grid-cols-3 gap-3">
                            <div>
                              <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Capacity (L)</label>
                              <input
                                type="number"
                                required
                                value={newMachine.capacity}
                                onChange={(e) => setNewMachine({ ...newMachine, capacity: Number(e.target.value) })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono font-bold"
                              />
                            </div>

                            <div>
                              <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Vending Type</label>
                              <select
                                value={newMachine.productType}
                                onChange={(e) => setNewMachine({ ...newMachine, productType: e.target.value as 'milk' | 'yoghurt' | 'water' | 'oil' | 'fuel' })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-bold"
                              >
                                <option value="milk" className="bg-white text-slate-800">Milk</option>
                                <option value="yoghurt" className="bg-white text-slate-800">Yoghurt</option>
                                <option value="water" className="bg-white text-slate-800">Water</option>
                                <option value="oil" className="bg-white text-slate-800">Oil</option>
                                <option value="fuel" className="bg-white text-slate-800">Fuel</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Price / L (KES)</label>
                              <input
                                type="number"
                                required
                                value={newMachine.pricePerLitre}
                                onChange={(e) => setNewMachine({ ...newMachine, pricePerLitre: Number(e.target.value) })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono font-bold"
                              />
                            </div>
                          </div>

                          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 text-xs font-bold">
                            <button
                              type="button"
                              onClick={() => setShowNewMachineModal(false)}
                              className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-250 text-slate-700 rounded-xl cursor-pointer font-mono"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-xl cursor-pointer hover:from-indigo-500 hover:to-blue-500 transition-all font-black uppercase tracking-wider shadow-md shadow-indigo-600/10"
                            >
                              Configure ATM
                            </button>
                          </div>
                        </form>
                      </div>
                    </div>
                  )}

                  {showEditMachineModal && editingMachine && (
                    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
                      <div className="bg-white border border-slate-200 p-6 rounded-3xl w-full max-w-md shadow-2xl relative text-slate-800 text-left">
                        <h3 className="text-sm font-bold text-slate-900 mb-1">Update Vending Station</h3>
                        <p className="text-xs text-slate-500 mb-4 font-medium">Configure unit prices, update active stock levels, and set custom stock limit alerts.</p>

                        {modalError && (
                          <div className="mb-4 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 flex gap-2">
                            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                            <span>{modalError}</span>
                          </div>
                        )}

                        <form onSubmit={handleUpdateMachine} className="space-y-4 font-sans text-left">
                          {user.role === 'admin' && (
                            <div>
                              <label className="block text-xs font-bold text-indigo-600 uppercase mb-1 font-mono">Reassign Tenant (Partner Merchant)*</label>
                              <select
                                required
                                value={editingMachine.tenantId || ''}
                                onChange={(e) => setEditingMachine({ ...editingMachine, tenantId: e.target.value })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-bold"
                              >
                                <option value="" disabled>-- Select Tenant / Merchant --</option>
                                {tenants.map(t => (
                                  <option key={t.tenantId} value={t.tenantId}>
                                    {t.name} ({t.tenantId})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {user.role === 'admin' && (
                            <div>
                              <label className="block text-xs font-bold text-slate-500 uppercase mb-1 font-mono">Hardware ID (Read-only)</label>
                              <input
                                type="text"
                                disabled
                                value={editingMachine.machineId}
                                className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg text-sm text-slate-500 font-mono font-bold cursor-not-allowed"
                              />
                            </div>
                          )}

                          <div>
                            <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">ATM Branch Name*</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g. Kilimani Plaza Milk ATM"
                              value={editingMachine.name}
                              onChange={(e) => setEditingMachine({ ...editingMachine, name: e.target.value })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-medium"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Physical Location*</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g. Kiandutu Market Road, Thika"
                              value={editingMachine.location}
                              onChange={(e) => setEditingMachine({ ...editingMachine, location: e.target.value })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-medium"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Stock Level (L)*</label>
                              <input
                                type="number"
                                required
                                min="0"
                                max={editingMachine.capacity}
                                step="any"
                                value={editingMachine.stock}
                                onChange={(e) => setEditingMachine({ ...editingMachine, stock: Number(e.target.value) })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono font-bold"
                              />
                            </div>

                            <div>
                              <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Max Capacity (L)</label>
                              <input
                                type="number"
                                required
                                min="1"
                                value={editingMachine.capacity}
                                onChange={(e) => setEditingMachine({ ...editingMachine, capacity: Number(e.target.value) })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono font-bold"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-3 font-sans">
                            <div>
                              <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Vending Type</label>
                              <select
                                value={editingMachine.productType}
                                onChange={(e) => setEditingMachine({ ...editingMachine, productType: e.target.value as 'milk' | 'yoghurt' | 'water' | 'oil' | 'fuel' })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-bold"
                              >
                                <option value="milk" className="bg-white text-slate-800">Milk</option>
                                <option value="yoghurt" className="bg-white text-slate-800">Yoghurt</option>
                                <option value="water" className="bg-white text-slate-800">Water</option>
                                <option value="oil" className="bg-white text-slate-800">Oil</option>
                                <option value="fuel" className="bg-white text-slate-800">Fuel</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-xs font-bold text-slate-600 uppercase mb-1 font-mono">Price/L (KES)</label>
                              <input
                                type="number"
                                required
                                min="1"
                                value={editingMachine.pricePerLitre}
                                onChange={(e) => setEditingMachine({ ...editingMachine, pricePerLitre: Number(e.target.value) })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-mono font-bold"
                              />
                            </div>

                            <div>
                              <label className="block text-xs font-bold text-amber-800 uppercase mb-1 font-mono">Alert Limit (L)</label>
                              <input
                                type="number"
                                required
                                min="0"
                                value={editingMachine.lowStockLimit}
                                onChange={(e) => setEditingMachine({ ...editingMachine, lowStockLimit: Number(e.target.value) })}
                                className="w-full px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs text-amber-800 focus:outline-none focus:ring-2 focus:ring-amber-100 focus:border-amber-600 font-mono font-bold"
                              />
                            </div>
                          </div>

                          <div className="flex items-center gap-3 bg-rose-50 border border-rose-100 p-3 rounded-xl">
                            <input
                              type="checkbox"
                              id="editIsDisabled"
                              checked={!!editingMachine.isDisabled}
                              onChange={(e) => setEditingMachine({ ...editingMachine, isDisabled: e.target.checked })}
                              className="w-4 h-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500/30 accent-rose-500 cursor-pointer"
                            />
                            <label htmlFor="editIsDisabled" className="text-xs font-bold text-rose-700 cursor-pointer select-none font-mono">
                              Disable Terminal (Blocks payments)
                            </label>
                          </div>

                          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 text-xs font-bold">
                            <button
                              type="button"
                              onClick={() => {
                                setShowEditMachineModal(false);
                                setEditingMachine(null);
                              }}
                              className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer font-mono"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-xl cursor-pointer hover:from-indigo-500 hover:to-blue-500 transition-all font-black uppercase tracking-wider shadow-md shadow-indigo-600/10"
                            >
                              Save Updates
                            </button>
                          </div>
                        </form>
                      </div>
                    </div>
                  )}

                </div>
              )}

              {/* -----------------------------------------------------------------
                  PORTAL TAB: SALES INTELLIGENCE & ANALYTICS
                  ----------------------------------------------------------------- */}
              {activeTab === 'sales' && (
                <SalesAnalyticsView 
                  transactions={transactions} 
                  machines={machines} 
                />
              )}

              {/* -----------------------------------------------------------------
                  PORTAL TAB: TRANSACTIONS LIST
                  ----------------------------------------------------------------- */}
              {activeTab === 'transactions' && (
                <TransactionHistory 
                  authToken={authToken} 
                  initialMachines={machines} 
                  userRole={user.role}
                />
              )}

              {/* -----------------------------------------------------------------
                  PORTAL TAB: SaaS TENANTS MANAGEMENT
                  ----------------------------------------------------------------- */}
              {activeTab === 'tenants' && user.role === 'admin' && (
                <div className="space-y-6 animate-fade-in">
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
                    <div>
                      <h2 className="text-xl font-black text-slate-900">SaaS Multi-Tenant Provisioning</h2>
                      <p className="text-xs text-indigo-600 font-medium font-mono mt-1">Configure partner enterprise organizations, hardware ATM quotas, and subscription states.</p>
                    </div>
                    <button 
                      onClick={() => {
                        setTenantError(null);
                        setShowNewTenantModal(true);
                      }}
                      className="px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-black uppercase tracking-wider rounded-xl hover:from-indigo-500 hover:to-blue-500 transition-all cursor-pointer flex items-center gap-2 shadow-md shadow-indigo-600/10"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Provision SaaS Tenant</span>
                    </button>
                  </div>

                  {/* SaaS General Analytics cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
                    <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
                      <div className="p-3 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl">
                        <Layers className="h-6 w-6" />
                      </div>
                      <div>
                        <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">Total Tenants</p>
                        <h4 className="text-xl font-extrabold text-slate-900 mt-1">{tenants.length}</h4>
                        <p className="text-[9px] text-slate-500">Registered SaaS partners</p>
                      </div>
                    </div>

                    <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
                      <div className="p-3 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl">
                        <Activity className="h-6 w-6" />
                      </div>
                      <div>
                        <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">Total Transactions</p>
                        <h4 className="text-xl font-extrabold text-indigo-600 mt-1">
                          {tenants.reduce((acc, t) => acc + (t.totalTransactionsCount || 0), 0).toLocaleString()}
                        </h4>
                        <p className="text-[9px] text-slate-500">Done across platform</p>
                      </div>
                    </div>

                    <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
                      <div className="p-3 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl">
                        <DollarSign className="h-6 w-6" />
                      </div>
                      <div>
                        <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">Active Accounts</p>
                        <h4 className="text-xl font-extrabold text-indigo-600 mt-1">
                          {tenants.filter(t => t.status === 'Active').length}
                        </h4>
                        <p className="text-[9px] text-slate-500">In good standing</p>
                      </div>
                    </div>

                    <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
                      <div className="p-3 bg-amber-50 text-amber-600 border border-amber-100 rounded-xl">
                        <AlertCircle className="h-6 w-6" />
                      </div>
                      <div>
                        <p className="text-[10px] font-mono font-bold text-amber-500 uppercase tracking-widest">Suspended Tenants</p>
                        <h4 className="text-xl font-extrabold text-amber-600 mt-1">
                          {tenants.filter(t => t.status === 'Suspended').length}
                        </h4>
                        <p className="text-[9px] text-slate-500">Service locks enabled</p>
                      </div>
                    </div>

                    <div className="bg-white border border-indigo-50 p-5 rounded-2xl shadow-sm flex items-center gap-4">
                      <div className="p-3 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl">
                        <Cpu className="h-6 w-6" />
                      </div>
                      <div>
                        <p className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">Hardware Scale</p>
                        <h4 className="text-xl font-extrabold text-slate-900 mt-1">
                          {machines.length} ATMs
                        </h4>
                        <p className="text-[9px] text-slate-500">Connected physical vending units</p>
                      </div>
                    </div>
                  </div>

                  {/* Tenants database ledger table list */}
                  <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
                    <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                      <h3 className="text-sm font-extrabold text-slate-900 font-sans">Active SaaS Business Accounts</h3>
                      <span className="text-[10px] font-mono font-bold bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded text-indigo-700">
                        Multi-Tenancy Isolation Rule Enabled
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-150 bg-slate-50 text-slate-400 font-mono font-bold text-[10px] uppercase tracking-widest">
                            <th className="px-6 py-3">Tenant Details</th>
                            <th className="px-6 py-3">Tenant ID</th>
                            <th className="px-6 py-3">Hardware Limit</th>
                            <th className="px-6 py-3">SaaS Transactions</th>
                            <th className="px-6 py-3">SaaS Fees Paid</th>
                            <th className="px-6 py-3 font-mono">SaaS Wallet</th>
                            <th className="px-6 py-3">SaaS Status</th>
                            <th className="px-6 py-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                          {tenants.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="px-6 py-12 text-center text-slate-400 font-mono">
                                No SaaS tenants registered. Click Provision Tenant to launch a partner.
                              </td>
                            </tr>
                          ) : (
                            tenants.map(tenant => (
                              <tr key={tenant.tenantId} className="hover:bg-slate-50 transition-colors">
                                <td className="px-6 py-4">
                                  <div className="font-extrabold text-slate-900">{tenant.name}</div>
                                  <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                    <span className="text-indigo-600 font-bold">Portal ID/Email:</span> {tenant.companyEmail}
                                  </div>
                                  {tenant.tillNumber && (
                                    <div className="inline-flex items-center gap-1 mt-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded text-[9px] font-mono font-bold">
                                      M-Pesa Till: {tenant.tillNumber}
                                    </div>
                                  )}
                                </td>
                                <td className="px-6 py-4">
                                  <span className="font-mono bg-slate-100 border border-slate-200 px-2 py-1 rounded text-slate-800 font-bold">
                                    {tenant.tenantId}
                                  </span>
                                </td>
                                <td className="px-6 py-4 font-mono font-bold text-slate-800">
                                  {machines.filter(m => m.tenantId === tenant.tenantId).length} / {tenant.maxMachines} ATMs
                                </td>
                                <td className="px-6 py-4">
                                  <div className="font-mono font-black text-slate-900">{tenant.saasTransactionsCount || 0}</div>
                                  <div className="text-[9px] text-slate-400 font-mono font-bold">
                                    {tenant.totalTransactionsCount || 0} attempted
                                  </div>
                                </td>
                                <td className="px-6 py-4 font-mono font-black text-indigo-700 bg-indigo-50/20">
                                  KES {(tenant.saasFeesPaid || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                </td>
                                <td className="px-6 py-4 font-mono font-extrabold text-indigo-600">
                                  KES {(tenant.balance || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </td>
                                <td className="px-6 py-4">
                                  <button
                                    onClick={() => handleToggleTenantStatus(tenant)}
                                    title={tenant.status === 'Active' ? 'Click to Disable account' : 'Click to Activate account'}
                                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-extrabold tracking-wide uppercase transition-all duration-200 hover:scale-105 active:scale-95 border cursor-pointer ${
                                      tenant.status === 'Active'
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 hover:text-emerald-800'
                                        : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100 hover:text-rose-800'
                                    }`}
                                  >
                                    <span className={`h-1.5 w-1.5 rounded-full ${tenant.status === 'Active' ? 'bg-emerald-500' : 'bg-rose-500 animate-pulse'}`} />
                                    {tenant.status === 'Active' ? 'Active' : 'Disabled'}
                                  </button>
                                </td>
                                <td className="px-6 py-4 text-right">
                                  <button
                                    onClick={() => {
                                      setEditingTenant({ ...tenant, password: '' });
                                      setTenantError(null);
                                      setShowEditTenantModal(true);
                                    }}
                                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-sans text-xs font-bold rounded-lg cursor-pointer transition-all shadow-sm"
                                  >
                                    Edit
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Provision SaaS Tenant Modal */}
                  {showNewTenantModal && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
                      <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-lg p-6 shadow-2xl relative">
                        <button 
                          onClick={() => {
                            setShowNewTenantModal(false);
                            setNewTenantStep(1);
                          }}
                          className="absolute top-4 right-4 p-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-500 rounded-lg transition-all cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>

                        <div className="flex items-center gap-2 mb-4">
                          <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                            <Plus className="h-5 w-5" />
                          </div>
                          <div>
                            <h3 className="text-sm font-black text-slate-900 font-sans">Onboard SaaS Tenant</h3>
                            <p className="text-[10px] text-indigo-600 font-medium">Bridges a physical vendor client account with isolation</p>
                          </div>
                        </div>

                        {/* 2-Step Progress Header */}
                        <div className="grid grid-cols-2 gap-2 mb-5">
                          <div 
                            onClick={() => setNewTenantStep(1)}
                            className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center gap-2 ${
                              newTenantStep === 1 
                                ? 'bg-indigo-50/80 border-indigo-300 text-indigo-900 shadow-sm' 
                                : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
                            }`}
                          >
                            <div className={`w-6 h-6 rounded-lg text-xs font-black flex items-center justify-center font-mono ${
                              newTenantStep === 1 ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600'
                            }`}>
                              1
                            </div>
                            <div>
                              <p className="text-[11px] font-bold font-sans leading-tight">Step 1: Business Info</p>
                              <p className="text-[9px] text-slate-400 font-mono">Account & Quota</p>
                            </div>
                          </div>

                          <div 
                            onClick={() => {
                              if (newTenant.tenantId && newTenant.name && newTenant.companyEmail && newTenant.password) {
                                setNewTenantStep(2);
                              }
                            }}
                            className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center gap-2 ${
                              newTenantStep === 2 
                                ? 'bg-indigo-50/80 border-indigo-300 text-indigo-900 shadow-sm' 
                                : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
                            }`}
                          >
                            <div className={`w-6 h-6 rounded-lg text-xs font-black flex items-center justify-center font-mono ${
                              newTenantStep === 2 ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600'
                            }`}>
                              2
                            </div>
                            <div>
                              <p className="text-[11px] font-bold font-sans leading-tight">Step 2: M-Pesa API Keys</p>
                              <p className="text-[9px] text-slate-400 font-mono">Daraja Credentials</p>
                            </div>
                          </div>
                        </div>

                        {tenantError && (
                          <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl mb-4 font-mono font-bold">
                            Error: {tenantError}
                          </div>
                        )}

                        {/* STEP 1: BUSINESS & ACCOUNT DETAILS */}
                        {newTenantStep === 1 && (
                          <form onSubmit={handleNextStep} className="space-y-4 text-xs font-sans">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">Unique Tenant ID* (Slug, e.g. "dairy-nairobi")</label>
                              <input
                                type="text"
                                required
                                placeholder="dairy-nairobi"
                                value={newTenant.tenantId}
                                onChange={(e) => setNewTenant({ ...newTenant, tenantId: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600"
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">Business / Company Name*</label>
                              <input
                                type="text"
                                required
                                placeholder="e.g. Nairobi Dairy Cooperatives"
                                value={newTenant.name}
                                onChange={(e) => setNewTenant({ ...newTenant, name: e.target.value })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2"
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono font-sans">Contact Email* (Used to sign in)</label>
                              <input
                                type="email"
                                required
                                placeholder="e.g. support@nairobidairy.co.ke"
                                value={newTenant.companyEmail}
                                onChange={(e) => setNewTenant({ ...newTenant, companyEmail: e.target.value })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800 focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono font-sans">Login Password for Portal*</label>
                              <input
                                type="password"
                                required
                                placeholder="Choose an initial password for merchant"
                                value={newTenant.password || ''}
                                onChange={(e) => setNewTenant({ ...newTenant, password: e.target.value })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                              />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono font-sans">M-Pesa Buy Goods Till Number*</label>
                                <input
                                  type="text"
                                  required
                                  placeholder="e.g. 889911 or 174379"
                                  value={newTenant.tillNumber || ''}
                                  onChange={(e) => {
                                    const val = e.target.value.replace(/\D/g, '');
                                    setNewTenant({ ...newTenant, tillNumber: val });
                                  }}
                                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800 focus:outline-none focus:ring-2"
                                />
                              </div>

                              <div>
                                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">Allowed ATM Quota</label>
                                <input
                                  type="number"
                                  required
                                  min="1"
                                  max="50"
                                  value={newTenant.maxMachines}
                                  onChange={(e) => setNewTenant({ ...newTenant, maxMachines: Number(e.target.value) })}
                                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono font-bold"
                                />
                              </div>
                            </div>

                            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 text-xs font-bold">
                              <button
                                type="button"
                                onClick={() => {
                                  setShowNewTenantModal(false);
                                  setNewTenantStep(1);
                                }}
                                className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl transition-all font-black uppercase tracking-wider shadow-md shadow-indigo-600/10 cursor-pointer flex items-center gap-1.5 font-sans"
                              >
                                <span>Next: Step 2 M-Pesa API Keys</span>
                                <ChevronRight className="h-4 w-4" />
                              </button>
                            </div>
                          </form>
                        )}

                        {/* STEP 2: M-PESA API CREDENTIALS PAGE */}
                        {newTenantStep === 2 && (
                          <form onSubmit={handleCreateTenant} className="space-y-4 text-xs font-sans animate-fade-in">
                            <div className="bg-emerald-50/70 border border-emerald-200 p-3 rounded-2xl text-[11px] text-emerald-950 leading-relaxed flex items-start gap-2.5">
                              <Key className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-bold text-emerald-950 font-sans">Safaricom Daraja M-Pesa API Credentials</p>
                                <p className="text-[10px] text-emerald-800 font-mono mt-0.5">
                                  Configure consumer_key, consumer_secret, shortcode, and passkey used to initiate M-Pesa STK Push payment requests.
                                </p>
                              </div>
                            </div>

                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                                Consumer Key* (<span className="text-indigo-600">consumer_key</span>)
                              </label>
                              <input
                                type="text"
                                required
                                placeholder="e.g. 7qX9K3mA2pZ1bL9v8n..."
                                value={newTenant.consumerKey || ''}
                                onChange={(e) => setNewTenant({ ...newTenant, consumerKey: e.target.value.trim() })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                                Consumer Secret* (<span className="text-indigo-600">consumer_secret</span>)
                              </label>
                              <input
                                type="text"
                                required
                                placeholder="e.g. 9bK0L4xP1zQ2wE3r4t..."
                                value={newTenant.consumerSecret || ''}
                                onChange={(e) => setNewTenant({ ...newTenant, consumerSecret: e.target.value.trim() })}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                              />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                                  Business Shortcode* (<span className="text-indigo-600">shortcode</span>)
                                </label>
                                <input
                                  type="text"
                                  required
                                  placeholder="e.g. 174379 or 600980"
                                  value={newTenant.shortCode || ''}
                                  onChange={(e) => {
                                    const val = e.target.value.replace(/\D/g, '');
                                    setNewTenant({ ...newTenant, shortCode: val });
                                  }}
                                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                />
                              </div>

                              <div>
                                <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                                  Passkey* (<span className="text-indigo-600">passkey</span>)
                                </label>
                                <input
                                  type="text"
                                  required
                                  placeholder="e.g. bfb279f9aa9b..."
                                  value={newTenant.passKey || ''}
                                  onChange={(e) => setNewTenant({ ...newTenant, passKey: e.target.value.trim() })}
                                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                />
                              </div>
                            </div>

                            <div className="flex justify-between items-center pt-4 border-t border-slate-100 text-xs font-bold">
                              <button
                                type="button"
                                onClick={() => setNewTenantStep(1)}
                                className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer flex items-center gap-1 font-sans"
                              >
                                <ChevronLeft className="h-4 w-4" />
                                <span>Back to Details</span>
                              </button>

                              <button
                                type="submit"
                                className="px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-xl hover:from-emerald-500 hover:to-teal-500 transition-all font-black uppercase tracking-wider shadow-lg shadow-emerald-600/20 cursor-pointer font-sans"
                              >
                                Provision SaaS Tenant
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Edit SaaS Tenant Modal */}
                  {showEditTenantModal && editingTenant && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
                      <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-lg p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto">
                        <button 
                          onClick={() => {
                            setShowEditTenantModal(false);
                            setEditingTenant(null);
                          }}
                          className="absolute top-4 right-4 p-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-500 rounded-lg transition-all cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>

                        <div className="flex items-center gap-2 mb-4">
                          <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                            <Settings className="h-5 w-5" />
                          </div>
                          <div>
                            <h3 className="text-sm font-black text-slate-900 font-sans">Modify Partner Subscription & M-Pesa API Keys</h3>
                            <p className="text-[10px] text-indigo-600 font-medium">Configure settings and Daraja credentials for {editingTenant.name}</p>
                          </div>
                        </div>

                        {tenantError && (
                          <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl mb-4 font-mono font-bold">
                            Error: {tenantError}
                          </div>
                        )}

                        <form onSubmit={handleUpdateTenant} className="space-y-4 text-xs font-sans">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">Tenant ID (Read-only)</label>
                            <input
                              type="text"
                              disabled
                              value={editingTenant.tenantId}
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-250 rounded-lg font-mono font-bold text-slate-500"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">Business / Company Name*</label>
                            <input
                              type="text"
                              required
                              value={editingTenant.name}
                              onChange={(e) => setEditingTenant({ ...editingTenant, name: e.target.value })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">Contact Email* (Used to sign in)</label>
                            <input
                              type="email"
                              required
                              value={editingTenant.companyEmail}
                              onChange={(e) => setEditingTenant({ ...editingTenant, companyEmail: e.target.value })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono font-sans">Login Password (Leave empty to keep current)</label>
                            <input
                              type="password"
                              placeholder="Enter new password to reset"
                              value={editingTenant.password || ''}
                              onChange={(e) => setEditingTenant({ ...editingTenant, password: e.target.value })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono font-sans">M-Pesa Buy Goods Till Number*</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g. 889911 or 174379"
                              value={editingTenant.tillNumber || ''}
                              onChange={(e) => {
                                const val = e.target.value.replace(/\D/g, '');
                                setEditingTenant({ ...editingTenant, tillNumber: val });
                              }}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800 focus:outline-none"
                            />
                          </div>

                          <div className="pt-2 border-t border-slate-100">
                            <h4 className="text-[11px] font-extrabold text-slate-800 font-sans flex items-center gap-1.5 mb-2">
                              <Key className="h-3.5 w-3.5 text-emerald-600" />
                              <span>M-Pesa API Credentials (Daraja)</span>
                            </h4>
                            
                            <div className="space-y-3 bg-slate-50 p-3 rounded-2xl border border-slate-200">
                              <div>
                                <label className="block text-[9px] font-bold text-slate-600 uppercase mb-1 font-mono">Consumer Key (consumer_key)</label>
                                <input
                                  type="text"
                                  placeholder="Consumer Key from Daraja portal"
                                  value={editingTenant.consumerKey || ''}
                                  onChange={(e) => setEditingTenant({ ...editingTenant, consumerKey: e.target.value.trim() })}
                                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-[11px] text-slate-800"
                                />
                              </div>

                              <div>
                                <label className="block text-[9px] font-bold text-slate-600 uppercase mb-1 font-mono">Consumer Secret (consumer_secret)</label>
                                <input
                                  type="text"
                                  placeholder="Consumer Secret from Daraja portal"
                                  value={editingTenant.consumerSecret || ''}
                                  onChange={(e) => setEditingTenant({ ...editingTenant, consumerSecret: e.target.value.trim() })}
                                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-[11px] text-slate-800"
                                />
                              </div>

                              <div>
                                <label className="block text-[9px] font-bold text-slate-600 uppercase mb-1 font-mono">Business Shortcode (shortcode)</label>
                                <input
                                  type="text"
                                  placeholder="Business Shortcode (e.g. 174379 or 600980)"
                                  value={editingTenant.shortCode || ''}
                                  onChange={(e) => {
                                    const val = e.target.value.replace(/\D/g, '');
                                    setEditingTenant({ ...editingTenant, shortCode: val });
                                  }}
                                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-[11px] text-slate-800"
                                />
                              </div>

                              <div>
                                <label className="block text-[9px] font-bold text-slate-600 uppercase mb-1 font-mono">Passkey (passkey)</label>
                                <input
                                  type="text"
                                  placeholder="Lipa Na M-Pesa Passkey"
                                  value={editingTenant.passKey || ''}
                                  onChange={(e) => setEditingTenant({ ...editingTenant, passKey: e.target.value.trim() })}
                                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-[11px] text-slate-800"
                                />
                              </div>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">Allowed ATM Quota</label>
                            <input
                              type="number"
                              required
                              min="1"
                              max="50"
                              value={editingTenant.maxMachines}
                              onChange={(e) => setEditingTenant({ ...editingTenant, maxMachines: Number(e.target.value) })}
                              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono font-bold"
                            />
                          </div>

                          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 text-xs font-bold">
                            <button
                              type="button"
                              onClick={() => {
                                setShowEditTenantModal(false);
                                setEditingTenant(null);
                              }}
                              className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer font-sans"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-xl hover:from-indigo-500 hover:to-blue-500 transition-all font-black uppercase tracking-wider shadow-md shadow-indigo-600/10 cursor-pointer font-sans"
                            >
                              Save Updates
                            </button>
                          </div>
                        </form>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* -----------------------------------------------------------------
                  PORTAL TAB: AUDIT LOGS
                  ----------------------------------------------------------------- */}
              {activeTab === 'logs' && user.role === 'admin' && (
                <div className="space-y-6">
                  <div className="flex justify-between items-center">
                    <div>
                      <h2 className="text-lg font-extrabold text-slate-900">Korapay Event Logs</h2>
                    </div>
                    <button 
                      onClick={fetchData}
                      className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 rounded-lg flex items-center gap-2 transition-colors cursor-pointer font-mono"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Refresh Stream
                    </button>
                  </div>

                  {/* Logs layout shell */}
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl h-[480px] p-4 font-mono overflow-y-auto space-y-2 text-xs text-slate-800 shadow-inner">
                    {logs.map((log, i) => (
                      <div key={i} className="flex items-start gap-4 p-2 rounded-xl hover:bg-slate-100 transition-colors">
                        <span className="text-[10px] text-slate-400 shrink-0 select-none font-bold font-mono">{new Date(log.timestamp).toLocaleTimeString()}</span>
                        
                        <span className={`px-2 py-0.5 rounded text-[9px] font-bold shrink-0 uppercase tracking-wider border ${
                          log.severity === 'ERROR' ? 'bg-red-50 text-red-700 border-red-200' :
                          log.severity === 'WARN' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                          'bg-indigo-50 text-indigo-700 border-indigo-200'
                        }`}>
                          {log.type}
                        </span>

                        <p className={`flex-1 font-medium ${
                          log.severity === 'ERROR' ? 'text-red-700' :
                          log.severity === 'WARN' ? 'text-amber-800' :
                          'text-slate-700'
                        }`}>
                          {log.message}
                        </p>

                        {(log.machineId || log.transactionId) && (
                          <div className="flex gap-1.5 shrink-0 select-none text-[9px] font-extrabold text-slate-400 font-mono">
                            {log.machineId && <span className="bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-slate-600">ATM: {log.machineId}</span>}
                            {log.transactionId && <span className="bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-slate-600">TX: {log.transactionId.substring(0, 10)}</span>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* -----------------------------------------------------------------
                  PORTAL TAB: STATION ATTENDANTS MANAGEMENT (ADMIN ONLY)
                  ----------------------------------------------------------------- */}
              {activeTab === 'attendants' && user.role === 'admin' && (
                <AttendantManagementPanel
                  authToken={authToken}
                  attendants={attendants}
                  machines={machines}
                  onRefresh={() => fetchData(0)}
                  onOpenAttendantPortal={onOpenAttendantPortal}
                />
              )}

              {/* -----------------------------------------------------------------
                  PORTAL TAB: CUSTOMER LOYALTY & REWARDS PROGRAM
                  ----------------------------------------------------------------- */}
              {activeTab === 'loyalty' && (
                <CustomerLoyaltyView authToken={authToken} currentUser={user} />
              )}

              {/* -----------------------------------------------------------------
                  PORTAL TAB: RFID CARDS & CASH CUSTOMER WALLETS
                  ----------------------------------------------------------------- */}
              {activeTab === 'rfid' && (
                <RFIDCardsView 
                  authToken={authToken} 
                  currentUser={user} 
                  machines={machines} 
                />
              )}

              {/* SaaS Wallet Top Up / Balance Adjustment Modal */}
              {showTopUpModal && topUpTenantId && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
                  <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md p-6 shadow-2xl relative text-slate-800 text-left">
                    {/* Only show close button if not actively verifying/confirmed to prevent accidental exit */}
                    {topUpStep !== 'VERIFYING' && topUpStep !== 'CONFIRMED' && (
                      <button 
                        onClick={resetTopUpModal}
                        className="absolute top-4 right-4 p-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-500 rounded-lg transition-all cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}

                    {topUpStep === 'FORM' && (
                      <>
                        <div className="flex items-center gap-2 mb-4">
                          <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                            <DollarSign className="h-5 w-5" />
                          </div>
                          <div>
                            <h3 className="text-sm font-black text-slate-900 font-sans">
                              {user.role === 'admin' ? 'Manage Merchant SaaS Wallet' : 'Top Up Prepaid SaaS Wallet'}
                            </h3>
                            <p className="text-[10px] text-indigo-600 font-medium font-mono">
                              {user.role === 'admin' ? `Adjust prepaid funds ledger for Tenant ID: ${topUpTenantId}` : 'Pre-pay transaction fees to keep ATM dispenses operational.'}
                            </p>
                          </div>
                        </div>

                        {topUpError && (
                          <div className="mb-4 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 flex gap-2">
                            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                            <span>{topUpError}</span>
                          </div>
                        )}

                        <form onSubmit={handleTopUpWallet} className="space-y-4">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                              {user.role === 'admin' ? 'Add Funds Amount (KES)*' : 'Top Up Amount (KES)*'}
                            </label>
                            <div className="relative">
                              <span className="absolute left-3 top-2 text-slate-400 font-mono text-xs font-bold">KES</span>
                              <input
                                type="number"
                                required
                                min="10"
                                max="100000"
                                value={topUpAmount}
                                onChange={(e) => setTopUpAmount(e.target.value)}
                                className="w-full pl-12 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-mono font-bold text-sm"
                                placeholder="e.g. 1000"
                              />
                            </div>
                            <p className="text-[9px] text-slate-500 mt-1 font-mono">
                              Minimum top-up: KES 10.00. Maximum per top-up: KES 100,000.00.
                            </p>
                          </div>

                          {user.role !== 'admin' && (
                            <div>
                              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                                Safaricom M-Pesa Phone Number*
                              </label>
                              <input
                                type="text"
                                required
                                value={topUpPhone}
                                onChange={(e) => setTopUpPhone(e.target.value)}
                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-mono font-bold text-sm"
                                placeholder="Enter M-Pesa phone (07... or 254...)"
                              />
                              <p className="text-[9px] text-slate-500 mt-1 font-mono">
                                Format: 2547XXXXXXXX, 2541XXXXXXXX or 07XXXXXXXX/01XXXXXXXX
                              </p>
                            </div>
                          )}

                          <div className="bg-slate-50 border border-slate-100 p-3 rounded-xl text-[11px] text-slate-600 space-y-1">
                            <div className="flex justify-between font-mono">
                              <span>Fee Deducted Per Dispense:</span>
                              <span className="font-bold text-indigo-600">KES 3.00</span>
                            </div>
                            <div className="flex justify-between font-mono">
                              <span>Safaricom M-Pesa Cost:</span>
                              <span className="font-bold text-slate-500">KES 0.00 (SaaS absorb)</span>
                            </div>
                            <p className="text-[10px] text-slate-500 font-sans pt-1 border-t border-slate-200 mt-1">
                              {user.role === 'admin' 
                                ? 'Adjusting the balance writes an audited SaaS Wallet Top-Up event into the multi-tenant system ledger.'
                                : 'Triggers an official Safaricom Daraja STK push directly to your handset. Upon inputting your M-Pesa PIN, your prepaid wallet will be credited automatically via the instant callback webhook.'
                              }
                            </p>
                          </div>

                          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 text-xs font-bold">
                            <button
                              type="button"
                              onClick={resetTopUpModal}
                              className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer font-sans"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={isTopUpLoading}
                              className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-xl hover:from-indigo-500 hover:to-blue-500 disabled:opacity-50 transition-all font-black uppercase tracking-wider shadow-md shadow-indigo-600/10 cursor-pointer font-sans flex items-center gap-1.5"
                            >
                              {isTopUpLoading ? (
                                <>
                                  <RefreshCw className="h-3 w-3 animate-spin" />
                                  <span>Please wait...</span>
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>{user.role === 'admin' ? 'Approve Ledger' : 'Authorize Top Up'}</span>
                                </>
                              )}
                            </button>
                          </div>
                        </form>
                      </>
                    )}

                    {topUpStep === 'VERIFYING' && (
                      <div className="text-center py-6 space-y-5">
                        <div className="flex justify-center">
                          <div className="relative">
                            <div className="h-16 w-16 rounded-full border-4 border-indigo-100 border-t-indigo-600 animate-spin flex items-center justify-center"></div>
                            <div className="absolute inset-0 flex items-center justify-center">
                              <DollarSign className="h-6 w-6 text-indigo-600 animate-pulse" />
                            </div>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <h3 className="text-base font-black text-slate-900 font-sans">
                            Verifying Payment...
                          </h3>
                          <p className="text-xs text-slate-600 leading-relaxed max-w-sm mx-auto">
                            Safaricom M-Pesa STK push has been dispatched to <span className="font-mono font-extrabold">{topUpPhone}</span> for <span className="font-mono font-extrabold text-indigo-600">KES {parseFloat(topUpAmount).toLocaleString()}</span>. Please enter your M-Pesa PIN on your phone to authorize.
                          </p>
                        </div>

                        <div className="bg-indigo-50/60 border border-indigo-100/80 rounded-2xl p-4 text-left space-y-2">
                          <div className="flex gap-2.5 items-start text-[11px] text-slate-700 leading-normal">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 mt-1.5 shrink-0" />
                            <span>Do not close this modal, refresh, or leave the page. We are securely listening to the Safaricom Daraja callback ledger in real-time.</span>
                          </div>
                          <div className="flex gap-2.5 items-start text-[11px] text-slate-700 leading-normal">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 mt-1.5 shrink-0" />
                            <span>Once you input your PIN and Safaricom processes the request, your prepaid float will be instantly credited and you will be returned to the dashboard.</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {topUpStep === 'CONFIRMED' && (
                      <div className="text-center py-8 space-y-4">
                        <div className="flex justify-center animate-pulse">
                          <div className="p-4 bg-emerald-50 text-emerald-600 rounded-full border border-emerald-100">
                            <CheckCircle2 className="h-12 w-12" />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <h3 className="text-lg font-black text-slate-900 font-sans">
                            Payment Verified!
                          </h3>
                          <p className="text-xs text-slate-500 font-sans">
                            Your top-up of <span className="font-mono font-bold text-slate-800">KES {parseFloat(topUpAmount).toLocaleString()}</span> has been confirmed.
                          </p>
                        </div>

                        <p className="text-[11px] text-emerald-700 font-semibold bg-emerald-50 py-1.5 px-4 rounded-full inline-block">
                          Returning to dashboard automatically...
                        </p>
                      </div>
                    )}

                    {topUpStep === 'FAILED' && (
                      <div className="text-center py-6 space-y-5">
                        <div className="flex justify-center">
                          <div className="p-4 bg-red-50 text-red-600 rounded-full border border-red-100">
                            <AlertCircle className="h-10 w-10" />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <h3 className="text-base font-black text-slate-900 font-sans">
                            Verification Failed
                          </h3>
                          <p className="text-xs text-red-700 max-w-sm mx-auto font-medium">
                            {topUpError || 'The transaction failed or was cancelled.'}
                          </p>
                        </div>

                        <div className="flex justify-center gap-3 pt-4 border-t border-slate-100 text-xs font-bold w-full">
                          <button
                            type="button"
                            onClick={resetTopUpModal}
                            className="flex-1 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer font-sans"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleTryAgainTopUp}
                            className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl transition-colors cursor-pointer font-sans"
                          >
                            Try Again
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SaaS Wallet Manual Verification Modal */}
              {showClaimModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-fade-in">
                  <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md p-6 shadow-2xl relative text-slate-800 text-left">
                    <button 
                      onClick={() => {
                        setShowClaimModal(false);
                        setClaimError(null);
                        setClaimSuccessMsg(null);
                        setClaimCheckoutId('');
                        setClaimAmount('500');
                      }}
                      className="absolute top-4 right-4 p-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-500 rounded-lg transition-all cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>

                    <div className="flex items-center gap-2 mb-4">
                      <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl border border-amber-100">
                        <CheckCircle2 className="h-5 w-5 animate-pulse" />
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-slate-900 font-sans">
                          Verify & Claim M-Pesa Topup
                        </h3>
                        <p className="text-[10px] text-amber-600 font-medium font-mono">
                          Manually verify and credit pending top-up transactions.
                        </p>
                      </div>
                    </div>

                    {claimError && (
                      <div className="mb-4 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 flex gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{claimError}</span>
                      </div>
                    )}

                    {claimSuccessMsg && (
                      <div className="mb-4 bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-800 flex gap-2">
                        <CheckCircle2 className="h-4.5 w-4.5 shrink-0 mt-0.5 text-emerald-600" />
                        <span>{claimSuccessMsg}</span>
                      </div>
                    )}

                    <form onSubmit={handleClaimWallet} className="space-y-4">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                          M-Pesa CheckoutRequestID*
                        </label>
                        <input
                          type="text"
                          required
                          value={claimCheckoutId}
                          onChange={(e) => setClaimCheckoutId(e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 font-mono text-xs font-bold"
                          placeholder="e.g. ws_CO_18072026085241743746580167"
                        />
                        <p className="text-[9px] text-slate-500 mt-1 font-mono">
                          Paste the exact Safaricom Checkout ID returned in your dashboard logs or SMS confirmation.
                        </p>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1 font-mono">
                          Top Up Amount (KES)*
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-2 text-slate-400 font-mono text-xs font-bold">KES</span>
                          <input
                            type="number"
                            required
                            min="10"
                            max="100000"
                            value={claimAmount}
                            onChange={(e) => setClaimAmount(e.target.value)}
                            className="w-full pl-12 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 font-mono font-bold text-sm"
                            placeholder="e.g. 500"
                          />
                        </div>
                      </div>

                      <div className="bg-amber-50/50 border border-amber-100 p-3 rounded-xl text-[10.5px] text-slate-600 leading-relaxed">
                        <p className="font-sans">
                          Enter the Safaricom CheckoutRequestID from your SMS or logs to manually verify and credit your prepaid wallet float.
                        </p>
                      </div>

                      <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 text-xs font-bold">
                        <button
                          type="button"
                          onClick={() => {
                            setShowClaimModal(false);
                            setClaimError(null);
                            setClaimSuccessMsg(null);
                            setClaimCheckoutId('');
                            setClaimAmount('500');
                          }}
                          className="px-4 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer font-sans"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isClaimLoading}
                          className="px-4 py-2 bg-amber-500 text-white rounded-xl hover:bg-amber-600 disabled:opacity-50 transition-all font-black uppercase tracking-wider shadow-md shadow-amber-500/10 cursor-pointer font-sans flex items-center gap-1.5"
                        >
                          {isClaimLoading ? (
                            <>
                              <RefreshCw className="h-3 w-3 animate-spin" />
                              <span>Verifying...</span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Verify & Claim Funds</span>
                            </>
                          )}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

            </>
          )}
        </main>

      </div>

    </div>
  );
}
