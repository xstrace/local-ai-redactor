import { ChromeAIProvider } from './providers/chrome-ai';
import { TransformersProvider } from './providers/transformers';
import type { RewriteProvider } from './providers/types';
import { WebLLMProvider } from './providers/webllm';
import type {
  EngineKind,
  LoadProgress,
  MirrorMode,
  ModelPreset,
  RewriteMetrics,
  RewriteOptions,
} from './types';

/**
 * Coordinates lifecycle of local inference providers so only one model holds memory at a time.
 * Designed to be reusable both in the web app and in a future Chrome MV3 Offscreen Document.
 */
export class RedactionEngineManager {
  private providers: Record<EngineKind, RewriteProvider> = {
    webllm: new WebLLMProvider(),
    transformers: new TransformersProvider(),
    'chrome-ai': new ChromeAIProvider(),
  };

  private activeEngine: EngineKind | null = null;
  private loadingEngine: EngineKind | null = null;

  isLoaded(preset: ModelPreset, mirror: MirrorMode): boolean {
    if (this.activeEngine !== preset.engine) return false;
    return this.providers[preset.engine].isLoaded(preset.id, mirror);
  }

  async load(
    preset: ModelPreset,
    mirror: MirrorMode,
    onProgress: (progress: LoadProgress) => void,
  ): Promise<void> {
    // Release previous engine if switching engine kinds to avoid GPU/RAM spikes
    if (this.activeEngine && this.activeEngine !== preset.engine) {
      await this.providers[this.activeEngine].dispose();
      this.activeEngine = null;
    }

    this.loadingEngine = preset.engine;
    const provider = this.providers[preset.engine];
    try {
      await provider.load(preset, mirror, onProgress);
      this.activeEngine = preset.engine;
    } finally {
      if (this.loadingEngine === preset.engine) {
        this.loadingEngine = null;
      }
    }
  }

  async cancelLoad(): Promise<void> {
    const target = this.loadingEngine ?? this.activeEngine;
    this.loadingEngine = null;
    if (target) {
      await this.providers[target].cancelLoad();
    }
  }

  async rewrite(
    options: RewriteOptions,
  ): Promise<{ output: string; metrics: RewriteMetrics }> {
    if (!this.activeEngine) {
      throw new Error('尚未加载任何本地模型');
    }
    return this.providers[this.activeEngine].rewrite(options);
  }

  async abort(): Promise<void> {
    if (!this.activeEngine) return;
    await this.providers[this.activeEngine].abort();
  }

  async disposeAll(): Promise<void> {
    await Promise.all(Object.values(this.providers).map((p) => p.dispose()));
    this.activeEngine = null;
  }
}
