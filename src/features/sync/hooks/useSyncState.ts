import { useEffect, useState } from 'react';

import {
  getSyncState,
  subscribeToSyncState,
  SyncState,
} from '../services/syncStatusStore';

export function useSyncState(): SyncState {
  const [state, setState] = useState<SyncState>(getSyncState);

  useEffect(() => subscribeToSyncState(setState), []);

  return state;
}
