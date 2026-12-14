export type EngineKind = 'webllm' | 'transformers' | 'chrome-ai';

export type MirrorMode = 'huggingface' | 'hf-mirror';

export type ModelTier = 'ultra-light' | 'balanced' | 'high-quality' | 'zero-download';

export interface ModelPreset {
  id: string;
  name: string;
  engine: EngineKind;
  modelId: string;
  sizeLabel: string;
  vramLabel: string;
  tier: ModelTier;
  badge: string;
  description: string;
  supportsNoThink?: boolean;
  dtype?: 'q4' | 'q4f16' | 'q8' | 'fp16';
  recommended?: boolean;
}

export interface LoadProgress {
  stage: 'idle' | 'loading' | 'ready' | 'error';
  progress: number; // 0 - 1
  text: string;
  error?: string;
}

export interface RewriteOptions {
  text: string;
  instruction: string;
  temperature?: number;
  enableChunking?: boolean;
  chunkSize?: number;
  enableThinking?: boolean;
  onToken?: (fullTextSoFar: string, delta: string) => void;
  onChunkProgress?: (current: number, total: number) => void;
  onStatus?: (status: string | null) => void;
}

export interface RewriteMetrics {
  ttftMs: number | null;
  totalMs: number;
  outputChars: number;
  charsPerSec: number | null;
  chunksProcessed: number;
  engine: EngineKind;
  modelName: string;
}

export interface HardwareCapabilities {
  hasWebGPU: boolean;
  gpuDescription: string | null;
  chromeBuiltInAI: 'available' | 'downloadable' | 'downloading' | 'unavailable';
}

export interface PromptPreset {
  id: string;
  label: string;
  prompt: string;
}

export interface SampleCase {
  id: string;
  title: string;
  instruction: string;
  text: string;
}
