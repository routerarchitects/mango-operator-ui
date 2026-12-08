import { create } from 'zustand';

export type FirmwareTab = 'catalog' | 'report' | 'revisions' | 'inventory';

interface FirmwareUiState {
  activeTab: FirmwareTab;
  deviceType: string;
  rcOnly: boolean;
  pageSize: number;
  pageIndex: number;
  selectedFirmwareId: string | null;
  setActiveTab: (tab: FirmwareTab) => void;
  setDeviceType: (deviceType: string) => void;
  setRcOnly: (rcOnly: boolean) => void;
  setPageSize: (pageSize: number) => void;
  setPageIndex: (pageIndex: number) => void;
  selectFirmware: (id: string | null) => void;
}

export const useFirmwareUiStore = create<FirmwareUiState>((set, get) => ({
  activeTab: 'catalog',
  deviceType: '',
  rcOnly: false,
  pageSize: 25,
  pageIndex: 0,
  selectedFirmwareId: null,
  setActiveTab: (activeTab) => {
    if (activeTab !== get().activeTab) {
      set({ activeTab, selectedFirmwareId: null });
    }
  },
  setDeviceType: (deviceType) => set({ deviceType, pageIndex: 0 }),
  setRcOnly: (rcOnly) => set({ rcOnly, pageIndex: 0 }),
  setPageSize: (pageSize) => set({ pageSize, pageIndex: 0 }),
  setPageIndex: (pageIndex) => set({ pageIndex }),
  selectFirmware: (selectedFirmwareId) => set({ selectedFirmwareId }),
}));
