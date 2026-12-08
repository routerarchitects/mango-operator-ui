import { getFmsFlavor, type FmsFlavor } from '../client';

export interface FmsCapabilities {
  flavor: FmsFlavor;
  canUploadFirmware: boolean;
  canEditFirmware: boolean;
  canDeleteFirmware: boolean;
  canSyncS3Catalog: boolean;
  supportsMissingDeviceSet: boolean;
  supportsAgeKnownFlag: boolean;
  supportsFleetRevisions: boolean;
  supportsInventoryHealth: boolean;
  supportsDeviceReport: boolean;
  supportsDeviceInfo: boolean;
}

export const getFmsCapabilities = (flavor = getFmsFlavor()): FmsCapabilities => {
  const isMangoFms = flavor === 'mango-fms';
  return {
    flavor,
    canUploadFirmware: isMangoFms,
    canEditFirmware: isMangoFms,
    canDeleteFirmware: isMangoFms,
    canSyncS3Catalog: !isMangoFms,
    supportsMissingDeviceSet: isMangoFms,
    supportsAgeKnownFlag: isMangoFms,
    supportsFleetRevisions: isMangoFms,
    supportsInventoryHealth: isMangoFms,
    supportsDeviceReport: true,
    supportsDeviceInfo: true,
  };
};
