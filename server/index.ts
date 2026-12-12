import 'dotenv/config';
import { createApp } from './app.ts';
import { ensureDatabaseReady } from './lib/bootstrap.ts';

async function start() {
  await ensureDatabaseReady();

  const port = Number(process.env.PORT || 3000);
  const app = createApp();

  app.listen(port, '0.0.0.0', () => {
    console.log(`InstaBook API & web listening on http://0.0.0.0:${port}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
