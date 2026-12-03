import { create } from 'zustand';

export type NetworkQuality = 'strong' | 'weak' | 'unstable' | 'offline';

interface NetworkState {
  isOffline: boolean;
  quality: NetworkQuality;
  saveDataMode: boolean; // True if user is on cellular/weak connection
  
  setOffline: (isOffline: boolean) => void;
  setQuality: (quality: NetworkQuality) => void;
  setSaveDataMode: (enabled: boolean) => void;
}

export const useNetworkStore = create<NetworkState>((set) => ({
  // Guarded: CI runs Node 20, which has no global navigator, and importing
  // this store must not throw outside a browser.
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  quality: 'strong', // Default
  saveDataMode: false,

  setOffline: (isOffline) => set({ isOffline, quality: isOffline ? 'offline' : 'strong' }),
  setQuality: (quality) => set({ quality }),
  setSaveDataMode: (saveDataMode) => set({ saveDataMode }),
}));
