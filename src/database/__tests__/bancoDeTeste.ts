import type { SQLiteDatabase } from 'expo-sqlite';
import { migrateDatabase } from '../migrations';

type Parametro = string | number | null;

interface Comando {
  run(...params: Parametro[]): { changes: number | bigint };
  get(...params: Parametro[]): unknown;
  all(...params: Parametro[]): unknown[];
}

export interface SqliteSincrono {
  exec(sql: string): void;
  prepare(sql: string): Comando;
  close(): void;
}

const { DatabaseSync } = (
  process as unknown as { getBuiltinModule(id: string): { DatabaseSync: new (caminho: string) => SqliteSincrono } }
).getBuiltinModule('node:sqlite');

function adaptar(sqlite: SqliteSincrono): SQLiteDatabase {
  const banco = {
    async execAsync(sql: string) {
      sqlite.exec(sql);
    },
    async runAsync(sql: string, ...params: Parametro[]) {
      const { changes } = sqlite.prepare(sql).run(...params);
      return { changes: Number(changes), lastInsertRowId: 0 };
    },
    async getFirstAsync<T>(sql: string, ...params: Parametro[]) {
      return (sqlite.prepare(sql).get(...params) ?? null) as T | null;
    },
    async getAllAsync<T>(sql: string, ...params: Parametro[]) {
      return sqlite.prepare(sql).all(...params) as T[];
    },
    async withTransactionAsync(tarefa: () => Promise<void>) {
      sqlite.exec('BEGIN');
      try {
        await tarefa();
        sqlite.exec('COMMIT');
      } catch (erro) {
        sqlite.exec('ROLLBACK');
        throw erro;
      }
    },
  };
  return banco as unknown as SQLiteDatabase;
}

export function criarSqliteVazio(): { sqlite: SqliteSincrono; banco: SQLiteDatabase } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  return { sqlite, banco: adaptar(sqlite) };
}

export async function criarBancoDeTeste(): Promise<{ sqlite: SqliteSincrono; banco: SQLiteDatabase }> {
  const criado = criarSqliteVazio();
  await migrateDatabase(criado.banco);
  return criado;
}
