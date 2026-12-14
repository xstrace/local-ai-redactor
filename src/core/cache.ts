import { QWEN_MODEL } from './models';
import type { MirrorMode } from './types';

const MODEL_KEY_TOKEN = QWEN_MODEL.modelId.replace(/-q4f(16|32)_1-MLC$/, '');

function matchesMirror(url: string, mirror: MirrorMode): boolean {
  if (mirror === 'hf-mirror') {
    return url.includes('hf-mirror.com');
  }
  return url.includes('huggingface.co');
}

/**
 * Checks browser Cache API directly (zero bundle overhead) to see if Qwen3.5-0.8B is cached.
 */
export async function isModelCached(mirror: MirrorMode): Promise<boolean> {
  if (typeof caches === 'undefined') return false;

  try {
    const cacheNames = await caches.keys();
    if (!cacheNames.includes('webllm/model')) return false;

    const modelCache = await caches.open('webllm/model');
    const requests = await modelCache.keys();
    return requests.some(
      (r) =>
        matchesMirror(r.url, mirror) &&
        r.url.includes(MODEL_KEY_TOKEN) &&
        (r.url.includes('ndarray-cache.json') || r.url.includes('params_shard_')),
    );
  } catch {
    return false;
  }
}

export async function clearModelCache(): Promise<void> {
  if (typeof caches === 'undefined') return;

  const scopes = ['webllm/model', 'webllm/config', 'webllm/wasm'];
  const existingNames = await caches.keys();

  for (const name of scopes) {
    if (!existingNames.includes(name)) continue;
    const cache = await caches.open(name);
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((req) => req.url.includes(MODEL_KEY_TOKEN))
        .map((req) => cache.delete(req)),
    );
  }
}
