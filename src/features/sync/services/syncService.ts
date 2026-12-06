
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../../../config/firebase';
import { runDatabaseOperation } from '../../../database';
import { registerDevice } from './deviceService';
import { getNetworkStatus } from './networkMonitor';
import { setSyncStatus } from './syncStatusStore';

type PendingLaunchRow = {
  id_lancamento: string;
  id_usuario: string;
  id_categoria: string;
  tipo: 'receita' | 'despesa';
  valor: number;
  data: string;
  descricao: string;
  data_criacao: string | null;
  data_atualizacao: string | null;
  excluido: number;
};

export type SyncResult = {
  enviados: number;
  falhas: number;
  pendentes: number;
};

type LogStatus = 'sucesso' | 'parcial' | 'falha';

export async function checkSyncAvailability(): Promise<boolean> {
  const network = await getNetworkStatus();

  const isOnline =
    network.isConnected &&
    network.isInternetReachable !== false;

  if (!isOnline) {
    setSyncStatus('offline');
    return false;
  }

  return true;
}

export async function startSync(): Promise<boolean> {
  const canSync = await checkSyncAvailability();

  if (!canSync) {
    return false;
  }

  setSyncStatus('syncing');
  return true;
}

export function finishSync(): void {
  setSyncStatus('synced');
}

export function failSync(): void {
  setSyncStatus('error');
}

async function registrarLog(
  deviceId: string,
  status: LogStatus,
  quantidade: number,
): Promise<void> {
  const agora = new Date().toISOString();

  await runDatabaseOperation(async (database) => {
    await database.withTransactionAsync(async () => {
      await database.runAsync(
        `INSERT INTO LOG_SINCRONIZACAO
          (id_log, id_dispositivo, data_hora, status, qtd_registros)
         VALUES (?, ?, ?, ?, ?)`,
        `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        deviceId,
        agora,
        status,
        quantidade,
      );

      await database.runAsync(
        `UPDATE DISPOSITIVO
         SET ultima_sincronizacao = ?
         WHERE id_dispositivo = ?`,
        agora,
        deviceId,
      );
    });
  });
}

export async function syncPendingLaunches(): Promise<SyncResult> {
  const result: SyncResult = {
    enviados: 0,
    falhas: 0,
    pendentes: 0,
  };

  const canSync = await startSync();

  if (!canSync) {
    return result;
  }

  let deviceId: string | null = null;

  try {
    const user = auth.currentUser;

    if (!user) {
      throw new Error('É necessário estar autenticado para sincronizar.');
    }

    const userId = user.uid;

    // Garante que o dispositivo exista antes de registrar o log.
    const device = await registerDevice(userId);
    deviceId = device.id;

    const pendingLaunches = await runDatabaseOperation(
      async (database) => {
        return database.getAllAsync<PendingLaunchRow>(
          `SELECT
            id_lancamento,
            id_usuario,
            id_categoria,
            tipo,
            valor,
            data,
            descricao,
            data_criacao,
            data_atualizacao,
            excluido
          FROM LANCAMENTO
          WHERE id_usuario = ?
            AND status_sincronizacao = 'pendente'
          ORDER BY data_atualizacao ASC`,
          userId,
        );
      },
    );

    for (const launch of pendingLaunches) {
      try {
        if (auth.currentUser?.uid !== userId) {
          throw new Error('A sessão do usuário foi alterada.');
        }

        const launchRef = doc(
          db,
          'users',
          userId,
          'lancamentos',
          launch.id_lancamento,
        );

        await setDoc(launchRef, {
          ...launch,
        });

        await runDatabaseOperation(async (database) => {
          await database.runAsync(
            `UPDATE LANCAMENTO
             SET status_sincronizacao = 'sincronizado'
             WHERE id_lancamento = ?
               AND id_usuario = ?
               AND status_sincronizacao = 'pendente'
               AND data_atualizacao IS ?`,
            launch.id_lancamento,
            userId,
            launch.data_atualizacao,
          );
        });

        result.enviados++;
      } catch (error) {
        result.falhas++;

        console.error(
          `Erro ao sincronizar lançamento ${launch.id_lancamento}:`,
          error,
        );
      }
    }

    result.pendentes = await runDatabaseOperation(
      async (database) => {
        const row = await database.getFirstAsync<{ total: number }>(
          `SELECT COUNT(*) AS total
           FROM LANCAMENTO
           WHERE id_usuario = ?
             AND status_sincronizacao = 'pendente'`,
          userId,
        );

        return row?.total ?? 0;
      },
    );

    let logStatus: LogStatus;

    if (result.falhas === 0 && result.pendentes === 0) {
      logStatus = 'sucesso';
      finishSync();
    } else if (result.enviados > 0) {
      logStatus = 'parcial';
      failSync();
    } else {
      logStatus = 'falha';
      failSync();
    }

    await registrarLog(
      deviceId,
      logStatus,
      result.enviados + result.falhas,
    );

    console.log('[SYNC] Resultado final:', result);
    console.log('[SYNC] Log registrado:', logStatus);

    return result;
  } catch (error) {
    failSync();

    if (deviceId) {
      try {
        await registrarLog(
          deviceId,
          'falha',
          result.enviados + result.falhas,
        );
      } catch (logError) {
        console.error('[SYNC] Erro ao registrar log de falha:', logError);
      }
    }

    throw error;
  }
}
