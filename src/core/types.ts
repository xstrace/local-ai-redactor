export type MirrorMode = 'huggingface' | 'hf-mirror';

export interface ModelConfig {
  id: string;
  name: string;
  modelId: string;
  sizeLabel: string;
  vramLabel: string;
  description: string;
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
  modelName: string;
}

export interface HardwareCapabilities {
  hasWebGPU: boolean;
  gpuDescription: string | null;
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
