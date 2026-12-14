import type { LoadProgress, MirrorMode, ModelPreset, RewriteMetrics, RewriteOptions } from '../types';

export interface RewriteProvider {
  readonly kind: ModelPreset['engine'];
  load(
    preset: ModelPreset,
    mirror: MirrorMode,
    onProgress: (progress: LoadProgress) => void,
  ): Promise<void>;
  cancelLoad(): Promise<void>;
  rewrite(options: RewriteOptions): Promise<{ output: string; metrics: RewriteMetrics }>;
  abort(): Promise<void>;
  dispose(): Promise<void>;
  isLoaded(presetId: string, mirror: MirrorMode): boolean;
}
