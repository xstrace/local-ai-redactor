import type { ModelConfig } from './types';

export const QWEN_MODEL: ModelConfig = {
  id: 'qwen3.5-0.8b-webllm',
  name: 'Qwen3.5-0.8B',
  modelId: 'Qwen3.5-0.8B-q4f16_1-MLC',
  sizeLabel: '~426 MB',
  vramLabel: '~1.6 GB 显存',
  description: '4-bit 量化 WebGPU 本地推理，支持开启深度思考提升中文脱敏准确度。',
};
