import type { HardwareCapabilities } from './types';

interface ChromeLanguageModelGlobal {
  availability?: (options?: Record<string, unknown>) => Promise<string>;
  create?: (options?: Record<string, unknown>) => Promise<ChromeLanguageModelSession>;
}

export interface ChromeLanguageModelSession {
  promptStreaming: (input: string, options?: { signal?: AbortSignal }) => AsyncIterable<string>;
  prompt: (input: string, options?: { signal?: AbortSignal }) => Promise<string>;
  destroy?: () => void;
}

export function getChromeLanguageModelAPI(): ChromeLanguageModelGlobal | null {
  const g = globalThis as unknown as {
    LanguageModel?: ChromeLanguageModelGlobal;
    ai?: { languageModel?: ChromeLanguageModelGlobal };
  };
  if (g.LanguageModel && typeof g.LanguageModel.create === 'function') {
    return g.LanguageModel;
  }
  if (g.ai?.languageModel && typeof g.ai.languageModel.create === 'function') {
    return g.ai.languageModel;
  }
  return null;
}

export async function detectHardwareCapabilities(): Promise<HardwareCapabilities> {
  let hasWebGPU = false;
  let gpuDescription: string | null = null;

  try {
    const nav = navigator as Navigator & {
      gpu?: {
        requestAdapter: () => Promise<{
          info?: { vendor?: string; architecture?: string; description?: string; device?: string };
        } | null>;
      };
    };

    if (nav.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        hasWebGPU = true;
        const info = adapter.info;
        if (info) {
          const parts = [info.description, info.vendor, info.architecture].filter(Boolean);
          gpuDescription = parts.length > 0 ? parts.join(' · ') : 'WebGPU Ready';
        } else {
          gpuDescription = 'WebGPU Ready';
        }
      }
    }
  } catch {
    hasWebGPU = false;
  }

  let chromeBuiltInAI: HardwareCapabilities['chromeBuiltInAI'] = 'unavailable';
  try {
    const api = getChromeLanguageModelAPI();
    if (api?.availability) {
      const status = await api.availability();
      if (
        status === 'available' ||
        status === 'readily' ||
        status === 'downloadable' ||
        status === 'after-download' ||
        status === 'downloading'
      ) {
        if (status === 'readily' || status === 'available') {
          chromeBuiltInAI = 'available';
        } else if (status === 'after-download' || status === 'downloadable') {
          chromeBuiltInAI = 'downloadable';
        } else {
          chromeBuiltInAI = 'downloading';
        }
      }
    }
  } catch {
    chromeBuiltInAI = 'unavailable';
  }

  return {
    hasWebGPU,
    gpuDescription,
    chromeBuiltInAI,
  };
}
