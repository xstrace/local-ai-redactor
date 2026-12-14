import { MODEL_PRESETS } from './models';
import type { MirrorMode, ModelPreset } from './types';

function matchesMirror(url: string, mirror: MirrorMode): boolean {
  if (mirror === 'hf-mirror') {
    return url.includes('hf-mirror.com');
  }
  return url.includes('huggingface.co');
}

function getModelKeyToken(preset: ModelPreset): string {
  if (preset.engine === 'webllm') {
    // Matches both q4f16_1 and q4f32_1 fallback variants of the same preset
    return preset.modelId.replace(/-q4f(16|32)_1-MLC$/, '');
  }
  return preset.modelId;
}

/**
 * Inspects browser Cache API directly (without importing WebLLM/Transformers upfront)
 * to detect which models are already cached locally for the selected mirror.
 */
export async function detectCachedModels(mirror: MirrorMode): Promise<Set<string>> {
  const cached = new Set<string>();
  if (typeof caches === 'undefined') return cached;

  try {
    const cacheNames = await caches.keys();

    if (cacheNames.includes('webllm/model')) {
      const modelCache = await caches.open('webllm/model');
      const requests = await modelCache.keys();
      const urls = requests.map((r) => r.url);

      for (const preset of MODEL_PRESETS) {
        if (preset.engine !== 'webllm') continue;
        const token = getModelKeyToken(preset);
        const hasConfigOrCache = urls.some(
          (u) =>
            matchesMirror(u, mirror) &&
            u.includes(token) &&
            (u.includes('ndarray-cache.json') || u.includes('params_shard_')),
        );
        if (hasConfigOrCache) {
          cached.add(preset.id);
        }
      }
    }

    if (cacheNames.includes('transformers-cache')) {
      const tfCache = await caches.open('transformers-cache');
      const requests = await tfCache.keys();
      const urls = requests.map((r) => r.url);

      for (const preset of MODEL_PRESETS) {
        if (preset.engine !== 'transformers') continue;
        const hasOnnx = urls.some(
          (u) =>
            matchesMirror(u, mirror) &&
            u.includes(preset.modelId) &&
            u.includes('.onnx'),
        );
        if (hasOnnx) {
          cached.add(preset.id);
        }
      }
    }
  } catch {
    // Ignore storage access restrictions
  }

  return cached;
}

/**
 * Deletes cached files for a specific model preset from browser Cache API.
 */
export async function clearModelCache(preset: ModelPreset): Promise<void> {
  if (typeof caches === 'undefined') return;

  const token = getModelKeyToken(preset);
  const scopes =
    preset.engine === 'webllm'
      ? ['webllm/model', 'webllm/config', 'webllm/wasm']
      : ['transformers-cache'];

  const existingNames = await caches.keys();
  for (const name of scopes) {
    if (!existingNames.includes(name)) continue;
    const cache = await caches.open(name);
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((req) => req.url.includes(token))
        .map((req) => cache.delete(req)),
    );
  }
}
