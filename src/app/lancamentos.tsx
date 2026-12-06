import { useRouter, type Href } from 'expo-router';
import TransactionsScreen from '../screens/TransactionsScreen';

export default function Explore() {
  const router = useRouter();

  return (
    <TransactionsScreen
      onPressTransaction={(id) => router.push(`/lancamento/${id}` as Href)}
      onPressNewTransaction={() => router.push('/lancamento/novo' as Href)}
    />
  );
}
