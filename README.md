# 本地 AI 智能脱敏工作台 (Local AI Redactor)

> **在线体验（GitHub Pages）**：https://xstrace.github.io/local-ai-redactor/

纯浏览器端运行、**零正则规则**、由本地轻量开源小模型直接进行**全文改写脱敏**的前端工作台。所有待脱敏文本均在本地 Web Worker / GPU 中处理，全程不向任何业务服务器发送数据。

## 核心特性

- **纯模型全文改写**：直接理解自然语言【脱敏提示词】（例如“隐藏客户公司、报价和人名，保留技术方案与交付周期”，或“将病历中的个人与医院信息语义泛化”），不依赖任何硬编码正则。
- **多引擎本地推理（Web Worker 隔离，不卡界面）**：
  - **WebLLM (WebGPU)**：默认支持 `Qwen2.5-1.5B-Instruct`、`Qwen3.5-0.8B`、`Qwen3-1.7B`、`Qwen2.5-0.5B`、`Qwen2.5-3B`，自动检测 `shader-f16` 并在不支持时回退 `q4f32_1`。
  - **Transformers.js (ONNX WebGPU / WASM)**：无 WebGPU 设备的自动 CPU 兜底。
  - **Chrome 内置 Gemini Nano (`LanguageModel` API)**：Chrome 138+ 支持时可 0 MB 额外下载直接运行。
- **面向中文与国内网络优化**：内置 HuggingFace / HF-Mirror 国内加速源切换；针对 Qwen3 系列自动关闭思考模式并配备流式 `<think>` 标签过滤器。
- **实时流式输出 + 可视化 Diff 对比**：支持长文本按段落自动分段改写、随时停止生成、以及原文与改写结果的字符级高亮对比。
- **为 Chrome MV3 插件预留架构**：推理层 (`src/core` 与 `src/worker`) 与界面层完全解耦，后续可直接平移至 Chrome Manifest V3 的 `Offscreen Document + Content Script`。

## 快速启动

```bash
npm install
npm run dev
```

浏览器打开 `http://localhost:5173` 即可使用（推荐使用最新版 Chrome / Edge 以获得最佳 WebGPU 速度；模型首次加载后会自动缓存至浏览器本地，后续打开秒级就绪）。

## 构建生产版本

```bash
npm run build
npm run preview
```
