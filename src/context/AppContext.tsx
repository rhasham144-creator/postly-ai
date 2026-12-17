import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';

export type SafeUser = {
  id: string;
  email: string;
  name: string;
  avatarUrl: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended';
  emailVerified: boolean;
  provider: string;
  createdAt: string;
  lastLoginAt: string | null;
};

export type Profile = {
  businessName: string;
  bio: string;
  country: string;
  phone: string;
  website: string;
  timezone: string;
};

export type Capabilities = {
  ai: { configured: boolean; model: string; imageModel: string };
  payments: { stripe: boolean; stripeWebhook: boolean; manual: boolean };
  googleAuth: boolean;
  email: boolean;
};

export type FeatureFlags = {
  poster: boolean;
  caption: boolean;
  assistant: boolean;
  calendar: boolean;
  brandKit: boolean;
  analytics: boolean;
  projects: boolean;
};

export type AppSettings = {
  siteName: string;
  supportEmail: string;
  announcement: string;
  manualPaymentsEnabled: boolean;
  paymentInstructions: string;
  paymentAccountDetails: string;
};

export type Plan = {
  id: string;
  name: string;
  tagline: string;
  priceMonthly: number;
  priceYearly: number;
  currency: string;
  features: string[];
  limits: PlanLimits;
  isPopular: boolean;
  sortOrder: number;
  active: boolean;
};

export type PlanLimits = {
  captionsPerMonth: number;
  postersPerMonth: number;
  assistantMessagesPerMonth: number;
  brandKits: number;
  projects: number;
  imageVariations: number;
  premiumStyles: boolean;
  advancedCaptions: boolean;
  watermark: boolean;
};

export type UsageSummary = {
  periodStart: string;
  captions: number;
  posters: number;
  assistantMessages: number;
  tokens: number;
  limits: PlanLimits;
};

export type Subscription = {
  id?: string;
  planId: string;
  planName?: string;
  status: string;
  provider?: string;
  cycle?: string;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
};

export type SafeSubscription = Subscription | null;

type MeResponse = {
  user: SafeUser | null;
  profile: Profile | null;
  capabilities: Capabilities;
  settings: AppSettings;
  featureFlags: FeatureFlags;
  plan?: Plan;
  subscription?: SafeSubscription;
  usage?: UsageSummary;
};

type AppContextValue = {
  user: SafeUser | null;
  profile: Profile | null;
  capabilities: Capabilities | null;
  settings: AppSettings | null;
  featureFlags: FeatureFlags | null;
  loading: boolean;
  refresh: () => Promise<MeResponse | null>;
  setUser: (user: SafeUser | null) => void;
  setProfile: (profile: Profile | null) => void;
  logout: () => Promise<void>;
};

const AppContext = createContext<AppContextValue>({
  user: null,
  profile: null,
  capabilities: null,
  settings: null,
  featureFlags: null,
  loading: true,
  refresh: async () => null,
  setUser: () => {},
  setProfile: () => {},
  logout: async () => {},
});

export const DEFAULT_FLAGS: FeatureFlags = {
  poster: true,
  caption: true,
  assistant: true,
  calendar: true,
  brandKit: true,
  analytics: true,
  projects: true,
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SafeUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [featureFlags, setFeatureFlags] = useState<FeatureFlags | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (): Promise<MeResponse | null> => {
    try {
      const data = (await api<MeResponse>('/auth/me')) as MeResponse;
      setUser(data.user || null);
      setProfile(data.profile || null);
      setCapabilities(data.capabilities || null);
      setSettings(data.settings || null);
      setFeatureFlags({ ...DEFAULT_FLAGS, ...(data.featureFlags || {}) });
      return data;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    window.addEventListener('postly:unauthorized', onUnauthorized);
    return () => window.removeEventListener('postly:unauthorized', onUnauthorized);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* clearing local state regardless */
    }
    setUser(null);
    setProfile(null);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      user,
      profile,
      capabilities,
      settings,
      featureFlags,
      loading,
      refresh,
      setUser,
      setProfile,
      logout,
    }),
    [user, profile, capabilities, settings, featureFlags, loading, refresh, logout],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  return useContext(AppContext);
}
