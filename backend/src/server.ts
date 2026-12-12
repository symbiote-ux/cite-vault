import { createApp } from './app';
import { getEnv } from './config/env';
import { recoverStaleJobs } from './services/ingestionWorker';

const env = getEnv();
const app = createApp();

app.listen(env.PORT, () => {
  console.log(`ViralLens backend listening on http://localhost:${env.PORT}`);
  void recoverStaleJobs().catch((err: unknown) => {
    console.error('Failed to recover stale ingestion jobs:', err);
  });
});
