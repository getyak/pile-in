import { DatabaseSync } from 'node:sqlite';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';

// Backups can contain a live binding even if the OS credential store was
// omitted. Query only for existence, never return transcripts or credentials.
export function hasNativeBindings(db) {
  if (db.prepare(`SELECT 1 FROM documents AS source
      JOIN documents AS connection ON connection.kind = 'connection' AND connection.id = source.id
      WHERE source.kind IN ('native_approval_source', 'native_service_source') LIMIT 1`).get()) return true;
  // Registration can have committed before the first service snapshot.
  return Boolean(db.prepare(`SELECT 1 FROM idempotency AS receipt
    JOIN documents AS connection ON connection.kind = 'connection'
      AND connection.id = json_extract(receipt.body, '$.id')
    WHERE receipt.route = 'connections:create' AND receipt.key GLOB 'native-*'
      AND json_extract(connection.body, '$.type') = 'a2a'
      AND json_extract(connection.body, '$.url') GLOB 'http://127.0.0.1:*/a2a/*' LIMIT 1`).get());
}

export function savedNativeWorkspace(directory) {
  const path = join(directory, 'personal.sqlite');
  if (!lstatSync(path, { throwIfNoEntry: false })) return false;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='documents'").get()) return false;
    return hasNativeBindings(db);
  } finally { db.close(); }
}
