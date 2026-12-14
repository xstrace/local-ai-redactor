import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eraser,
  FileText,
  Gauge,
  Highlighter,
  KeyRound,
  Loader2,
  Lock,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  X,
} from 'lucide-react';
import { HighlightedText } from './components/HighlightedText';
import { ModelControlBar } from './components/ModelControlBar';
import { clearGlinerCache, isGlinerModelCached } from './core/cache';
import {
  applyRedaction,
  resolveSpans,
  restoreRedactedText,
  type RawSpanCandidate,
} from './core/gliner';
import { GlinerClient } from './core/glinerClient';
import { detectHardwareCapabilities } from './core/hardware';
import {
  BUILTIN_LABELS,
  CUSTOM_LABEL_COLORS,
  SAMPLE_CASES,
} from './core/labels';
import type {
  DetectionMetrics,
  EntityLabelOption,
  HardwareCapabilities,
  LoadProgress,
  MirrorMode,
  RedactionMode,
} from './core/types';

const STORAGE_MIRROR_KEY = 'local-ai-redactor:gliner:mirror';

function readStoredMirror(): MirrorMode {
  try {
    return localStorage.getItem(STORAGE_MIRROR_KEY) === 'hf-mirror'
      ? 'hf-mirror'
      : 'huggingface';
  } catch {
    return 'huggingface';
  }
}

export default function App() {
  const clientRef = useRef<GlinerClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = new GlinerClient();
  }

  const [capabilities, setCapabilities] = useState<HardwareCapabilities | null>(null);
  const [mirror, setMirror] = useState<MirrorMode>(readStoredMirror);
  const [isCached, setIsCached] = useState<boolean>(false);
  const [loadedMirror, setLoadedMirror] = useState<MirrorMode | null>(null);
  const [activeDevice, setActiveDevice] = useState<'wasm' | null>(null);
  const [loadProgress, setLoadProgress] = useState<LoadProgress>({
    stage: 'idle',
    progress: 0,
    text: '尚未加载模型',
  });

  // Labels (zero-shot entities to redact)
  const [customLabels, setCustomLabels] = useState<EntityLabelOption[]>([]);
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>(
    SAMPLE_CASES[0].defaultLabelIds,
  );
  const [customLabelInput, setCustomLabelInput] = useState<string>('');

  // Text & inference results
  const [sourceText, setSourceText] = useState<string>(SAMPLE_CASES[0].text);
  const [detectedTextSnapshot, setDetectedTextSnapshot] = useState<string>('');
  const [rawCandidates, setRawCandidates] = useState<RawSpanCandidate[]>([]);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [threshold, setThreshold] = useState<number>(0.35);
  const [redactionMode, setRedactionMode] = useState<RedactionMode>('placeholder');

  // UI state
  const [activeTab, setActiveTab] = useState<'highlight' | 'result' | 'vault'>('highlight');
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<DetectionMetrics | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  // Restore tester
  const [restoreInput, setRestoreInput] = useState<string>('');

  const isModelReady = loadedMirror === mirror;

  const allLabels = useMemo(
    () => [...BUILTIN_LABELS, ...customLabels],
    [customLabels],
  );

  const activeLabels = useMemo(
    () => allLabels.filter((l) => selectedLabelIds.includes(l.id)),
    [allLabels, selectedLabelIds],
  );

  // Instant 0ms re-filtering when user drags threshold slider or toggles exclusions!
  const resolvedSpans = useMemo(() => {
    if (!detectedTextSnapshot || detectedTextSnapshot !== sourceText) return [];
    return resolveSpans(rawCandidates, activeLabels, threshold);
  }, [rawCandidates, activeLabels, threshold, detectedTextSnapshot, sourceText]);

  const { redactedText, mappings } = useMemo(
    () => applyRedaction(sourceText, resolvedSpans, excludedIds, redactionMode),
    [sourceText, resolvedSpans, excludedIds, redactionMode],
  );

  const restoredPreview = useMemo(
    () => (restoreInput ? restoreRedactedText(restoreInput, mappings) : ''),
    [restoreInput, mappings],
  );

  const refreshCacheStatus = useCallback(async (targetMirror: MirrorMode) => {
    const cached = await isGlinerModelCached(targetMirror);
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
    let active = true;
    detectHardwareCapabilities().then((caps) => {
      if (active) setCapabilities(caps);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const client = clientRef.current;
    return () => {
      void client?.dispose();
    };
  }, []);

  const handleLoadModel = useCallback(async (): Promise<boolean> => {
    const client = clientRef.current;
    if (!client) return false;
    if (client.isLoaded(mirror)) {
      setLoadedMirror(mirror);
      setActiveDevice(client.getDevice());
      return true;
    }

    setRunError(null);
    try {
      const device = await client.load(mirror, (progress) => {
        setLoadProgress(progress);
      });
      setLoadedMirror(mirror);
      setActiveDevice(device);
      void refreshCacheStatus(mirror);
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setLoadProgress({ stage: 'idle', progress: 0, text: '已取消模型加载' });
        return false;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setLoadProgress({ stage: 'error', progress: 0, text: msg, error: msg });
      return false;
    }
  }, [mirror, refreshCacheStatus]);

  const handleCancelLoad = useCallback(() => {
    setLoadedMirror(null);
    setActiveDevice(null);
    setLoadProgress({ stage: 'idle', progress: 0, text: '已取消模型加载' });
    void clientRef.current?.cancelLoad();
  }, []);

  const handleClearCache = useCallback(async () => {
    if (isRunning) return;
    await clientRef.current?.dispose();
    setLoadedMirror(null);
    setActiveDevice(null);
    await clearGlinerCache();
    await refreshCacheStatus(mirror);
    setLoadProgress({ stage: 'idle', progress: 0, text: '已清理本地缓存' });
  }, [isRunning, mirror, refreshCacheStatus]);

  const handleToggleLabel = (id: string) => {
    setSelectedLabelIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleAddCustomLabel = () => {
    const raw = customLabelInput.trim();
    if (!raw) return;

    const existing = allLabels.find(
      (l) => l.display.toLowerCase() === raw.toLowerCase() || l.modelLabel.toLowerCase() === raw.toLowerCase(),
    );
    if (existing) {
      if (!selectedLabelIds.includes(existing.id)) {
        setSelectedLabelIds((prev) => [...prev, existing.id]);
      }
      setCustomLabelInput('');
      return;
    }

    const id = `custom_${Date.now()}`;
    const colorClass = CUSTOM_LABEL_COLORS[customLabels.length % CUSTOM_LABEL_COLORS.length];
    const newOption: EntityLabelOption = {
      id,
      display: raw,
      modelLabel: raw,
      tagPrefix: raw,
      colorClass,
      isCustom: true,
    };

    setCustomLabels((prev) => [...prev, newOption]);
    setSelectedLabelIds((prev) => [...prev, id]);
    setCustomLabelInput('');
  };

  const handleRemoveCustomLabel = (id: string) => {
    setCustomLabels((prev) => prev.filter((l) => l.id !== id));
    setSelectedLabelIds((prev) => prev.filter((x) => x !== id));
  };

  const handleRunDetect = useCallback(async () => {
    const client = clientRef.current;
    if (!client || isRunning) return;
    if (!sourceText.trim()) {
      setRunError('请输入要脱敏的文本。');
      return;
    }
    if (activeLabels.length === 0) {
      setRunError('请至少选择或添加一个要脱敏的实体类型标签。');
      return;
    }

    setRunError(null);
    if (!client.isLoaded(mirror)) {
      const ok = await handleLoadModel();
      if (!ok) return;
    }

    setIsRunning(true);
    try {
      const modelLabels = activeLabels.map((l) => l.modelLabel);
      const { candidates, metrics: detMetrics } = await client.detect(
        sourceText,
        modelLabels,
        0.15,
      );
      setDetectedTextSnapshot(sourceText);
      setRawCandidates(candidates);
      setExcludedIds(new Set());
      setMetrics(detMetrics);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRunError(`本地检测失败：${msg}`);
    } finally {
      setIsRunning(false);
    }
  }, [isRunning, sourceText, activeLabels, mirror, handleLoadModel]);

  const handleToggleSpan = useCallback((id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleCopy = useCallback(async () => {
    if (!redactedText) return;
    try {
      await navigator.clipboard.writeText(redactedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }, [redactedText]);

  const handleApplySample = (sampleId: string) => {
    const sample = SAMPLE_CASES.find((s) => s.id === sampleId);
    if (!sample) return;
    setSourceText(sample.text);
    setSelectedLabelIds(sample.defaultLabelIds);
    setRawCandidates([]);
    setDetectedTextSnapshot('');
    setExcludedIds(new Set());
    setMetrics(null);
    setRunError(null);
  };

  const activeHitCount = resolvedSpans.filter((s) => !excludedIds.has(s.id)).length;

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-emerald-950/25 via-slate-950 to-slate-950 text-slate-100">
      <div className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8">
        {/* Header */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                本地 AI 智能脱敏工作台 · GLiNER 单次前向版
              </h1>
              <p className="text-xs text-slate-400">
                不生成文本 · 零幻觉 · 零格式破坏 · 单次前向零样本打分 · 支持可逆还原
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium text-emerald-300 ring-1 ring-emerald-500/25">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              100% 浏览器本地推理
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-800/80 px-3 py-1 text-slate-300 ring-1 ring-slate-700/70">
              零样本实体打分 + 精确替换
            </span>
          </div>
        </header>

        {/* Model Bar */}
        <ModelControlBar
          mirror={mirror}
          onChangeMirror={setMirror}
          loadProgress={loadProgress}
          isModelReady={isModelReady}
          isCached={isCached}
          activeDevice={activeDevice}
          onLoadModel={() => void handleLoadModel()}
          onCancelLoad={handleCancelLoad}
          onClearCache={() => void handleClearCache()}
          capabilities={capabilities}
          disabled={isRunning}
        />

        {/* Main Workspace */}
        <main className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* LEFT: Zero-shot Labels + Source Text */}
          <div className="flex flex-col gap-4 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4 shadow-lg shadow-black/20 sm:p-5">
            {/* Entity Labels */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium text-slate-200">
                  <Tag className="h-4 w-4 text-emerald-400" />
                  要脱敏的实体类型（零样本标签，已选 {activeLabels.length} 项）
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setSelectedLabelIds(allLabels.map((l) => l.id))}
                    className="text-slate-400 hover:text-slate-200 disabled:opacity-40"
                  >
                    全选
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setSelectedLabelIds([])}
                    className="text-slate-400 hover:text-slate-200 disabled:opacity-40"
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {allLabels.map((label) => {
                  const selected = selectedLabelIds.includes(label.id);
                  return (
                    <span
                      key={label.id}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs transition ring-1 ${
                        selected
                          ? label.colorClass
                          : 'bg-slate-950/70 text-slate-400 ring-slate-800 hover:text-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => handleToggleLabel(label.id)}
                        className="inline-flex items-center gap-1"
                      >
                        <span>{label.display}</span>
                        {label.display !== label.modelLabel && (
                          <span className="font-mono text-[10px] opacity-65">
                            {label.modelLabel}
                          </span>
                        )}
                      </button>
                      {label.isCustom && (
                        <button
                          type="button"
                          onClick={() => handleRemoveCustomLabel(label.id)}
                          className="ml-0.5 opacity-70 hover:opacity-100"
                          title="移除自定义标签"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>

              {/* Add custom zero-shot label */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customLabelInput}
                  onChange={(e) => setCustomLabelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomLabel();
                    }
                  }}
                  disabled={isRunning}
                  placeholder="输入任意自定义零样本标签（英文标签准确度更高，如 project code / product / password）"
                  className="flex-1 rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                />
                <button
                  type="button"
                  onClick={handleAddCustomLabel}
                  disabled={isRunning || !customLabelInput.trim()}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/60 hover:text-white disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加标签
                </button>
              </div>
            </div>

            {/* Source Text */}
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
                      setRawCandidates([]);
                      setDetectedTextSnapshot('');
                      setMetrics(null);
                    }}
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
                placeholder="粘贴需要脱敏的文本（邮件、合同、病历、代码配置、日志等）..."
                className="min-h-[240px] w-full flex-1 resize-y rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 font-mono text-sm leading-relaxed text-slate-100 placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
              />

              <div className="text-xs text-slate-500">字数：{sourceText.length} 字符</div>
            </div>

            {/* Action CTA */}
            <button
              type="button"
              onClick={() => void handleRunDetect()}
              disabled={
                isRunning ||
                loadProgress.stage === 'loading' ||
                !sourceText.trim() ||
                activeLabels.length === 0
              }
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-950/50 transition hover:from-emerald-500 hover:to-teal-500 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isRunning || loadProgress.stage === 'loading' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {loadProgress.stage === 'loading' ? '正在载入模型...' : '正在本地识别实体...'}
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  {isModelReady
                    ? '开始本地检测并脱敏'
                    : isCached
                      ? '从本地缓存载入并检测脱敏'
                      : '下载模型 (234MB) 并检测脱敏'}
                </>
              )}
            </button>
          </div>

          {/* RIGHT: Threshold + Interactive Review + Redacted Output + Reversible Vault */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4 shadow-lg shadow-black/20 sm:p-5">
            {/* Threshold Slider & Redaction Mode */}
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800/80 bg-slate-950/70 p-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" />
                    置信度阈值（实时免重跑）
                  </span>
                  <span className="font-mono font-semibold text-emerald-300">
                    {Math.round(threshold * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={0.9}
                  step={0.05}
                  value={threshold}
                  onChange={(e) => setThreshold(parseFloat(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </div>

              <div className="flex flex-col justify-between gap-1 text-xs">
                <span className="text-slate-400">脱敏替换方式</span>
                <div className="inline-flex rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
                  <button
                    type="button"
                    onClick={() => setRedactionMode('placeholder')}
                    className={`flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      redactionMode === 'placeholder'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    编号 [公司_1]（可还原）
                  </button>
                  <button
                    type="button"
                    onClick={() => setRedactionMode('mask')}
                    className={`flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      redactionMode === 'mask'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    星号 ***
                  </button>
                </div>
              </div>
            </div>

            {/* Tabs + Copy */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div className="inline-flex rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800">
                <button
                  type="button"
                  onClick={() => setActiveTab('highlight')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'highlight'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Highlighter className="h-3.5 w-3.5" />
                  高亮复核 ({activeHitCount})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('result')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'result'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  脱敏结果
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('vault')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    activeTab === 'vault'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  映射与还原 ({mappings.length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleCopy()}
                disabled={!redactedText}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/60 hover:text-white disabled:opacity-40"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    已复制脱敏文本
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    复制脱敏结果
                  </>
                )}
              </button>
            </div>

            {runError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {runError}
              </div>
            )}

            {/* Tab Content */}
            <div className="flex-1">
              {activeTab === 'highlight' && (
                <HighlightedText
                  text={sourceText}
                  spans={resolvedSpans}
                  excludedIds={excludedIds}
                  onToggleSpan={handleToggleSpan}
                />
              )}

              {activeTab === 'result' && (
                <textarea
                  readOnly
                  value={redactedText}
                  className="h-full min-h-[340px] w-full resize-none rounded-xl border border-slate-800 bg-slate-950/90 p-4 font-mono text-sm leading-relaxed text-emerald-100 outline-none"
                />
              )}

              {activeTab === 'vault' && (
                <div className="flex h-full flex-col gap-3">
                  {mappings.length === 0 ? (
                    <div className="flex min-h-[160px] items-center justify-center rounded-xl border border-slate-800 bg-slate-950/60 text-xs text-slate-500">
                      执行检测后，这里会生成本地可逆映射表（仅存于内存）。
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-auto rounded-xl border border-slate-800 bg-slate-950/70">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-800 bg-slate-900/70 text-slate-400">
                          <tr>
                            <th className="px-3 py-2">占位符</th>
                            <th className="px-3 py-2">原始敏感内容</th>
                            <th className="px-3 py-2">类型</th>
                            <th className="px-3 py-2 text-right">次数</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70 font-mono">
                          {mappings.map((m) => (
                            <tr key={m.placeholder}>
                              <td className="px-3 py-1.5 text-emerald-300">{m.placeholder}</td>
                              <td className="px-3 py-1.5 text-slate-200">{m.original}</td>
                              <td className="px-3 py-1.5 font-sans text-slate-400">{m.displayLabel}</td>
                              <td className="px-3 py-1.5 text-right text-slate-400">{m.count}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="flex flex-1 flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <RotateCcw className="h-3.5 w-3.5 text-sky-400" />
                        模拟 AI 回复一键还原测试
                      </span>
                      <button
                        type="button"
                        disabled={!redactedText}
                        onClick={() => setRestoreInput(redactedText)}
                        className="text-[11px] text-sky-400 hover:underline disabled:opacity-40"
                      >
                        填入当前脱敏文本测试
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={restoreInput}
                      onChange={(e) => setRestoreInput(e.target.value)}
                      placeholder="把包含 [公司_1] / [人名_1] 的文本粘贴到这里，立即在本地还原..."
                      className="w-full resize-none rounded-lg border border-slate-800 bg-slate-900/80 p-2 font-mono text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-sky-500"
                    />
                    {restoredPreview && (
                      <div className="max-h-32 overflow-auto rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2 font-mono text-xs whitespace-pre-wrap text-emerald-100">
                        {restoredPreview}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer telemetry */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Gauge className="h-3.5 w-3.5 text-emerald-400" />
                {metrics ? (
                  <>
                    检测耗时{' '}
                    <strong className="font-mono text-slate-200">{metrics.totalMs} ms</strong>
                    {' · '}
                    后端{' '}
                    <strong className="font-mono uppercase text-slate-200">
                      {metrics.device}
                    </strong>
                    {' · '}
                    当前生效命中{' '}
                    <strong className="font-mono text-emerald-300">{activeHitCount} 处</strong>
                    {' · '}
                    最高分{' '}
                    <strong className="font-mono text-slate-200">
                      {Math.round(metrics.maxProb * 100)}%
                    </strong>
                  </>
                ) : (
                  '等待执行本地实体检测'
                )}
              </span>

              <span className="font-mono text-[11px] text-slate-500">
                100% 保留原文排版与缩进
              </span>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
