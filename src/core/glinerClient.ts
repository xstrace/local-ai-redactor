import type { RawSpanCandidate } from './gliner';
import type { DetectionMetrics, LoadProgress, MirrorMode } from './types';

interface WorkerResponse {
  type: 'progress' | 'loaded' | 'result' | 'disposed' | 'error';
  id: number;
  progress?: number;
  text?: string;
  device?: 'webgpu' | 'wasm';
  candidates?: RawSpanCandidate[];
  totalMs?: number;
  chunksProcessed?: number;
  aborted?: boolean;
  error?: string;
}

export class GlinerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private loadedMirror: MirrorMode | null = null;
  private activeDevice: 'webgpu' | 'wasm' | null = null;
  private rejectPendingLoad: ((reason?: unknown) => void) | null = null;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('../worker/gliner.worker.ts', import.meta.url),
        { type: 'module' },
      );
    }
    return this.worker;
  }

  isLoaded(mirror: MirrorMode): boolean {
    return this.worker !== null && this.loadedMirror === mirror;
  }

  getDevice(): 'webgpu' | 'wasm' | null {
    return this.activeDevice;
  }

  async load(
    mirror: MirrorMode,
    onProgress: (progress: LoadProgress) => void,
  ): Promise<'webgpu' | 'wasm'> {
    if (this.isLoaded(mirror) && this.activeDevice) {
      onProgress({
        stage: 'ready',
        progress: 1,
        device: this.activeDevice,
        text: `模型已就绪 (${this.activeDevice.toUpperCase()})`,
      });
      return this.activeDevice;
    }

    const worker = this.ensureWorker();

    return new Promise<'webgpu' | 'wasm'>((resolve, reject) => {
      const reqId = this.nextId++;
      this.rejectPendingLoad = reject;

      const onMessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (msg.id !== reqId) return;

        if (msg.type === 'progress') {
          onProgress({
            stage: 'loading',
            progress: msg.progress ?? 0.05,
            text: msg.text ?? '正在加载模型...',
          });
        } else if (msg.type === 'loaded') {
          worker.removeEventListener('message', onMessage);
          this.rejectPendingLoad = null;
          this.loadedMirror = mirror;
          this.activeDevice = msg.device ?? 'wasm';
          onProgress({
            stage: 'ready',
            progress: 1,
            device: this.activeDevice,
            text: `GLiNER 模型已就绪 (${this.activeDevice.toUpperCase()})`,
          });
          resolve(this.activeDevice);
        } else if (msg.type === 'error') {
          worker.removeEventListener('message', onMessage);
          this.rejectPendingLoad = null;
          if (msg.aborted) {
            reject(new DOMException('已取消加载', 'AbortError'));
          } else {
            reject(new Error(msg.error || 'GLiNER 模型加载失败'));
          }
        }
      };

      worker.addEventListener('message', onMessage);
      worker.postMessage({ type: 'load', id: reqId, mirror });
    });
  }

  async cancelLoad(): Promise<void> {
    const reject = this.rejectPendingLoad;
    this.rejectPendingLoad = null;
    this.worker?.postMessage({ type: 'abort' });
    this.worker?.terminate();
    this.worker = null;
    this.loadedMirror = null;
    this.activeDevice = null;
    reject?.(new DOMException('已取消加载', 'AbortError'));
  }

  async detect(
    text: string,
    modelLabels: string[],
    minScore = 0.15,
  ): Promise<{ candidates: RawSpanCandidate[]; metrics: DetectionMetrics }> {
    if (!this.worker || !this.loadedMirror) {
      throw new Error('模型尚未加载');
    }

    const worker = this.worker;
    return new Promise((resolve, reject) => {
      const reqId = this.nextId++;

      const onMessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (msg.id !== reqId) return;

        if (msg.type === 'result') {
          worker.removeEventListener('message', onMessage);
          const candidates = msg.candidates ?? [];
          resolve({
            candidates,
            metrics: {
              totalMs: msg.totalMs ?? 0,
              chunksProcessed: msg.chunksProcessed ?? 1,
              device: msg.device ?? 'wasm',
              candidateCount: candidates.length,
            },
          });
        } else if (msg.type === 'error') {
          worker.removeEventListener('message', onMessage);
          reject(new Error(msg.error || '实体识别失败'));
        }
      };

      worker.addEventListener('message', onMessage);
      worker.postMessage({
        type: 'infer',
        id: reqId,
        text,
        labels: modelLabels,
        minScore,
      });
    });
  }

  async dispose(): Promise<void> {
    this.worker?.terminate();
    this.worker = null;
    this.loadedMirror = null;
    this.activeDevice = null;
  }
}
