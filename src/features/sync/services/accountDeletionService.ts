import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  startAfter,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import type { SQLiteDatabase } from 'expo-sqlite';

import { auth, db } from '../../../config/firebase';
import { runDatabaseOperation } from '../../../database';

const COLECOES_REMOTAS = [
  'lancamentos',
  'categorias',
  'orcamentos',
  'alertas',
];

/** Mesmo valor do limite de operações por batch do Firestore. */
const TAMANHO_PAGINA = 450;

function exigirUsuario(userId: string): string {
  if (!userId.trim()) {
    throw new Error('É necessário estar autenticado para excluir os dados.');
  }

  return userId;
}

function mensagemDeErro(error: unknown): string {
  const codigo = (error as { code?: string } | null)?.code;

  switch (codigo) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'Senha atual incorreta. Tente novamente.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas de confirmação. Aguarde alguns minutos e tente novamente.';
    case 'auth/user-mismatch':
      return 'A sessão não corresponde à conta. Entre novamente e repita a exclusão.';
    case 'auth/requires-recent-login':
      return 'Por segurança, entre novamente na conta e repita a exclusão.';
    case 'auth/network-request-failed':
    case 'unavailable':
      return 'Sem conexão com a internet. Tente de novo quando estiver online.';
    case 'permission-denied':
      return 'Não foi possível excluir os dados no servidor. Entre novamente e tente outra vez.';
    default:
      return 'Não foi possível excluir a conta e os dados. Tente novamente.';
  }
}

/**
 * Confirma a identidade do usuário com a senha atual antes de qualquer
 * exclusão. Isso evita apagar dados e depois receber
 * `auth/requires-recent-login` ao remover a conta.
 */
export async function reauthenticateUser(senha: string): Promise<void> {
  const usuario = auth.currentUser;

  if (!usuario) {
    throw new Error('É necessário estar autenticado para excluir a conta.');
  }

  if (!usuario.email) {
    throw new Error(
      'A conta não possui e-mail disponível para confirmação da senha.',
    );
  }

  if (!senha) {
    throw new Error('Informe sua senha atual.');
  }

  try {
    const credencial = EmailAuthProvider.credential(usuario.email, senha);
    await reauthenticateWithCredential(usuario, credencial);
  } catch (error) {
    throw new Error(mensagemDeErro(error));
  }
}

/**
 * Exclui uma coleção em páginas de até 450 documentos. Dessa forma, a memória
 * usada não cresce com o tamanho total da coleção.
 */
async function deleteRemoteCollection(
  userId: string,
  nomeColecao: string,
): Promise<void> {
  const referencia = collection(db, 'users', userId, nomeColecao);
  let ultimoDocumento: QueryDocumentSnapshot | null = null;

  while (true) {
    const pagina: QuerySnapshot<DocumentData> = ultimoDocumento
      ? await getDocs(
          query(
            referencia,
            startAfter(ultimoDocumento),
            limit(TAMANHO_PAGINA),
          ),
        )
      : await getDocs(query(referencia, limit(TAMANHO_PAGINA)));

    if (pagina.empty) return;

    const lote = writeBatch(db);

    pagina.docs.forEach((documento) => {
      lote.delete(documento.ref);
    });

    await lote.commit();

    ultimoDocumento = pagina.docs[pagina.docs.length - 1];
  }
}

/**
 * Exclusão definitiva no Firestore de todas as coleções do usuário. A exclusão
 * do documento pai não remove subcoleções, por isso cada coleção é percorrida
 * em páginas e lotes.
 */
export async function deleteRemoteUserData(userId: string): Promise<void> {
  const id = exigirUsuario(userId);

  try {
    for (const nomeColecao of COLECOES_REMOTAS) {
      await deleteRemoteCollection(id, nomeColecao);
    }

    await deleteDoc(doc(db, 'users', id));
  } catch (error) {
    throw new Error(mensagemDeErro(error));
  }
}

/**
 * Remove do SQLite todos os dados do usuário, mantendo as categorias padrão
 * compartilhadas. Exportada para testes com banco em memória.
 */
export async function deleteLocalUserDataComBanco(
  database: SQLiteDatabase,
  userId: string,
): Promise<void> {
  const id = exigirUsuario(userId);

  await database.withTransactionAsync(async () => {
    // Alertas vinculados aos orçamentos do usuário.
    await database.runAsync(
      `DELETE FROM ALERTA
       WHERE id_orcamento IN (
         SELECT id_orcamento
         FROM ORCAMENTO
         WHERE id_usuario = ?
       )`,
      id,
    );

    // Lançamentos e orçamentos.
    await database.runAsync(
      'DELETE FROM LANCAMENTO WHERE id_usuario = ?',
      id,
    );

    await database.runAsync(
      'DELETE FROM ORCAMENTO WHERE id_usuario = ?',
      id,
    );

    // Logs e dispositivos.
    await database.runAsync(
      `DELETE FROM LOG_SINCRONIZACAO
       WHERE id_dispositivo IN (
         SELECT id_dispositivo
         FROM DISPOSITIVO
         WHERE id_usuario = ?
       )`,
      id,
    );

    await database.runAsync(
      'DELETE FROM DISPOSITIVO WHERE id_usuario = ?',
      id,
    );

    // Somente categorias personalizadas; as padrão têm id_usuario NULL.
    await database.runAsync(
      'DELETE FROM CATEGORIA WHERE id_usuario = ?',
      id,
    );

    // Registro local do usuário.
    await database.runAsync(
      'DELETE FROM USUARIO WHERE id_usuario = ?',
      id,
    );
  });
}

export async function deleteLocalUserData(userId: string): Promise<void> {
  const id = exigirUsuario(userId);

  await runDatabaseOperation((database) =>
    deleteLocalUserDataComBanco(database, id),
  );
}

/**
 * Fluxo completo da LGPD:
 * 1. reautentica com a senha atual (antes de apagar qualquer dado);
 * 2. remove os dados remotos e locais;
 * 3. remove a marca de onboarding;
 * 4. exclui a conta do Firebase Authentication.
 */
export async function deleteAccountAndData(
  userId: string,
  senha: string,
): Promise<void> {
  const id = exigirUsuario(userId);
  const usuario = auth.currentUser;

  if (!usuario || usuario.uid !== id) {
    throw new Error('É necessário estar autenticado para excluir a conta.');
  }

  await reauthenticateUser(senha);

  await deleteRemoteUserData(id);
  await deleteLocalUserData(id);
  await AsyncStorage.removeItem(`@onboarding_${id}`);

  try {
    await deleteUser(usuario);
  } catch (error) {
    throw new Error(mensagemDeErro(error));
  }
}
