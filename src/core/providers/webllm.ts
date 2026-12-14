import type { AppConfig, MLCEngineInterface } from '@mlc-ai/web-llm';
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

function buildAppConfig(baseConfig: AppConfig, mirror: MirrorMode): AppConfig {
  const modelList = baseConfig.model_list.map((record) => {
    if (mirror !== 'hf-mirror') return { ...record };
    return {
      ...record,
      model: record.model.replace('https://huggingface.co', 'https://hf-mirror.com'),
      model_lib: record.model_lib
        ? record.model_lib
            .replace('https://huggingface.co', 'https://hf-mirror.com')
            .replace(
              'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/',
              'https://cdn.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/',
            )
        : record.model_lib,
    };
  });

  return {
    ...baseConfig,
    model_list: modelList,
  };
}

async function resolveSupportedModelId(
  requestedModelId: string,
  appConfig: AppConfig,
): Promise<string> {
  if (!requestedModelId.includes('q4f16_1')) {
    return requestedModelId;
  }

  try {
    const nav = navigator as Navigator & {
      gpu?: {
        requestAdapter: () => Promise<{ features?: Set<string> } | null>;
      };
    };
    const adapter = await nav.gpu?.requestAdapter();
    if (adapter?.features && !adapter.features.has('shader-f16')) {
      const f32Candidate = requestedModelId.replace('q4f16_1', 'q4f32_1');
      if (appConfig.model_list.some((m) => m.model_id === f32Candidate)) {
        return f32Candidate;
      }
    }
  } catch {
    // keep requested model id
  }

  return requestedModelId;
}

export class WebLLMProvider implements RewriteProvider {
  readonly kind = 'webllm' as const;

  private worker: Worker | null = null;
  private engine: MLCEngineInterface | null = null;
  private loadedPreset: ModelPreset | null = null;
  private loadedMirror: MirrorMode | null = null;
  private aborted = false;
  private loadSessionId = 0;
  private rejectPendingLoad: ((reason?: unknown) => void) | null = null;

  isLoaded(presetId: string, mirror: MirrorMode): boolean {
    return (
      this.engine !== null &&
      this.loadedPreset?.id === presetId &&
      this.loadedMirror === mirror
    );
  }

  async cancelLoad(): Promise<void> {
    this.loadSessionId++;
    const reject = this.rejectPendingLoad;
    this.rejectPendingLoad = null;
    // Immediately kill the worker to abort all in-flight network fetches
    this.worker?.terminate();
    this.worker = null;
    this.engine = null;
    this.loadedPreset = null;
    this.loadedMirror = null;
    reject?.(new DOMException('已取消模型下载', 'AbortError'));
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
        text: `${preset.name} 已在本地缓存就绪`,
      });
      return;
    }

    const sessionId = ++this.loadSessionId;
    onProgress({
      stage: 'loading',
      progress: 0.02,
      text: `正在初始化 WebGPU 引擎并连接模型源 (${mirror === 'hf-mirror' ? 'HF-Mirror + jsDelivr' : 'HuggingFace'})...`,
    });

    const { CreateWebWorkerMLCEngine, prebuiltAppConfig } = await import('@mlc-ai/web-llm');
    if (sessionId !== this.loadSessionId) {
      throw new DOMException('已取消模型下载', 'AbortError');
    }

    const appConfig = buildAppConfig(prebuiltAppConfig, mirror);
    const resolvedModelId = await resolveSupportedModelId(preset.modelId, appConfig);
    const hasModel = appConfig.model_list.some((m) => m.model_id === resolvedModelId);
    if (!hasModel) {
      throw new Error(`WebLLM 预置列表中未找到模型 ${resolvedModelId}`);
    }

    const cancelPromise = new Promise<never>((_, reject) => {
      this.rejectPendingLoad = reject;
    });

    const loadWork = (async () => {
      // Recreate worker cleanly when switching mirrors or on first load
      if (!this.worker || this.loadedMirror !== mirror) {
        await this.dispose();
        if (sessionId !== this.loadSessionId) {
          throw new DOMException('已取消模型下载', 'AbortError');
        }
        this.worker = new Worker(
          new URL('../../worker/webllm.worker.ts', import.meta.url),
          { type: 'module' },
        );
        this.engine = await CreateWebWorkerMLCEngine(this.worker, resolvedModelId, {
          appConfig,
          initProgressCallback: (report) => {
            if (sessionId !== this.loadSessionId) return;
            onProgress({
              stage: report.progress >= 1 ? 'ready' : 'loading',
              progress: Math.min(1, Math.max(0, report.progress)),
              text: report.text || `正在加载 ${preset.name}...`,
            });
          },
        });
      } else if (this.engine) {
        await this.engine.reload(resolvedModelId);
      }
    })();

    try {
      await Promise.race([loadWork, cancelPromise]);
    } finally {
      this.rejectPendingLoad = null;
    }

    if (sessionId !== this.loadSessionId) {
      throw new DOMException('已取消模型下载', 'AbortError');
    }

    this.loadedPreset = preset;
    this.loadedMirror = mirror;
    onProgress({
      stage: 'ready',
      progress: 1,
      text: `${preset.name} 已加载就绪 (WebGPU)`,
    });
  }

  async rewrite(
    options: RewriteOptions,
  ): Promise<{ output: string; metrics: RewriteMetrics }> {
    if (!this.engine || !this.loadedPreset) {
      throw new Error('本地模型尚未加载，请先点击“加载模型”');
    }

    this.aborted = false;
    const startTime = performance.now();
    let ttftMs: number | null = null;

    const chunks = options.enableChunking
      ? splitTextIntoChunks(options.text, options.chunkSize ?? 800)
      : [{ content: options.text, separatorAfter: '' }];

    let accumulatedOutput = '';

    for (let i = 0; i < chunks.length; i++) {
      if (this.aborted) {
        throw new DOMException('已停止生成', 'AbortError');
      }

      options.onChunkProgress?.(i + 1, chunks.length);
      const chunk = chunks[i];
      const messages = buildRewriteMessages(chunk.content, options.instruction);

      // Reset KV cache between chunks so long documents stay fast & clean
      await this.engine.resetChat();

      const useThinking =
        Boolean(this.loadedPreset.supportsNoThink) && Boolean(options.enableThinking);

      const stream = await this.engine.chat.completions.create({
        messages,
        temperature: options.temperature ?? 0.1,
        top_p: 0.9,
        max_tokens: Math.min(
          4096,
          Math.max(
            useThinking ? 1536 : 512,
            Math.ceil(chunk.content.length * (useThinking ? 3.5 : 2.2)),
          ),
        ),
        stream: true,
        ...(this.loadedPreset.supportsNoThink
          ? { extra_body: { enable_thinking: useThinking } }
          : {}),
      });
      const filter = new ThinkTagStreamFilter();
      let chunkOutput = '';

      for await (const part of stream) {
        if (this.aborted) break;
        const rawDelta = part.choices[0]?.delta?.content ?? '';
        if (!rawDelta) continue;

        const cleanDelta = filter.push(rawDelta);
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
      }
      options.onStatus?.(null);

      if (!this.aborted) {
        const tail = filter.flush();
        if (tail) {
          chunkOutput += tail;
          options.onToken?.(accumulatedOutput + chunkOutput, tail);
        }
      }

      accumulatedOutput += chunkOutput;
      if (chunk.separatorAfter && !this.aborted) {
        accumulatedOutput += chunk.separatorAfter;
        options.onToken?.(accumulatedOutput, chunk.separatorAfter);
      }

      if (this.aborted) {
        throw new DOMException('已停止生成', 'AbortError');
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
        engine: 'webllm',
        modelName: this.loadedPreset.name,
      },
    };
  }

  async abort(): Promise<void> {
    this.aborted = true;
    try {
      await this.engine?.interruptGenerate();
    } catch {
      // ignore interruption race
    }
  }

  async dispose(): Promise<void> {
    this.aborted = true;
    try {
      await this.engine?.unload();
    } catch {
      // ignore unload error
    }
    this.worker?.terminate();
    this.worker = null;
    this.engine = null;
    this.loadedPreset = null;
    this.loadedMirror = null;
  }
}
