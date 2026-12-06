import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  AppText,
  Button,
  Card,
  ContentContainer,
  useToast,
} from '../../../components';
import { useAuth } from '../../../context/AuthContext';
import { fonts, useTheme } from '../../../theme';
import { SyncStatusIndicator } from '../components/SyncStatusIndicator';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useSyncState } from '../hooks/useSyncState';
import { deleteAccountAndData } from '../services/accountDeletionService';
import { syncNow } from '../services/syncManager';

function confirmarExclusao(): Promise<boolean> {
  const titulo = 'Excluir conta e todos os dados?';
  const mensagem =
    'Esta ação é definitiva. Lançamentos, categorias personalizadas, orçamentos, alertas, dispositivos, logs e a conta de acesso serão removidos do aparelho, e os dados sincronizados também serão apagados do Firestore.';

  if (Platform.OS === 'web') {
    return Promise.resolve(window.confirm(`${titulo}\n\n${mensagem}`));
  }

  return new Promise((resolve) => {
    Alert.alert(titulo, mensagem, [
      { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
      {
        text: 'Excluir tudo',
        style: 'destructive',
        onPress: () => resolve(true),
      },
    ]);
  });
}

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const toast = useToast();
  const { user, signOut } = useAuth();
  const { status, pendentes } = useSyncState();
  const network = useNetworkStatus();
  const [sincronizando, setSincronizando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [pedindoSenha, setPedindoSenha] = useState(false);
  const [senha, setSenha] = useState('');
  const [erroSenha, setErroSenha] = useState<string | null>(null);

  const online =
    !!network &&
    network.isConnected &&
    network.isInternetReachable !== false;

  function voltar() {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace('/' as Href);
  }

  async function sincronizarAgora() {
    if (!user || sincronizando) return;

    if (!online) {
      toast.error(
        'Você está offline. As alterações continuam salvas e serão enviadas quando a conexão voltar.',
      );
      return;
    }

    setSincronizando(true);

    try {
      const resultado = await syncNow();

      if (!resultado) {
        toast.show({
          type: 'error',
          message: 'A sincronização ainda não está pronta. Tente novamente.',
        });
        return;
      }

      if (resultado.falhas > 0) {
        toast.error(
          `Sincronização parcial: ${resultado.falhas} falha(s). ${
            resultado.pendentes
          } registro(s) continuam pendentes.`,
        );
        return;
      }

      if (resultado.pendentes > 0) {
        toast.error(
          `${resultado.pendentes} registro(s) continuam pendentes e serão enviados automaticamente.`,
        );
        return;
      }

      toast.success(
        `Sincronização concluída: ${resultado.enviados} enviado(s) e ${resultado.recebidos} recebido(s).`,
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível sincronizar agora.',
      );
    } finally {
      setSincronizando(false);
    }
  }

  async function solicitarExclusao() {
    if (!user || excluindo) return;

    const confirmado = await confirmarExclusao();
    if (!confirmado) return;

    setSenha('');
    setErroSenha(null);
    setPedindoSenha(true);
  }

  function cancelarSenha() {
    if (excluindo) return;

    setPedindoSenha(false);
    setSenha('');
    setErroSenha(null);
  }

  async function confirmarExclusaoComSenha() {
    if (!user || excluindo) return;

    if (!senha.trim()) {
      setErroSenha('Informe sua senha atual.');
      return;
    }

    setExcluindo(true);
    setErroSenha(null);

    try {
      await deleteAccountAndData(user.uid, senha);
      setPedindoSenha(false);
      toast.success('Conta e dados excluídos definitivamente.');
      router.replace('/(auth)/welcome' as Href);
    } catch (error) {
      const mensagem =
        error instanceof Error
          ? error.message
          : 'Não foi possível excluir a conta e os dados.';

      setErroSenha(mensagem);
      toast.error(mensagem);
    } finally {
      setExcluindo(false);
    }
  }

  async function sair() {
    await signOut();
    router.replace('/(auth)/welcome' as Href);
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <ContentContainer style={styles.content}>
          <View style={styles.header}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Voltar"
              hitSlop={8}
              onPress={voltar}
              style={styles.back}
            >
              <Ionicons name="chevron-back" size={24} color={colors.title} />
            </Pressable>
            <AppText variant="h1">Ajustes</AppText>
          </View>

          <Card style={styles.card}>
            <View style={styles.sectionHeader}>
              <Ionicons name="person-circle-outline" size={22} color={colors.primaryText} />
              <AppText variant="h2">Conta</AppText>
            </View>
            <AppText variant="bodyStrong">{user?.name || 'Usuário'}</AppText>
            <AppText variant="caption">{user?.email || 'Sem e-mail'}</AppText>
          </Card>

          <Card style={styles.card}>
            <View style={styles.sectionHeader}>
              <Ionicons name="cloud-outline" size={22} color={colors.primaryText} />
              <AppText variant="h2">Sincronização</AppText>
            </View>

            <SyncStatusIndicator />

            <AppText variant="caption" color="textSecondary">
              {online
                ? 'Os dados ficam salvos no aparelho e são sincronizados com o Firestore quando há conexão.'
                : 'Você está offline. As alterações continuam salvas no aparelho e serão enviadas quando a conexão voltar.'}
            </AppText>

            <Button
              title={sincronizando ? 'Sincronizando...' : 'Sincronizar agora'}
              icon={
                <Ionicons
                  name="sync-outline"
                  size={20}
                  color={colors.onPrimary}
                />
              }
              loading={sincronizando || status === 'syncing'}
              onPress={sincronizarAgora}
            />

            {pendentes > 0 ? (
              <AppText variant="caption" color="warning">
                {pendentes === 1
                  ? '1 registro aguardando envio.'
                  : `${pendentes} registros aguardando envio.`}
              </AppText>
            ) : null}
          </Card>

          <Card style={[styles.card, { borderColor: colors.negative, borderWidth: 1 }]}>
            <View style={styles.sectionHeader}>
              <Ionicons name="shield-checkmark-outline" size={22} color={colors.negative} />
              <AppText variant="h2">Privacidade e LGPD</AppText>
            </View>

            <AppText variant="body">
              Você pode excluir definitivamente sua conta e todos os dados
              associados a ela. A exclusão alcança o Firestore, o banco local
              criptografado e o cadastro de autenticação. Não é possível
              desfazer.
            </AppText>

            <Button
              title={excluindo ? 'Excluindo...' : 'Excluir minha conta e meus dados'}
              variant="danger"
              icon={<Ionicons name="trash-outline" size={20} color="#FFFFFF" />}
              loading={excluindo}
              onPress={solicitarExclusao}
            />

            <AppText variant="caption" color="textSecondary">
              Para confirmar, você vai digitar sua senha atual. O Firebase exige
              uma autenticação recente antes de excluir a conta.
            </AppText>
          </Card>

          <Button title="Sair da conta" variant="secondary" onPress={sair} />
        </ContentContainer>
      </ScrollView>

      <Modal
        animationType="fade"
        onRequestClose={cancelarSenha}
        transparent
        visible={pedindoSenha}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <View style={styles.sectionHeader}>
              <Ionicons
                name="lock-closed-outline"
                size={22}
                color={colors.negative}
              />
              <AppText variant="h2">Confirmar identidade</AppText>
            </View>

            <AppText variant="body">
              Digite sua senha atual para confirmar a exclusão definitiva da
              conta e de todos os dados associados a ela.
            </AppText>

            <TextInput
              accessibilityLabel="Senha atual"
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              editable={!excluindo}
              onChangeText={(valor) => {
                setSenha(valor);
                if (erroSenha) setErroSenha(null);
              }}
              onSubmitEditing={() => {
                void confirmarExclusaoComSenha();
              }}
              placeholder="Senha atual"
              placeholderTextColor={colors.textSecondary}
              returnKeyType="done"
              secureTextEntry
              style={[
                styles.input,
                {
                  backgroundColor: colors.bg,
                  borderColor: erroSenha ? colors.negative : colors.border,
                  color: colors.title,
                },
              ]}
              value={senha}
            />

            {erroSenha ? (
              <AppText variant="caption" color="negative">
                {erroSenha}
              </AppText>
            ) : null}

            <Button
              title={excluindo ? 'Excluindo...' : 'Confirmar exclusão'}
              variant="danger"
              loading={excluindo}
              onPress={() => {
                void confirmarExclusaoComSenha();
              }}
            />

            <Button
              title="Cancelar"
              variant="secondary"
              disabled={excluindo}
              onPress={cancelarSenha}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { paddingTop: 16 },
  content: { paddingHorizontal: 16, gap: 14 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  back: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -8,
  },
  card: { gap: 10 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  modalOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    gap: 12,
    padding: 18,
    borderWidth: 1,
    borderRadius: 16,
  },
  input: {
    height: 48,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 16,
  },
  bold: { fontFamily: fonts.bodySemi },
});
