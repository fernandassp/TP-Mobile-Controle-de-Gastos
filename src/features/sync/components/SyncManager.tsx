
import { useEffect } from 'react';

import { useAuth } from '../../../context/AuthContext';
import { startSyncManager } from '../services/syncManager';

export function SyncManager() {
  const { user, loading } = useAuth();

  useEffect(() => {
    if (loading || !user) {
      return;
    }

    return startSyncManager(user.uid);
  }, [loading, user?.uid]);

  return null;
}
