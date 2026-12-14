import {
  CheckCircle2,
  Cpu,
  Download,
  Globe,
  Loader2,
  Sparkles,
  AlertTriangle,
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
  onLoadModel: () => void;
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
  onLoadModel,
  capabilities,
  disabled,
}: ModelControlBarProps) {
  const isLoading = loadProgress.stage === 'loading';
  const needsWebGPUWarning =
    selectedPreset.engine === 'webllm' && capabilities && !capabilities.hasWebGPU;

  return (
    <section className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-4 shadow-lg shadow-black/20 backdrop-blur">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Model Selector & Mirror */}
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="flex-1 min-w-[260px]">
            <label
              htmlFor="model-select"
              className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-400"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              本地推理模型（首次下载自动缓存至浏览器）
            </label>
            <select
              id="model-select"
              value={selectedPreset.id}
              onChange={(e) => onSelectModel(e.target.value)}
              disabled={disabled || isLoading}
              className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
            >
              {MODEL_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name} ({preset.sizeLabel} · {preset.badge})
                </option>
              ))}
            </select>
          </div>

          {selectedPreset.engine !== 'chrome-ai' && (
            <div className="sm:w-48">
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
                <option value="hf-mirror">HF-Mirror 国内加速</option>
              </select>
            </div>
          )}
        </div>

        {/* Right: Hardware badge + Load button */}
        <div className="flex flex-wrap items-center gap-2.5 lg:self-end">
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
              {capabilities.hasWebGPU ? 'WebGPU 可用' : '无 WebGPU (建议 ONNX 兜底)'}
            </div>
          )}

          <button
            type="button"
            onClick={onLoadModel}
            disabled={disabled || isLoading || isCurrentModelReady}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${
              isCurrentModelReady
                ? 'cursor-default bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                : 'bg-indigo-600 text-white hover:bg-indigo-500 active:scale-[0.99] disabled:opacity-50'
            }`}
          >
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中 {Math.round(loadProgress.progress * 100)}%
              </>
            ) : isCurrentModelReady ? (
              <>
                <CheckCircle2 className="h-4 w-4" />
                模型已就绪
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                预加载模型
              </>
            )}
          </button>
        </div>
      </div>

      {/* Model description row */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <p>
          <span className="font-medium text-slate-300">{selectedPreset.vramLabel}</span>
          {' · '}
          {selectedPreset.description}
        </p>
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

      {/* Progress / Error bar */}
      {(isLoading || loadProgress.stage === 'error') && (
        <div className="mt-3 space-y-1.5">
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
