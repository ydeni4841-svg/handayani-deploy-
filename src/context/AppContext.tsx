import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { applyBrandTheme } from '../lib/theme';
import { SESSION_EXPIRED_EVENT } from '../lib/sessionActivity';

/** Cek berkala (pasif, tidak memperpanjang idle timeout) agar layar keluar sendiri saat sesi habis. */
const SESSION_CHECK_INTERVAL_MS = 60_000;
import type {
  Customer,
  Employee,
  FaqItem,
  HouseType,
  HouseUnit,
  JobVacancy,
  NewsArticle,
  Project,
  UserAccount,
  WebsiteSetting,
} from '../shared/types';

export interface PublicBootstrapData {
  websiteSettings: WebsiteSetting | null;
  projects: Project[];
  houseTypes: HouseType[];
  houseUnits: HouseUnit[];
  news: NewsArticle[];
  faqs: FaqItem[];
  jobVacancies: JobVacancy[];
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

interface AppContextValue {
  publicData: PublicBootstrapData;
  loadingPublic: boolean;
  authUser: Omit<UserAccount, 'passwordHash'> | null;
  authEmployee: Employee | null;
  authCustomer: Customer | null;
  /** Izin efektif pengguna yang login (Admin selalu penuh). */
  authPermissions: string[];
  loadingAuth: boolean;
  toasts: ToastMessage[];
  addToast: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;
  refreshPublicData: () => Promise<void>;
  refreshAuth: () => Promise<Omit<UserAccount, 'passwordHash'> | null>;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [publicData, setPublicData] = useState<PublicBootstrapData>({
    websiteSettings: null,
    projects: [],
    houseTypes: [],
    houseUnits: [],
    news: [],
    faqs: [],
    jobVacancies: [],
  });
  const [loadingPublic, setLoadingPublic] = useState(true);
  const [authUser, setAuthUser] = useState<Omit<UserAccount, 'passwordHash'> | null>(null);
  const [authEmployee, setAuthEmployee] = useState<Employee | null>(null);
  const [authCustomer, setAuthCustomer] = useState<Customer | null>(null);
  const [authPermissions, setAuthPermissions] = useState<string[]>([]);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshPublicData = useCallback(async () => {
    try {
      const resp = await fetch('/api/public/bootstrap');
      if (resp.ok) {
        const data = (await resp.json()) as PublicBootstrapData;
        setPublicData(data);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoadingPublic(false);
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const resp = await fetch('/api/auth/me', { credentials: 'include' });
      if (resp.ok) {
        const data = await resp.json();
        setAuthUser(data.user);
        setAuthEmployee(data.employee);
        setAuthCustomer(data.customer);
        setAuthPermissions(Array.isArray(data.permissions) ? data.permissions : []);
        return data.user as Omit<UserAccount, 'passwordHash'>;
      }
      setAuthUser(null);
      setAuthEmployee(null);
      setAuthCustomer(null);
      setAuthPermissions([]);
      return null;
    } catch {
      setAuthUser(null);
      return null;
    } finally {
      setLoadingAuth(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    setAuthUser(null);
    setAuthEmployee(null);
    setAuthCustomer(null);
    setAuthPermissions([]);
    addToast('info', 'Anda telah keluar dari sistem.');
  }, [addToast]);

  // Warna merek dari Pengaturan Website berlaku untuk seluruh website & dashboard (kontras dijaga otomatis).
  const primaryColor = publicData.websiteSettings?.primaryColor;
  const accentColor = publicData.websiteSettings?.accentColor;
  useEffect(() => {
    applyBrandTheme(primaryColor, accentColor);
  }, [primaryColor, accentColor]);

  useEffect(() => {
    // Audit navigasi F-6: tidak lagi membuka koneksi Firestore (getDocFromServer test/connection) di setiap
    // pemuatan halaman. Firebase hanya dimuat oleh halaman yang memakainya (login Google, formulir minat).
    refreshPublicData();
    refreshAuth();
  }, [refreshPublicData, refreshAuth]);

  // Sesi berakhir di server (idle 90 menit / absolut 12 jam / logout di tempat lain) → kembali ke login.
  const isLoggedIn = Boolean(authUser);
  useEffect(() => {
    if (!isLoggedIn) return;
    const expire = () => {
      setAuthUser(null);
      setAuthEmployee(null);
      setAuthCustomer(null);
      setAuthPermissions([]);
      addToast('info', 'Sesi Anda telah berakhir. Silakan login kembali.');
    };
    const verify = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const resp = await fetch('/api/auth/me', { credentials: 'include', headers: { 'X-Session-Activity': 'passive' } });
        if (resp.ok && (await resp.json()).user === null) expire();
      } catch {
        // gangguan jaringan: coba lagi pada putaran berikutnya
      }
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    document.addEventListener('visibilitychange', verify);
    const timer = window.setInterval(verify, SESSION_CHECK_INTERVAL_MS);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, expire);
      document.removeEventListener('visibilitychange', verify);
      window.clearInterval(timer);
    };
  }, [isLoggedIn, addToast]);

  return (
    <AppContext.Provider
      value={{
        publicData,
        loadingPublic,
        authUser,
        authEmployee,
        authPermissions,
        authCustomer,
        loadingAuth,
        toasts,
        addToast,
        dismissToast,
        refreshPublicData,
        refreshAuth,
        logout,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
