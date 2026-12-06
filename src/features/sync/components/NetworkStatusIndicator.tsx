import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';

import { useTheme } from '../../../theme';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useSyncState } from '../hooks/useSyncState';

/**
 * Indicador compacto de conectividade/sincronização usado no cabeçalho.
 * Ao tocar, abre a tela de ajustes, onde é possível sincronizar manualmente e
 * exercer os direitos da LGPD.
 */
export function NetworkStatusIndicator() {
  const networkStatus = useNetworkStatus();
  const { status, pendentes } = useSyncState();
  const { colors } = useTheme();
  const router = useRouter();

  const semConexao =
    !!networkStatus &&
    (!networkStatus.isConnected ||
      networkStatus.isInternetReachable === false);

  let iconName: keyof typeof Ionicons.glyphMap = 'cloud-outline';
  let color = colors.icon;
  let mensagem = 'Sincronização';

  if (semConexao || status === 'offline') {
    iconName = 'cloud-offline-outline';
    color = colors.negative;
    mensagem = 'Sem conexão';
  } else if (status === 'syncing') {
    iconName = 'sync-outline';
    color = colors.warning;
    mensagem = 'Sincronizando';
  } else if (status === 'error') {
    iconName = 'alert-circle-outline';
    color = colors.negative;
    mensagem = 'Falha na sincronização';
  } else if (status === 'synced') {
    iconName = 'cloud-done-outline';
    color = colors.positive;
    mensagem = 'Sincronizado';
  }

  const pendentesTexto =
    pendentes === 1 ? '1 registro pendente' : `${pendentes} registros pendentes`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${mensagem}${
        pendentes > 0 ? `, ${pendentesTexto}` : ''
      }. Abrir ajustes de sincronização e privacidade.`}
      hitSlop={8}
      onPress={() => router.push('/configuracoes' as Href)}
      style={styles.container}
    >
      {status === 'syncing' && !semConexao ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <Ionicons name={iconName} size={20} color={color} />
      )}
      {pendentes > 0 ? (
        <Ionicons name="ellipse" size={6} color={colors.warning} />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    minHeight: 44,
  },
});
