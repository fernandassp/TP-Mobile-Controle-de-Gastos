import * as Device from 'expo-device';
import { Platform } from 'react-native';

import { runDatabaseOperation } from '../../../database';
import { ensureLocalUser } from '../../../database/users';

import { getDeviceId } from './deviceIdService';
import type { Device as DeviceInfo } from '../types/device';

export async function getDeviceInfo(
  userId: string
): Promise<DeviceInfo> {
  const deviceId = await getDeviceId();

  const platform =
    Platform.OS === 'android' ||
    Platform.OS === 'ios' ||
    Platform.OS === 'web'
      ? Platform.OS
      : 'web';

  return {
    id: deviceId,
    userId,
    name: Device.deviceName ?? 'Dispositivo sem nome',
    platform,
    osVersion: Device.osVersion ?? 'Não identificada',
    lastSyncAt: null,
  };
}

export async function registerDevice(
  userId: string
): Promise<DeviceInfo> {
  if (!userId.trim()) {
    throw new Error('É necessário estar autenticado para registrar o dispositivo.');
  }

  const device = await getDeviceInfo(userId);

  return runDatabaseOperation(async (database) => {
    await database.withTransactionAsync(async () => {
      await ensureLocalUser(database, userId);

      await database.runAsync(
        `INSERT INTO DISPOSITIVO (
          id_dispositivo,
          id_usuario,
          nome,
          plataforma,
          versao_so
        )
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id_dispositivo) DO UPDATE SET
          id_usuario = excluded.id_usuario,
          nome = excluded.nome,
          plataforma = excluded.plataforma,
          versao_so = excluded.versao_so`,
        device.id,
        device.userId,
        device.name,
        device.platform,
        device.osVersion,
      );
    });

    const savedDevice = await database.getFirstAsync<{
      ultima_sincronizacao: string | null;
    }>(
      `SELECT ultima_sincronizacao
       FROM DISPOSITIVO
       WHERE id_dispositivo = ?`,
      device.id,
    );

    return {
      ...device,
      lastSyncAt: savedDevice?.ultima_sincronizacao ?? null,
    };
  });
}