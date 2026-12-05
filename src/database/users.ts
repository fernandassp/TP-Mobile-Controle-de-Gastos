import type { SQLiteDatabase } from 'expo-sqlite';

export async function ensureLocalUser(database: SQLiteDatabase, idUsuario: string): Promise<void> {
  if (!idUsuario.trim()) {
    throw new Error('É necessário estar autenticado para salvar dados locais.');
  }
  await database.runAsync('INSERT OR IGNORE INTO USUARIO (id_usuario) VALUES (?)', idUsuario);
}
