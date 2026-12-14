import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Globe,
  HardDrive,
  Loader2,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { MODEL_PRESETS } from '../core/models';
import type {
  HardwareCapabilities,
  LoadProgress,
  MirrorMode,
  ModelPreset,
} from '../core/types';

interface ModelControlBarProps {
  selectedPreset: ModelPreset;
  onSelectModel: (id: string) => void;
  mirror: MirrorMode;
  onChangeMirror: (mirror: MirrorMode) => void;
  loadProgress: LoadProgress;
  isCurrentModelReady: boolean;
  cachedModelIds: Set<string>;
  onLoadModel: () => void;
  onCancelLoad: () => void;
  onClearCache: () => void;
  capabilities: HardwareCapabilities | null;
  disabled?: boolean;
}

export function ModelControlBar({
  selectedPreset,
  onSelectModel,
  mirror,
  onChangeMirror,
  loadProgress,
  isCurrentModelReady,
  cachedModelIds,
  onLoadModel,
  onCancelLoad,
  onClearCache,
  capabilities,
  disabled,
}: ModelControlBarProps) {
  const isLoading = loadProgress.stage === 'loading';
  const isSelectedCached = cachedModelIds.has(selectedPreset.id);
  const isReadingFromCache =
    isLoading &&
    (loadProgress.text.toLowerCase().includes('from cache') || isSelectedCached);
  const needsWebGPUWarning =
    selectedPreset.engine === 'webllm' && capabilities && !capabilities.hasWebGPU;

  const [elapsedSec, setElapsedSec] = useState(0);
  const [stalledSec, setStalledSec] = useState(0);

  useEffect(() => {
    if (!isLoading) {
      setElapsedSec(0);
      setStalledSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
      setStalledSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLoading]);

  useEffect(() => {
    if (isLoading) {
      setStalledSec(0);
    }
  }, [isLoading, loadProgress.progress, loadProgress.text]);

  return (
    <section className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-4 shadow-lg shadow-black/20 backdrop-blur">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Model Selector & Mirror */}
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="min-w-[260px] flex-1">
            <label
              htmlFor="model-select"
              className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-400"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              本地推理模型（自动记忆上次选择，下载后缓存于浏览器本地）
            </label>
            <select
              id="model-select"
              value={selectedPreset.id}
              onChange={(e) => onSelectModel(e.target.value)}
              disabled={disabled || isLoading}
              className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
            >
              {MODEL_PRESETS.map((preset) => {
                const cachedTag = cachedModelIds.has(preset.id) ? '✓ 已缓存 · ' : '';
                return (
                  <option key={preset.id} value={preset.id}>
                    {cachedTag}
                    {preset.name} ({preset.sizeLabel} · {preset.badge})
                  </option>
                );
              })}
            </select>
          </div>

          {selectedPreset.engine !== 'chrome-ai' && (
            <div className="sm:w-52">
              <label
                htmlFor="mirror-select"
                className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-400"
              >
                <Globe className="h-3.5 w-3.5 text-sky-400" />
                权重下载源
              </label>
              <select
                id="mirror-select"
                value={mirror}
                onChange={(e) => onChangeMirror(e.target.value as MirrorMode)}
                disabled={disabled || isLoading}
                className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
              >
                <option value="huggingface">HuggingFace 官方</option>
                <option value="hf-mirror">HF-Mirror + jsDelivr 加速</option>
              </select>
            </div>
          )}
        </div>

        {/* Right: Hardware badge + Load / Cancel / Clear buttons */}
        <div className="flex flex-wrap items-center gap-2 lg:self-end">
          {capabilities && (
            <div
              title={capabilities.gpuDescription ?? '未检测到 WebGPU'}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium ring-1 ${
                capabilities.hasWebGPU
                  ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/25'
                  : 'bg-amber-500/10 text-amber-300 ring-amber-500/25'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              {capabilities.hasWebGPU ? 'WebGPU 可用' : '无 WebGPU'}
            </div>
          )}

          {isLoading ? (
            <div className="inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-xl bg-indigo-500/15 px-3.5 py-2 text-sm font-medium text-indigo-200 ring-1 ring-indigo-500/30">
                <Loader2 className="h-4 w-4 animate-spin" />
                {isReadingFromCache ? '从缓存载入显存' : '下载中'}{' '}
                {Math.round(loadProgress.progress * 100)}%
                <span className="font-mono text-xs text-indigo-300/80">
                  ({elapsedSec}s)
                </span>
              </span>
              <button
                type="button"
                onClick={onCancelLoad}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600/90 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-rose-500 active:scale-[0.99]"
              >
                <XCircle className="h-4 w-4" />
                取消
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={onLoadModel}
                disabled={disabled || isCurrentModelReady}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${
                  isCurrentModelReady
                    ? 'cursor-default bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : isSelectedCached
                      ? 'bg-emerald-600 text-white hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-50'
                      : 'bg-indigo-600 text-white hover:bg-indigo-500 active:scale-[0.99] disabled:opacity-50'
                }`}
              >
                {isCurrentModelReady ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    显存已就绪
                  </>
                ) : isSelectedCached ? (
                  <>
                    <HardDrive className="h-4 w-4" />
                    从本地缓存载入
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    下载并加载模型
                  </>
                )}
              </button>

              {isSelectedCached && selectedPreset.engine !== 'chrome-ai' && (
                <button
                  type="button"
                  onClick={onClearCache}
                  disabled={disabled}
                  title="清理当前模型的本地浏览器缓存"
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950 px-2.5 py-2 text-xs text-slate-400 transition hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Model description + cache status row */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <p>
          <span className="font-medium text-slate-300">{selectedPreset.vramLabel}</span>
          {' · '}
          {selectedPreset.description}
        </p>
        {isSelectedCached && !isCurrentModelReady && !isLoading && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-300 ring-1 ring-emerald-500/20">
            <HardDrive className="h-3 w-3" />
            本地已有缓存（免重新下载，刷新后仅需数秒读入显存）
          </span>
        )}
      </div>

      {/* WebGPU compatibility warning */}
      {needsWebGPUWarning && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>
            当前浏览器未检测到 WebGPU 支持。建议切换到{' '}
            <button
              type="button"
              onClick={() => onSelectModel('qwen2.5-0.5b-onnx')}
              className="font-semibold underline hover:text-white"
            >
              Qwen2.5-0.5B (ONNX 兼容)
            </button>{' '}
            以在 CPU WASM 下本地运行，或使用最新版 Chrome / Edge 开启硬件加速。
          </span>
        </div>
      )}

      {/* Progress / Stall Hint / Error bar */}
      {(isLoading || loadProgress.stage === 'error') && (
        <div className="mt-3 space-y-2">
          {isLoading && (
            <>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-sky-400 to-emerald-400 transition-all duration-300"
                  style={{ width: `${Math.max(3, Math.round(loadProgress.progress * 100))}%` }}
                />
              </div>
              <p className="truncate font-mono text-[11px] text-slate-400">
                {loadProgress.text}
              </p>

              {stalledSec >= 15 && !isReadingFromCache && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                    已 {stalledSec} 秒无进度更新，可能是当前网络访问模型源受阻（或正在下载较大分片）。可随时点击右侧“取消”后切换下载源或更小模型（如 276MB 的 Qwen2.5-0.5B）。
                  </span>
                  {mirror === 'huggingface' && selectedPreset.engine !== 'chrome-ai' && (
                    <button
                      type="button"
                      onClick={() => {
                        onCancelLoad();
                        onChangeMirror('hf-mirror');
                      }}
                      className="shrink-0 rounded-lg bg-amber-500/20 px-2.5 py-1 font-medium text-amber-100 ring-1 ring-amber-400/40 transition hover:bg-amber-500/30"
                    >
                      取消并切 HF-Mirror 加速
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {loadProgress.stage === 'error' && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              加载失败：{loadProgress.error || loadProgress.text}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
