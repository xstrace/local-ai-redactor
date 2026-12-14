import { AutoTokenizer, env, type PreTrainedTokenizer } from '@huggingface/transformers';
import * as ort from 'onnxruntime-web/wasm';
import { GLINER_CACHE_NAME, getModelDownloadUrl } from '../core/cache';
import {
  chunkWordTokens,
  decodeChunkSpans,
  splitWordsCJK,
  type RawSpanCandidate,
} from '../core/gliner';
import { GLINER_MODEL_INFO } from '../core/labels';
import type { MirrorMode } from '../core/types';

type WorkerRequest =
  | { type: 'load'; id: number; mirror: MirrorMode }
  | {
      type: 'infer';
      id: number;
      text: string;
      labels: string[];
      minScore?: number;
    }
  | { type: 'abort' }
  | { type: 'dispose'; id: number };

const ENT_TOKEN_ID = 250103;
const SEP_TOKEN_ID = 250104;
const CLS_TOKEN_ID = 1;
const EOS_TOKEN_ID = 2;
const LEADING_SPACE_TOKEN_ID = 260;
const MAX_WIDTH = 12;

let session: ort.InferenceSession | null = null;
let tokenizer: PreTrainedTokenizer | null = null;
const activeDevice = 'wasm' as const;
let loadedMirror: MirrorMode | null = null;
let loadAbortController: AbortController | null = null;

async function fetchModelBytesWithCache(
  mirror: MirrorMode,
  onProgress: (ratio: number, text: string) => void,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const url = getModelDownloadUrl(mirror);

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(GLINER_CACHE_NAME);
      const cachedRes = await cache.match(url);
      if (cachedRes) {
        onProgress(0.35, '正在从浏览器本地缓存读取 234 MB 模型权重（免下载）...');
        const buf = new Uint8Array(await cachedRes.arrayBuffer());
        onProgress(0.8, '已从本地缓存读取完成，正在初始化 ONNX 推理会话...');
        return buf;
      }
    } catch {
      // fallback to network fetch
    }
  }

  onProgress(0.02, `正在连接 ${mirror === 'hf-mirror' ? 'HF-Mirror' : 'HuggingFace'} 下载模型权重...`);
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`模型下载失败 (HTTP ${response.status})`);
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  const reader = response.body?.getReader();

  let bytes: Uint8Array;
  if (!reader) {
    bytes = new Uint8Array(await response.arrayBuffer());
  } else {
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastReport = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        const now = performance.now();
        if (now - lastReport > 150 || received === contentLength) {
          lastReport = now;
          const mbDone = (received / 1024 / 1024).toFixed(1);
          const mbTotal = contentLength > 0 ? (contentLength / 1024 / 1024).toFixed(1) : '234.3';
          const ratio = contentLength > 0 ? Math.min(0.85, (received / contentLength) * 0.85) : 0.4;
          onProgress(ratio, `正在下载模型权重：${mbDone} MB / ${mbTotal} MB`);
        }
      }
    }

    bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  }

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(GLINER_CACHE_NAME);
      const copyForCache = bytes.slice();
      await cache.put(
        url,
        new Response(copyForCache.buffer, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(copyForCache.byteLength),
          },
        }),
      );
    } catch {
      // ignore quota error, still keep in memory for current session
    }
  }

  return bytes;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'abort') {
    loadAbortController?.abort();
    return;
  }

  if (msg.type === 'dispose') {
    loadAbortController?.abort();
    try {
      await session?.release();
    } catch {
      // ignore
    }
    session = null;
    tokenizer = null;
    loadedMirror = null;
    self.postMessage({ type: 'disposed', id: msg.id });
    return;
  }

  if (msg.type === 'load') {
    if (session && tokenizer && loadedMirror === msg.mirror) {
      self.postMessage({ type: 'loaded', id: msg.id, device: activeDevice });
      return;
    }

    loadAbortController?.abort();
    loadAbortController = new AbortController();
    const signal = loadAbortController.signal;

    try {
      if (session) {
        await session.release().catch(() => undefined);
        session = null;
      }

      // Safe defaults for GitHub Pages / Chrome extensions without COOP/COEP headers
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;

      env.allowLocalModels = false;
      env.useBrowserCache = true;
      env.remoteHost =
        msg.mirror === 'hf-mirror'
          ? 'https://hf-mirror.com/'
          : 'https://huggingface.co/';

      self.postMessage({
        type: 'progress',
        id: msg.id,
        progress: 0.04,
        text: '正在加载多语言分词器 (SentencePiece)...',
      });

      tokenizer = await AutoTokenizer.from_pretrained(GLINER_MODEL_INFO.tokenizerRepo);
      if (signal.aborted) {
        throw new DOMException('已取消加载', 'AbortError');
      }

      const modelBytes = await fetchModelBytesWithCache(
        msg.mirror,
        (ratio, text) => {
          self.postMessage({ type: 'progress', id: msg.id, progress: ratio, text });
        },
        signal,
      );

      if (signal.aborted) {
        throw new DOMException('已取消加载', 'AbortError');
      }

      self.postMessage({
        type: 'progress',
        id: msg.id,
        progress: 0.9,
        text: '正在初始化 ONNX WASM 推理引擎...',
      });

      // model_w4_e4.onnx uses CPU-specific MatMulNBits + GatherBlockQuantized ops;
      // always run on the verified WASM execution provider so logits never corrupt on WebGPU.
      const createdSession = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ['wasm'],
      });

      session = createdSession;
      loadedMirror = msg.mirror;
      self.postMessage({ type: 'loaded', id: msg.id, device: activeDevice });
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const message = err instanceof Error ? err.message : String(err);
      self.postMessage({
        type: 'error',
        id: msg.id,
        aborted: isAbort,
        error: isAbort ? '已取消加载' : message,
      });
    }
    return;
  }

  if (msg.type === 'infer') {
    if (!session || !tokenizer) {
      self.postMessage({ type: 'error', id: msg.id, error: 'GLiNER 模型尚未加载' });
      return;
    }

    const t0 = performance.now();
    try {
      const allWords = splitWordsCJK(msg.text);
      if (allWords.length === 0 || msg.labels.length === 0) {
        self.postMessage({
          type: 'result',
          id: msg.id,
          candidates: [],
          totalMs: 0,
          chunksProcessed: 0,
          device: activeDevice,
        });
        return;
      }

      // Pre-encode label prompt prefix once for all chunks
      const prefixIds: number[] = [CLS_TOKEN_ID];
      const prefixMask: number[] = [0];
      for (const label of msg.labels) {
        prefixIds.push(ENT_TOKEN_ID);
        prefixMask.push(0);
        const ids = tokenizer.encode(label, { add_special_tokens: false });
        for (const id of ids) {
          prefixIds.push(id);
          prefixMask.push(0);
        }
      }
      prefixIds.push(SEP_TOKEN_ID);
      prefixMask.push(0);

      // Leave comfortable headroom inside mDeBERTa's 384-token window
      const maxWordsPerChunk = Math.max(80, Math.min(160, 320 - prefixIds.length));
      const chunks = chunkWordTokens(allWords, maxWordsPerChunk, 20);
      const allCandidates: RawSpanCandidate[] = [];
      let maxLogit = -Infinity;

      for (const chunkWords of chunks) {
        const numWords = chunkWords.length;
        const inputIds = [...prefixIds];
        const wordsMask = [...prefixMask];

        for (let w = 0; w < numWords; w++) {
          let ids = tokenizer.encode(chunkWords[w].text, { add_special_tokens: false });
          if (ids.length > 1 && ids[0] === LEADING_SPACE_TOKEN_ID) {
            ids = ids.slice(1);
          }
          for (let s = 0; s < ids.length; s++) {
            inputIds.push(ids[s]);
            wordsMask.push(s === 0 ? w + 1 : 0);
          }
        }
        inputIds.push(EOS_TOKEN_ID);
        wordsMask.push(0);

        const seqLen = inputIds.length;
        const numSpans = numWords * MAX_WIDTH;
        const spanIdx = new BigInt64Array(numSpans * 2);
        const spanMask = new Uint8Array(numSpans);

        for (let start = 0; start < numWords; start++) {
          for (let width = 0; width < MAX_WIDTH; width++) {
            const idx = start * MAX_WIDTH + width;
            if (start + width < numWords) {
              spanIdx[idx * 2] = BigInt(start);
              spanIdx[idx * 2 + 1] = BigInt(start + width);
              spanMask[idx] = 1;
            }
          }
        }

        const feeds: Record<string, ort.Tensor> = {
          input_ids: new ort.Tensor('int64', BigInt64Array.from(inputIds.map(BigInt)), [1, seqLen]),
          attention_mask: new ort.Tensor('int64', new BigInt64Array(seqLen).fill(1n), [1, seqLen]),
          words_mask: new ort.Tensor('int64', BigInt64Array.from(wordsMask.map(BigInt)), [1, seqLen]),
          text_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(numWords)]), [1, 1]),
          span_idx: new ort.Tensor('int64', spanIdx, [1, numSpans, 2]),
          span_mask: new ort.Tensor('bool', spanMask, [1, numSpans]),
        };

        const outputs = await session.run(feeds);
        const logitsTensor = outputs[session.outputNames[0]];
        const logitsData = logitsTensor.data as Float32Array;

        for (let i = 0; i < logitsData.length; i++) {
          const v = logitsData[i];
          if (Number.isNaN(v)) {
            throw new Error('模型推理返回了无效数值 (NaN)，请清理缓存后重新加载模型。');
          }
          if (v > maxLogit) maxLogit = v;
        }

        const chunkCandidates = decodeChunkSpans(
          logitsData,
          numWords,
          MAX_WIDTH,
          msg.labels,
          chunkWords,
          msg.text,
          msg.minScore ?? 0.15,
        );
        allCandidates.push(...chunkCandidates);
      }

      const maxProb =
        maxLogit === -Infinity ? 0 : 1 / (1 + Math.exp(-maxLogit));

      self.postMessage({
        type: 'result',
        id: msg.id,
        candidates: allCandidates,
        totalMs: Math.round(performance.now() - t0),
        chunksProcessed: chunks.length,
        device: activeDevice,
        maxProb,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      self.postMessage({ type: 'error', id: msg.id, error: message });
    }
  }
};
