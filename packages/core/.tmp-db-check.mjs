import { existsSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

const sql = postgres(process.env.DATABASE_URL ?? 'postgres://affilio:affilio@localhost:5432/affilio', {
  max: 1,
  connect_timeout: 5,
});
const STORAGE = 'H:/affilio/storage';
const CACHE = 'H:/affilio/storage-cache';
const at = (root, key) => join(root, ...key.split('/'));
const has = (root, key) => existsSync(at(root, key));

try {
  const rows = await sql.unsafe("select id, kind, storage_key from asset order by kind, created_at");
  const missingLocal = [];
  const missingR2 = [];
  for (const row of rows) {
    if (!has(STORAGE, row.storage_key)) missingLocal.push(`${row.kind} ${row.storage_key}`);
    if (!has(CACHE, row.storage_key)) missingR2.push(`${row.kind} ${row.storage_key}`);
  }
  console.log('ASSET_COUNT', rows.length);
  console.log('MISSING_LOCAL', missingLocal.length);
  for (const line of missingLocal) console.log('  -', line);
  console.log('MISSING_R2_CACHE', missingR2.length);
  for (const line of missingR2) console.log('  -', line);
} catch (err) {
  console.log('ERR', err.message);
} finally {
  await sql.end();
}
