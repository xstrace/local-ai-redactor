import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Eraser,
  FileDiff,
  FileText,
  Gauge,
  Loader2,
  Lock,
  MessageSquareText,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Wand2,
} from 'lucide-react';
import { DiffView } from './components/DiffView';
import { ModelControlBar } from './components/ModelControlBar';
import { clearModelCache, isModelCached } from './core/cache';
import { detectHardwareCapabilities } from './core/hardware';
import { QWEN_MODEL } from './core/models';
import {
  DEFAULT_INSTRUCTION,
  DEFAULT_SYSTEM_PROMPT,
  SAMPLE_CASES,
  buildMessages,
} from './core/prompt';
import { WebLLMRedactorEngine } from './core/providers/webllm';
import type {
  HardwareCapabilities,
  LoadProgress,
  MirrorMode,
  RewriteMetrics,
} from './core/types';

const STORAGE_MIRROR_KEY = 'local-ai-redactor:mirror';
const STORAGE_THINKING_KEY = 'local-ai-redactor:v3:thinking';
const STORAGE_SYSTEM_PROMPT_KEY = 'local-ai-redactor:v2:systemPrompt';
const STORAGE_INSTRUCTION_KEY = 'local-ai-redactor:v2:instruction';

function readStorage(key: string, fallback: string): string {
  try {
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

function readStoredMirror(): MirrorMode {
  const saved = readStorage(STORAGE_MIRROR_KEY, 'huggingface');
  return saved === 'hf-mirror' ? 'hf-mirror' : 'huggingface';
}

export default function App() {
  const engineRef = useRef<WebLLMRedactorEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new WebLLMRedactorEngine();
  }

  const [capabilities, setCapabilities] = useState<HardwareCapabilities | null>(null);
  const [mirror, setMirror] = useState<MirrorMode>(readStoredMirror);
  const [isCached, setIsCached] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<LoadProgress>({
    stage: 'idle',
    progress: 0,
    text: '尚未加载模型',
  });
  const [loadedMirror, setLoadedMirror] = useState<MirrorMode | null>(null);

  // All prompts are 100% user-controlled & visible on screen (pre-filled with tuned editable defaults)
  const [systemPrompt, setSystemPrompt] = useState<string>(() =>
    readStorage(STORAGE_SYSTEM_PROMPT_KEY, DEFAULT_SYSTEM_PROMPT),
  );
  const [instruction, setInstruction] = useState<string>(() =>
    readStorage(STORAGE_INSTRUCTION_KEY, DEFAULT_INSTRUCTION),
  );
  const [sourceText, setSourceText] = useState<string>(SAMPLE_CASES[0].text);

  // Settings & raw payload preview
  const [showSettings, setShowSettings] = useState(false);
  const [showRawPrompt, setShowRawPrompt] = useState(false);
  const [temperature, setTemperature] = useState<number>(0.1);
  const [enableChunking, setEnableChunking] = useState<boolean>(true);
  const [chunkSize, setChunkSize] = useState<number>(800);
  const [enableThinking, setEnableThinking] = useState<boolean>(
    () => readStorage(STORAGE_THINKING_KEY, 'false') === 'true',
  );

  // Output state
  const [outputText, setOutputText] = useState<string>('');
  const [thinkingText, setThinkingText] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'result' | 'diff'>('result');
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [chunkStatus, setChunkStatus] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<RewriteMetrics | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const isModelReady = loadedMirror === mirror;

  const exactMessagesPreview = useMemo(
    () => buildMessages(systemPrompt, instruction, sourceText),
    [systemPrompt, instruction, sourceText],
  );

  const refreshCacheStatus = useCallback(async (targetMirror: MirrorMode) => {
    const cached = await isModelCached(targetMirror);
    setIsCached(cached);
    return cached;
  }, []);

  useEffect(() => {
    void refreshCacheStatus(mirror);
  }, [mirror, refreshCacheStatus]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MIRROR_KEY, mirror);
    } catch {
      // ignore
    }
  }, [mirror]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_THINKING_KEY, String(enableThinking));
    } catch {
      // ignore
    }
  }, [enableThinking]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SYSTEM_PROMPT_KEY, systemPrompt);
    } catch {
      // ignore
    }
  }, [systemPrompt]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_INSTRUCTION_KEY, instruction);
    } catch {
      // ignore
    }
  }, [instruction]);

  useEffect(() => {
    let active = true;
    detectHardwareCapabilities().then((caps) => {
      if (active) setCapabilities(caps);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const engine = engineRef.current;
    return () => {
      void engine?.dispose();
    };
  }, []);

  const handleLoadModel = useCallback(async (): Promise<boolean> => {
    const engine = engineRef.current;
    if (!engine) return false;
    if (engine.isLoaded(mirror)) {
      setLoadedMirror(mirror);
      return true;
    }

    setRunError(null);
    try {
      await engine.load(mirror, (progress) => {
        setLoadProgress(progress);
      });
      setLoadedMirror(mirror);
      void refreshCacheStatus(mirror);
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setLoadProgress({
          stage: 'idle',
          progress: 0,
          text: '已取消模型加载',
        });
        return false;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setLoadProgress({
        stage: 'error',
        progress: 0,
        text: msg,
        error: msg,
      });
      return false;
    }
  }, [mirror, refreshCacheStatus]);

  const handleCancelLoad = useCallback(() => {
    setLoadedMirror(null);
    setLoadProgress({
      stage: 'idle',
      progress: 0,
      text: '已取消模型加载',
    });
    void engineRef.current?.cancelLoad();
  }, []);

  const handleClearCache = useCallback(async () => {
    if (isRunning) return;
    if (loadedMirror !== null) {
      await engineRef.current?.dispose();
      setLoadedMirror(null);
    }
    await clearModelCache();
    await refreshCacheStatus(mirror);
    setLoadProgress({
      stage: 'idle',
      progress: 0,
      text: `已清理 ${QWEN_MODEL.name} 的本地缓存`,
    });
  }, [isRunning, loadedMirror, mirror, refreshCacheStatus]);

  const handleRunRewrite = useCallback(
    async (overrideThinking?: boolean) => {
      const engine = engineRef.current;
      if (!engine || isRunning) return;
      if (!sourceText.trim()) {
        setRunError('请输入要脱敏的文本。');
        return;
      }

      setRunError(null);
      setMetrics(null);
      setChunkStatus(null);
      setThinkingText('');

      if (!engine.isLoaded(mirror)) {
        const ok = await handleLoadModel();
        if (!ok) return;
      }

      setIsRunning(true);
      setOutputText('');
      setActiveTab('result');

      try {
        const result = await engine.rewrite({
          systemPrompt,
          text: sourceText,
          instruction,
          temperature,
          enableChunking,
          chunkSize,
          enableThinking: overrideThinking ?? enableThinking,
          onChunkProgress: (current, total) => {
            setChunkStatus(total > 1 ? `正在分段改写 ${current} / ${total}` : null);
          },
          onThinking: (text) => {
            setThinkingText(text);
          },
          onToken: (fullText) => {
            setOutputText(fullText);
          },
        });

        setOutputText(result.output);
        setMetrics(result.metrics);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setRunError('已手动停止生成（已保留当前输出内容）。');
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          setRunError(`脱敏改写失败：${msg}`);
        }
      } finally {
        setIsRunning(false);
        setChunkStatus(null);
      }
    },
    [
      isRunning,
      systemPrompt,
      sourceText,
      instruction,
      temperature,
      enableChunking,
      chunkSize,
      enableThinking,
      mirror,
      handleLoadModel,
    ],
  );

  const handleStop = useCallback(async () => {
    await engineRef.current?.abort();
  }, []);

  const handleCopy = useCallback(async () => {
    if (!outputText) return;
    try {
      await navigator.clipboard.writeText(outputText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }, [outputText]);

  const handleApplySampleText = (sampleId: string) => {
    const sample = SAMPLE_CASES.find((s) => s.id === sampleId);
    if (!sample) return;
    setSourceText(sample.text);
    setOutputText('');
    setMetrics(null);
    setRunError(null);
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/35 via-slate-950 to-slate-950 text-slate-100">
      <div className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8">
        {/* Header */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                本地 AI 智能脱敏工作台
              </h1>
              <p className="text-xs text-slate-400">
                Qwen3.5-0.8B 浏览器端本地全文改写 · 零隐藏提示词 · 零正则 · 数据不出设备
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium text-emerald-300 ring-1 ring-emerald-500/25">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              100% 浏览器端离线推理
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-800/80 px-3 py-1 text-slate-300 ring-1 ring-slate-700/70">
              提示词完全透明可控
            </span>
          </div>
        </header>

        {/* Model Status Bar */}
        <ModelControlBar
          mirror={mirror}
          onChangeMirror={setMirror}
          loadProgress={loadProgress}
          isModelReady={isModelReady}
          isCached={isCached}
          onLoadModel={() => void handleLoadModel()}
          onCancelLoad={handleCancelLoad}
          onClearCache={() => void handleClearCache()}
          capabilities={capabilities}
          disabled={isRunning}
        />

        {/* Main Workspace */}
        <main className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* LEFT: Visible System Prompt + User Prompt + Source Text */}
          <div className="flex flex-col gap-4 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4 shadow-lg shadow-black/20 sm:p-5">
            {/* System Prompt (pre-filled, 100% visible & editable) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="system-prompt"
                  className="flex items-center gap-1.5 text-sm font-medium text-slate-200"
                >
                  <MessageSquareText className="h-4 w-4 text-violet-400" />
                  系统提示词（System Prompt，完全可见可改）
                </label>
                <div className="flex items-center gap-1.5">
                  {systemPrompt !== DEFAULT_SYSTEM_PROMPT && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => setSystemPrompt(DEFAULT_SYSTEM_PROMPT)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-indigo-300 transition hover:bg-indigo-500/15 hover:text-indigo-200 disabled:opacity-40"
                    >
                      <RotateCcw className="h-3 w-3" />
                      恢复默认
                    </button>
                  )}
                  {systemPrompt && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => setSystemPrompt('')}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
                    >
                      <Eraser className="h-3 w-3" />
                      清空
                    </button>
                  )}
                </div>
              </div>
              <textarea
                id="system-prompt"
                rows={6}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                disabled={isRunning}
                placeholder="留空则不发送 system role；可自由修改规则与示范样例"
                className="w-full resize-y rounded-xl border border-slate-800 bg-slate-950/90 p-3 text-xs leading-relaxed text-slate-200 placeholder-slate-500 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60"
              />
            </div>

            {/* Redaction Prompt */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="redaction-prompt"
                  className="flex items-center gap-1.5 text-sm font-medium text-slate-200"
                >
                  <Wand2 className="h-4 w-4 text-indigo-400" />
                  脱敏提示词（要脱敏什么）
                </label>
                <div className="flex items-center gap-1.5">
                  {instruction !== DEFAULT_INSTRUCTION && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => setInstruction(DEFAULT_INSTRUCTION)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-indigo-300 transition hover:bg-indigo-500/15 hover:text-indigo-200 disabled:opacity-40"
                    >
                      <RotateCcw className="h-3 w-3" />
                      恢复默认
                    </button>
                  )}
                  {instruction && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => setInstruction('')}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
                    >
                      <Eraser className="h-3 w-3" />
                      清空
                    </button>
                  )}
                </div>
              </div>

              <textarea
                id="redaction-prompt"
                rows={3}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                disabled={isRunning}
                placeholder="直接输入你的脱敏要求（将原样发给模型，不附加任何隐藏规则），例如：把下面文本中的手机号替换成 [手机号]，其余内容原样输出，不要解释："
                className="w-full resize-y rounded-xl border border-slate-800 bg-slate-950/90 p-3 text-sm leading-relaxed text-slate-100 placeholder-slate-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />
            </div>

            {/* Source Text */}
            <div className="flex flex-1 flex-col space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="source-text"
                  className="flex items-center gap-1.5 text-sm font-medium text-slate-200"
                >
                  <FileText className="h-4 w-4 text-sky-400" />
                  待脱敏文本
                </label>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">测试文本：</span>
                  {SAMPLE_CASES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() => handleApplySampleText(sample.id)}
                      className="rounded-md bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300 transition hover:bg-slate-700 hover:text-white disabled:opacity-50"
                    >
                      {sample.title}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={isRunning || !sourceText}
                    onClick={() => {
                      setSourceText('');
                      setOutputText('');
                      setMetrics(null);
                    }}
                    title="清空文本"
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
                  >
                    <Eraser className="h-3 w-3" />
                    清空
                  </button>
                </div>
              </div>

              <textarea
                id="source-text"
                rows={9}
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                disabled={isRunning}
                placeholder="在此粘贴需要脱敏的文本..."
                className="min-h-[200px] w-full flex-1 resize-y rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 font-mono text-sm leading-relaxed text-slate-100 placeholder-slate-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>字数：{sourceText.length} 字符</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowRawPrompt((v) => !v)}
                    className="inline-flex items-center gap-1 text-slate-400 transition hover:text-slate-200"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    实际发送的完整请求 {showRawPrompt ? '▲' : '▼'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSettings((v) => !v)}
                    className="inline-flex items-center gap-1 text-slate-400 transition hover:text-slate-200"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    生成参数 {showSettings ? '▲' : '▼'}
                  </button>
                </div>
              </div>
            </div>

            {/* Transparent Raw Messages Preview */}
            {showRawPrompt && (
              <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/90 p-3">
                <div className="text-[11px] font-medium text-slate-400">
                  实际传给 Qwen3.5-0.8B 的完整 messages（逐字一致，无任何隐藏注入）：
                </div>
                <pre className="max-h-48 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-sky-200/90">
                  {JSON.stringify(exactMessagesPreview, null, 2)}
                </pre>
              </div>
            )}

            {showSettings && (
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs sm:grid-cols-2">
                <div className="space-y-1">
                  <div className="flex justify-between text-slate-300">
                    <span>采样温度 (Temperature)</span>
                    <span className="font-mono text-indigo-300">{temperature.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.6}
                    step={0.05}
                    value={temperature}
                    onChange={(e) => setTemperature(parseFloat(e.target.value))}
                    disabled={isRunning}
                    className="w-full accent-indigo-500"
                  />
                  <p className="text-[11px] text-slate-500">越低越稳定（推荐 0.05~0.15）</p>
                </div>

                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-center justify-between text-slate-300">
                    <span>长文本自动分段改写</span>
                    <input
                      type="checkbox"
                      checked={enableChunking}
                      onChange={(e) => setEnableChunking(e.target.checked)}
                      disabled={isRunning}
                      className="h-4 w-4 rounded accent-indigo-500"
                    />
                  </label>
                  {enableChunking && (
                    <div className="flex items-center gap-2 text-slate-400">
                      <span>每段上限</span>
                      <input
                        type="number"
                        min={300}
                        max={2000}
                        step={100}
                        value={chunkSize}
                        onChange={(e) => setChunkSize(Math.max(300, Number(e.target.value) || 800))}
                        disabled={isRunning}
                        className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-slate-200 outline-none"
                      />
                      <span>字</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Thinking Mode Toggle */}
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-indigo-500/25 bg-indigo-500/5 px-3 py-2 text-xs text-slate-300">
              <span>
                <strong className="text-indigo-200">深度思考模式</strong>（Qwen3.5 原生思考，先推理再输出，约多耗时 1~2 秒）
              </span>
              <input
                type="checkbox"
                checked={enableThinking}
                onChange={(e) => setEnableThinking(e.target.checked)}
                disabled={isRunning}
                className="ml-2 h-4 w-4 shrink-0 rounded accent-indigo-500"
              />
            </label>

            {/* Primary CTA */}
            <div className="flex items-center gap-3 pt-1">
              {!isRunning ? (
                <button
                  type="button"
                  onClick={() => void handleRunRewrite()}
                  disabled={
                    loadProgress.stage === 'loading' ||
                    !sourceText.trim() ||
                    (capabilities !== null && !capabilities.hasWebGPU)
                  }
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 transition hover:from-indigo-500 hover:to-sky-500 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loadProgress.stage === 'loading' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      正在载入模型...
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      {isModelReady
                        ? '开始本地脱敏改写'
                        : isCached
                          ? '从本地缓存载入并开始脱敏'
                          : '下载模型并开始脱敏'}
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStop()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-rose-500 active:scale-[0.99]"
                >
                  <Square className="h-4 w-4 fill-current" />
                  停止生成
                </button>
              )}
            </div>
          </div>

          {/* RIGHT: Output & Diff */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4 shadow-lg shadow-black/20 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div className="inline-flex rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800">
                <button
                  type="button"
                  onClick={() => setActiveTab('result')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'result'
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  脱敏后结果
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('diff')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'diff'
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FileDiff className="h-3.5 w-3.5" />
                  改写对比 (Diff)
                </button>
              </div>

              <div className="flex items-center gap-2">
                {isRunning && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-indigo-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {chunkStatus || (thinkingText && !outputText ? '正在思考中...' : '本地推理改写中...')}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  disabled={!outputText}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500/60 hover:text-white disabled:opacity-40"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      已复制
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      复制结果
                    </>
                  )}
                </button>
              </div>
            </div>

            {runError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {runError}
              </div>
            )}

            {thinkingText && (
              <details
                open={isRunning && !outputText}
                className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-400"
              >
                <summary className="cursor-pointer font-medium text-slate-300 select-none">
                  模型思考过程（{thinkingText.length} 字）
                </summary>
                <pre className="mt-2 max-h-40 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-slate-400">
                  {thinkingText}
                </pre>
              </details>
            )}

            <div className="flex-1">
              {activeTab === 'result' ? (
                <div className="relative h-full">
                  <textarea
                    readOnly={isRunning}
                    value={outputText}
                    onChange={(e) => setOutputText(e.target.value)}
                    placeholder="脱敏后的全文结果将在此实时流式输出..."
                    className="h-full min-h-[380px] w-full resize-none rounded-xl border border-slate-800 bg-slate-950/90 p-4 font-mono text-sm leading-relaxed text-emerald-100 placeholder-slate-600 outline-none focus:border-emerald-500/50"
                  />
                  {isRunning && (
                    <span className="pointer-events-none absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-md bg-indigo-500/20 px-2 py-0.5 text-[11px] text-indigo-300">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-400" />
                      流式生成中
                    </span>
                  )}
                </div>
              ) : (
                <DiffView original={sourceText} rewritten={outputText} />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Gauge className="h-3.5 w-3.5 text-indigo-400" />
                {metrics ? (
                  <>
                    首字延迟{' '}
                    <strong className="font-mono text-slate-200">
                      {metrics.ttftMs !== null ? `${Math.round(metrics.ttftMs)}ms` : '-'}
                    </strong>
                    {' · '}
                    速度{' '}
                    <strong className="font-mono text-slate-200">
                      {metrics.charsPerSec ? `${metrics.charsPerSec.toFixed(1)} 字/s` : '-'}
                    </strong>
                    {' · '}
                    总耗时{' '}
                    <strong className="font-mono text-slate-200">
                      {(metrics.totalMs / 1000).toFixed(2)}s
                    </strong>
                  </>
                ) : (
                  '等待执行本地推理'
                )}
              </span>

              <span className="font-mono text-[11px] text-slate-500">
                输出：{outputText.length} 字符
              </span>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
