import React, { useState, useEffect } from 'react';
import { Lock, Mail, AlertTriangle, ShieldCheck, UserCheck } from 'lucide-react';
import KorapayLogo from './KorapayLogo';

import { User } from '../types';

interface LoginProps {
  onSuccess: (token: string, user: User) => void;
  sessionExpired?: boolean;
}

export default function Login({ onSuccess, sessionExpired = false }: LoginProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupName, setSetupName] = useState('');
  const [needsSetup, setNeedsSetup] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (sessionExpired) {
      setError('You have been automatically logged out due to 30 minutes of inactivity.');
    }
  }, [sessionExpired]);

  useEffect(() => {
    fetch('/api/auth/setup-status')
      .then((res) => (res.ok ? res.json() : { needsSetup: false }))
      .then((data) => {
        if (data?.needsSetup) {
          setNeedsSetup(true);
        }
      })
      .catch(() => {
        // Ignore transient network error during setup check
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      const endpoint = needsSetup ? '/api/auth/setup-admin' : '/api/auth/login';
      const payload = needsSetup
        ? { name: setupName.trim(), email: email.trim(), password }
        : { email: email.trim(), password };

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Identity verification failed.');
      }

      onSuccess(data.token, data.user);
    } catch (err: any) {
      setError(err.message || 'Server did not respond. Check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div id="login-container" className="min-h-screen bg-slate-50 text-slate-800 flex flex-col justify-center py-12 sm:px-6 lg:px-8 relative overflow-hidden font-sans cyber-grid">
      {/* Accent background glow */}
      <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] bg-indigo-500/5 rounded-full blur-[140px] pointer-events-none"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-[60%] h-[60%] bg-blue-500/5 rounded-full blur-[160px] pointer-events-none"></div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md relative z-10">
        <div className="flex justify-center mb-6 drop-shadow-[0_4px_12px_rgba(99,102,241,0.12)]">
          <KorapayLogo variant="login" className="h-[4.5rem] w-auto" />
        </div>
        <h2 className="mt-6 text-center text-3xl font-black tracking-tight text-slate-900 antialiased font-sans">
          Smart ATM Gateway
        </h2>
        <p className="mt-2 text-center text-xs text-indigo-600/80 font-bold tracking-widest uppercase font-mono">
          {needsSetup ? 'Initial Administrator Setup' : 'Payment Collection & Machine Control Panel'}
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md relative z-10 px-4">
        <div className="glass-card py-10 px-8 shadow-xl shadow-indigo-950/5 rounded-3xl border border-indigo-100 sm:px-10 bg-white/80">
          {needsSetup && (
            <div className="mb-6 rounded-2xl bg-indigo-50 p-4 border border-indigo-200 text-indigo-900 text-xs flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-indigo-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Create Primary Admin Account</p>
                <p className="text-indigo-700/90 mt-1">
                  No administrator exists yet. Set up your admin credentials now to lock down this gateway.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="mb-6 rounded-2xl bg-red-50 p-4 border border-red-200 text-red-800 text-sm flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-red-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-red-800">Access Denied</p>
                <p className="text-red-700/80 mt-1">{error}</p>
              </div>
            </div>
          )}

          <form className="space-y-6" onSubmit={handleSubmit}>
            {needsSetup && (
              <div>
                <label htmlFor="setupName" className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono">
                  Administrator Name
                </label>
                <div className="mt-2 relative rounded-md shadow-sm">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-indigo-400">
                    <UserCheck className="h-4 w-4" />
                  </div>
                  <input
                    id="setupName"
                    name="setupName"
                    type="text"
                    required
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    className="block w-full pl-10 pr-3 py-3 bg-white text-slate-900 placeholder-slate-400 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 text-sm font-medium transition-all"
                    placeholder="e.g. Alvin Macharia"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="email" className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono">
                {needsSetup ? 'Administrator Email' : 'Operator Email'}
              </label>
              <div className="mt-2 relative rounded-md shadow-sm">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-indigo-400">
                  <Mail className="h-4 w-4" />
                </div>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="block w-full pl-10 pr-3 py-3 bg-white text-slate-900 placeholder-slate-400 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 text-sm font-medium transition-all"
                  placeholder="name@company.com"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="block text-xs font-bold text-indigo-600/80 uppercase tracking-widest font-mono">
                {needsSetup ? 'Strong Password (min 8 chars)' : 'Password'}
              </label>
              <div className="mt-2 relative rounded-md shadow-sm">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-indigo-400">
                  <Lock className="h-4 w-4" />
                </div>
                <input
                  id="password"
                  name="password"
                  type="password"
                  required
                  minLength={needsSetup ? 8 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="block w-full pl-10 pr-3 py-3 bg-white text-slate-900 placeholder-slate-400 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-400 text-sm font-medium transition-all"
                  placeholder="••••••••••••"
                />
              </div>
            </div>

            {!needsSetup && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 font-medium">
                  Session expires after 30 mins of inactivity
                </span>
              </div>
            )}

            <div>
              <button
                type="submit"
                disabled={isLoading}
                className="w-full flex justify-center py-3.5 px-4 border border-transparent rounded-xl text-sm font-black tracking-wide uppercase text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 disabled:from-zinc-200 disabled:to-zinc-300 disabled:text-zinc-400 transition-all duration-300 shadow-md hover:shadow-lg cursor-pointer transform active:scale-95"
              >
                {isLoading ? (
                  <span className="flex items-center gap-2 font-bold">
                    <svg className="animate-spin h-5 w-5 text-white" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    {needsSetup ? 'Creating Admin...' : 'Verifying Credentials...'}
                  </span>
                ) : needsSetup ? 'Claim Admin Account & Enter' : 'Sign In To Gateway'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}


