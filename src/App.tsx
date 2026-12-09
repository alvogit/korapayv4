import React, { useState, useEffect } from 'react';
import Login from './components/Login';
import DashboardView from './components/DashboardView';
import PublicCardTopUpView from './components/PublicCardTopUpView';
import AttendantPortalView from './components/AttendantPortalView';
import { User } from './types';

export default function App() {
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  // Check if URL has card, topup, atm, or order parameter from scanned QR code or subdomain portal.korapay.co.ke
  const [initialAtmId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      return (params.get('atm') || params.get('machine') || '').trim().toUpperCase();
    }
    return '';
  });

  const [publicTopUpCard, setPublicTopUpCard] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const hostname = window.location.hostname.toLowerCase();
      const params = new URLSearchParams(window.location.search);
      if (hostname.startsWith('portal.') || hostname.includes('portal.')) {
        return params.get('card') || params.get('topup') || '';
      }

      const cardParam = params.get('card') || params.get('topup') || params.get('portal');
      if (cardParam !== null) return cardParam;
      if (params.get('atm') || params.get('order') !== null) return '';
      if (window.location.pathname === '/topup' || window.location.pathname === '/portal' || window.location.pathname === '/order') return '';
    }
    return null;
  });

  const [showAttendantPortal, setShowAttendantPortal] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const hostname = window.location.hostname.toLowerCase();
      const params = new URLSearchParams(window.location.search);
      return (
        hostname.startsWith('station.') ||
        window.location.pathname === '/station' ||
        window.location.pathname === '/attendant' ||
        params.get('station') !== null ||
        params.get('attendant') !== null
      );
    }
    return false;
  });

  const handleLoginSuccess = (token: string, userProfile: User) => {
    setSessionExpired(false);
    setAuthToken(token);
    setUser(userProfile);
    if (userProfile.role === 'attendant') {
      setShowAttendantPortal(true);
    }
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
  };

  useEffect(() => {
    if (!authToken) return;

    const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes (1,800,000 milliseconds)
    let timeoutId: NodeJS.Timeout;

    const resetInactivityTimer = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      timeoutId = setTimeout(() => {
        setSessionExpired(true);
        handleLogout();
      }, INACTIVITY_TIMEOUT_MS);
    };

    const userEvents = ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart', 'click'];

    // Kickstart the initial timer
    resetInactivityTimer();

    // Monitor live user interactions
    userEvents.forEach((event) => {
      window.addEventListener(event, resetInactivityTimer);
    });

    return () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      userEvents.forEach((event) => {
        window.removeEventListener(event, resetInactivityTimer);
      });
    };
  }, [authToken]);

  // Dedicated Attendant Dispatch Portal (automatic for attendant accounts or station subdomain / /station / /attendant)
  if ((authToken && user?.role === 'attendant') || showAttendantPortal) {
    return (
      <AttendantPortalView
        authToken={authToken}
        user={user}
        onLoginSuccess={handleLoginSuccess}
        onLogout={handleLogout}
        onBackToAdminDashboard={
          user && (user.role === 'admin' || user.role === 'operator')
            ? () => setShowAttendantPortal(false)
            : undefined
        }
      />
    );
  }

  // If customer accessed via QR code (or ?card=, ?topup=, ?atm=, ?order=, /order)
  if (publicTopUpCard !== null) {
    return (
      <PublicCardTopUpView
        initialCardIdentifier={publicTopUpCard}
        initialAtmId={initialAtmId}
        initialMode={publicTopUpCard ? 'card' : 'order'}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 cyber-grid selection:bg-indigo-500/20 selection:text-indigo-900">
      {authToken && user ? (
        <DashboardView 
          authToken={authToken} 
          user={user} 
          onLogout={handleLogout}
          onOpenAttendantPortal={() => setShowAttendantPortal(true)}
        />
      ) : (
        <Login 
          onSuccess={handleLoginSuccess}
          sessionExpired={sessionExpired}
        />
      )}
    </div>
  );
}
