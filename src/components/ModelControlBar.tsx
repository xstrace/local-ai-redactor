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
import { QWEN_MODEL } from '../core/models';
import type {
  HardwareCapabilities,
  LoadProgress,
  MirrorMode,
} from '../core/types';

interface ModelControlBarProps {
  mirror: MirrorMode;
  onChangeMirror: (mirror: MirrorMode) => void;
  loadProgress: LoadProgress;
  isModelReady: boolean;
  isCached: boolean;
  onLoadModel: () => void;
  onCancelLoad: () => void;
  onClearCache: () => void;
  capabilities: HardwareCapabilities | null;
  disabled?: boolean;
}

export function ModelControlBar({
  mirror,
  onChangeMirror,
  loadProgress,
  isModelReady,
  isCached,
  onLoadModel,
  onCancelLoad,
  onClearCache,
  capabilities,
  disabled,
}: ModelControlBarProps) {
  const isLoading = loadProgress.stage === 'loading';
  const isReadingFromCache =
    isLoading && (loadProgress.text.toLowerCase().includes('from cache') || isCached);
  const noWebGPU = capabilities !== null && !capabilities.hasWebGPU;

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
        {/* Left: Fixed Qwen3.5-0.8B info + Mirror */}
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
            <Sparkles className="h-4 w-4 shrink-0 text-indigo-400" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-white">
                  {QWEN_MODEL.name}
                </span>
                <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                  {QWEN_MODEL.sizeLabel} · {QWEN_MODEL.vramLabel}
                </span>
                {isCached && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/25">
                    <HardDrive className="h-3 w-3" />
                    本地已缓存
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-slate-400">
                {QWEN_MODEL.description}
              </p>
            </div>
          </div>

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
        </div>

        {/* Right: WebGPU badge + Load / Cancel / Clear */}
        <div className="flex flex-wrap items-center gap-2 lg:self-end">
          {capabilities && (
            <div
              title={capabilities.gpuDescription ?? '未检测到 WebGPU'}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium ring-1 ${
                capabilities.hasWebGPU
                  ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/25'
                  : 'bg-rose-500/10 text-rose-300 ring-rose-500/25'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              {capabilities.hasWebGPU ? 'WebGPU 可用' : '不支持 WebGPU'}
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
                disabled={disabled || isModelReady || noWebGPU}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${
                  isModelReady
                    ? 'cursor-default bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : isCached
                      ? 'bg-emerald-600 text-white hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-50'
                      : 'bg-indigo-600 text-white hover:bg-indigo-500 active:scale-[0.99] disabled:opacity-50'
                }`}
              >
                {isModelReady ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    显存已就绪
                  </>
                ) : isCached ? (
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

              {isCached && (
                <button
                  type="button"
                  onClick={onClearCache}
                  disabled={disabled}
                  title="清理本地浏览器缓存"
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950 px-2.5 py-2 text-xs text-slate-400 transition hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {noWebGPU && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>
            当前浏览器未检测到 WebGPU 支持。请使用最新版 Chrome / Edge（并开启硬件加速）运行本地 Qwen3.5-0.8B。
          </span>
        </div>
      )}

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
                    已 {stalledSec} 秒无进度更新，可能是当前网络访问模型源受阻，可点击“取消”并切换下载源。
                  </span>
                  {mirror === 'huggingface' && (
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
