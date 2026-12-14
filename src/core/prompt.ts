import type { SampleCase } from './types';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

/**
 * Visible default system prompt pre-filled in the UI (100% editable by the user).
 */
export const DEFAULT_SYSTEM_PROMPT = `你是一个精准的文本脱敏改写工具。
请严格按照用户的脱敏要求改写原文：
1. 只替换脱敏要求明确指出的敏感内容；未要求脱敏的内容（包括其他信息、字段前缀词如“手机：”“邮箱：”）必须原样保留，严禁多改或漏改。
2. 替换方式优先遵循用户要求；若未指定格式，统一替换为 [已脱敏]。
3. 完整保留原文的段落、换行、标点和代码缩进。
4. 只输出脱敏后的最终文本，不要输出任何开场白、说明或多余解释。

示范1：
要求：只隐藏手机号
原文：联系人周明（手机：13600001111，邮箱：zhou@test.cn），报价 50 万元。
输出：联系人周明（手机：[已脱敏]，邮箱：zhou@test.cn），报价 50 万元。

示范2：
要求：隐藏公司名、人名和金额，用 [类型] 替换
原文：赵总您好，蓝海科技报价 85 万元，支持 Docker 部署，电话 13511112222。
输出：[人名]您好，[公司]报价 [金额]，支持 Docker 部署，电话 13511112222。`;

export const DEFAULT_INSTRUCTION =
  '隐藏所有公司名、人名、手机号、邮箱、项目代号和金额，用 [类型] 替换；保留产品架构需求和交付时间要求。';

/**
 * Builds the exact messages sent to the model strictly from user-visible inputs.
 * Zero hidden rules, zero hidden few-shot turns, zero hidden wrappers.
 */
export function buildMessages(
  systemPrompt: string,
  instruction: string,
  text: string,
): ChatMessage[] {
  const messages: ChatMessage[] = [];

  const trimmedSystem = systemPrompt.trim();
  if (trimmedSystem) {
    messages.push({ role: 'system', content: trimmedSystem });
  }

  const trimmedInstruction = instruction.trim();
  const userContent = trimmedInstruction
    ? `要求：${trimmedInstruction}\n原文：${text}\n输出：`
    : text;

  messages.push({ role: 'user', content: userContent });
  return messages;
}

/**
 * Stateful streaming filter that strips <think>...</think> reasoning blocks
 * emitted when thinking mode is enabled.
 */
export class ThinkTagStreamFilter {
  private buffer = '';
  private insideThink = false;
  private emittedStarted = false;

  get isThinking(): boolean {
    return this.insideThink;
  }

  push(chunk: string): string {
    this.buffer += chunk;
    let output = '';

    while (this.buffer.length > 0) {
      if (this.insideThink) {
        const closeIdx = this.buffer.indexOf('</think>');
        if (closeIdx === -1) {
          if (this.buffer.length > 16) {
            this.buffer = this.buffer.slice(-16);
          }
          break;
        }
        this.buffer = this.buffer.slice(closeIdx + '</think>'.length);
        this.insideThink = false;
        continue;
      }

      const openIdx = this.buffer.indexOf('<think>');
      if (openIdx !== -1) {
        output += this.buffer.slice(0, openIdx);
        this.buffer = this.buffer.slice(openIdx + '<think>'.length);
        this.insideThink = true;
        continue;
      }

      const safeLen = this.findSafeFlushLength(this.buffer, '<think>');
      if (safeLen === 0) break;

      output += this.buffer.slice(0, safeLen);
      this.buffer = this.buffer.slice(safeLen);
      break;
    }

    if (!this.emittedStarted && output.length > 0) {
      output = output.replace(/^\s+/, '');
      if (output.length > 0) {
        this.emittedStarted = true;
      }
    }

    return output;
  }

  flush(): string {
    if (this.insideThink) {
      this.buffer = '';
      return '';
    }
    let out = this.buffer;
    this.buffer = '';
    if (!this.emittedStarted) {
      out = out.replace(/^\s+/, '');
    }
    return out;
  }

  private findSafeFlushLength(text: string, tag: string): number {
    for (let len = Math.min(tag.length - 1, text.length); len > 0; len--) {
      if (tag.startsWith(text.slice(text.length - len))) {
        return text.length - len;
      }
    }
    return text.length;
  }
}

export interface TextChunk {
  content: string;
  separatorAfter: string;
}

export function splitTextIntoChunks(text: string, maxChunkChars: number): TextChunk[] {
  if (text.length <= maxChunkChars) {
    return [{ content: text, separatorAfter: '' }];
  }

  const rawParts = text.split(/(\n\n+|\n)/);
  const chunks: TextChunk[] = [];
  let current = '';

  for (let i = 0; i < rawParts.length; i += 2) {
    const segment = rawParts[i] ?? '';
    const sep = rawParts[i + 1] ?? '';

    if (current.length === 0) {
      if (segment.length <= maxChunkChars) {
        current = segment;
        if (i + 2 >= rawParts.length) {
          chunks.push({ content: current, separatorAfter: sep });
          current = '';
        } else {
          const nextSeg = rawParts[i + 2] ?? '';
          if (current.length + sep.length + nextSeg.length <= maxChunkChars) {
            current += sep;
          } else {
            chunks.push({ content: current, separatorAfter: sep });
            current = '';
          }
        }
      } else {
        const sentenceChunks = splitLongParagraph(segment, maxChunkChars);
        for (let j = 0; j < sentenceChunks.length; j++) {
          const isLast = j === sentenceChunks.length - 1;
          chunks.push({
            content: sentenceChunks[j],
            separatorAfter: isLast ? sep : '',
          });
        }
      }
    } else {
      if (current.length + segment.length <= maxChunkChars) {
        current += segment;
        const nextSeg = rawParts[i + 2] ?? '';
        if (i + 2 >= rawParts.length) {
          chunks.push({ content: current, separatorAfter: sep });
          current = '';
        } else if (current.length + sep.length + nextSeg.length <= maxChunkChars) {
          current += sep;
        } else {
          chunks.push({ content: current, separatorAfter: sep });
          current = '';
        }
      } else {
        chunks.push({ content: current, separatorAfter: '' });
        current = '';
        i -= 2;
      }
    }
  }

  if (current.length > 0) {
    chunks.push({ content: current, separatorAfter: '' });
  }

  return chunks;
}

function splitLongParagraph(paragraph: string, maxLen: number): string[] {
  const result: string[] = [];
  let start = 0;

  while (start < paragraph.length) {
    if (paragraph.length - start <= maxLen) {
      result.push(paragraph.slice(start));
      break;
    }

    const slice = paragraph.slice(start, start + maxLen);
    let cut = -1;
    for (const mark of ['。', '！', '？', '；', '. ', '! ', '? ', '; ']) {
      const idx = slice.lastIndexOf(mark);
      if (idx > maxLen * 0.45) {
        cut = Math.max(cut, idx + mark.length);
      }
    }

    if (cut === -1) {
      cut = maxLen;
    }

    result.push(paragraph.slice(start, start + cut));
    start += cut;
  }

  return result;
}

export const SAMPLE_CASES: SampleCase[] = [
  {
    id: 'contract',
    title: '商务邮件样例',
    text: `王总您好：

关于华润智联科技有限公司（项目代号：Phoenix-2026）的私有化部署方案，我方销售经理李明（手机：13812349876，邮箱：liming@xingchen.cn）已于昨日与贵司采购总监陈雪确认细节。

本期合同总报价为人民币 128.5 万元（含税），首付款 40% 即 51.4 万元，验收后支付尾款。系统需要支持 Kubernetes 集群部署、双机热备，并在 45 个工作日内完成上线交付。

如需调整模块清单，请随时联系李明或致电 021-68889900。`,
  },
  {
    id: 'medical',
    title: '医疗记录样例',
    text: `患者赵敏（女，34岁，身份证号 31010419920518224X，住址：上海市徐汇区漕溪北路 88 号 1203 室，电话 13900112233）于 2026年11月12日 在复旦大学附属中山医院呼吸内科就诊，接诊医生为张建国主任。

主诉：持续干咳两周伴夜间轻微喘息，无发热。肺功能检查提示 FEV1/FVC 为 68%，呼出气一氧化氮 FeNO 52 ppb。建议规律使用布地奈德福莫特罗吸入粉雾剂每日两次，两周后复查。`,
  },
  {
    id: 'devops',
    title: '配置日志样例',
    text: `# 负责人: 刘洋 <liuyang@acmecorp.com>
database:
  host: 10.24.18.92
  port: 5432
  user: prod_admin
  password: "Xk9#mP2$vL8qR4!z"

openai:
  endpoint: https://gateway.internal.acmecorp.com/v1
  api_key: "sk-proj-9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d"

[ERROR] 2026-12-10 14:22:08 ConnectionTimeoutError: failed to connect 10.24.18.92:5432 after 3000ms
    at Pool.connect (/app/src/db/pool.ts:142:19)`,
  },
];
