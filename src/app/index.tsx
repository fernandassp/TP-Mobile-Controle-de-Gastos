import 'react-native-get-random-values';
import { useRouter, type Href } from 'expo-router';
import { useAuth } from '../context/AuthContext';
import { useAlertas } from '../hooks/useAlertas';
import HomeScreen from '../screens/HomeScreen';

export default function Index() {
  const router = useRouter();
  const { user } = useAuth();
  const { ultimoNaoLido } = useAlertas();

  function handleProfilePress() {
    router.push('/configuracoes' as Href);
  }

  return (
    <HomeScreen
      userName={user?.name || 'Você'}
      onPressProfile={handleProfilePress}
      onPressSeeAll={() => router.navigate('/lancamentos')}
      onPressBudgets={() => router.navigate('/orcamentos')}
      alertaOrcamento={
        ultimoNaoLido ? { titulo: ultimoNaoLido.titulo, mensagem: ultimoNaoLido.alerta.mensagem } : undefined
      }
      onPressAlert={() => router.navigate('/orcamentos/alertas')}
      onPressCategories={() => router.push('/categorias' as Href)}
      onPressNewTransaction={() => router.push('/lancamento/novo')}
    />
  );
}