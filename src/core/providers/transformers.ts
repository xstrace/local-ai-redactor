import {
  ThinkTagStreamFilter,
  buildRewriteMessages,
  splitTextIntoChunks,
} from '../prompt';
import type {
  LoadProgress,
  MirrorMode,
  ModelPreset,
  RewriteMetrics,
  RewriteOptions,
} from '../types';
import type { RewriteProvider } from './types';

interface WorkerResponse {
  type: 'progress' | 'loaded' | 'token' | 'done' | 'error';
  id: number;
  progress?: number;
  text?: string;
  delta?: string;
  aborted?: boolean;
  device?: string;
  error?: string;
}

export class TransformersProvider implements RewriteProvider {
  readonly kind = 'transformers' as const;

  private worker: Worker | null = null;
  private loadedPreset: ModelPreset | null = null;
  private loadedMirror: MirrorMode | null = null;
  private nextId = 1;
  private aborted = false;
  private rejectPendingLoad: ((reason?: unknown) => void) | null = null;

  isLoaded(presetId: string, mirror: MirrorMode): boolean {
    return (
      this.worker !== null &&
      this.loadedPreset?.id === presetId &&
      this.loadedMirror === mirror
    );
  }

  async cancelLoad(): Promise<void> {
    const reject = this.rejectPendingLoad;
    this.rejectPendingLoad = null;
    this.worker?.terminate();
    this.worker = null;
    this.loadedPreset = null;
    this.loadedMirror = null;
    reject?.(new DOMException('已取消模型下载', 'AbortError'));
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('../../worker/transformers.worker.ts', import.meta.url),
        { type: 'module' },
      );
    }
    return this.worker;
  }

  async load(
    preset: ModelPreset,
    mirror: MirrorMode,
    onProgress: (progress: LoadProgress) => void,
  ): Promise<void> {
    if (this.isLoaded(preset.id, mirror)) {
      onProgress({
        stage: 'ready',
        progress: 1,
        text: `${preset.name} 已就绪 (ONNX)`,
      });
      return;
    }

    const worker = this.ensureWorker();
    const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator;
    const preferredDevice: 'webgpu' | 'wasm' = hasWebGPU ? 'webgpu' : 'wasm';

    onProgress({
      stage: 'loading',
      progress: 0.02,
      text: `正在初始化 Transformers.js (${preferredDevice.toUpperCase()})...`,
    });

    const loadWithDevice = (device: 'webgpu' | 'wasm') =>
      new Promise<void>((resolve, reject) => {
        const reqId = this.nextId++;
        this.rejectPendingLoad = reject;

        const onMessage = (event: MessageEvent<WorkerResponse>) => {
          const msg = event.data;
          if (msg.id !== reqId) return;

          if (msg.type === 'progress') {
            onProgress({
              stage: 'loading',
              progress: msg.progress ?? 0.1,
              text: msg.text ?? '正在加载模型权重...',
            });
          } else if (msg.type === 'loaded') {
            worker.removeEventListener('message', onMessage);
            this.rejectPendingLoad = null;
            resolve();
          } else if (msg.type === 'error') {
            worker.removeEventListener('message', onMessage);
            this.rejectPendingLoad = null;
            reject(new Error(msg.error || 'ONNX 模型加载失败'));
          }
        };

        worker.addEventListener('message', onMessage);
        worker.postMessage({
          type: 'load',
          id: reqId,
          modelId: preset.modelId,
          dtype: preset.dtype ?? 'q4',
          device,
          mirror,
        });
      });

    let activeDevice: 'webgpu' | 'wasm' = preferredDevice;
    try {
      await loadWithDevice(preferredDevice);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (preferredDevice === 'webgpu') {
        onProgress({
          stage: 'loading',
          progress: 0.05,
          text: 'WebGPU 初始化受限，自动降级为 WASM (CPU) 本地模式...',
        });
        activeDevice = 'wasm';
        await loadWithDevice('wasm');
      } else {
        throw err;
      }
    } finally {
      this.rejectPendingLoad = null;
    }

    this.loadedPreset = preset;
    this.loadedMirror = mirror;
    onProgress({
      stage: 'ready',
      progress: 1,
      text: `${preset.name} 已就绪 (ONNX ${activeDevice.toUpperCase()})`,
    });
  }

  async rewrite(
    options: RewriteOptions,
  ): Promise<{ output: string; metrics: RewriteMetrics }> {
    if (!this.worker || !this.loadedPreset) {
      throw new Error('ONNX 本地模型尚未加载');
    }

    this.aborted = false;
    const worker = this.worker;
    const startTime = performance.now();
    let ttftMs: number | null = null;

    const chunks = options.enableChunking
      ? splitTextIntoChunks(options.text, options.chunkSize ?? 600)
      : [{ content: options.text, separatorAfter: '' }];

    let accumulatedOutput = '';

    for (let i = 0; i < chunks.length; i++) {
      if (this.aborted) {
        throw new DOMException('已停止生成', 'AbortError');
      }

      options.onChunkProgress?.(i + 1, chunks.length);
      const chunk = chunks[i];
      const messages = buildRewriteMessages(chunk.content, options.instruction);

      const filter = new ThinkTagStreamFilter();
      let chunkOutput = '';

      await new Promise<void>((resolve, reject) => {
        const reqId = this.nextId++;

        const onMessage = (event: MessageEvent<WorkerResponse>) => {
          const msg = event.data;
          if (msg.id !== reqId) return;

          if (msg.type === 'token' && msg.delta) {
            const cleanDelta = filter.push(msg.delta);
            if (filter.isThinking) {
              options.onStatus?.('模型正在深度分析敏感实体...');
            } else if (cleanDelta) {
              options.onStatus?.(null);
              if (ttftMs === null) {
                ttftMs = performance.now() - startTime;
              }
              chunkOutput += cleanDelta;
              options.onToken?.(accumulatedOutput + chunkOutput, cleanDelta);
            }
          } else if (msg.type === 'done') {
            worker.removeEventListener('message', onMessage);
            options.onStatus?.(null);
            if (msg.aborted || this.aborted) {
              reject(new DOMException('已停止生成', 'AbortError'));
              return;
            }
            const tail = filter.flush();
            if (tail) {
              chunkOutput += tail;
              options.onToken?.(accumulatedOutput + chunkOutput, tail);
            }
            resolve();
          } else if (msg.type === 'error') {
            worker.removeEventListener('message', onMessage);
            options.onStatus?.(null);
            reject(new Error(msg.error || '推理出错'));
          }
        };

        worker.addEventListener('message', onMessage);
        worker.postMessage({
          type: 'generate',
          id: reqId,
          messages,
          temperature: options.temperature ?? 0.1,
          maxNewTokens: Math.min(2048, Math.max(256, Math.ceil(chunk.content.length * 2.2))),
        });
      });

      accumulatedOutput += chunkOutput;
      if (chunk.separatorAfter) {
        accumulatedOutput += chunk.separatorAfter;
        options.onToken?.(accumulatedOutput, chunk.separatorAfter);
      }
    }

    const totalMs = performance.now() - startTime;
    const genSeconds = Math.max(0.05, (totalMs - (ttftMs ?? 0)) / 1000);

    return {
      output: accumulatedOutput,
      metrics: {
        ttftMs,
        totalMs,
        outputChars: accumulatedOutput.length,
        charsPerSec: accumulatedOutput.length / genSeconds,
        chunksProcessed: chunks.length,
        engine: 'transformers',
        modelName: this.loadedPreset.name,
      },
    };
  }

  async abort(): Promise<void> {
    this.aborted = true;
    this.worker?.postMessage({ type: 'abort' });
  }

  async dispose(): Promise<void> {
    this.aborted = true;
    this.worker?.terminate();
    this.worker = null;
    this.loadedPreset = null;
    this.loadedMirror = null;
  }
}
