import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { api } from '../api/client';
import i18n from '../i18n';

// Language preference survives logout: it is stored separately from the
// i18next detector cache (nex-lang), which is reset to English on logout.
export const LANG_PREF_KEY = 'nex-lang-user';

export interface Me {
  id: string;
  username: string;
  email?: string | null;
  display_name: string;
  is_admin: boolean;
  language?: string;
  created_at: string;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthCtx = createContext<AuthState>({ me: null, loading: true, refresh: async () => {}, logout: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  // Logged-out state always shows English; the previous UI language is kept
  // as the login preference. Never overwrite a saved pref with 'en'.
  const resetToEnglish = () => {
    if (i18n.language !== 'en') {
      localStorage.setItem(LANG_PREF_KEY, i18n.language);
      localStorage.setItem('nex-lang', 'en');
      void i18n.changeLanguage('en');
    }
  };

  const refresh = async () => {
    try {
      const res = await api.get<{ id: string } & Me>('/api/v1/me');
      setMe(res);
    } catch {
      setMe(null);
      resetToEnglish();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { refresh(); }, []);

  // Apply the language stored on the user account (source of truth);
  // fall back to the locally cached preference for older sessions.
  useEffect(() => {
    if (!me) return;
    const lang = me.language || localStorage.getItem(LANG_PREF_KEY);
    if (lang && lang !== i18n.language) {
      void i18n.changeLanguage(lang);
      localStorage.setItem(LANG_PREF_KEY, lang);
    }
  }, [me]);

  const logout = async () => {
    localStorage.setItem(LANG_PREF_KEY, i18n.language);
    localStorage.setItem('nex-lang', 'en');
    try { await api.post('/api/v1/auth/logout'); } catch { /* ignore */ }
    setMe(null);
    void i18n.changeLanguage('en');
  };

  return <AuthCtx.Provider value={{ me, loading, refresh, logout }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
