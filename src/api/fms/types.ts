export type FmsPlatform = 'ap' | 'switch' | 'olg';

export interface FirmwareNote {
  note: string;
  created?: number;
  createdBy?: string;
}

export interface FirmwareItem {
  id: string;
  deviceType: string;
  platform?: FmsPlatform;
  revision: string;
  uri: string;
  release?: string;
  description?: string;
  image?: string;
  imageDate?: number;
  size?: number;
  downloadCount?: number;
  firmwareHash?: string;
  owner?: string;
  location?: string;
  uploader?: string;
  digest?: string;
  latest?: boolean;
  isRC?: boolean;
  notes?: FirmwareNote[];
  created?: number;
  status?: 'UPLOADING' | 'AVAILABLE' | 'DELETING' | 'DELETED' | 'FAILED';
  createdAt?: string;
  updatedAt?: string;
}

export interface FmsOffsetOptions {
  limit?: number;
  offset?: number;
}

export interface FmsOffsetPage {
  total?: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface FirmwareListPage extends FmsOffsetPage {
  items: FirmwareItem[];
}

export interface FirmwareAgeStatus {
  status: 'latest' | 'outdated' | 'unknown';
  ageKnown: boolean;
  ageSeconds?: number;
  latestId?: string;
  latestRevision?: string;
  latestUri?: string;
  latestImage?: string;
  latestImageDate?: number;
}

export interface FmsRevisionHistoryEntry {
  id: string;
  serialNumber: string;
  upgraded: number;
  fromRelease: string;
  toRelease: string;
  commandUUID: string;
  revisionId: string;
}

export interface RevisionHistoryPage extends FmsOffsetPage {
  history: FmsRevisionHistoryEntry[];
}

export interface FmsReportCount {
  tag: string;
  value: number;
}

export interface DeviceReportSummary {
  snapshot: number;
  numberOfDevices: number;
  ouis: FmsReportCount[];
  revisions: FmsReportCount[];
  deviceTypes: FmsReportCount[];
  status: FmsReportCount[];
  endPoints: FmsReportCount[];
  unknownFirmwares: FmsReportCount[];
  usingLatest: FmsReportCount[];
  totalSecondsOld: FmsReportCount[];
}

export type FmsDeviceStatus = 'connected' | 'disconnected' | 'unknown';
export type FmsInventoryMissingField = 'platform' | 'deviceType' | 'firmware';

export interface FmsDeviceSummary {
  serialNumber: string;
  registered: boolean;
  owprovInventoryId?: string;
  entityId?: string;
  venueId?: string;
  registeredAt?: number;
  deletedAt?: number;
  status: FmsDeviceStatus;
  deviceType?: string;
  platform?: FmsPlatform;
  currFirmwareVersion?: string;
  modelName?: string;
  manufacturer?: string;
  locale?: string;
  owgwEndpoint?: string;
  sessionId?: number;
  lastUpdate: number;
  missingFields: FmsInventoryMissingField[];
}

export interface FmsDeviceListPage {
  devices: FmsDeviceSummary[];
  nextCursor?: string;
  limit: number;
  hasMore: boolean;
}

export interface FmsActiveUpgradeJob {
  jobId: string;
  jobType: 'BULK_CAMPAIGN' | 'DIRECT_SINGLE' | 'ROLLBACK';
  batchId?: string | null;
  status: 'SCHEDULED' | 'WAITING_CONNECT' | 'UPGRADE_TRIGGERED' | 'RESET_SCHEDULED' | 'RESET_TRIGGERED';
  targetFirmwareVersion?: string | null;
  acquiredAt: string;
  deadlineAt?: string | null;
}

export interface FmsDeviceInformation {
  serialNumber: string;
  deviceType?: string;
  platform?: FmsPlatform;
  status?: FmsDeviceStatus;
  history: FmsRevisionHistoryEntry[];
  currentFirmware?: string;
  currentFirmwareDate?: number;
  latestFirmware?: string;
  latestFirmwareDate?: number;
  latestUri?: string;
  latestFirmwareAvailable: boolean;
  activeJob?: FmsActiveUpgradeJob | null;
}

export interface FmsConnectedDevice {
  serialNumber: string;
  deviceType?: string;
  platform?: FmsPlatform;
  status: FmsDeviceStatus;
  lastUpdate: number;
  revision?: string;
  endPoint?: string;
  modelName?: string;
  manufacturer?: string;
  entityId?: string;
  venueId?: string;
  activeJob?: FmsActiveUpgradeJob | null;
}

export interface FmsFleetRevision {
  serialNumber: string;
  revision: string;
  upgraded: number;
}

export interface FleetRevisionPage extends FmsOffsetPage {
  devices: FmsFleetRevision[];
}
