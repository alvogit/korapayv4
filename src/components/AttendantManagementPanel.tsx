import React, { useMemo, useState } from 'react';
import {
  UserCheck, Plus, Edit3, Trash2, Search, Phone, Mail, Check,
  AlertCircle, CheckCircle2, Copy, ExternalLink, X, MapPin, ShieldCheck
} from 'lucide-react';
import { Machine } from '../types';

export interface AttendantRecord {
  id?: string;
  firstName?: string;
  lastName?: string;
  name: string;
  phoneNumber?: string;
  email: string;
  role?: string;
  tenantId?: string;
  assignedMachineIds?: string[];
}

interface AttendantManagementPanelProps {
  authToken: string;
  attendants: AttendantRecord[];
  machines: Machine[];
  onRefresh: () => Promise<void> | void;
  onOpenAttendantPortal?: () => void;
}

function splitNameFallback(att: AttendantRecord): { firstName: string; lastName: string } {
  if (att.firstName || att.lastName) {
    return {
      firstName: (att.firstName || '').trim(),
      lastName: (att.lastName || '').trim()
    };
  }
  const parts = String(att.name || '').trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' ')
  };
}

export default function AttendantManagementPanel({
  authToken,
  attendants,
  machines,
  onRefresh,
  onOpenAttendantPortal
}: AttendantManagementPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal state for both Register & Edit modes
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'register' | 'edit'>('register');
  const [editingEmail, setEditingEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [assignedMachineIds, setAssignedMachineIds] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Inline delete confirmation state (avoids window.confirm inside iframe)
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState<string | null>(null);
  const [deletingEmail, setDeletingEmail] = useState<string | null>(null);

  const machineMap = useMemo(() => {
    const map: Record<string, Machine> = {};
    machines.forEach((m) => {
      map[String(m.machineId || '').toUpperCase()] = m;
    });
    return map;
  }, [machines]);

  const filteredAttendants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return attendants;
    return attendants.filter((att) => {
      const { firstName: fn, lastName: ln } = splitNameFallback(att);
      const fullName = `${fn} ${ln} ${att.name || ''}`.toLowerCase();
      const phone = String(att.phoneNumber || '').toLowerCase();
      const mail = String(att.email || '').toLowerCase();
      const stationText = (att.assignedMachineIds || [])
        .map((id) => {
          const m = machineMap[String(id).toUpperCase()];
          return `${id} ${m?.name || ''} ${m?.location || ''}`;
        })
        .join(' ')
        .toLowerCase();
      return fullName.includes(q) || phone.includes(q) || mail.includes(q) || stationText.includes(q);
    });
  }, [attendants, searchQuery, machineMap]);

  const uniqueAssignedStationsCount = useMemo(() => {
    const set = new Set<string>();
    attendants.forEach((att) => {
      (att.assignedMachineIds || []).forEach((id) => set.add(String(id).toUpperCase()));
    });
    return set.size;
  }, [attendants]);

  const openRegisterModal = () => {
    setModalMode('register');
    setEditingEmail('');
    setFirstName('');
    setLastName('');
    setPhoneNumber('');
    setEmail('');
    setPassword('');
    setAssignedMachineIds(machines[0]?.machineId ? [machines[0].machineId] : []);
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (att: AttendantRecord) => {
    const parsed = splitNameFallback(att);
    setModalMode('edit');
    setEditingEmail(att.email);
    setFirstName(parsed.firstName);
    setLastName(parsed.lastName);
    setPhoneNumber(att.phoneNumber || '');
    setEmail(att.email);
    setPassword('');
    setAssignedMachineIds(
      Array.isArray(att.assignedMachineIds)
        ? att.assignedMachineIds.map((id) => String(id).toUpperCase())
        : []
    );
    setFormError(null);
    setIsModalOpen(true);
  };

  const toggleStationSelection = (machineId: string) => {
    const upper = machineId.toUpperCase();
    setAssignedMachineIds((prev) =>
      prev.includes(upper) ? prev.filter((id) => id !== upper) : [...prev, upper]
    );
  };

  const handleCopyPortalLink = () => {
    const host = window.location.hostname.toLowerCase();
    const url = host.endsWith('korapay.co.ke')
      ? `${window.location.protocol}//station.korapay.co.ke`
      : `${window.location.origin}/station`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanFirst = firstName.trim();
    const cleanLast = lastName.trim();
    const cleanPhone = phoneNumber.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanFirst || !cleanLast) {
      setFormError('First name and last name are required.');
      return;
    }

    const phoneDigits = cleanPhone.replace(/\D/g, '');
    if (phoneDigits.length < 9) {
      setFormError('Please enter a valid phone number (minimum 9 digits).');
      return;
    }

    if (modalMode === 'register') {
      if (!cleanEmail || !cleanEmail.includes('@')) {
        setFormError('Please enter a valid login email address.');
        return;
      }
      if (password.length < 6) {
        setFormError('Password must be at least 6 characters long.');
        return;
      }
    } else if (password.length > 0 && password.length < 6) {
      setFormError('New password must be at least 6 characters long (or leave blank to keep current).');
      return;
    }

    if (assignedMachineIds.length === 0) {
      setFormError('Assign at least one vending station this attendant will manage.');
      return;
    }

    setIsSaving(true);
    try {
      const endpoint =
        modalMode === 'register'
          ? '/api/attendants'
          : `/api/attendants/${encodeURIComponent(editingEmail)}`;
      const method = modalMode === 'register' ? 'POST' : 'PATCH';

      const bodyPayload: Record<string, any> = {
        firstName: cleanFirst,
        lastName: cleanLast,
        phoneNumber: cleanPhone,
        assignedMachineIds
      };

      if (modalMode === 'register') {
        bodyPayload.email = cleanEmail;
        bodyPayload.password = password;
      } else if (password.length > 0) {
        bodyPayload.password = password;
      }

      const resp = await fetch(endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify(bodyPayload)
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not save attendant.');
      }

      setIsModalOpen(false);
      setBannerMessage({
        type: 'success',
        text:
          modalMode === 'register'
            ? `${cleanFirst} ${cleanLast} registered and assigned to ${assignedMachineIds.join(', ')}.`
            : `${cleanFirst} ${cleanLast}'s details and station assignment updated.`
      });
      await onRefresh();
    } catch (err: any) {
      setFormError(err.message || 'Failed to save attendant.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async (targetEmail: string) => {
    setDeletingEmail(targetEmail);
    setBannerMessage(null);
    try {
      const resp = await fetch(`/api/attendants/${encodeURIComponent(targetEmail)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to delete attendant.');
      }
      setDeleteConfirmEmail(null);
      setBannerMessage({
        type: 'success',
        text: `Attendant ${targetEmail} deleted.`
      });
      await onRefresh();
    } catch (err: any) {
      setBannerMessage({
        type: 'error',
        text: err.message || 'Failed to delete attendant.'
      });
    } finally {
      setDeletingEmail(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="glass-card border border-slate-200/80 rounded-2xl bg-white p-5 sm:p-6 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-600">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 tracking-tight">Station Attendants</h2>
              <p className="text-xs text-slate-500">
                Register, edit, and remove attendants, capture contact phone numbers, and assign exact vending stations they manage.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopyPortalLink}
            className="min-h-[44px] px-3.5 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
          >
            {copiedLink ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4 text-slate-500" />}
            <span>{copiedLink ? 'Portal Link Copied' : 'Copy Attendant Link'}</span>
          </button>

          {onOpenAttendantPortal && (
            <button
              type="button"
              onClick={onOpenAttendantPortal}
              className="min-h-[44px] px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <ExternalLink className="h-4 w-4" />
              <span>Attendant Portal</span>
            </button>
          )}

          <button
            type="button"
            onClick={openRegisterModal}
            className="min-h-[44px] px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Register Attendant</span>
          </button>
        </div>
      </div>

      {/* Summary & Search Row */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm">
          <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Attendants</p>
          <p className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{attendants.length}</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm">
          <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Covered Stations</p>
          <p className="text-2xl font-black text-indigo-600 mt-1 tabular-nums">
            {uniqueAssignedStationsCount} / {machines.length}
          </p>
        </div>

        <div className="md:col-span-2 bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by attendant name, phone, email, or vending station..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="min-h-[44px] px-3 py-2 text-xs font-bold text-slate-500 hover:text-slate-800 bg-slate-100 rounded-xl cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {bannerMessage && (
        <div
          className={`rounded-2xl p-3.5 border text-xs font-semibold flex items-center justify-between gap-3 ${
            bannerMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-center gap-2">
            {bannerMessage.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            )}
            <span>{bannerMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="text-slate-500 hover:text-slate-800 p-1 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Strict Isolation Notice */}
      <div className="bg-indigo-50/60 border border-indigo-100 rounded-2xl px-4 py-3 flex items-center gap-2.5 text-xs text-indigo-900">
        <ShieldCheck className="h-4 w-4 text-indigo-600 shrink-0" />
        <span>
          Station isolation is strictly enforced: when an attendant signs in, they only see and operate the exact vending station(s) assigned below.
        </span>
      </div>

      {/* Attendants Directory Table */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden">
        {filteredAttendants.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400">
              <UserCheck className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-800">
                {attendants.length === 0 ? 'No station attendants registered yet' : 'No attendants match your search'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {attendants.length === 0
                  ? 'Register an attendant with their first & last name, phone number, login credentials, and assigned vending station(s).'
                  : 'Try adjusting your search filter or clear it to view all attendants.'}
              </p>
            </div>
            {attendants.length === 0 && (
              <button
                type="button"
                onClick={openRegisterModal}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Register First Attendant</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="py-3.5 px-5">Full Name</th>
                  <th className="py-3.5 px-4">Phone Number</th>
                  <th className="py-3.5 px-4">Login Email</th>
                  <th className="py-3.5 px-4">Assigned Vending Station(s)</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredAttendants.map((att) => {
                  const parsed = splitNameFallback(att);
                  const assignedIds = Array.isArray(att.assignedMachineIds) ? att.assignedMachineIds : [];
                  const isConfirmingDelete = deleteConfirmEmail === att.email;
                  const isDeletingThis = deletingEmail === att.email;

                  return (
                    <tr key={att.email} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-5 align-top">
                        <p className="font-bold text-slate-900 text-sm leading-tight">
                          {parsed.firstName} {parsed.lastName}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          First: <span className="font-semibold text-slate-700">{parsed.firstName || '—'}</span> · Last:{' '}
                          <span className="font-semibold text-slate-700">{parsed.lastName || '—'}</span>
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        <div className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-800 tabular-nums">
                          <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span>{att.phoneNumber || 'Not set'}</span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        <div className="inline-flex items-center gap-1.5 font-mono text-indigo-700 font-medium">
                          <Mail className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                          <span>{att.email}</span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        {assignedIds.length === 0 ? (
                          <span className="text-amber-700 font-semibold">No station assigned</span>
                        ) : (
                          <div className="space-y-1.5">
                            {assignedIds.map((mid) => {
                              const st = machineMap[String(mid).toUpperCase()];
                              return (
                                <div
                                  key={mid}
                                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px]"
                                >
                                  <MapPin className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                                  <span className="font-bold text-slate-900">{st?.name || mid}</span>
                                  <span className="font-mono text-slate-500">({mid})</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-5 align-top text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(att)}
                            className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 hover:border-indigo-200 rounded-xl font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </button>

                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isDeletingThis}
                                onClick={() => handleConfirmDelete(att.email)}
                                className="min-h-[38px] px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-xl font-bold cursor-pointer disabled:opacity-50"
                              >
                                {isDeletingThis ? 'Deleting...' : 'Confirm Delete'}
                              </button>
                              <button
                                type="button"
                                disabled={isDeletingThis}
                                onClick={() => setDeleteConfirmEmail(null)}
                                className="min-h-[38px] px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDeleteConfirmEmail(att.email)}
                              className="min-h-[38px] px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-xl font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Register / Edit Attendant Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-lg shadow-2xl p-6 text-slate-800 text-left max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  {modalMode === 'register' ? 'Register Station Attendant' : 'Edit Station Attendant'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {modalMode === 'register'
                    ? 'Create an attendant account and choose the exact vending station(s) they can manage.'
                    : 'Update name, phone number, optional password reset, or assigned vending station(s).'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 font-semibold flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                    First Name*
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Mary"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                    Last Name*
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Wanjiku"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  Phone Number*
                </label>
                <input
                  type="tel"
                  required
                  placeholder="e.g. 0712 345 678 or 254712345678"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  Login Email*
                </label>
                <input
                  type="email"
                  required
                  disabled={modalMode === 'edit'}
                  placeholder="attendant@smartdairy.ke"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  {modalMode === 'register' ? 'Password (min 6 characters)*' : 'New Password (optional)'}
                </label>
                <input
                  type="password"
                  required={modalMode === 'register'}
                  minLength={modalMode === 'register' ? 6 : undefined}
                  placeholder={modalMode === 'register' ? 'Minimum 6 characters' : 'Leave blank to keep current password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[11px] font-bold text-indigo-700 uppercase tracking-wider">
                    Assigned Vending Station(s)*
                  </label>
                  <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                    Selected: {assignedMachineIds.length}
                  </span>
                </div>

                {machines.length === 0 ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800">
                    No vending stations configured yet. Add a vending station first under Smart Vending Stations.
                  </div>
                ) : (
                  <div className="max-h-52 overflow-y-auto space-y-2 p-2.5 bg-slate-50 border border-slate-200 rounded-2xl">
                    {machines.map((m) => {
                      const upperId = String(m.machineId || '').toUpperCase();
                      const checked = assignedMachineIds.includes(upperId);
                      return (
                        <label
                          key={m.machineId}
                          className={`flex items-start gap-3 p-2.5 rounded-xl border cursor-pointer transition-all ${
                            checked
                              ? 'bg-indigo-50/70 border-indigo-300 text-slate-900'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStationSelection(upperId)}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 truncate">{m.name}</span>
                              <span className="text-[11px] font-mono text-slate-500 shrink-0">{m.machineId}</span>
                            </div>
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              {m.location || 'Station'} · KES {Number(m.pricePerLitre || 0)}/L
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || machines.length === 0}
                  className="min-h-[44px] px-5 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-xs font-bold rounded-xl shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSaving
                    ? 'Saving...'
                    : modalMode === 'register'
                      ? 'Register Attendant'
                      : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
