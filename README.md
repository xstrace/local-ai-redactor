# 本地 AI 智能脱敏工作台 (Local AI Redactor)

> **在线体验（GitHub Pages）**：https://xstrace.github.io/local-ai-redactor/

纯浏览器端运行、**零正则规则**、基于 **`Qwen3.5-0.8B` (WebGPU / WebLLM)** 进行本地全文改写脱敏的前端工作台。所有待脱敏文本均在本地 Web Worker 与 GPU 中处理，全程不向任何服务器发送数据。

## 核心特性

- **极简单模型方案**：内置 `Qwen3.5-0.8B`（~426 MB，4-bit 量化，支持自动回退 `q4f32_1`），首次下载后自动缓存至浏览器本地，刷新后几秒即可载入显存。
- **纯模型全文改写**：直接理解自然语言【脱敏提示词】，内置 Few-Shot 示范与可选「深度思考模式」，支持流式输出与字符级 Diff 对比。
- **国内网络友好**：支持 HuggingFace 官方 / HF-Mirror + jsDelivr 加速切换，支持随时取消下载与一键清理本地缓存。

## 本地开发与部署

```bash
npm install
npm run dev          # 本地开发
npm run deploy:pages # 构建并一键发布到 GitHub Pages
```
