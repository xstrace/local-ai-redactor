import type { HardwareCapabilities } from './types';

export async function detectHardwareCapabilities(): Promise<HardwareCapabilities> {
  let hasWebGPU = false;
  let gpuDescription: string | null = null;

  try {
    const nav = navigator as Navigator & {
      gpu?: {
        requestAdapter: () => Promise<{
          info?: { vendor?: string; architecture?: string; description?: string };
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

  return {
    hasWebGPU,
    gpuDescription,
  };
}
