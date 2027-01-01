// dsh-cost-log —— Host 半体（纯手写 ESM，无构建步骤）
//
// 注册会话投影键 `costLog`：把 durable session log 中每一步的
// provider token usage（现行 DSH 只随 assistant/message 携带，事件注释明确
// "there is no separate usage record"；旧日志里的 assistant/chunk 仍被兼容）
// 按模型与请求发生时间折叠成人民币花费。投影是 durable 的，翻页、压缩、
// 历史补拉都不会改变总额；同一步被重复上报时按 (turn, step) 替换而非累加，
// 因此重放不会重复计费。
//
// 价格表（三段时代，按请求发生时刻取价）：
// - 2026-08-17 00:00（北京时间）之前：旧价格表，不分峰谷。
// - 2026-08-17 00:00 起：峰谷价格表，空闲价为高峰价一半。
// - 2026-09-10 04:00 UTC 起：V4.1-Flash 上线降价后的峰谷价格表。
//   高峰：北京时间周一至周五 9:00-12:00、14:00-18:00，且不含中国法定节假日；
//   其余时段（含周末、法定节假日全天、调休上班的周末）为空闲时段。
// - 输入缓存写入（cacheWriteTokens）DeepSeek 不单独报价，按缓存未命中计。
// - 未识别模型不猜测价格：对应用量计入 unpricedTokens，客户端标“≈”。
//
// 价格来源：https://api-docs.deepseek.com/zh-cn/quick_start/pricing
// 生效时刻来源：DeepSeek-V4.1-Flash 发布公告（2026-08-13 / 2026-09-10 更新日志）。
// Pro 在 2026-09-10 之后「计费方式保持不变」（定价页脚注(2)）；公告中曾提及
// 9/14 起 v4-pro 改按 Flash 计费，但被该脚注与更新日志推翻，故不实现。
//
// 旧价格表（2026-08-17 之前）：
//   deepseek-v4-flash: 命中 0.02 / 未命中 1 / 输出 2（元/百万 tokens）
//   deepseek-v4-pro:   命中 0.025 / 未命中 3 / 输出 6（元/百万 tokens）
//
// 货币偏好（字段 `currency`）的 Host 真源随 DSH 版本走：
// - DSH 0.2 起，设置页按 **profile 条目 id** 投影插件的 **volatile 配置字段**，
//   不再是自由注册的「用户设置命名空间」。因此本插件导出 `Config`（把 `currency`
//   标为 volatile），命名空间即 cordis.patch.yml 里的条目 id `cost-log`；客户端
//   经 `ctx.configForms.get('cost-log')` 读写，写入落进 profile 的 cordis patch。
// - DSH 0.1.5 及以前用 `settings.register(namespace, schema)` + 客户端的
//   `ctx.settingsScope.bind({ namespace })`；两条路径都保留，由能力探测选择。
// 两种情况下设置行都由客户端半体落在 settings.general.item，徽标与设置行共用同一份快照。

import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'

const KEY = 'costLog'
const MILLION = 1_000_000
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

/**
 * 本插件设置命名空间：DSH 0.2 起等于 profile 条目 id（cordis.patch.yml 的
 * `id: cost-log`），0.1.5 及以前是用户设置文档里的命名空间。
 */
export const SETTINGS_NAMESPACE = 'cost-log'
/** 命名空间内承载计价货币的字段。 */
export const CURRENCY_FIELD = 'currency'
/** 受支持的计价货币。 */
export const CURRENCIES = ['CNY', 'USD']
/** 未显式选择时的默认货币。 */
export const DEFAULT_CURRENCY = 'CNY'
/** OpenCode Go 订阅档位：决定月额度分母（官方 go.monthly_usage）。 */
export const GO_PLAN_FIELD = 'goPlan'
export const GO_PLANS = ['go', 'go-plus', 'go-teams']
export const DEFAULT_GO_PLAN = 'go'

/** 设置字段的约束；0.1.5 的 durable schema 与 0.2+ 的设置表单 Config 共用。 */
export const CostLogSettingsFields = Object.freeze({
  [CURRENCY_FIELD]: z.union([...CURRENCIES]).default(DEFAULT_CURRENCY),
  [GO_PLAN_FIELD]: z.union([...GO_PLANS]).default(DEFAULT_GO_PLAN),
})

/** 0.1.5 及以前的用户设置 schema；同时是浏览器 scope 校验 wire 的依据。 */
export const CostLogSettingsSchema = z.object(CostLogSettingsFields)

/**
 * DSH 0.2+ 的设置表单只投影插件 Config 里标记为 `.volatile()` 的字段（按条目 id
 * 寻址），因此货币字段必须标上它才会出现在设置页里。
 */
export const Config = z.object({
  [CURRENCY_FIELD]: CostLogSettingsFields[CURRENCY_FIELD].volatile(),
  [GO_PLAN_FIELD]: CostLogSettingsFields[GO_PLAN_FIELD].volatile(),
})

/** 峰谷价格表生效时刻：2026-08-17 00:00 北京时间 = 2026-08-16 16:00 UTC。 */
export const EFFECTIVE_AT_MS = Date.UTC(2026, 7, 16, 16, 0, 0)

/** V4.1-Flash 降价生效时刻：2026-09-10 04:00 UTC（发布公告明确给出的时刻）。 */
export const EFFECTIVE_AT_MS_2 = Date.UTC(2026, 8, 10, 4, 0, 0)

/** 2026-08-17 之前的旧价格表，不分峰谷（元/百万 tokens）。 */
const LEGACY_RATES = Object.freeze({
  flash: Object.freeze({ inputHit: 0.02, inputMiss: 1, output: 2 }),
  pro: Object.freeze({ inputHit: 0.025, inputMiss: 3, output: 6 }),
})

/** Pro 在两次调价之间未变，两个峰谷时代共用同一张卡。 */
const PRO_RATES = Object.freeze({
  offpeak: Object.freeze({ inputHit: 0.15, inputMiss: 4.5, output: 13.5 }),
  peak: Object.freeze({ inputHit: 0.3, inputMiss: 9, output: 27 }),
})

/** Flash 的 2026-08-17 ~ 2026-09-10 价卡（降价前）。 */
const INTERIM_FLASH_RATES = Object.freeze({
  offpeak: Object.freeze({ inputHit: 0.05, inputMiss: 1.5, output: 4.5 }),
  peak: Object.freeze({ inputHit: 0.1, inputMiss: 3, output: 9 }),
})

/** Flash 的 2026-09-10 起价卡（V4.1-Flash 降价后）。 */
const FLASH_RATES = Object.freeze({
  offpeak: Object.freeze({ inputHit: 0.02, inputMiss: 1, output: 4 }),
  peak: Object.freeze({ inputHit: 0.04, inputMiss: 2, output: 8 }),
})

/** 2026-08-17 ~ 2026-09-10 的峰谷价格表。 */
const INTERIM_RATES = Object.freeze({ flash: INTERIM_FLASH_RATES, pro: PRO_RATES })

/** 2026-09-10 起的峰谷价格表（当前价）。 */
const NEW_RATES = Object.freeze({ flash: FLASH_RATES, pro: PRO_RATES })

/** 2026-08-17 之前的旧价格表（美元/百万 tokens），不分峰谷。 */
const LEGACY_RATES_USD = Object.freeze({
  flash: Object.freeze({ inputHit: 0.0028, inputMiss: 0.14, output: 0.28 }),
  pro: Object.freeze({ inputHit: 0.003625, inputMiss: 0.435, output: 0.87 }),
})

/** Pro 的美元价卡，两次调价之间未变。 */
const PRO_RATES_USD = Object.freeze({
  offpeak: Object.freeze({ inputHit: 0.022, inputMiss: 0.66, output: 1.98 }),
  peak: Object.freeze({ inputHit: 0.044, inputMiss: 1.32, output: 3.96 }),
})

/** Flash 的 2026-08-17 ~ 2026-09-10 美元价卡（降价前）。 */
const INTERIM_FLASH_RATES_USD = Object.freeze({
  offpeak: Object.freeze({ inputHit: 0.007, inputMiss: 0.22, output: 0.66 }),
  peak: Object.freeze({ inputHit: 0.014, inputMiss: 0.44, output: 1.32 }),
})

/** Flash 的 2026-09-10 起美元价卡（V4.1-Flash 降价后）。 */
const FLASH_RATES_USD = Object.freeze({
  offpeak: Object.freeze({ inputHit: 0.003, inputMiss: 0.15, output: 0.6 }),
  peak: Object.freeze({ inputHit: 0.006, inputMiss: 0.3, output: 1.2 }),
})

/** 2026-08-17 ~ 2026-09-10 的美元峰谷价格表。 */
const INTERIM_RATES_USD = Object.freeze({ flash: INTERIM_FLASH_RATES_USD, pro: PRO_RATES_USD })

/** 2026-09-10 起的美元峰谷价格表（当前价）。 */
const NEW_RATES_USD = Object.freeze({ flash: FLASH_RATES_USD, pro: PRO_RATES_USD })

/**
 * DSH 内置的 DeepSeek 官方 provider id。两条路由共用同一套 Messages transport 与
 * 模型目录，区别只在凭证：`deepseek-official` 用 API Key，`deepseek-account` 用
 * 账号登录的 `x-dsh-auth-token`（计费仍是按量扣余额，配额失败会改写成 ACCOUNT_QUOTA
 * 并给出充值动作）。两者都按官方价目表计价。
 */
export const OFFICIAL_PROVIDERS = Object.freeze([
  'deepseek-official',
  'deepseek-account',
])

/** 主路由；沿用旧导出名，便于既有引用与测试。 */
export const OFFICIAL_PROVIDER = OFFICIAL_PROVIDERS[0]

/**
 * 官方 Flash 档的模型 id。`deepseek-flash` 是 2026-09-10 起的正式名；
 * `deepseek-v4-flash` 与 `deepseek-v4-flash-vision-exp` 已下线但仍被路由到
 * V4.1-Flash 并按 Flash 价格计费（定价页脚注(1)）。
 */
const FLASH_MODEL_IDS = Object.freeze([
  'deepseek-flash',
  'deepseek-v4-flash',
  'deepseek-v4-flash-vision-exp',
])

/** 模型 id → 价格档。只接受 DeepSeek 官方 API 的 Flash / Pro 模型 id。 */
export function familyOf(model) {
  const id = String(model ?? '').trim().toLowerCase()
  if (id === 'deepseek-v4-pro') return 'pro'
  if (FLASH_MODEL_IDS.includes(id)) return 'flash'
  return null
}

/** 只有 DSH 内置 DeepSeek 官方 provider（API Key 或账号路由）的正式模型才可计价。 */
export function isOfficialDeepSeekModel(provider, model) {
  return OFFICIAL_PROVIDERS.includes(String(provider ?? '').trim().toLowerCase())
    && familyOf(model) !== null
}

/**
 * 中国法定节假日的放假日区间（含调休放假），端点为北京时间日期，闭区间。
 * 官方定价页脚注(2)：高峰时段为北京时间周一至周五（**不含中国法定节假日**）
 * 9:00-12:00、14:00-18:00；其余时段，包括周末与中国法定节假日全天均为空闲时段。
 * DeepSeek 2026-09-20 另说明「调休上班的周末」也按空闲时段计费——周末本就空闲，
 * 故这里只需排除放假日。
 *
 * 只登记价格时代起点（2026-08-17）之后的日期：2026 年依据国办发明电〔2025〕7 号，
 * 2027 年依据国办发明电〔2026〕10 号（2026-11-05 公布）。新年度的放假安排公布后
 * 需在此追加：未登记的日期按平常工作日处理（即高峰），宁可少算优惠，也不虚增
 * 空闲时段。调休上班的周末不登记——周末规则本就使其全天按空闲时段计费。
 */
const CN_HOLIDAY_RANGES = Object.freeze([
  Object.freeze(['2026-09-25', '2026-09-27']), // 中秋节
  Object.freeze(['2026-10-01', '2026-10-07']), // 国庆节
  Object.freeze(['2027-01-01', '2027-01-03']), // 元旦
  Object.freeze(['2027-02-05', '2027-02-13']), // 春节
  Object.freeze(['2027-04-03', '2027-04-05']), // 清明节
  Object.freeze(['2027-05-01', '2027-05-05']), // 劳动节
  Object.freeze(['2027-06-09', '2027-06-09']), // 端午节
  Object.freeze(['2027-09-15', '2027-09-15']), // 中秋节
  Object.freeze(['2027-10-01', '2027-10-07']), // 国庆节
])

const DAY_MS = 86_400_000

/** 北京时间日期键 `YYYY-MM-DD`。 */
function beijingDateKey(ms) {
  const shifted = new Date(ms + BEIJING_OFFSET_MS)
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const day = String(shifted.getUTCDate()).padStart(2, '0')
  return `${shifted.getUTCFullYear()}-${month}-${day}`
}

/** 把放假日区间展开成日期键集合，便于 O(1) 查询。 */
const CN_HOLIDAYS = (() => {
  const days = new Set()
  for (const [start, end] of CN_HOLIDAY_RANGES) {
    const last = Date.parse(`${end}T00:00:00Z`)
    for (let cursor = Date.parse(`${start}T00:00:00Z`); cursor <= last; cursor += DAY_MS) {
      days.add(new Date(cursor).toISOString().slice(0, 10))
    }
  }
  return days
})()

/** 某一时刻所处的北京时间日期是否在中国法定节假日放假区间内。 */
export function isChineseHoliday(ms) {
  return CN_HOLIDAYS.has(beijingDateKey(Number.isFinite(ms) ? ms : Date.now()))
}

/**
 * 是否处于高峰时段。高峰为北京时间周一至周五（不含中国法定节假日）
 * [9:00,12:00) 与 [14:00,18:00)；其余时间（含周末、法定节假日全天、
 * 调休上班的周末）为空闲时段。
 */
export function isPeakAt(ms) {
  const at = Number.isFinite(ms) ? ms : Date.now()
  const shifted = new Date(at + BEIJING_OFFSET_MS)
  const weekday = shifted.getUTCDay() // 0 = 周日、6 = 周六
  if (weekday === 0 || weekday === 6) return false
  if (isChineseHoliday(at)) return false
  const minutes = shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
  return (minutes >= 9 * 60 && minutes < 12 * 60)
    || (minutes >= 14 * 60 && minutes < 18 * 60)
}

/**
 * 某一时刻、某一模型的计价点。按请求时刻落在哪个价格时代取价卡。
 * @returns {null | { mode: 'legacy' | 'offpeak' | 'peak', inputHit: number, inputMiss: number, output: number }}
 */
export function pricePointAt(model, time, currency = 'CNY') {
  const family = familyOf(model)
  if (family === null) return null
  const at = Number.isFinite(time) ? time : Date.now()
  const usd = currency === 'USD'
  if (at < EFFECTIVE_AT_MS) {
    const rates = usd ? LEGACY_RATES_USD[family] : LEGACY_RATES[family]
    return { mode: 'legacy', ...rates }
  }
  const peak = isPeakAt(at)
  const table = at < EFFECTIVE_AT_MS_2
    ? (usd ? INTERIM_RATES_USD : INTERIM_RATES)
    : (usd ? NEW_RATES_USD : NEW_RATES)
  const tier = peak ? table[family].peak : table[family].offpeak
  return { mode: peak ? 'peak' : 'offpeak', ...tier }
}

/** 某一时刻、某一模型的美元计价点。 */
export function usdPricePointAt(model, time) {
  return pricePointAt(model, time, 'USD')
}

// ---------------------------------------------------------------------------
// OpenCode 平台价目（USD / 百万 tokens）
//
// 价格来自 OpenCode 官方实时模型目录（2027-01-01 获取）：
// - OpenCode Go：https://opencode.ai/inference/go/v1/models
//   每个模型用 cost.text 与 cost.multipliers 标价；go.monthly_usage 是各档月额度。
//   基础价为空闲时段，高峰（UTC 周一至周五 01:00-04:00、06:00-10:00）乘 2。
//   与 DeepSeek 官方直连不同，OpenCode 的高峰倍率条件**不排除中国法定节假日**。
// - OpenCode 按量（Zen / Console）：https://opencode.ai/inference/v1/models
//   cost.text 为固定 USD 价，无峰谷倍率；deepseek-v4.1-flash-free 为 0 价。
// 两者都没有单独的缓存写入报价，沿用本文件口径：缓存写入按未命中输入计。
// ---------------------------------------------------------------------------

const OPENCODE_GO_RATES_USD = Object.freeze({
  'deepseek-v4.1-flash': Object.freeze({
    offpeak: Object.freeze({ inputHit: 0.003, inputMiss: 0.15, output: 0.6 }),
    peak: Object.freeze({ inputHit: 0.006, inputMiss: 0.3, output: 1.2 }),
  }),
  'deepseek-v4.1-flash-fast': Object.freeze({
    offpeak: Object.freeze({ inputHit: 0.006, inputMiss: 0.3, output: 1.2 }),
    peak: Object.freeze({ inputHit: 0.012, inputMiss: 0.6, output: 2.4 }),
  }),
  'deepseek-v4-pro': Object.freeze({
    offpeak: Object.freeze({ inputHit: 0.022, inputMiss: 0.66, output: 1.98 }),
    peak: Object.freeze({ inputHit: 0.044, inputMiss: 1.32, output: 3.96 }),
  }),
})

/** OpenCode Go 各模型、各档位的月额度（美元）；与官方 go.monthly_usage 对应。 */
export const OPENCODE_GO_MONTHLY_LIMITS_USD = Object.freeze({
  'deepseek-v4.1-flash': Object.freeze({ go: 100, 'go-plus': 200, 'go-teams': 105 }),
  'deepseek-v4.1-flash-fast': Object.freeze({ go: 20, 'go-plus': 80, 'go-teams': 25 }),
  'deepseek-v4-pro': Object.freeze({ go: 15, 'go-plus': 60, 'go-teams': 20 }),
})

/** OpenCode 按量（Zen / Console）固定 USD 单价。 */
const OPENCODE_PAYG_RATES_USD = Object.freeze({
  'deepseek-v4.1-flash': Object.freeze({ inputHit: 0.0024, inputMiss: 0.12, output: 0.48 }),
  'deepseek-v4.1-flash-fast': Object.freeze({ inputHit: 0.012, inputMiss: 0.6, output: 1.2 }),
  'deepseek-v4.1-flash-ultra-fast': Object.freeze({ inputHit: 0.024, inputMiss: 1.2, output: 4.8 }),
  'deepseek-v4-pro': Object.freeze({ inputHit: 0.145, inputMiss: 1.74, output: 3.48 }),
  'deepseek-v4.1-flash-free': Object.freeze({ inputHit: 0, inputMiss: 0, output: 0 }),
})

function normalizedId(value) {
  return String(value ?? '').trim().toLowerCase()
}

export function isOpenCodeGoModel(provider, model) {
  return normalizedId(provider) === 'opencode-go'
    && Object.hasOwn(OPENCODE_GO_RATES_USD, normalizedId(model))
}

export function isOpenCodePaygModel(provider, model) {
  return normalizedId(provider) === 'opencode'
    && Object.hasOwn(OPENCODE_PAYG_RATES_USD, normalizedId(model))
}

/** 是否为 OpenCode 平台的路由（含未收录模型，用于选择 USD 显示）。 */
export function isOpenCodeProvider(provider) {
  const id = normalizedId(provider)
  return id === 'opencode' || id === 'opencode-go'
}

/**
 * OpenCode 的高峰判断：UTC 周一至周五 01:00-04:00、06:00-10:00。
 * 不排除中国法定节假日（官方模型目录的 multipliers 只声明 utc_days / utc_hours）。
 */
export function isOpenCodePeakAt(ms) {
  const at = Number.isFinite(ms) ? ms : Date.now()
  const date = new Date(at)
  const weekday = date.getUTCDay()
  if (weekday === 0 || weekday === 6) return false
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes()
  return (minutes >= 60 && minutes < 240) || (minutes >= 360 && minutes < 600)
}

/** OpenCode Go 的 USD 计价点；高峰期乘 2（无节假日例外）。 */
export function opencodeGoPricePointAt(model, time) {
  const table = OPENCODE_GO_RATES_USD[normalizedId(model)]
  if (table === undefined) return null
  const peak = isOpenCodePeakAt(time)
  return { mode: peak ? 'peak' : 'offpeak', ...(peak ? table.peak : table.offpeak) }
}

/** OpenCode 按量（Zen / Console）的固定 USD 计价点。 */
export function opencodePricePointAt(model, time) {
  const rates = OPENCODE_PAYG_RATES_USD[normalizedId(model)]
  if (rates === undefined) return null
  return { mode: 'flat', ...rates }
}

/** 把浮点金额固定到 1e-10，避免二进制浮点尾巴。 */
export function roundCost(value) {
  return Math.round(value * 1e10) / 1e10
}

function finiteNonNegative(value) {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

function usageBuckets(usage) {
  return {
    inputTokens: finiteNonNegative(usage?.inputTokens),
    outputTokens: finiteNonNegative(usage?.outputTokens),
    cacheReadTokens: finiteNonNegative(usage?.cacheReadTokens),
    cacheWriteTokens: finiteNonNegative(usage?.cacheWriteTokens),
  }
}

function bucketsEqual(left, right) {
  return left.inputTokens === right.inputTokens
    && left.outputTokens === right.outputTokens
    && left.cacheReadTokens === right.cacheReadTokens
    && left.cacheWriteTokens === right.cacheWriteTokens
}

/** 缓存未命中 = 未缓存输入 + 缓存写入（DeepSeek 不单独报 write）。 */
function missTokens(buckets) {
  return buckets.inputTokens + buckets.cacheWriteTokens
}

function bucketTotal(buckets) {
  return buckets.inputTokens + buckets.outputTokens
    + buckets.cacheReadTokens + buckets.cacheWriteTokens
}

function costFor(buckets, rate) {
  return (missTokens(buckets) * rate.inputMiss
    + buckets.cacheReadTokens * rate.inputHit
    + buckets.outputTokens * rate.output) / MILLION
}

/**
 * 取某次调用的计价方案：
 * - official：DSH 官方 DeepSeek 直连，同时有 CNY / USD 两套价目；
 * - opencode-go：OpenCode Go 额度制，只有 USD 折算价；
 * - opencode：OpenCode 按量，固定 USD 价（含 0 价免费模型）；
 * - priced=false：不在价目表内。
 */
function quoteFor(provider, model, time) {
  if (isOfficialDeepSeekModel(provider, model)) {
    return {
      billing: 'official',
      priced: true,
      rateCny: pricePointAt(model, time),
      rateUsd: usdPricePointAt(model, time),
    }
  }
  if (isOpenCodeGoModel(provider, model)) {
    return {
      billing: 'opencode-go',
      priced: true,
      rateCny: null,
      rateUsd: opencodeGoPricePointAt(model, time),
    }
  }
  if (isOpenCodePaygModel(provider, model)) {
    return {
      billing: 'opencode',
      priced: true,
      rateCny: null,
      rateUsd: opencodePricePointAt(model, time),
    }
  }
  return { billing: null, priced: false, rateCny: null, rateUsd: null }
}

function zeroTotal() {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cost: 0,
    costUsd: 0,
    unpricedTokens: 0,
  }
}

function init() {
  return {
    total: zeroTotal(),
    byModel: {},
    samples: {},
    steps: {},
    lastKey: null,
    header: null,
  }
}

/** 把一步 usage 按 sign 加减进 byModel 聚合；返回新的 byModel。 */
function shiftModel(byModel, provider, model, buckets, sign, quote) {
  const providerName = String(provider ?? '') || 'unknown'
  const modelName = String(model ?? '') || 'unknown'
  const key = `${providerName}\u0000${modelName}`
  const old = byModel[key]
  const next = old === undefined
    ? {
      provider: providerName,
      model: modelName,
      inputTokens: buckets.inputTokens * sign,
      outputTokens: buckets.outputTokens * sign,
      cacheReadTokens: buckets.cacheReadTokens * sign,
      cacheWriteTokens: buckets.cacheWriteTokens * sign,
      cost: 0,
      costUsd: 0,
      priced: quote.priced,
    }
    : {
      provider: old.provider,
      model: old.model,
      inputTokens: old.inputTokens + buckets.inputTokens * sign,
      outputTokens: old.outputTokens + buckets.outputTokens * sign,
      cacheReadTokens: old.cacheReadTokens + buckets.cacheReadTokens * sign,
      cacheWriteTokens: old.cacheWriteTokens + buckets.cacheWriteTokens * sign,
      cost: old.cost,
      costUsd: old.costUsd,
      priced: old.priced,
    }

  if (!quote.priced) {
    next.priced = false
  } else {
    next.cost = roundCost((old?.cost ?? 0) + (quote.rateCny === null ? 0 : costFor(buckets, quote.rateCny)) * sign)
    next.costUsd = roundCost((old?.costUsd ?? 0) + (quote.rateUsd === null ? 0 : costFor(buckets, quote.rateUsd)) * sign)
    next.priced = true
  }

  // 删除减到零的模型行，保持 state 与 view 干净。
  const empty = next.inputTokens === 0
    && next.outputTokens === 0
    && next.cacheReadTokens === 0
    && next.cacheWriteTokens === 0
    && next.cost === 0
    && next.costUsd === 0
  if (empty) {
    if (old === undefined) return byModel
    const copy = { ...byModel }
    delete copy[key]
    return copy
  }
  return { ...byModel, [key]: next }
}

function foldUsage(state, sample) {
  const buckets = usageBuckets(sample.usage)
  const key = `${sample.turn}:${sample.step}`
  const prev = state.samples[key] ?? null

  // usage chunk 与 assistant/message 重复报同一步且完全相同：不重复计。
  if (prev !== null
    && prev.provider === sample.provider
    && prev.model === sample.model
    && bucketsEqual(prev.buckets, buckets)) {
    return state
  }

  let total = state.total
  let byModel = state.byModel

  if (prev !== null) {
    const prevQuote = quoteFor(prev.provider, prev.model, prev.time)
    const prevCost = prevQuote.rateCny === null ? 0 : costFor(prev.buckets, prevQuote.rateCny)
    const prevCostUsd = prevQuote.rateUsd === null ? 0 : costFor(prev.buckets, prevQuote.rateUsd)
    const prevUnpriced = prevQuote.priced ? 0 : bucketTotal(prev.buckets)
    total = {
      ...total,
      inputTokens: total.inputTokens - prev.buckets.inputTokens,
      outputTokens: total.outputTokens - prev.buckets.outputTokens,
      cacheReadTokens: total.cacheReadTokens - prev.buckets.cacheReadTokens,
      cacheWriteTokens: total.cacheWriteTokens - prev.buckets.cacheWriteTokens,
      cost: roundCost(total.cost - prevCost),
      costUsd: roundCost(total.costUsd - prevCostUsd),
      unpricedTokens: total.unpricedTokens - prevUnpriced,
    }
    byModel = shiftModel(byModel, prev.provider, prev.model, prev.buckets, -1, prevQuote)
  }

  const quote = quoteFor(sample.provider, sample.model, sample.time)
  const sampleCost = quote.rateCny === null ? 0 : costFor(buckets, quote.rateCny)
  const sampleCostUsd = quote.rateUsd === null ? 0 : costFor(buckets, quote.rateUsd)
  const sampleUnpriced = quote.priced ? 0 : bucketTotal(buckets)
  total = {
    ...total,
    inputTokens: total.inputTokens + buckets.inputTokens,
    outputTokens: total.outputTokens + buckets.outputTokens,
    cacheReadTokens: total.cacheReadTokens + buckets.cacheReadTokens,
    cacheWriteTokens: total.cacheWriteTokens + buckets.cacheWriteTokens,
    cost: roundCost(total.cost + sampleCost),
    costUsd: roundCost(total.costUsd + sampleCostUsd),
    unpricedTokens: total.unpricedTokens + sampleUnpriced,
  }
  byModel = shiftModel(byModel, sample.provider, sample.model, buckets, 1, quote)

  return {
    ...state,
    total,
    byModel,
    samples: {
      ...state.samples,
      [key]: {
        turn: sample.turn,
        step: sample.step,
        provider: String(sample.provider ?? '') || 'unknown',
        model: String(sample.model ?? '') || 'unknown',
        time: sample.time,
        buckets,
      },
    },
    lastKey: key,
  }
}

function apply(state, event) {
  if (event.type === 'request/header') {
    const config = event.data?.header?.config
    const provider = config?.provider
    const model = config?.model
    if (typeof provider === 'string' && typeof model === 'string') {
      return { ...state, header: { provider, model } }
    }
    return state
  }

  if (event.type === 'step/start') {
    const turn = event.data?.turn
    const step = event.data?.step
    if (turn === undefined || step === undefined || state.header === null) return state
    const key = `${turn}:${step}`
    return {
      ...state,
      steps: {
        ...state.steps,
        [key]: { ...state.header, time: event.time },
      },
    }
  }

  // 遗留分支：现行 DSH 不再产生 assistant/chunk（用量只随 assistant/message
  // 携带），但本插件更新前落盘、或尚未迁移的旧会话日志里仍有该事件。
  // 保留它只为让这些日志继续按原来的价格计费，现行路径不会命中。
  if (event.type === 'assistant/chunk') {
    const chunk = event.data?.chunk
    if (chunk?.type !== 'usage') return state
    const key = `${event.data.turn}:${event.data.step}`
    const request = state.steps[key] ?? state.header
    return foldUsage(state, {
      turn: event.data.turn,
      step: event.data.step,
      provider: request?.provider,
      model: request?.model,
      time: state.steps[key]?.time ?? event.time,
      usage: chunk.usage,
    })
  }

  if (event.type === 'assistant/message') {
    const usage = event.data?.usage
    if (usage === undefined) return state
    const key = `${event.data.turn}:${event.data.step}`
    const request = state.steps[key] ?? state.header
    const source = event.data?.message?.source
    return foldUsage(state, {
      turn: event.data.turn,
      step: event.data.step,
      provider: source?.provider ?? request?.provider,
      model: source?.model ?? request?.model,
      time: state.steps[key]?.time ?? event.time,
      usage,
    })
  }

  return state
}

function view(state) {
  const total = state.total
  const entries = Object.values(state.byModel)
  const pricedEntries = entries.filter((entry) => entry.priced === true)
  const hasQuotaPriced = pricedEntries.some((entry) => isOpenCodeGoModel(entry.provider, entry.model))
  const hasMoneyPriced = pricedEntries.some((entry) => !isOpenCodeGoModel(entry.provider, entry.model))
  // 只有全部已计价调用都是 OpenCode Go 额度制时显示百分比；一旦混入按量或
  // DeepSeek 官方直连（都是“钱”），优先按金额显示。
  const mode = hasQuotaPriced && !hasMoneyPriced ? 'quota' : 'money'
  const hasOpenCode = entries.some((entry) => isOpenCodeProvider(entry.provider))
  const percentByPlan = { go: 0, 'go-plus': 0, 'go-teams': 0 }
  let quotaUsageUsd = 0
  for (const entry of entries) {
    if (entry.priced !== true || !isOpenCodeGoModel(entry.provider, entry.model)) continue
    const limits = OPENCODE_GO_MONTHLY_LIMITS_USD[normalizedId(entry.model)]
    if (limits === undefined) continue
    quotaUsageUsd += entry.costUsd
    for (const plan of GO_PLANS) {
      // 官方口径：某模型月限额 $L，消耗 $u 即占月额度的 u/L × 100%；
      // 多模型共用额度，各模型的占比直接相加。
      percentByPlan[plan] += (entry.costUsd / limits[plan]) * 100
    }
  }
  for (const plan of GO_PLANS) percentByPlan[plan] = roundCost(percentByPlan[plan])
  const billedInput = total.inputTokens + total.cacheReadTokens + total.cacheWriteTokens
  const byModel = Object.keys(state.byModel).map((model) => {
    const entry = state.byModel[model]
    return {
      provider: entry.provider,
      model: entry.model,
      cost: entry.cost,
      costUsd: entry.costUsd,
      priced: entry.priced === true,
      tokens: {
        inputTokens: entry.inputTokens + entry.cacheReadTokens + entry.cacheWriteTokens,
        uncachedInputTokens: entry.inputTokens,
        cacheReadTokens: entry.cacheReadTokens,
        cacheWriteTokens: entry.cacheWriteTokens,
        outputTokens: entry.outputTokens,
      },
    }
  }).sort((a, b) => b.cost - a.cost || b.tokens.inputTokens - a.tokens.inputTokens)

  const last = state.lastKey === null ? null : state.samples[state.lastKey]
  const lastQuote = last === null ? null : quoteFor(last.provider, last.model, last.time)
  return {
    currency: 'CNY',
    /** 可计价部分的人民币总额（元）。 */
    cost: roundCost(total.cost),
    /** 可计价部分的美元总额；OpenCode Go 为等值额度消耗，OpenCode 按量为实付金额。 */
    costUsd: roundCost(total.costUsd),
    /** false 表示对话里存在无法按本价格表计价的模型调用。 */
    complete: total.unpricedTokens === 0,
    /** money：按金额显示（含任何按量或官方直连调用）；quota：全部为 OpenCode Go 额度制。 */
    mode,
    /** 对话中是否出现过 OpenCode 路由（用于选择 USD 显示）。 */
    hasOpenCode,
    /** OpenCode Go 额度消耗：usageUsd 为等值美元，percentByPlan 为各档月额度百分比。 */
    quota: {
      usageUsd: roundCost(quotaUsageUsd),
      percentByPlan,
    },
    tokens: {
      /** 计费输入 tokens = 未命中 + 命中 + 写入。 */
      inputTokens: billedInput,
      uncachedInputTokens: total.inputTokens,
      cacheReadTokens: total.cacheReadTokens,
      cacheWriteTokens: total.cacheWriteTokens,
      outputTokens: total.outputTokens,
    },
    byModel,
    latest: last === null ? null : {
      provider: last.provider,
      model: last.model,
      time: last.time,
      billing: lastQuote.billing,
      rate: lastQuote.rateCny,
      rateUsd: lastQuote.rateUsd,
    },
  }
}

/**
 * 投影 schema 用 zod：SessionProjectionRegistry 按 `ZodType` 调用 parse()
 * （stateSchema 验持久化状态，wire.viewSchema 验离开 Host 的载荷），DSH 自带的
 * 投影单元一律如此。设置命名空间则用 schemastery（settings.register 要它的
 * schema，describe 会序列化 schema.toJSON()）。
 */
const count = zod.number()

const bucketsSchema = zod.object({
  inputTokens: count,
  outputTokens: count,
  cacheReadTokens: count,
  cacheWriteTokens: count,
})

const stateSchema = zod.object({
  total: zod.object({
    inputTokens: count,
    outputTokens: count,
    cacheReadTokens: count,
    cacheWriteTokens: count,
    cost: zod.number(),
    costUsd: zod.number(),
    unpricedTokens: count,
  }),
  byModel: zod.record(zod.string(), zod.object({
    provider: zod.string(),
    model: zod.string(),
    inputTokens: count,
    outputTokens: count,
    cacheReadTokens: count,
    cacheWriteTokens: count,
    cost: zod.number(),
    costUsd: zod.number(),
    priced: zod.boolean(),
  })),
  samples: zod.record(zod.string(), zod.object({
    turn: zod.number(),
    step: zod.number(),
    provider: zod.string(),
    model: zod.string(),
    time: zod.number(),
    buckets: bucketsSchema,
  })),
  steps: zod.record(zod.string(), zod.object({
    provider: zod.string(),
    model: zod.string(),
    time: zod.number(),
  })),
  lastKey: zod.string().nullable(),
  header: zod.object({ provider: zod.string(), model: zod.string() }).nullable(),
})

const rateSchema = zod.object({
  mode: zod.enum(['legacy', 'peak', 'offpeak', 'flat']),
  inputHit: zod.number(),
  inputMiss: zod.number(),
  output: zod.number(),
})

/** 客户端可见载荷的校验器（wire.viewSchema）。 */
const viewSchema = zod.object({
  currency: zod.literal('CNY'),
  cost: zod.number(),
  costUsd: zod.number(),
  complete: zod.boolean(),
  mode: zod.enum(['money', 'quota']),
  hasOpenCode: zod.boolean(),
  quota: zod.object({
    usageUsd: count,
    percentByPlan: zod.object({
      go: count,
      'go-plus': count,
      'go-teams': count,
    }),
  }),
  tokens: zod.object({
    inputTokens: count,
    uncachedInputTokens: count,
    cacheReadTokens: count,
    cacheWriteTokens: count,
    outputTokens: count,
  }),
  byModel: zod.array(zod.object({
    provider: zod.string(),
    model: zod.string(),
    cost: zod.number(),
    costUsd: zod.number(),
    priced: zod.boolean(),
    tokens: zod.object({
      inputTokens: count,
      uncachedInputTokens: count,
      cacheReadTokens: count,
      cacheWriteTokens: count,
      outputTokens: count,
    }),
  })),
  latest: zod.object({
    provider: zod.string(),
    model: zod.string(),
    time: zod.number(),
    billing: zod.enum(['official', 'opencode-go', 'opencode']).nullable(),
    rate: rateSchema.nullable(),
    rateUsd: rateSchema.nullable(),
  }).nullable(),
})

export const costLogProjection = Object.freeze({
  key: KEY,
  stateSchema,
  init,
  apply,
  wire: { viewSchema, view },
  // 价格表调整会改变同一事件的折叠结果，因此必须递增：persisted cache 行在
  // ver 不匹配时被丢弃并整体重折，否则旧会话会一直沿用旧价、只有新步骤用新价。
  // v2 → v3：2026-09-10 Flash 降价 + 高峰时段加入工作日限制。
  // v3 → v4：高峰时段排除中国法定节假日（2026 中秋 / 国庆起）。
  // v4 → v5：计价范围加入官方账号路由 `deepseek-account`（此前记为未计价）。
  // v5 → v6：补充 2027 年法定节假日（此前被当作普通工作日，按高峰计价）。
  // v6 → v7：接入 OpenCode Go（额度制）与 OpenCode 按量（含免费模型）计价。
  stateVersion: 7,
})

export default {
  name: 'cost-log',
  inject: ['sessionProjections'],
  Config,
  apply(ctx) {
    const registry = ctx.get('sessionProjections')
    if (registry === undefined) {
      ctx.logger?.warn?.('[cost-log] host bailed: sessionProjections service unavailable')
    } else {
      ctx.effect(() => registry.register(costLogProjection), 'cost-log: session projection')
    }

    // 可选依赖：设置服务缺席时只失去货币选择，投影与徽标照常工作。
    ctx.inject(['settings'], (settingsCtx) => {
      const settings = settingsCtx.settings
      // DSH 0.2+：设置页自动投影本条目 Config 的 volatile 字段。货币行由客户端
      // 半体自绘，故声明 auto: false，避免设置页再生成一张重复的表单。
      if (typeof settings.configure === 'function') {
        settingsCtx.effect(
          () => settings.configure({ auto: false }, ctx.fiber),
          'cost-log: settings presentation',
        )
        return
      }
      // DSH 0.1.5 及以前：注册用户设置命名空间（客户端走 settingsScope）。
      if (typeof settings.register === 'function') {
        settings.register(SETTINGS_NAMESPACE, CostLogSettingsSchema)
      }
    })
  },
}
