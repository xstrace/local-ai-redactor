import { GLINER_MODEL_INFO } from './labels';
import type { MirrorMode } from './types';

export const GLINER_CACHE_NAME = 'gliner-pii-w4-cache-v1';

export function getModelDownloadUrl(mirror: MirrorMode): string {
  const host = mirror === 'hf-mirror' ? 'https://hf-mirror.com' : 'https://huggingface.co';
  return `${host}/${GLINER_MODEL_INFO.modelRepo}/resolve/main/${GLINER_MODEL_INFO.modelFile}`;
}

export async function isGlinerModelCached(mirror: MirrorMode): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cacheNames = await caches.keys();
    if (!cacheNames.includes(GLINER_CACHE_NAME)) return false;
    const cache = await caches.open(GLINER_CACHE_NAME);
    const hit = await cache.match(getModelDownloadUrl(mirror));
    return Boolean(hit);
  } catch {
    return false;
  }
}

export async function clearGlinerCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(GLINER_CACHE_NAME);
    await caches.delete('transformers-cache');
  } catch {
    // ignore
  }
}
