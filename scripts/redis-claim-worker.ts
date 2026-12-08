import { AlertDeliveryStore } from '../src/services/AlertDeliveryStore.js';

async function main(): Promise<void> {
  const id = Number(process.argv[2]);
  if (!Number.isSafeInteger(id)) {
    console.error('redis-claim-worker: missing integer id');
    process.exit(2);
  }

  const claimed = await AlertDeliveryStore.claim(id);
  process.stdout.write(JSON.stringify({ pid: process.pid, claimed }));
  process.exit(0);
}

void main();
