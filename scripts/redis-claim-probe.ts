import { spawn } from 'node:child_process';
import path from 'node:path';
import { AlertDeliveryStore } from '../src/services/AlertDeliveryStore.js';
import { redis } from '../src/cache/CacheService.js';

const id = Date.now();
const worker = path.resolve('scripts/redis-claim-worker.ts');
const tsx = path.resolve('node_modules/.bin/tsx');

function runWorker(): Promise<{ pid: number; claimed: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(tsx, [worker, String(id)], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`worker exited ${code}: ${output}`));
        return;
      }
      const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith('{"pid"'));
      if (!line) {
        reject(new Error(`worker returned no claim line: ${output}`));
        return;
      }
      try {
        resolve(JSON.parse(line));
      } catch {
        reject(new Error(`worker returned invalid JSON: ${line}`));
      }
    });
  });
}

async function main(): Promise<void> {
  await AlertDeliveryStore.clearMany([id]);
  try {
    const results = await Promise.all([runWorker(), runWorker()]);
    const claims = results.map((result) => result.claimed).sort();
    const pass = claims[0] === false && claims[1] === true;
    console.log(JSON.stringify({ id, results, pass }));
    if (!pass) process.exitCode = 1;
  } finally {
    await AlertDeliveryStore.clearMany([id]);
    await redis.quit();
  }
}

void main();
