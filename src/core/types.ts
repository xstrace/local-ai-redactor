export type MirrorMode = 'huggingface' | 'hf-mirror';

export type RedactionMode = 'placeholder' | 'mask';

export interface EntityLabelOption {
  id: string;
  display: string;
  modelLabel: string;
  tagPrefix: string;
  colorClass: string;
  isCustom?: boolean;
}

export interface DetectedSpan {
  id: string;
  start: number;
  end: number;
  text: string;
  modelLabel: string;
  displayLabel: string;
  tagPrefix: string;
  colorClass: string;
  score: number;
}

export interface MappingEntry {
  placeholder: string;
  original: string;
  displayLabel: string;
  count: number;
}

export interface LoadProgress {
  stage: 'idle' | 'loading' | 'ready' | 'error';
  progress: number; // 0 - 1
  text: string;
  device?: 'webgpu' | 'wasm';
  error?: string;
}

export interface DetectionMetrics {
  totalMs: number;
  chunksProcessed: number;
  device: 'webgpu' | 'wasm';
  candidateCount: number;
}

export interface HardwareCapabilities {
  hasWebGPU: boolean;
  gpuDescription: string | null;
}

export interface SampleCase {
  id: string;
  title: string;
  defaultLabelIds: string[];
  text: string;
}
