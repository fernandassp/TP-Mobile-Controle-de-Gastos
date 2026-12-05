import 'react-native-get-random-values';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';
import { v4 as uuid } from 'uuid';
import { migrateDatabase } from './migrations';

const DATABASE_NAME = 'controle-gastos.db';
const ENCRYPTION_KEY_STORAGE = 'controle-gastos.sqlite-key.v1';

let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;
let operationQueue: Promise<void> = Promise.resolve();

async function getEncryptionKey(): Promise<string> {
  let key = await SecureStore.getItemAsync(ENCRYPTION_KEY_STORAGE);
  if (!key) {
    key = `${uuid().replace(/-/g, '')}${uuid().replace(/-/g, '')}`;
    await SecureStore.setItemAsync(ENCRYPTION_KEY_STORAGE, key);
  }

  if (!/^[0-9a-f]{64}$/i.test(key)) {
    throw new Error('A chave de criptografia do banco local está inválida.');
  }
  return key;
}

async function openEncryptedDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (Platform.OS === 'web') {
    throw new Error('O banco local criptografado está disponível somente nos aplicativos Android e iOS.');
  }

  const key = await getEncryptionKey();
  const database = await SQLite.openDatabaseAsync(DATABASE_NAME);

  await database.execAsync(`PRAGMA key = "x'${key}'"`);
  const cipher = await database.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version');
  if (!cipher?.cipher_version) {
    await database.closeAsync();
    throw new Error('SQLCipher não está habilitado. Execute o aplicativo em uma development build nativa.');
  }

  await database.execAsync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  await migrateDatabase(database);
  return database;
}

export function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = openEncryptedDatabase();
  }
  return databasePromise;
}

export function runDatabaseOperation<T>(
  operation: (database: SQLite.SQLiteDatabase) => Promise<T>,
): Promise<T> {
  const result = operationQueue.then(async () => operation(await getDatabase()));
  operationQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
