import fs from 'node:fs';
import path from 'node:path';
import { createAppServer } from './app.js';
import { FileStore } from './persistence/fileStore.js';
import { FirestoreStore, type FirebaseConfigFile } from './persistence/firestoreStore.js';
import { MemoryStore } from './persistence/memoryStore.js';
import { ResilientStore } from './persistence/resilientStore.js';
import type { PersistenceStore } from './persistence/store.js';

function selectStore(): PersistenceStore {
  const mode = process.env.DOODLE_STORE;
  if (mode === 'memory') return new MemoryStore();
  if (mode === 'file') return new FileStore(path.resolve(process.cwd(), '.data'));

  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (mode === 'firestore' || (process.env.K_SERVICE && fs.existsSync(cfgPath))) {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseConfigFile;
    if (!cfg.projectId || !cfg.firestoreDatabaseId) {
      throw new Error('firebase-applet-config.json is missing projectId or firestoreDatabaseId');
    }
    return new ResilientStore(new FirestoreStore(cfg));
  }

  return new FileStore(path.resolve(process.cwd(), '.data'));
}

const port = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const store = selectStore();
const { server, close } = createAppServer({ store });

server.listen(port, host, () => {
  console.log(`Doodle Loop ready on http://localhost:${port} (store: ${store.kind})`);
});

const shutdown = () => {
  void close().finally(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
