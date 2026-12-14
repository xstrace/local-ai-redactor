import type { EntityLabelOption, SampleCase } from './types';

export const GLINER_MODEL_INFO = {
  name: 'GLiNER Multi-PII (W4 ONNX)',
  modelRepo: 'hansa-institute/gliner_multi_pii-v1-onnx-w4',
  modelFile: 'model_w4_e4.onnx',
  tokenizerRepo: 'onnx-community/gliner_multi_pii-v1',
  sizeLabel: '~234 MB',
  description: '单次前向零样本实体打分模型 · 不生成文本、绝不破坏原文格式、支持 WebGPU/WASM 离线运行',
};

export const BUILTIN_LABELS: EntityLabelOption[] = [
  {
    id: 'person',
    display: '人名',
    modelLabel: 'person',
    tagPrefix: '人名',
    colorClass: 'bg-sky-500/20 text-sky-200 ring-sky-400/40',
  },
  {
    id: 'organization',
    display: '公司/机构',
    modelLabel: 'organization',
    tagPrefix: '公司',
    colorClass: 'bg-violet-500/20 text-violet-200 ring-violet-400/40',
  },
  {
    id: 'phone',
    display: '电话/手机',
    modelLabel: 'phone number',
    tagPrefix: '电话',
    colorClass: 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40',
  },
  {
    id: 'email',
    display: '邮箱',
    modelLabel: 'email',
    tagPrefix: '邮箱',
    colorClass: 'bg-amber-500/20 text-amber-200 ring-amber-400/40',
  },
  {
    id: 'money',
    display: '金额',
    modelLabel: 'money amount',
    tagPrefix: '金额',
    colorClass: 'bg-rose-500/20 text-rose-200 ring-rose-400/40',
  },
  {
    id: 'ip',
    display: 'IP 地址',
    modelLabel: 'ip address',
    tagPrefix: 'IP',
    colorClass: 'bg-cyan-500/20 text-cyan-200 ring-cyan-400/40',
  },
  {
    id: 'api_key',
    display: '密钥/密码',
    modelLabel: 'api key',
    tagPrefix: '密钥',
    colorClass: 'bg-red-500/20 text-red-200 ring-red-400/40',
  },
  {
    id: 'hospital',
    display: '医院',
    modelLabel: 'hospital',
    tagPrefix: '医院',
    colorClass: 'bg-teal-500/20 text-teal-200 ring-teal-400/40',
  },
  {
    id: 'date',
    display: '日期',
    modelLabel: 'date',
    tagPrefix: '日期',
    colorClass: 'bg-indigo-500/20 text-indigo-200 ring-indigo-400/40',
  },
  {
    id: 'address',
    display: '地址',
    modelLabel: 'address',
    tagPrefix: '地址',
    colorClass: 'bg-orange-500/20 text-orange-200 ring-orange-400/40',
  },
  {
    id: 'id_card',
    display: '证件号',
    modelLabel: 'identity card number',
    tagPrefix: '证件号',
    colorClass: 'bg-fuchsia-500/20 text-fuchsia-200 ring-fuchsia-400/40',
  },
  {
    id: 'bank_card',
    display: '银行卡',
    modelLabel: 'credit card number',
    tagPrefix: '卡号',
    colorClass: 'bg-pink-500/20 text-pink-200 ring-pink-400/40',
  },
];

export const CUSTOM_LABEL_COLORS = [
  'bg-lime-500/20 text-lime-200 ring-lime-400/40',
  'bg-yellow-500/20 text-yellow-200 ring-yellow-400/40',
  'bg-blue-500/20 text-blue-200 ring-blue-400/40',
  'bg-purple-500/20 text-purple-200 ring-purple-400/40',
];

export const SAMPLE_CASES: SampleCase[] = [
  {
    id: 'contract',
    title: '商务邮件与报价',
    defaultLabelIds: ['person', 'organization', 'phone', 'email', 'money'],
    text: `王总您好：

关于华润智联科技有限公司（项目代号：Phoenix-2026）的私有化部署方案，我方销售经理李明（手机：13812349876，邮箱：liming@xingchen.cn）已于昨日与贵司采购总监陈雪确认细节。

本期合同总报价为人民币 128.5 万元（含税），首付款 40% 即 51.4 万元，验收后支付尾款。系统需要支持 Kubernetes 集群部署、双机热备，并在 45 个工作日内完成上线交付。

如需调整模块清单，请随时联系李明或致电 021-68889900。`,
  },
  {
    id: 'medical',
    title: '医疗问诊记录',
    defaultLabelIds: ['person', 'phone', 'date', 'hospital', 'address', 'id_card'],
    text: `患者赵敏（女，34岁，身份证号 31010419920518224X，住址：上海市徐汇区漕溪北路 88 号 1203 室，电话 13900112233）于 2026年11月12日 在复旦大学附属中山医院呼吸内科就诊，接诊医生为张建国主任。

主诉：持续干咳两周伴夜间轻微喘息，无发热。肺功能检查提示 FEV1/FVC 为 68%，呼出气一氧化氮 FeNO 52 ppb。建议规律使用布地奈德福莫特罗吸入粉雾剂每日两次，两周后复查。`,
  },
  {
    id: 'devops',
    title: '研发配置与报错日志',
    defaultLabelIds: ['person', 'email', 'ip', 'api_key'],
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
