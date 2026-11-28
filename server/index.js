import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app.js';
import { connectWorkspace } from './store.js';

const project = fileURLToPath(new URL('..', import.meta.url));

export async function startWebsite({
  dev = false, port = 4173, connectionString, dataDir = resolve(project, 'data/postgres'),
} = {}) {
  if (!connectionString && dataDir !== 'memory://') await mkdir(dirname(dataDir), { recursive: true });
  const store = await connectWorkspace({ connectionString, dataDir });
  let vite;
  try {
    const app = createApp(store);
    if (dev) {
      const { createServer } = await import('vite');
      vite = await createServer({ root: project, server: { middlewareMode: true }, appType: 'spa' });
      app.use(vite.middlewares);
    } else {
      app.use(express.static(resolve(project, 'dist')));
    }
    const server = app.listen(port, '127.0.0.1');
    await once(server, 'listening');
    return {
      url: `http://127.0.0.1:${server.address().port}`,
      async close() {
        await new Promise((done, fail) => server.close(error => error ? fail(error) : done()));
        await vite?.close();
        await store.close();
      },
    };
  } catch (error) {
    await vite?.close();
    await store.close();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const website = await startWebsite({
      dev: process.argv.includes('--dev'),
      port: Number(process.env.PORT ?? 4173), connectionString: process.env.DATABASE_URL,
      dataDir: process.env.POSTGRES_DATA_DIR,
    });
    console.log(`Smart Roster is ready at ${website.url}`);
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, async () => {
        await website.close();
        process.exitCode = 0;
      });
    }
  } catch (error) {
    console.error('Smart Roster could not start.', error.message);
    process.exitCode = 1;
  }
}
