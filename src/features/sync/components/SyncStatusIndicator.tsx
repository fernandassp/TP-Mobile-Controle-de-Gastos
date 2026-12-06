import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText } from '../../../components';
import { useTheme } from '../../../theme';
import { useSyncState } from '../hooks/useSyncState';
import type { SyncStatus } from '../services/syncStatusStore';

const statusConfig: Record<
  SyncStatus,
  { icon: keyof typeof Ionicons.glyphMap; message: string; color: string }
> = {
  synced: {
    icon: 'cloud-done-outline',
    message: 'Sincronizado',
    color: '#16A34A',
  },
  syncing: {
    icon: 'sync-outline',
    message: 'Sincronizando...',
    color: '#D97706',
  },
  offline: {
    icon: 'cloud-offline-outline',
    message: 'Sem conexão',
    color: '#DC2626',
  },
  error: {
    icon: 'alert-circle-outline',
    message: 'Falha na sincronização',
    color: '#DC2626',
  },
};

export function SyncStatusIndicator() {
  const { colors } = useTheme();
  const { status, pendentes, ultimaSincronizacao } = useSyncState();
  const atual = statusConfig[status];
  const pendentesTexto =
    pendentes === 1 ? '1 pendente' : `${pendentes} pendentes`;

  return (
    <View style={styles.container} accessibilityRole="text">
      <View style={styles.row}>
        {status === 'syncing' ? (
          <ActivityIndicator size="small" color={atual.color} />
        ) : (
          <Ionicons name={atual.icon} size={20} color={atual.color} />
        )}
        <AppText variant="bodyStrong" color={atual.color}>
          {atual.message}
        </AppText>
        {pendentes > 0 ? (
          <View style={[styles.badge, { backgroundColor: colors.warningBg }]}>
            <AppText variant="caption" color="warning" style={styles.badgeText}>
              {pendentesTexto}
            </AppText>
          </View>
        ) : null}
      </View>
      {ultimaSincronizacao ? (
        <AppText variant="caption" color="textSecondary">
          Última sincronização: {formatarDataHora(ultimaSincronizacao)}
        </AppText>
      ) : null}
    </View>
  );
}

function formatarDataHora(iso: string): string {
  const data = new Date(iso);

  if (!Number.isFinite(data.getTime())) {
    return 'agora';
  }

  return data.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const styles = StyleSheet.create({
  container: {
    gap: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badge: {
    borderRadius: 100,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontWeight: '600',
  },
});
