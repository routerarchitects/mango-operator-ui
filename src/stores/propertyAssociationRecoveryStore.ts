import { create } from 'zustand';

export type PendingAssociationResourceType = 'contact' | 'location';

export interface PendingAssociation {
  resourceType: PendingAssociationResourceType;
  resourceId: string;
  venueId: string;
  ownerPropertyId: string;
}

interface PropertyAssociationRecoveryState {
  pending: Record<string, PendingAssociation>;
  remember: (association: PendingAssociation) => void;
  clear: (
    resourceType: PendingAssociationResourceType,
    venueId: string,
    ownerPropertyId: string
  ) => void;
  clearAll: () => void;
}

export const pendingAssociationKey = (
  resourceType: PendingAssociationResourceType,
  venueId: string,
  ownerPropertyId: string
): string => `${resourceType}:${venueId}:${ownerPropertyId}`;

/**
 * Session-memory recovery for an OWPROV resource that was created before its
 * Venue association failed. Only identifiers are retained; form data and
 * sensitive Contact/Location fields never leave the modal.
 */
export const usePropertyAssociationRecoveryStore = create<PropertyAssociationRecoveryState>((set) => ({
  pending: {},
  remember: (association) =>
    set((state) => ({
      pending: {
        ...state.pending,
        [pendingAssociationKey(
          association.resourceType,
          association.venueId,
          association.ownerPropertyId
        )]: association,
      },
    })),
  clear: (resourceType, venueId, ownerPropertyId) =>
    set((state) => {
      const key = pendingAssociationKey(resourceType, venueId, ownerPropertyId);
      if (!(key in state.pending)) return state;
      const pending = { ...state.pending };
      delete pending[key];
      return { pending };
    }),
  clearAll: () => set({ pending: {} }),
}));

export const clearPropertyAssociationRecovery = (): void => {
  usePropertyAssociationRecoveryStore.getState().clearAll();
};
