import type { PromptPreset, SampleCase } from './types';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export const SYSTEM_PROMPT = `你是专业的文本脱敏改写引擎。
你的核心职责是：严格遵循用户的【脱敏要求】，找出【原始文本】中所有命中要求的敏感信息，并全部替换为脱敏占位符（如 [人名_1]、[公司_1]、[手机号_1]、[邮箱_1]、[项目代号_1]、[金额_1]、[电话_1]）或按要求进行泛化改写。

必须严格遵守：
1. 必须彻底执行脱敏！绝不能把符合【脱敏要求】的任何敏感词原封不动地照抄出来。
2. 同一实体在全文多次出现时，统一使用相同的编号占位符（如同一个名字均替换为 [人名_1]）。
3. 未要求脱敏的内容、技术名词、换行段落和代码缩进保持不变。
4. 只输出脱敏后的完整正文，不要输出任何开场白、解释说明或多余的 Markdown 代码块。`;

const FEW_SHOT_EXAMPLES: ChatMessage[] = [
  {
    role: 'user',
    content: `【脱敏要求】
隐藏公司名、人名、手机号、邮箱、项目代号和金额，用 [类型_编号] 替换；保留技术需求和交付周期。

【原始文本】
张经理：星海数据有限公司（项目：Aurora-9）的联系人刘芳（13600001111，liufang@xinghai.com）已确认报价 65 万元，首付 20 万元。系统需支持 Docker 部署，30 天交付，咨询请拨 010-82001234。

请直接输出脱敏后的完整文本：`,
  },
  {
    role: 'assistant',
    content: `[人名_1]：[公司_1]（项目：[项目代号_1]）的联系人[人名_2]（[手机号_1]，[邮箱_1]）已确认报价 [金额_1]，首付 [金额_2]。系统需支持 Docker 部署，30 天交付，咨询请拨 [电话_1]。`,
  },
  {
    role: 'user',
    content: `【脱敏要求】
只隐藏密码和内网 IP，替换为 [已隐藏]，必须保留用户名、端口号和代码格式。

【原始文本】
host: 192.168.1.50
port: 3306
user: app_read
pass: "Abc@9876"

请直接输出脱敏后的完整文本：`,
  },
  {
    role: 'assistant',
    content: `host: [已隐藏]
port: 3306
user: app_read
pass: "[已隐藏]"`,
  },
];

export function buildUserMessage(text: string, instruction: string): string {
  const cleanInstruction =
    instruction.trim() ||
    '脱敏所有个人身份隐私信息（姓名、手机号、身份证号、邮箱、住址、公司名、银行卡号等）';

  return `【脱敏要求】
${cleanInstruction}

【原始文本】
${text}

请直接输出脱敏后的完整文本：`;
}

export function buildRewriteMessages(text: string, instruction: string): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    ...FEW_SHOT_EXAMPLES,
    { role: 'user', content: buildUserMessage(text, instruction) },
  ];
}

/**
 * Stateful streaming filter that strips accidental <think>...</think> reasoning blocks
 * emitted by hybrid-reasoning models (like Qwen3) while streaming tokens.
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
          // Keep tail in case </think> spans chunks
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

      // Hold a small suffix if it could be the beginning of "<think>"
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

/**
 * Splits long text along natural paragraph boundaries while preserving exact separators.
 */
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
          // Tentatively include separator if next segment fits, otherwise flush
          const nextSeg = rawParts[i + 2] ?? '';
          if (current.length + sep.length + nextSeg.length <= maxChunkChars) {
            current += sep;
          } else {
            chunks.push({ content: current, separatorAfter: sep });
            current = '';
          }
        }
      } else {
        // Very long single paragraph: split by sentence punctuation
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
        i -= 2; // retry current segment in a fresh chunk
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
    // Prefer splitting after Chinese/English sentence-ending punctuation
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

export const PROMPT_PRESETS: PromptPreset[] = [
  {
    id: 'general-pii',
    label: '通用个人隐私',
    prompt: '脱敏所有人名、手机号、身份证号、邮箱、家庭住址、银行卡号和公司名称，用 [类型_编号] 格式替换。',
  },
  {
    id: 'business-contract',
    label: '商业合同/报价',
    prompt: '隐藏所有客户公司名、项目代号、合同金额、单价折扣和具体联系人姓名及电话，保留技术规格、交付周期和产品功能描述。',
  },
  {
    id: 'code-secrets',
    label: '代码与日志密钥',
    prompt: '隐藏所有 API Key、Access Token、数据库密码、内网 IP、生产域名和用户邮箱，保留完整代码结构、变量名和报错堆栈信息。',
  },
  {
    id: 'semantic-generalize',
    label: '语义泛化改写',
    prompt: '把文本中具体的人名、医院科室、精确日期和具体住址改写为模糊泛化表述（例如“某患者”“某三甲医院”“近期”“华东某市”），保持阅读自然流畅。',
  },
  {
    id: 'selective-keep',
    label: '精准保留+排除',
    prompt: '脱敏所有外部客户信息、联系方式和薪资数字，但必须完整保留“星辰科技”作为我方名称，以及所有技术栈名称。',
  },
];

export const SAMPLE_CASES: SampleCase[] = [
  {
    id: 'contract',
    title: '商务邮件与报价',
    instruction:
      '隐藏所有客户公司名、人名、手机号、邮箱、项目代号和具体报价金额，用 [类型_编号] 替换；保留产品架构需求和交付时间要求。',
    text: `王总您好：

关于华润智联科技有限公司（项目代号：Phoenix-2026）的私有化部署方案，我方销售经理李明（手机：13812349876，邮箱：liming@xingchen.cn）已于昨日与贵司采购总监陈雪确认细节。

本期合同总报价为人民币 128.5 万元（含税），首付款 40% 即 51.4 万元，验收后支付尾款。系统需要支持 Kubernetes 集群部署、双机热备，并在 45 个工作日内完成上线交付。

如需调整模块清单，请随时联系李明或致电 021-68889900。`,
  },
  {
    id: 'medical',
    title: '医疗问诊记录（语义泛化）',
    instruction:
      '将患者姓名、身份证号、家庭住址、联系电话、就诊医院名和主治医生姓名脱敏或泛化，但完整保留症状描述、检查指标和用药建议。',
    text: `患者赵敏（女，34岁，身份证号 31010419920518224X，住址：上海市徐汇区漕溪北路 88 号 1203 室，电话 13900112233）于 2026年11月12日 在复旦大学附属中山医院呼吸内科就诊，接诊医生为张建国主任。

主诉：持续干咳两周伴夜间轻微喘息，无发热。肺功能检查提示 FEV1/FVC 为 68%，呼出气一氧化氮 FeNO 52 ppb。建议规律使用布地奈德福莫特罗吸入粉雾剂每日两次，两周后复查。`,
  },
  {
    id: 'devops',
    title: '研发配置与报错日志',
    instruction:
      '脱敏所有 API Key、数据库密码、内网 IP、生产域名和研发人员姓名邮箱，必须完整保留代码格式、YAML 缩进和报错堆栈。',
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
