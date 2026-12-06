export type Device = {
  id: string;
  userId: string;
  name: string;
  platform: 'android' | 'ios' | 'web';
  osVersion: string;
  lastSyncAt: string | null;
};