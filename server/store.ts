import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { initialState, type State } from './fixtures';

interface Connection {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export class Store {
  private constructor(
    private db: Connection,
    private transaction: <T>(op: (tx: Connection) => Promise<T>) => Promise<T>,
    readonly close: () => Promise<void>,
  ) {}

  static async open(url = process.env.DATABASE_URL, path = process.env.RELAY_DATA_DIR || '.relay/postgres') {
    let store: Store;
    if (url) {
      const pool = new pg.Pool({ connectionString: url });
      store = new Store(pool, async op => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await op(client);
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      }, () => pool.end());
    } else {
      const local = new PGlite(path);
      store = new Store(local, op => local.transaction(op), () => local.close());
    }
    await store.db.query('CREATE TABLE IF NOT EXISTS relay_workspace (id integer PRIMARY KEY, data jsonb NOT NULL)');
    const present = await store.db.query('SELECT id FROM relay_workspace WHERE id = 1');
    if (!present.rows.length) {
      await store.db.query('INSERT INTO relay_workspace VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING', [JSON.stringify(initialState())]);
    }
    return store;
  }

  private async load(db: Connection, write = false) {
    const { rows } = await db.query<{ data: State }>('SELECT data FROM relay_workspace WHERE id = 1' + (write ? ' FOR UPDATE' : ''));
    return rows[0].data;
  }

  async read() {
    return this.load(this.db);
  }

  async change<T>(op: (state: State) => T) {
    return this.transaction(async db => {
      const state = await this.load(db, true);
      const result = op(state);
      await db.query('UPDATE relay_workspace SET data = $1::jsonb WHERE id = 1', [JSON.stringify(state)]);
      return result;
    });
  }
}
