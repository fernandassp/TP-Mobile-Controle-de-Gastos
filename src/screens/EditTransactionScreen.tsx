import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Button, Platform, View, type ViewStyle } from 'react-native';
import { AppText, ContentContainer, useToast } from '../components';
import { useAuth } from '../context/AuthContext';
import { TransactionForm, type TransactionFormValues } from '../features/transactions/TransactionForm';
import { useLancamentos } from '../hooks/useLancamentos';
import { lancamentoRepository } from '../repositories/lancamentoRepository';
import { useTheme } from '../theme';
import type { Lancamento } from '../types';

interface EditTransactionScreenProps {
  id: string;
}

export function EditTransactionScreen({ id }: EditTransactionScreenProps) {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const { colors } = useTheme();
  const { categorias } = useLancamentos();

  const [lancamento, setLancamento] = useState<Lancamento | null>(null);
  const [completedRequest, setCompletedRequest] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const requestKey = `${user?.uid ?? 'signed-out'}:${id}`;
  const loading = completedRequest !== requestKey;

  const webViewportStyle: ViewStyle =
    Platform.OS === 'web'
      ? {
          height: '100vh' as unknown as number,
          maxHeight: '100vh' as unknown as number,
          overflow: 'hidden',
        }
      : { flex: 1 };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        if (!user) throw new Error('É necessário estar autenticado para carregar este lançamento.');
        const item = await lancamentoRepository.obterPorId(user.uid, id);
        if (!active) return;
        setLancamento(item);
        setLoadError(null);
      } catch (err: unknown) {
        if (!active) return;
        const message = err instanceof Error ? err.message : 'Não foi possível carregar o lançamento.';
        setLoadError(message);
        toast.error(message);
      } finally {
        if (active) setCompletedRequest(requestKey);
      }
    })();

    return () => {
      active = false;
    };
  }, [id, requestKey, user, toast]);

  const navigateAfterAction = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  const handleUpdate = async (values: TransactionFormValues) => {
    setSaving(true);
    try {
      if (!user) throw new Error('É necessário estar autenticado para atualizar um lançamento.');
      await lancamentoRepository.atualizar(user.uid, id, {
        tipo: values.tipo,
        valor: values.valor,
        descricao: values.descricao,
        categoriaId: values.categoriaId,
        data: values.dataIso,
      });
      toast.success('Lançamento atualizado.');
      navigateAfterAction();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível atualizar.';
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const performDelete = async () => {
    setDeleting(true);
    try {
      if (!user) throw new Error('É necessário estar autenticado para excluir um lançamento.');
      await lancamentoRepository.excluir(user.uid, id);
      toast.success('Lançamento excluído.');
      navigateAfterAction();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível excluir.';
      toast.error(message);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeletePress = () => {
    if (Platform.OS === 'web') {
      const confirmed =
        typeof window !== 'undefined'
          ? window.confirm('Deseja realmente excluir este lançamento?')
          : true;
      if (confirmed) {
        void performDelete();
      }
      return;
    }

    Alert.alert(
      'Excluir lançamento',
      'Deseja realmente excluir este lançamento?',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Excluir', style: 'destructive', onPress: performDelete },
      ],
    );
  };

  if (loading) {
    return (
      <View style={[{ flex: 1, backgroundColor: colors.bg }, webViewportStyle]}>
        <ContentContainer style={{ flex: 1, backgroundColor: colors.bg }}>
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        </ContentContainer>
      </View>
    );
  }

  if (!lancamento) {
    return (
      <View style={[{ flex: 1, backgroundColor: colors.bg }, webViewportStyle]}>
        <ContentContainer style={{ flex: 1, backgroundColor: colors.bg }}>
          <View style={{ padding: 16, gap: 12 }}>
            <AppText variant="h2">{loadError ?? 'Lançamento não encontrado.'}</AppText>
            <Button title="Voltar ao início" onPress={() => router.replace('/')} />
          </View>
        </ContentContainer>
      </View>
    );
  }

  return (
    <View style={[{ flex: 1, backgroundColor: colors.bg }, webViewportStyle]}>
      <ContentContainer style={{ flex: 1, backgroundColor: colors.bg }}>
        <AppText variant="h1" style={{ paddingHorizontal: 16, paddingTop: 12 }}>
          Editar lançamento
        </AppText>
        <TransactionForm
          initialValues={{
            tipo: lancamento.tipo,
            valor: lancamento.valor,
            descricao: lancamento.descricao,
            categoriaId: lancamento.categoriaId,
            dataIso: lancamento.data,
          }}
          categorias={categorias}
          submitLabel="Salvar alterações"
          submitting={saving}
          deleting={deleting}
          onSubmit={handleUpdate}
          onDelete={handleDeletePress}
        />
      </ContentContainer>
    </View>
  );
}