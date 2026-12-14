import {
  InterruptableStoppingCriteria,
  TextStreamer,
  env,
  pipeline,
  type TextGenerationPipeline,
} from '@huggingface/transformers';

type WorkerRequest =
  | {
      type: 'load';
      id: number;
      modelId: string;
      dtype: 'q4' | 'q4f16' | 'q8' | 'fp16';
      device: 'webgpu' | 'wasm';
      mirror: 'huggingface' | 'hf-mirror';
    }
  | {
      type: 'generate';
      id: number;
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      temperature: number;
      maxNewTokens: number;
    }
  | { type: 'abort' }
  | { type: 'dispose'; id: number };

let generator: TextGenerationPipeline | null = null;
let loadedKey: string | null = null;
const stoppingCriteria = new InterruptableStoppingCriteria();

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'abort') {
    stoppingCriteria.interrupt();
    return;
  }

  if (msg.type === 'dispose') {
    stoppingCriteria.interrupt();
    try {
      await generator?.dispose();
    } catch {
      // ignore
    }
    generator = null;
    loadedKey = null;
    self.postMessage({ type: 'done', id: msg.id });
    return;
  }

  if (msg.type === 'load') {
    const key = `${msg.modelId}|${msg.dtype}|${msg.device}|${msg.mirror}`;
    if (generator && loadedKey === key) {
      self.postMessage({ type: 'loaded', id: msg.id, device: msg.device });
      return;
    }

    try {
      if (generator) {
        await generator.dispose().catch(() => undefined);
        generator = null;
      }

      env.allowLocalModels = false;
      env.useBrowserCache = true;
      env.remoteHost =
        msg.mirror === 'hf-mirror'
          ? 'https://hf-mirror.com/'
          : 'https://huggingface.co/';

      const fileProgress = new Map<string, { loaded: number; total: number }>();

      const pipe = await (pipeline as unknown as (
        task: 'text-generation',
        model: string,
        options: Record<string, unknown>,
      ) => Promise<TextGenerationPipeline>)('text-generation', msg.modelId, {
        device: msg.device,
        dtype: msg.dtype,
        progress_callback: (info: {
          status?: string;
          file?: string;
          progress?: number;
          loaded?: number;
          total?: number;
        }) => {
          if (info.file && typeof info.total === 'number' && info.total > 0) {
            fileProgress.set(info.file, {
              loaded: info.loaded ?? 0,
              total: info.total,
            });
          }

          let aggregate = 0;
          let sumLoaded = 0;
          let sumTotal = 0;
          for (const item of fileProgress.values()) {
            sumLoaded += item.loaded;
            sumTotal += item.total;
          }
          if (sumTotal > 0) {
            aggregate = sumLoaded / sumTotal;
          } else if (typeof info.progress === 'number') {
            aggregate = info.progress / 100;
          }

          self.postMessage({
            type: 'progress',
            id: msg.id,
            progress: Math.min(0.99, Math.max(0.01, aggregate)),
            text: info.file
              ? `正在下载 ${info.file} (${Math.round(aggregate * 100)}%)...`
              : `正在初始化 ONNX 运行时 (${msg.device.toUpperCase()})...`,
          });
        },
      });

      generator = pipe;
      loadedKey = key;
      self.postMessage({ type: 'loaded', id: msg.id, device: msg.device });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      self.postMessage({ type: 'error', id: msg.id, error: message });
    }
    return;
  }

  if (msg.type === 'generate') {
    if (!generator) {
      self.postMessage({ type: 'error', id: msg.id, error: 'ONNX 模型尚未加载' });
      return;
    }

    stoppingCriteria.reset();

    try {
      const streamer = new TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (text: string) => {
          self.postMessage({ type: 'token', id: msg.id, delta: text });
        },
      });

      await generator(msg.messages, {
        max_new_tokens: msg.maxNewTokens,
        temperature: Math.max(0.01, msg.temperature),
        do_sample: msg.temperature > 0.05,
        streamer,
        stopping_criteria: [stoppingCriteria],
      });

      self.postMessage({
        type: 'done',
        id: msg.id,
        aborted: stoppingCriteria.interrupted,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      self.postMessage({ type: 'error', id: msg.id, error: message });
    }
  }
};
