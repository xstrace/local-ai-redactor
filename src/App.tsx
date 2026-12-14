import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eraser,
  FileDiff,
  FileText,
  Gauge,
  Loader2,
  Lock,
  Play,
  SlidersHorizontal,
  Square,
  Wand2,
} from 'lucide-react';
import { DiffView } from './components/DiffView';
import { ModelControlBar } from './components/ModelControlBar';
import { clearModelCache, detectCachedModels } from './core/cache';
import { RedactionEngineManager } from './core/engineManager';
import { detectHardwareCapabilities } from './core/hardware';
import { DEFAULT_MODEL_ID, MODEL_PRESETS, getModelPresetById } from './core/models';
import { PROMPT_PRESETS, SAMPLE_CASES } from './core/prompt';
import type {
  HardwareCapabilities,
  LoadProgress,
  MirrorMode,
  RewriteMetrics,
} from './core/types';

const STORAGE_MODEL_KEY = 'local-ai-redactor:modelId';
const STORAGE_MIRROR_KEY = 'local-ai-redactor:mirror';
const STORAGE_THINKING_KEY = 'local-ai-redactor:thinking';

function readStoredModelId(): string {
  try {
    const saved = localStorage.getItem(STORAGE_MODEL_KEY);
    if (saved && MODEL_PRESETS.some((m) => m.id === saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return DEFAULT_MODEL_ID;
}

function readStoredMirror(): MirrorMode {
  try {
    const saved = localStorage.getItem(STORAGE_MIRROR_KEY);
    if (saved === 'huggingface' || saved === 'hf-mirror') return saved;
  } catch {
    // ignore
  }
  return 'huggingface';
}

function readStoredThinking(): boolean {
  try {
    return localStorage.getItem(STORAGE_THINKING_KEY) === 'true';
  } catch {
    return false;
  }
}

export default function App() {
  const managerRef = useRef<RedactionEngineManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new RedactionEngineManager();
  }

  const hadSavedModelRef = useRef<boolean>(
    (() => {
      try {
        return Boolean(localStorage.getItem(STORAGE_MODEL_KEY));
      } catch {
        return false;
      }
    })(),
  );

  const [capabilities, setCapabilities] = useState<HardwareCapabilities | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string>(readStoredModelId);
  const [mirror, setMirror] = useState<MirrorMode>(readStoredMirror);
  const [cachedModelIds, setCachedModelIds] = useState<Set<string>>(() => new Set());
  const [loadProgress, setLoadProgress] = useState<LoadProgress>({
    stage: 'idle',
    progress: 0,
    text: '尚未加载本地模型',
  });
  const [loadedSignature, setLoadedSignature] = useState<string | null>(null);

  // Inputs
  const [instruction, setInstruction] = useState<string>(SAMPLE_CASES[0].instruction);
  const [sourceText, setSourceText] = useState<string>(SAMPLE_CASES[0].text);

  // Rewrite settings
  const [showSettings, setShowSettings] = useState(false);
  const [temperature, setTemperature] = useState<number>(0.1);
  const [enableChunking, setEnableChunking] = useState<boolean>(true);
  const [chunkSize, setChunkSize] = useState<number>(800);
  const [enableThinking, setEnableThinking] = useState<boolean>(readStoredThinking);

  // Output state
  const [outputText, setOutputText] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'result' | 'diff'>('result');
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [chunkStatus, setChunkStatus] = useState<string | null>(null);
  const [phaseStatus, setPhaseStatus] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<RewriteMetrics | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const selectedPreset = getModelPresetById(selectedModelId);
  const currentSignature = `${selectedPreset.id}|${mirror}`;
  const isCurrentModelReady = loadedSignature === currentSignature;

  const refreshCacheStatus = useCallback(async (targetMirror: MirrorMode) => {
    const cached = await detectCachedModels(targetMirror);
    setCachedModelIds(cached);
    return cached;
  }, []);

  useEffect(() => {
    let active = true;
    void refreshCacheStatus(mirror).then((cached) => {
      if (!active) return;
      // If user had no saved preference before this visit, auto-pick an already-cached model
      if (!hadSavedModelRef.current && !cached.has(selectedModelId) && cached.size > 0) {
        const firstCached = MODEL_PRESETS.find((m) => cached.has(m.id));
        if (firstCached) {
          hadSavedModelRef.current = true;
          setSelectedModelId(firstCached.id);
        }
      }
    });
    return () => {
      active = false;
    };
  }, [mirror, refreshCacheStatus, selectedModelId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MODEL_KEY, selectedModelId);
    } catch {
      // ignore
    }
  }, [selectedModelId]);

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
    let active = true;
    detectHardwareCapabilities().then((caps) => {
      if (!active) return;
      setCapabilities(caps);
      // Only auto-fallback if no saved WebGPU model preference
      if (!caps.hasWebGPU) {
        if (caps.chromeBuiltInAI === 'available') {
          setSelectedModelId('chrome-gemini-nano');
        } else {
          setSelectedModelId('qwen2.5-0.5b-onnx');
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const mgr = managerRef.current;
    return () => {
      void mgr?.disposeAll();
    };
  }, []);

  const handleLoadModel = useCallback(async (): Promise<boolean> => {
    const manager = managerRef.current;
    if (!manager) return false;
    if (manager.isLoaded(selectedPreset, mirror)) {
      setLoadedSignature(currentSignature);
      return true;
    }

    setRunError(null);
    try {
      await manager.load(selectedPreset, mirror, (progress) => {
        setLoadProgress(progress);
      });
      setLoadedSignature(currentSignature);
      void refreshCacheStatus(mirror);
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setLoadProgress({
          stage: 'idle',
          progress: 0,
          text: '已取消模型下载，可切换模型或下载源后重试',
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
  }, [selectedPreset, mirror, currentSignature]);

  const handleCancelLoad = useCallback(() => {
    setLoadedSignature(null);
    setLoadProgress({
      stage: 'idle',
      progress: 0,
      text: '已取消模型加载',
    });
    void managerRef.current?.cancelLoad();
  }, []);

  const handleClearCache = useCallback(async () => {
    if (isRunning) return;
    if (loadedSignature === currentSignature) {
      await managerRef.current?.disposeAll();
      setLoadedSignature(null);
    }
    await clearModelCache(selectedPreset);
    await refreshCacheStatus(mirror);
    setLoadProgress({
      stage: 'idle',
      progress: 0,
      text: `已清理 ${selectedPreset.name} 的本地缓存`,
    });
  }, [isRunning, loadedSignature, currentSignature, selectedPreset, mirror, refreshCacheStatus]);

  const handleRunRewrite = useCallback(async (overrideThinking?: boolean) => {
    const manager = managerRef.current;
    if (!manager || isRunning) return;
    if (!sourceText.trim()) {
      setRunError('请输入要脱敏的文本。');
      return;
    }

    setRunError(null);
    setMetrics(null);
    setChunkStatus(null);
    setPhaseStatus(null);

    // Load model automatically if not loaded yet
    if (!manager.isLoaded(selectedPreset, mirror)) {
      const ok = await handleLoadModel();
      if (!ok) return;
    }

    setIsRunning(true);
    setOutputText('');
    setActiveTab('result');

    try {
      const result = await manager.rewrite({
        text: sourceText,
        instruction,
        temperature,
        enableChunking,
        chunkSize,
        enableThinking: overrideThinking ?? enableThinking,
        onChunkProgress: (current, total) => {
          if (total > 1) {
            setChunkStatus(`正在分段改写 ${current} / ${total}`);
          } else {
            setChunkStatus(null);
          }
        },
        onStatus: (status) => {
          setPhaseStatus(status);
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
      setPhaseStatus(null);
    }
  }, [
    isRunning,
    sourceText,
    instruction,
    temperature,
    enableChunking,
    chunkSize,
    enableThinking,
    selectedPreset,
    mirror,
    handleLoadModel,
  ]);

  const handleStop = useCallback(async () => {
    await managerRef.current?.abort();
  }, []);

  const handleCopy = useCallback(async () => {
    if (!outputText) return;
    try {
      await navigator.clipboard.writeText(outputText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }, [outputText]);

  const handleApplySample = (sampleId: string) => {
    const sample = SAMPLE_CASES.find((s) => s.id === sampleId);
    if (!sample) return;
    setInstruction(sample.instruction);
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
                纯本地小模型全文改写 · 零正则规则 · 文本全程不上传任何服务器
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium text-emerald-300 ring-1 ring-emerald-500/25">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              100% 浏览器端离线推理
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-800/80 px-3 py-1 text-slate-300 ring-1 ring-slate-700/70">
              流式全文改写引擎
            </span>
          </div>
        </header>

        {/* Model Selector & Download Bar */}
        <ModelControlBar
          selectedPreset={selectedPreset}
          onSelectModel={(id) => {
            setSelectedModelId(id);
            setLoadProgress((prev) =>
              prev.stage === 'error'
                ? { stage: 'idle', progress: 0, text: '尚未加载本地模型' }
                : prev,
            );
          }}
          mirror={mirror}
          onChangeMirror={setMirror}
          loadProgress={loadProgress}
          isCurrentModelReady={isCurrentModelReady}
          cachedModelIds={cachedModelIds}
          onLoadModel={() => void handleLoadModel()}
          onCancelLoad={handleCancelLoad}
          onClearCache={() => void handleClearCache()}
          capabilities={capabilities}
          disabled={isRunning}
        />

        {/* Main Workspace: Left Inputs / Right Output */}
        <main className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* LEFT: Prompt + Original Text */}
          <div className="flex flex-col gap-4 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4 shadow-lg shadow-black/20 sm:p-5">
            {/* Input 2: Redaction Prompt */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="redaction-prompt"
                  className="flex items-center gap-1.5 text-sm font-medium text-slate-200"
                >
                  <Wand2 className="h-4 w-4 text-indigo-400" />
                  脱敏提示词（告诉模型要脱敏什么、怎么改写）
                </label>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {PROMPT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isRunning}
                    onClick={() => setInstruction(preset.prompt)}
                    className="rounded-lg border border-slate-700/70 bg-slate-950/70 px-2.5 py-1 text-xs text-slate-300 transition hover:border-indigo-500/60 hover:bg-indigo-500/10 hover:text-indigo-200 disabled:opacity-50"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <textarea
                id="redaction-prompt"
                rows={3}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                disabled={isRunning}
                placeholder="例如：隐藏所有人名、客户公司名和具体金额，用 [类型_编号] 替换；保留技术方案和时间节点。"
                className="w-full resize-y rounded-xl border border-slate-800 bg-slate-950/90 p-3 text-sm leading-relaxed text-slate-100 placeholder-slate-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />
            </div>

            {/* Input 1: Source Text */}
            <div className="flex flex-1 flex-col space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="source-text"
                  className="flex items-center gap-1.5 text-sm font-medium text-slate-200"
                >
                  <FileText className="h-4 w-4 text-sky-400" />
                  待脱敏文本
                </label>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">测试样例：</span>
                  {SAMPLE_CASES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() => handleApplySample(sample.id)}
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
                rows={11}
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                disabled={isRunning}
                placeholder="在此粘贴需要脱敏的文本（邮件、合同、代码日志、聊天记录等）..."
                className="min-h-[240px] w-full flex-1 resize-y rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 font-mono text-sm leading-relaxed text-slate-100 placeholder-slate-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              />

              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>字数：{sourceText.length} 字符</span>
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

            {/* Collapsible Generation Settings */}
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
                  <p className="text-[11px] text-slate-500">越低越忠于原文格式（推荐 0.05~0.15）</p>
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

            {/* Quick Thinking Toggle for Qwen3 / Qwen3.5 */}
            {selectedPreset.supportsNoThink && (
              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-indigo-500/25 bg-indigo-500/5 px-3 py-2 text-xs text-slate-300">
                <span>
                  <strong className="text-indigo-200">深度思考模式</strong>（Qwen3/3.5 专属：先分析敏感词再改写，小模型更准，多耗时 1~2 秒）
                </span>
                <input
                  type="checkbox"
                  checked={enableThinking}
                  onChange={(e) => setEnableThinking(e.target.checked)}
                  disabled={isRunning}
                  className="ml-2 h-4 w-4 shrink-0 rounded accent-indigo-500"
                />
              </label>
            )}

            {/* Action Bar */}
            <div className="flex items-center gap-3 pt-1">
              {!isRunning ? (
                <button
                  type="button"
                  onClick={() => void handleRunRewrite()}
                  disabled={loadProgress.stage === 'loading' || !sourceText.trim()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 transition hover:from-indigo-500 hover:to-sky-500 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loadProgress.stage === 'loading' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      正在加载模型...
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      {isCurrentModelReady
                        ? '开始本地脱敏改写'
                        : cachedModelIds.has(selectedPreset.id)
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
            {/* Tabs + Copy */}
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
                    {phaseStatus || chunkStatus || '本地推理改写中...'}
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

            {!isRunning &&
              outputText.trim().length > 0 &&
              outputText.trim() === sourceText.trim() && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <span>
                    模型输出与原文完全一致（小模型出现了照抄现象）。建议开启深度思考或切换更大参数模型（如 Qwen2.5-1.5B / Qwen3-1.7B）。
                  </span>
                  {selectedPreset.supportsNoThink && !enableThinking && (
                    <button
                      type="button"
                      onClick={() => {
                        setEnableThinking(true);
                        void handleRunRewrite(true);
                      }}
                      className="shrink-0 rounded-lg bg-amber-500/20 px-2.5 py-1 font-medium text-amber-100 ring-1 ring-amber-400/40 transition hover:bg-amber-500/30"
                    >
                      开启深度思考重试
                    </button>
                  )}
                </div>
              )}

            {/* Output Body */}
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

            {/* Metrics Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs text-slate-400">
              <div className="flex flex-wrap items-center gap-3">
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
              </div>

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
