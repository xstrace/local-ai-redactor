import {
  getChromeLanguageModelAPI,
  type ChromeLanguageModelSession,
} from '../hardware';
import {
  SYSTEM_PROMPT,
  ThinkTagStreamFilter,
  buildRewriteMessages,
  buildUserMessage,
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

export class ChromeAIProvider implements RewriteProvider {
  readonly kind = 'chrome-ai' as const;

  private loadedPreset: ModelPreset | null = null;
  private abortController: AbortController | null = null;
  private activeSession: ChromeLanguageModelSession | null = null;

  isLoaded(presetId: string): boolean {
    return this.loadedPreset?.id === presetId;
  }

  async cancelLoad(): Promise<void> {
    this.abortController?.abort();
    this.loadedPreset = null;
  }

  async load(
    preset: ModelPreset,
    _mirror: MirrorMode,
    onProgress: (progress: LoadProgress) => void,
  ): Promise<void> {
    const api = getChromeLanguageModelAPI();
    if (!api?.create) {
      throw new Error(
        '当前浏览器未启用 Chrome 内置 AI (Gemini Nano / LanguageModel API)。请改用 WebGPU 或 WASM 开源本地模型。',
      );
    }

    onProgress({
      stage: 'loading',
      progress: 0.15,
      text: '正在检查 Chrome 内置 Gemini Nano 模型状态...',
    });

    const testSession = await api.create({
      initialPrompts: [{ role: 'system', content: SYSTEM_PROMPT }],
      monitor(m: EventTarget) {
        m.addEventListener('downloadprogress', (event: Event) => {
          const e = event as unknown as { loaded?: number; total?: number };
          const ratio = e.total && e.total > 0 ? (e.loaded ?? 0) / e.total : e.loaded ?? 0;
          onProgress({
            stage: 'loading',
            progress: Math.min(0.99, Math.max(0.05, ratio)),
            text: `正在下载 Chrome 内置 Gemini Nano (${Math.round(ratio * 100)}%)...`,
          });
        });
      },
    });
    testSession.destroy?.();

    this.loadedPreset = preset;
    onProgress({
      stage: 'ready',
      progress: 1,
      text: 'Chrome 内置 Gemini Nano 已就绪（0 MB 额外下载）',
    });
  }

  async rewrite(
    options: RewriteOptions,
  ): Promise<{ output: string; metrics: RewriteMetrics }> {
    const api = getChromeLanguageModelAPI();
    if (!api?.create || !this.loadedPreset) {
      throw new Error('Chrome 内置 AI 尚未加载');
    }

    const startTime = performance.now();
    let ttftMs: number | null = null;
    this.abortController = new AbortController();

    const chunks = options.enableChunking
      ? splitTextIntoChunks(options.text, options.chunkSize ?? 800)
      : [{ content: options.text, separatorAfter: '' }];

    let accumulatedOutput = '';

    for (let i = 0; i < chunks.length; i++) {
      if (this.abortController.signal.aborted) {
        throw new DOMException('已停止生成', 'AbortError');
      }

      options.onChunkProgress?.(i + 1, chunks.length);
      const chunk = chunks[i];
      const fewShotPrompts = buildRewriteMessages(chunk.content, options.instruction).slice(0, -1);
      const session = await api.create({
        temperature: options.temperature ?? 0.1,
        topK: 3,
        initialPrompts: fewShotPrompts,
      });
      this.activeSession = session;

      try {
        const userMsg = buildUserMessage(chunk.content, options.instruction);
        const filter = new ThinkTagStreamFilter();
        let prevRaw = '';
        let chunkOut = '';

        const stream = session.promptStreaming(userMsg, {
          signal: this.abortController.signal,
        });

        for await (const piece of stream) {
          if (this.abortController.signal.aborted) break;
          // Some Chrome versions yield cumulative text while newer ones yield deltas
          const deltaRaw = piece.startsWith(prevRaw) ? piece.slice(prevRaw.length) : piece;
          prevRaw = piece.startsWith(prevRaw) ? piece : prevRaw + piece;

          const cleanDelta = filter.push(deltaRaw);
          if (cleanDelta) {
            if (ttftMs === null) {
              ttftMs = performance.now() - startTime;
            }
            chunkOut += cleanDelta;
            options.onToken?.(accumulatedOutput + chunkOut, cleanDelta);
          }
        }

        const tail = filter.flush();
        if (tail) {
          chunkOut += tail;
          options.onToken?.(accumulatedOutput + chunkOut, tail);
        }

        accumulatedOutput += chunkOut + chunk.separatorAfter;
        if (chunk.separatorAfter) {
          options.onToken?.(accumulatedOutput, chunk.separatorAfter);
        }
      } finally {
        session.destroy?.();
        this.activeSession = null;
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
        engine: 'chrome-ai',
        modelName: this.loadedPreset.name,
      },
    };
  }

  async abort(): Promise<void> {
    this.abortController?.abort();
    this.activeSession?.destroy?.();
    this.activeSession = null;
  }

  async dispose(): Promise<void> {
    await this.abort();
    this.loadedPreset = null;
  }
}
