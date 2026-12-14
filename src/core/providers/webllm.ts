import type { AppConfig, MLCEngineInterface } from '@mlc-ai/web-llm';
import { QWEN_MODEL } from '../models';
import {
  ThinkTagStreamSplitter,
  buildMessages,
  splitTextIntoChunks,
} from '../prompt';
import type {
  LoadProgress,
  MirrorMode,
  RewriteMetrics,
  RewriteOptions,
} from '../types';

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
    // keep default f16 variant
  }

  return requestedModelId;
}

export class WebLLMRedactorEngine {
  private worker: Worker | null = null;
  private engine: MLCEngineInterface | null = null;
  private loadedMirror: MirrorMode | null = null;
  private aborted = false;
  private loadSessionId = 0;
  private rejectPendingLoad: ((reason?: unknown) => void) | null = null;

  isLoaded(mirror: MirrorMode): boolean {
    return this.engine !== null && this.loadedMirror === mirror;
  }

  async cancelLoad(): Promise<void> {
    this.loadSessionId++;
    const reject = this.rejectPendingLoad;
    this.rejectPendingLoad = null;
    this.worker?.terminate();
    this.worker = null;
    this.engine = null;
    this.loadedMirror = null;
    reject?.(new DOMException('已取消模型加载', 'AbortError'));
  }

  async load(
    mirror: MirrorMode,
    onProgress: (progress: LoadProgress) => void,
  ): Promise<void> {
    if (this.isLoaded(mirror)) {
      onProgress({
        stage: 'ready',
        progress: 1,
        text: `${QWEN_MODEL.name} 已在显存就绪`,
      });
      return;
    }

    const sessionId = ++this.loadSessionId;
    onProgress({
      stage: 'loading',
      progress: 0.02,
      text: `正在初始化 WebGPU 并载入 ${QWEN_MODEL.name}...`,
    });

    const { CreateWebWorkerMLCEngine, prebuiltAppConfig } = await import('@mlc-ai/web-llm');
    if (sessionId !== this.loadSessionId) {
      throw new DOMException('已取消模型加载', 'AbortError');
    }

    const appConfig = buildAppConfig(prebuiltAppConfig, mirror);
    const resolvedModelId = await resolveSupportedModelId(QWEN_MODEL.modelId, appConfig);

    const cancelPromise = new Promise<never>((_, reject) => {
      this.rejectPendingLoad = reject;
    });

    const loadWork = (async () => {
      await this.dispose();
      if (sessionId !== this.loadSessionId) {
        throw new DOMException('已取消模型加载', 'AbortError');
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
            text: report.text || `正在载入 ${QWEN_MODEL.name}...`,
          });
        },
      });
    })();

    try {
      await Promise.race([loadWork, cancelPromise]);
    } finally {
      this.rejectPendingLoad = null;
    }

    if (sessionId !== this.loadSessionId) {
      throw new DOMException('已取消模型加载', 'AbortError');
    }

    this.loadedMirror = mirror;
    onProgress({
      stage: 'ready',
      progress: 1,
      text: `${QWEN_MODEL.name} 已就绪 (WebGPU)`,
    });
  }

  async rewrite(
    options: RewriteOptions,
  ): Promise<{ output: string; metrics: RewriteMetrics }> {
    if (!this.engine) {
      throw new Error('模型尚未载入，请先载入模型');
    }

    this.aborted = false;
    const startTime = performance.now();
    let ttftMs: number | null = null;

    const chunks = options.enableChunking
      ? splitTextIntoChunks(options.text, options.chunkSize ?? 800)
      : [{ content: options.text, separatorAfter: '' }];

    let accumulatedOutput = '';
    let accumulatedThinking = '';

    for (let i = 0; i < chunks.length; i++) {
      if (this.aborted) {
        throw new DOMException('已停止生成', 'AbortError');
      }

      options.onChunkProgress?.(i + 1, chunks.length);
      const chunk = chunks[i];
      const messages = buildMessages(
        options.systemPrompt,
        options.instruction,
        chunk.content,
      );

      await this.engine.resetChat();

      const useThinking = Boolean(options.enableThinking);
      const stream = await this.engine.chat.completions.create({
        messages,
        temperature: options.temperature ?? 0.1,
        top_p: 0.9,
        max_tokens: Math.min(
          4096,
          Math.max(
            useThinking ? 2048 : 512,
            Math.ceil(chunk.content.length * (useThinking ? 4 : 2.2)),
          ),
        ),
        stream: true,
        extra_body: { enable_thinking: useThinking },
      });

      const splitter = new ThinkTagStreamSplitter();
      let chunkOutput = '';

      for await (const part of stream) {
        if (this.aborted) break;
        const rawDelta = part.choices[0]?.delta?.content ?? '';
        if (!rawDelta) continue;

        const { thinking, answer } = splitter.push(rawDelta);
        if (thinking) {
          if (ttftMs === null) {
            ttftMs = performance.now() - startTime;
          }
          accumulatedThinking += thinking;
          options.onThinking?.(accumulatedThinking.trim());
        }
        if (answer) {
          if (ttftMs === null) {
            ttftMs = performance.now() - startTime;
          }
          chunkOutput += answer;
          options.onToken?.(accumulatedOutput + chunkOutput, answer);
        }
      }

      if (!this.aborted) {
        const tail = splitter.flush();
        if (tail.thinking) {
          accumulatedThinking += tail.thinking;
          options.onThinking?.(accumulatedThinking.trim());
        }
        if (tail.answer) {
          chunkOutput += tail.answer;
          options.onToken?.(accumulatedOutput + chunkOutput, tail.answer);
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
        modelName: QWEN_MODEL.name,
      },
    };
  }

  async abort(): Promise<void> {
    this.aborted = true;
    try {
      await this.engine?.interruptGenerate();
    } catch {
      // ignore
    }
  }

  async dispose(): Promise<void> {
    this.aborted = true;
    try {
      await this.engine?.unload();
    } catch {
      // ignore
    }
    this.worker?.terminate();
    this.worker = null;
    this.engine = null;
    this.loadedMirror = null;
  }
}
