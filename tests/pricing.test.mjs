import assert from 'node:assert/strict'
import test from 'node:test'
import {
  EFFECTIVE_AT_MS,
  EFFECTIVE_AT_MS_2,
  costLogProjection,
  familyOf,
  isOpenCodeGoModel,
  isOpenCodePaygModel,
  isOpenCodePeakAt,
  isOpenCodeProvider,
  isChineseHoliday,
  isOfficialDeepSeekModel,
  isPeakAt,
  opencodeGoPricePointAt,
  opencodePricePointAt,
  pricePointAt,
  usdPricePointAt,
} from '../lib/index.js'

const HOUR = 3_600_000

function event(type, seq, time, data) {
  return { type, seq, time, data }
}

function usage(inputTokens, outputTokens, cacheReadTokens = 0, cacheWriteTokens = 0) {
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }
}

test('新价格表生效时刻是北京时间 2026-08-17 00:00', () => {
  assert.equal(EFFECTIVE_AT_MS, Date.UTC(2026, 7, 16, 16))
  assert.equal(new Date(EFFECTIVE_AT_MS + 8 * HOUR).toISOString(), '2026-08-17T00:00:00.000Z')
})

test('峰谷判断按北京时间', () => {
  const bj = (day, hour, minute = 0) => Date.UTC(2026, 7, day, hour - 8, minute)
  assert.equal(isPeakAt(bj(17, 8, 59)), false)
  assert.equal(isPeakAt(bj(17, 9, 0)), true)
  assert.equal(isPeakAt(bj(17, 11, 59)), true)
  assert.equal(isPeakAt(bj(17, 12, 0)), false)
  assert.equal(isPeakAt(bj(17, 13, 59)), false)
  assert.equal(isPeakAt(bj(17, 14, 0)), true)
  assert.equal(isPeakAt(bj(17, 17, 59)), true)
  assert.equal(isPeakAt(bj(17, 18, 0)), false)
  assert.equal(isPeakAt(bj(18, 10, 0)), true)
})

test('生效前使用旧价格表，生效后使用峰谷价格表', () => {
  assert.deepEqual(pricePointAt('deepseek-v4-flash', EFFECTIVE_AT_MS - 1), {
    mode: 'legacy', inputHit: 0.02, inputMiss: 1, output: 2,
  })
  assert.deepEqual(pricePointAt('deepseek-v4-pro', EFFECTIVE_AT_MS - 1), {
    mode: 'legacy', inputHit: 0.025, inputMiss: 3, output: 6,
  })
  assert.deepEqual(pricePointAt('deepseek-v4-flash', Date.UTC(2026, 7, 17, 2)), {
    mode: 'peak', inputHit: 0.1, inputMiss: 3, output: 9,
  })
  assert.deepEqual(pricePointAt('deepseek-v4-flash', Date.UTC(2026, 7, 17, 4)), {
    mode: 'offpeak', inputHit: 0.05, inputMiss: 1.5, output: 4.5,
  })
  assert.deepEqual(pricePointAt('deepseek-v4-pro', Date.UTC(2026, 7, 17, 2)), {
    mode: 'peak', inputHit: 0.3, inputMiss: 9, output: 27,
  })
  assert.equal(pricePointAt('some-other-model', Date.UTC(2026, 7, 17, 2)), null)
})

test('只核验 DeepSeek 官方 provider 与完整 V4 模型名称', () => {
  assert.equal(familyOf('DeepSeek-V4-Flash'), 'flash')
  assert.equal(familyOf('DeepSeek-V4-Pro'), 'pro')
  assert.equal(familyOf('third-party/v4-flash'), null)
  assert.equal(familyOf('deepseek-v4-pro-preview'), null)
  assert.equal(isOfficialDeepSeekModel('deepseek-official', 'DeepSeek-V4-Flash'), true)
  assert.equal(isOfficialDeepSeekModel('third-party', 'deepseek-v4-flash'), false)
})

test('接受官方现行 Flash 模型名与仍被路由到 Flash 的旧名', () => {
  // 官方现行名（2026-09-10 起）。
  assert.equal(familyOf('deepseek-flash'), 'flash')
  // 已下线但按 Flash 价格计费的旧名（定价页脚注(1)）。
  assert.equal(familyOf('deepseek-v4-flash-vision-exp'), 'flash')
  assert.equal(isOfficialDeepSeekModel('deepseek-official', 'deepseek-flash'), true)
  assert.equal(isOfficialDeepSeekModel('deepseek-official', 'deepseek-v4-flash-vision-exp'), true)
  // 仍然不接受非官方的近似名。
  assert.equal(familyOf('deepseek-flash-preview'), null)
  assert.equal(familyOf('deepseek-v4-flash-vision'), null)
})

test('官方账号路由 deepseek-account 同样按官方价目表计价', () => {
  // 账号路由与 API Key 路由共用 transport 与模型目录，只是凭证不同（按量扣余额）。
  assert.equal(isOfficialDeepSeekModel('deepseek-account', 'deepseek-flash'), true)
  assert.equal(isOfficialDeepSeekModel('deepseek-account', 'deepseek-v4-pro'), true)
  assert.equal(isOfficialDeepSeekModel('DeepSeek-Account', 'deepseek-flash'), true)
  // 非官方 provider 即使模型名相同也不计价。
  assert.equal(isOfficialDeepSeekModel('deepseek-accountx', 'deepseek-flash'), false)
  assert.equal(isOfficialDeepSeekModel('third-party', 'deepseek-flash'), false)
})

test('账号路由的调用在投影里被计价（不再计入 unpricedTokens）', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 9, 8, 2) // 2026-10-08（周四）北京 10:00，高峰
  state = costLogProjection.apply(state, event('request/header', 0, at - 10, {
    header: { config: { provider: 'deepseek-account', model: 'deepseek-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/message', 1, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-account', model: 'deepseek-flash' } },
    usage: usage(1_000_000, 1_000_000),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 10) // 高峰未命中 2 + 输出 8
  assert.equal(value.complete, true)
  assert.equal(value.latest.rate.mode, 'peak')
  assert.equal(value.byModel[0].priced, true)
  assert.equal(value.byModel[0].provider, 'deepseek-account')
})

test('高峰时段仅限北京时间周一至周五，周末全天空闲', () => {
  const bj = (month, day, hour, minute = 0) => Date.UTC(2026, month, day, hour - 8, minute)
  // 2026-09-11 是周五：9:00-12:00 与 14:00-18:00 为高峰。
  assert.equal(isPeakAt(bj(8, 11, 9, 0)), true)
  assert.equal(isPeakAt(bj(8, 11, 11, 59)), true)
  assert.equal(isPeakAt(bj(8, 11, 12, 0)), false)
  assert.equal(isPeakAt(bj(8, 11, 14, 0)), true)
  assert.equal(isPeakAt(bj(8, 11, 17, 59)), true)
  assert.equal(isPeakAt(bj(8, 11, 18, 0)), false)
  // 2026-09-12 周六、2026-09-13 周日：即使在 9-12 / 14-18 之内也全部空闲。
  assert.equal(isPeakAt(bj(8, 12, 10, 0)), false)
  assert.equal(isPeakAt(bj(8, 13, 15, 0)), false)
  // 2026-09-14 周一恢复高峰。
  assert.equal(isPeakAt(bj(8, 14, 10, 0)), true)
})

test('中国法定节假日（含工作日）全天按空闲时段', () => {
  const bj = (month, day, hour, minute = 0) => Date.UTC(2026, month, day, hour - 8, minute)
  // 国庆 2026-10-01（周四）至 10-07（周三）全程空闲。
  assert.equal(isPeakAt(bj(9, 1, 10, 0)), false)
  assert.equal(isPeakAt(bj(9, 1, 15, 0)), false)
  assert.equal(isPeakAt(bj(9, 7, 10, 0)), false)
  // 中秋 2026-09-25（周五）至 09-27 全程空闲。
  assert.equal(isPeakAt(bj(8, 25, 10, 0)), false)
  // 节前 09-24（周四）、节后 10-08（周四）照常高峰；节间 10-07 23:59 之后翻篇。
  assert.equal(isPeakAt(bj(8, 24, 10, 0)), true)
  assert.equal(isPeakAt(bj(9, 8, 10, 0)), true)
  assert.equal(isPeakAt(Date.UTC(2026, 9, 7, 15, 59)), false) // 北京 10-07 23:59
  assert.equal(isPeakAt(Date.UTC(2026, 9, 8, 1, 0)), true) // 北京 10-08 09:00
  // 调休上班的周末（09-20 周日、10-10 周六）本就在周末规则下空闲。
  assert.equal(isPeakAt(bj(8, 20, 10, 0)), false)
  assert.equal(isPeakAt(bj(9, 10, 10, 0)), false)
})

test('节假日判定按北京时间日期，且只登记放假区间', () => {
  assert.equal(isChineseHoliday(Date.UTC(2026, 8, 25, 2)), true) // 北京 09-25 10:00
  assert.equal(isChineseHoliday(Date.UTC(2026, 9, 7, 2)), true) // 北京 10-07 10:00
  assert.equal(isChineseHoliday(Date.UTC(2026, 9, 7, 16)), false) // 北京 10-08 00:00
  assert.equal(isChineseHoliday(Date.UTC(2026, 8, 24, 2)), false) // 北京 09-24 10:00
  assert.equal(isChineseHoliday(Date.UTC(2026, 9, 10, 2)), false) // 北京 10-10 10:00（调休上班的周六）
})

test('节假日走空闲价卡，节前节后同一时刻走高峰价卡', () => {
  // 北京 10:00：10-01（节内）空闲，10-08（节后）高峰。
  assert.deepEqual(pricePointAt('deepseek-flash', Date.UTC(2026, 9, 1, 2)), {
    mode: 'offpeak', inputHit: 0.02, inputMiss: 1, output: 4,
  })
  assert.deepEqual(pricePointAt('deepseek-flash', Date.UTC(2026, 9, 8, 2)), {
    mode: 'peak', inputHit: 0.04, inputMiss: 2, output: 8,
  })
  assert.deepEqual(usdPricePointAt('deepseek-v4-pro', Date.UTC(2026, 9, 1, 2)), {
    mode: 'offpeak', inputHit: 0.022, inputMiss: 0.66, output: 1.98,
  })
})

test('2027 年法定节假日（含工作日）全天按空闲时段', () => {
  // 以下时刻均为北京时间 10:00（本应落在高峰窗口 9:00-12:00 内）。
  const at = (month, day) => Date.UTC(2027, month - 1, day, 2)
  // 元旦 01-01（周五）~ 01-03；节前 2026-12-31（周四）与节后 01-04（周一）高峰。
  assert.equal(isPeakAt(at(1, 1)), false)
  assert.equal(isPeakAt(at(1, 3)), false)
  assert.equal(isPeakAt(Date.UTC(2026, 11, 31, 2)), true)
  assert.equal(isPeakAt(at(1, 4)), true)
  // 春节 02-05（周五）~ 02-13（周六）；节前 02-04 与节后 02-15 高峰，
  // 02-14（周日）调休上班仍按周末规则空闲。
  assert.equal(isPeakAt(at(2, 5)), false)
  assert.equal(isPeakAt(at(2, 13)), false)
  assert.equal(isPeakAt(at(2, 4)), true)
  assert.equal(isPeakAt(at(2, 15)), true)
  assert.equal(isPeakAt(at(2, 14)), false)
  // 清明 04-03 ~ 04-05；节前 04-02、节后 04-06 高峰。
  assert.equal(isPeakAt(at(4, 3)), false)
  assert.equal(isPeakAt(at(4, 5)), false)
  assert.equal(isPeakAt(at(4, 2)), true)
  assert.equal(isPeakAt(at(4, 6)), true)
  // 劳动节 05-01 ~ 05-05；节前 04-30、节后 05-06 高峰；05-08（周六）调休上班仍空闲。
  assert.equal(isPeakAt(at(5, 1)), false)
  assert.equal(isPeakAt(at(5, 5)), false)
  assert.equal(isPeakAt(at(4, 30)), true)
  assert.equal(isPeakAt(at(5, 6)), true)
  assert.equal(isPeakAt(at(5, 8)), false)
  // 端午 06-09（周三）单日；节前 06-08、节后 06-10 高峰。
  assert.equal(isPeakAt(at(6, 9)), false)
  assert.equal(isPeakAt(at(6, 8)), true)
  assert.equal(isPeakAt(at(6, 10)), true)
  // 中秋 09-15（周三）单日；节前 09-14、节后 09-16 高峰；09-26（周日）调休上班仍空闲。
  assert.equal(isPeakAt(at(9, 15)), false)
  assert.equal(isPeakAt(at(9, 14)), true)
  assert.equal(isPeakAt(at(9, 16)), true)
  assert.equal(isPeakAt(at(9, 26)), false)
  // 国庆 10-01（周五）~ 10-07（周四）；节前 09-30、节后 10-08 高峰；
  // 10-09（周六）调休上班仍空闲。
  assert.equal(isPeakAt(at(10, 1)), false)
  assert.equal(isPeakAt(at(10, 7)), false)
  assert.equal(isPeakAt(at(9, 30)), true)
  assert.equal(isPeakAt(at(10, 8)), true)
  assert.equal(isPeakAt(at(10, 9)), false)
})

test('2027 年节假日判定覆盖七个放假区间且不误伤调休周末', () => {
  const bjDay = (month, day) => Date.UTC(2027, month - 1, day, 2) // 北京 10:00
  for (const [month, day] of [
    [1, 1], [1, 3],
    [2, 5], [2, 13],
    [4, 3], [4, 5],
    [5, 1], [5, 5],
    [6, 9],
    [9, 15],
    [10, 1], [10, 7],
  ]) {
    assert.equal(isChineseHoliday(bjDay(month, day)), true, `${month}-${day} 应为节假日`)
  }
  for (const [month, day] of [
    [1, 4], [2, 4], [2, 14], [4, 2], [4, 6],
    [5, 8], [6, 8], [9, 14], [10, 8], [10, 9],
  ]) {
    assert.equal(isChineseHoliday(bjDay(month, day)), false, `${month}-${day} 不应登记为节假日`)
  }
})

test('2026-09-10 04:00 UTC 起 Flash 使用降价后的新价卡', () => {
  assert.equal(EFFECTIVE_AT_MS_2, Date.UTC(2026, 8, 10, 4, 0, 0))
  // 同一高峰时刻（北京 10:00，周四/周五）跨越降价生效点：Flash 降价，Pro 不变。
  const beforeCut = Date.UTC(2026, 8, 9, 2) // 2026-09-09(周三) 北京 10:00，高峰
  const afterCut = Date.UTC(2026, 8, 11, 2) // 2026-09-11(周五) 北京 10:00，高峰
  assert.deepEqual(pricePointAt('deepseek-v4-flash', beforeCut), {
    mode: 'peak', inputHit: 0.1, inputMiss: 3, output: 9,
  })
  assert.deepEqual(pricePointAt('deepseek-v4-flash', afterCut), {
    mode: 'peak', inputHit: 0.04, inputMiss: 2, output: 8,
  })
  assert.deepEqual(pricePointAt('deepseek-v4-pro', beforeCut), {
    mode: 'peak', inputHit: 0.3, inputMiss: 9, output: 27,
  })
  assert.deepEqual(pricePointAt('deepseek-v4-pro', afterCut), {
    mode: 'peak', inputHit: 0.3, inputMiss: 9, output: 27,
  })
  // 空闲时段同样按时代取卡：北京 13:00（周四/周五）均空闲。
  assert.deepEqual(pricePointAt('deepseek-v4-flash', Date.UTC(2026, 8, 10, 5)), {
    mode: 'offpeak', inputHit: 0.02, inputMiss: 1, output: 4,
  })
  assert.deepEqual(pricePointAt('deepseek-v4-flash', Date.UTC(2026, 8, 8, 5)), {
    mode: 'offpeak', inputHit: 0.05, inputMiss: 1.5, output: 4.5,
  })
})

test('降价生效点前后一秒切换到对应价卡', () => {
  // 03:59:59.999 UTC = 北京 11:59:59.999（周四）→ 高峰 + 降价前价卡。
  assert.deepEqual(pricePointAt('deepseek-flash', EFFECTIVE_AT_MS_2 - 1), {
    mode: 'peak', inputHit: 0.1, inputMiss: 3, output: 9,
  })
  // 04:00:00 UTC = 北京 12:00 → 空闲 + 降价后价卡。
  assert.deepEqual(pricePointAt('deepseek-flash', EFFECTIVE_AT_MS_2), {
    mode: 'offpeak', inputHit: 0.02, inputMiss: 1, output: 4,
  })
})

test('美元价卡同样按时代切换，Flash 降价后为官方 USD 报价', () => {
  const beforeCut = Date.UTC(2026, 8, 9, 2) // 北京 10:00 高峰
  const afterCut = Date.UTC(2026, 8, 11, 2) // 北京 10:00 高峰
  assert.deepEqual(usdPricePointAt('deepseek-v4-flash', beforeCut), {
    mode: 'peak', inputHit: 0.014, inputMiss: 0.44, output: 1.32,
  })
  assert.deepEqual(usdPricePointAt('deepseek-v4-flash', afterCut), {
    mode: 'peak', inputHit: 0.006, inputMiss: 0.3, output: 1.2,
  })
  assert.deepEqual(usdPricePointAt('deepseek-flash', Date.UTC(2026, 8, 10, 5)), {
    mode: 'offpeak', inputHit: 0.003, inputMiss: 0.15, output: 0.6,
  })
  assert.deepEqual(usdPricePointAt('deepseek-v4-pro', afterCut), {
    mode: 'peak', inputHit: 0.044, inputMiss: 1.32, output: 3.96,
  })
})

test('会话投影把 usage 折叠为人民币成本', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 7, 17, 4) // 北京 12:00，空闲
  state = costLogProjection.apply(state, event('request/header', 0, at - 10, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/message', 1, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' } },
    usage: usage(1_000_000, 1_000_000, 0, 0),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 6) // 1.5 输入 + 4.5 输出
  assert.equal(value.complete, true)
  assert.equal(value.tokens.inputTokens, 1_000_000)
  assert.equal(value.tokens.outputTokens, 1_000_000)
  assert.equal(value.byModel.length, 1)
  assert.equal(value.latest.rate.mode, 'offpeak')
})

test('同一步 usage chunk 与 assistant/message 只计一次', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 7, 17, 4, 0, 10) // 北京 12:00:10，空闲
  state = costLogProjection.apply(state, event('request/header', 0, at - 20, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-pro' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/chunk', 1, at - 10, {
    turn: 1,
    step: 1,
    chunk: { type: 'usage', usage: usage(500_000, 100_000, 200_000, 0) },
  }))
  const early = costLogProjection.wire.view(state)
  // 未命中 500K*4.5 + 命中 200K*0.15 + 输出 100K*13.5 = 2.25 + 0.03 + 1.35
  assert.equal(early.cost, 3.63)
  state = costLogProjection.apply(state, event('assistant/message', 2, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-pro' } },
    usage: usage(500_000, 100_000, 200_000, 0),
  }))
  assert.equal(costLogProjection.wire.view(state).cost, 3.63)
})

test('同一路径后续 usage 替换早期样本', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 7, 17, 4)
  state = costLogProjection.apply(state, event('request/header', 0, at - 20, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/chunk', 1, at - 10, {
    turn: 1,
    step: 1,
    chunk: { type: 'usage', usage: usage(100, 0, 0, 0) },
  }))
  state = costLogProjection.apply(state, event('assistant/message', 2, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' } },
    usage: usage(1_000_000, 1_000_000, 0, 0),
  }))
  assert.equal(costLogProjection.wire.view(state).cost, 6)
})

test('未识别模型不猜价格并标记 complete=false', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 7, 17, 4)
  state = costLogProjection.apply(state, event('assistant/message', 1, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'pi-ai', model: 'claude-opus' } },
    usage: usage(1000, 2000, 0, 0),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 0)
  assert.equal(value.complete, false)
  assert.equal(value.byModel[0].priced, false)
  assert.equal(value.byModel[0].tokens.inputTokens, 1000)
})

test('第三方 provider 使用同名模型也不套用官方价格', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 7, 17, 4)
  state = costLogProjection.apply(state, event('assistant/message', 1, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'third-party', model: 'deepseek-v4-pro' } },
    usage: usage(1_000_000, 1_000_000),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 0)
  assert.equal(value.complete, false)
  assert.equal(value.byModel[0].provider, 'third-party')
  assert.equal(value.byModel[0].priced, false)
})

test('交错步骤的最终 usage 分别替换各自的早期样本', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 7, 17, 4)
  state = costLogProjection.apply(state, event('request/header', 0, at - 100, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/chunk', 1, at, {
    turn: 1, step: 1, chunk: { type: 'usage', usage: usage(1_000_000, 1_000_000) },
  }))
  state = costLogProjection.apply(state, event('assistant/message', 2, at + 1, {
    turn: 1,
    step: 2,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' } },
    usage: usage(1_000_000, 1_000_000),
  }))
  state = costLogProjection.apply(state, event('assistant/message', 3, at + 2, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' } },
    usage: usage(2_000_000, 2_000_000),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 18)
  assert.equal(value.tokens.inputTokens, 3_000_000)
  assert.equal(value.tokens.outputTokens, 3_000_000)
})

test('跨峰谷边界的请求使用 step/start 时的价格', () => {
  let state = costLogProjection.init()
  const started = Date.UTC(2026, 7, 17, 3, 59) // 北京 11:59，高峰
  const completed = Date.UTC(2026, 7, 17, 4, 1) // 北京 12:01，空闲
  state = costLogProjection.apply(state, event('request/header', 0, started - 10, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('step/start', 1, started, { turn: 1, step: 1 }))
  state = costLogProjection.apply(state, event('assistant/message', 2, completed, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' } },
    usage: usage(1_000_000, 1_000_000),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 12)
  assert.equal(value.latest.time, started)
  assert.equal(value.latest.rate.mode, 'peak')
})

test('美元价格表使用 DeepSeek 官方 USD 报价', () => {
  assert.deepEqual(usdPricePointAt('deepseek-v4-flash', EFFECTIVE_AT_MS - 1), {
    mode: 'legacy', inputHit: 0.0028, inputMiss: 0.14, output: 0.28,
  })
  assert.deepEqual(usdPricePointAt('deepseek-v4-pro', EFFECTIVE_AT_MS - 1), {
    mode: 'legacy', inputHit: 0.003625, inputMiss: 0.435, output: 0.87,
  })
  assert.deepEqual(usdPricePointAt('deepseek-v4-flash', Date.UTC(2026, 7, 17, 2)), {
    mode: 'peak', inputHit: 0.014, inputMiss: 0.44, output: 1.32,
  })
  assert.deepEqual(usdPricePointAt('deepseek-v4-flash', Date.UTC(2026, 7, 17, 4)), {
    mode: 'offpeak', inputHit: 0.007, inputMiss: 0.22, output: 0.66,
  })
  assert.deepEqual(usdPricePointAt('deepseek-v4-pro', Date.UTC(2026, 7, 17, 2)), {
    mode: 'peak', inputHit: 0.044, inputMiss: 1.32, output: 3.96,
  })
  assert.equal(usdPricePointAt('some-other-model', Date.UTC(2026, 7, 17, 2)), null)
  assert.deepEqual(pricePointAt('deepseek-v4-flash', Date.UTC(2026, 7, 17, 2), 'USD'), {
    mode: 'peak', inputHit: 0.014, inputMiss: 0.44, output: 1.32,
  })
})

test('会话投影同时输出人民币与美元成本', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 7, 17, 4) // 北京 12:00，空闲
  state = costLogProjection.apply(state, event('request/header', 0, at - 10, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/message', 1, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' } },
    usage: usage(1_000_000, 1_000_000, 0, 0),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 6) // 1.5 + 4.5 元
  assert.equal(value.costUsd, 0.88) // 0.22 + 0.66 美元
  assert.equal(value.currency, 'CNY')
  assert.equal(value.latest.rate.mode, 'offpeak')
  assert.equal(value.latest.rateUsd.mode, 'offpeak')
  assert.equal(value.byModel[0].costUsd, 0.88)
})

test('投影对降价后的请求按新价卡折叠（官方现行价）', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 8, 11, 5) // 2026-09-11(周五) 北京 13:00，空闲
  state = costLogProjection.apply(state, event('request/header', 0, at - 10, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/message', 1, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-flash' } },
    usage: usage(1_000_000, 1_000_000, 0, 0),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 5) // 空闲未命中 1 + 输出 4 元
  assert.equal(value.costUsd, 0.75) // 0.15 + 0.6 美元
  assert.equal(value.complete, true)
  assert.equal(value.latest.rate.mode, 'offpeak')
  assert.equal(value.byModel[0].model, 'deepseek-flash')
})

test('同一会话跨降价点：前段用旧价卡、后段用新价卡', () => {
  let state = costLogProjection.init()
  const early = Date.UTC(2026, 8, 9, 2) // 周三 北京 10:00，高峰，降价前
  const late = Date.UTC(2026, 8, 11, 2) // 周五 北京 10:00，高峰，降价后
  state = costLogProjection.apply(state, event('request/header', 0, early - 10, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('step/start', 1, early, { turn: 1, step: 1 }))
  state = costLogProjection.apply(state, event('assistant/message', 2, early, {
    turn: 1,
    step: 1,
    usage: usage(0, 1_000_000), // 纯输出 1M
  }))
  // 换了模型名与时刻：新一步用降价后价卡。
  state = costLogProjection.apply(state, event('step/start', 3, late, { turn: 1, step: 2 }))
  state = costLogProjection.apply(state, event('assistant/message', 4, late, {
    turn: 1,
    step: 2,
    usage: usage(0, 1_000_000),
  }))
  const value = costLogProjection.wire.view(state)
  // 降价前高峰输出 9 元/M + 降价后高峰输出 8 元/M
  assert.equal(value.cost, 17)
  assert.equal(value.latest.rate.inputHit, 0.04) // 最近一次走新价卡
})

test('节假日高峰窗口内的请求按空闲价折叠', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2026, 9, 1, 2) // 2026-10-01（国庆）北京 10:00，本应是高峰窗口
  state = costLogProjection.apply(state, event('request/header', 0, at - 10, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/message', 1, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-flash' } },
    usage: usage(1_000_000, 1_000_000),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 5) // 空闲：未命中 1 + 输出 4 元
  assert.equal(value.costUsd, 0.75)
  assert.equal(value.latest.rate.mode, 'offpeak')
})

test('2027 年元旦高峰窗口内的请求按空闲价折叠', () => {
  let state = costLogProjection.init()
  const at = Date.UTC(2027, 0, 1, 2) // 2027-01-01（元旦，周五）北京 10:00，本应是高峰窗口
  state = costLogProjection.apply(state, event('request/header', 0, at - 10, {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-flash' }, reason: 'initial' },
  }))
  state = costLogProjection.apply(state, event('assistant/message', 1, at, {
    turn: 1,
    step: 1,
    message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-flash' } },
    usage: usage(1_000_000, 1_000_000),
  }))
  const value = costLogProjection.wire.view(state)
  assert.equal(value.cost, 5) // 空闲：未命中 1 + 输出 4 元
  assert.equal(value.costUsd, 0.75)
  assert.equal(value.latest.rate.mode, 'offpeak')
})

function pricedStep(state, { provider, model, at, usage: u, turn, step }) {
  let next = costLogProjection.apply(state, event('request/header', 0, at - 10, {
    header: { config: { provider, model }, reason: 'initial' },
  }))
  next = costLogProjection.apply(next, event('step/start', 1, at, { turn, step }))
  next = costLogProjection.apply(next, event('assistant/message', 2, at, {
    turn,
    step,
    message: { source: { kind: 'model', provider, model } },
    usage: u,
  }))
  return next
}

test('OpenCode Go 价目：空闲基础价，工作日高峰 2 倍且不排除中国法定节假日', () => {
  // 2027-01-01（周五，元旦）北京 10:00 = UTC 02:00：OpenCode 的 multipliers 只看
  // UTC 星期与小时，不排除中国法定节假日，因此按高峰计。
  assert.equal(isOpenCodePeakAt(Date.UTC(2027, 0, 1, 2)), true)
  assert.deepEqual(opencodeGoPricePointAt('deepseek-v4.1-flash', Date.UTC(2027, 0, 1, 2)), {
    mode: 'peak', inputHit: 0.006, inputMiss: 0.3, output: 1.2,
  })
  assert.deepEqual(opencodeGoPricePointAt('deepseek-v4.1-flash-fast', Date.UTC(2027, 0, 1, 6)), {
    mode: 'peak', inputHit: 0.012, inputMiss: 0.6, output: 2.4,
  })
  assert.deepEqual(opencodeGoPricePointAt('deepseek-v4-pro', Date.UTC(2027, 0, 1, 2)), {
    mode: 'peak', inputHit: 0.044, inputMiss: 1.32, output: 3.96,
  })
  // 北京 20:00（UTC 12:00）为空闲时段，输出/未命中/命中按基础价。
  assert.deepEqual(opencodeGoPricePointAt('deepseek-v4.1-flash', Date.UTC(2027, 0, 1, 12)), {
    mode: 'offpeak', inputHit: 0.003, inputMiss: 0.15, output: 0.6,
  })
  assert.deepEqual(opencodeGoPricePointAt('deepseek-v4.1-flash-fast', Date.UTC(2027, 0, 1, 12)), {
    mode: 'offpeak', inputHit: 0.006, inputMiss: 0.3, output: 1.2,
  })
  assert.deepEqual(opencodeGoPricePointAt('deepseek-v4-pro', Date.UTC(2027, 0, 1, 12)), {
    mode: 'offpeak', inputHit: 0.022, inputMiss: 0.66, output: 1.98,
  })
  // 边界：UTC 周一至周五 [01:00,04:00) 与 [06:00,10:00) 高峰；其余与周末空闲。
  const at = (h, m = 0, day = 1) => Date.UTC(2027, 0, day, h, m)
  assert.equal(isOpenCodePeakAt(at(0, 59)), false)
  assert.equal(isOpenCodePeakAt(at(1, 0)), true)
  assert.equal(isOpenCodePeakAt(at(3, 59)), true)
  assert.equal(isOpenCodePeakAt(at(4, 0)), false)
  assert.equal(isOpenCodePeakAt(at(5, 59)), false)
  assert.equal(isOpenCodePeakAt(at(6, 0)), true)
  assert.equal(isOpenCodePeakAt(at(9, 59)), true)
  assert.equal(isOpenCodePeakAt(at(10, 0)), false)
  assert.equal(isOpenCodePeakAt(Date.UTC(2027, 0, 2, 2)), false) // 周六
  assert.equal(isOpenCodePeakAt(Date.UTC(2027, 0, 3, 2)), false) // 周日
  assert.equal(opencodeGoPricePointAt('unknown-model', Date.UTC(2027, 0, 1, 2)), null)
})

test('OpenCode 按量价目：固定 USD 价、无峰谷倍率，含免费模型', () => {
  const peak = Date.UTC(2027, 0, 1, 2)
  const offpeak = Date.UTC(2027, 0, 1, 12)
  assert.deepEqual(opencodePricePointAt('deepseek-v4.1-flash', offpeak), {
    mode: 'flat', inputHit: 0.0024, inputMiss: 0.12, output: 0.48,
  })
  // 同一模型在高峰时刻仍为同一个固定价。
  assert.deepEqual(opencodePricePointAt('deepseek-v4.1-flash', peak), {
    mode: 'flat', inputHit: 0.0024, inputMiss: 0.12, output: 0.48,
  })
  assert.deepEqual(opencodePricePointAt('deepseek-v4.1-flash-fast', peak), {
    mode: 'flat', inputHit: 0.012, inputMiss: 0.6, output: 1.2,
  })
  assert.deepEqual(opencodePricePointAt('deepseek-v4.1-flash-ultra-fast', peak), {
    mode: 'flat', inputHit: 0.024, inputMiss: 1.2, output: 4.8,
  })
  assert.deepEqual(opencodePricePointAt('deepseek-v4-pro', peak), {
    mode: 'flat', inputHit: 0.145, inputMiss: 1.74, output: 3.48,
  })
  assert.deepEqual(opencodePricePointAt('deepseek-v4.1-flash-free', peak), {
    mode: 'flat', inputHit: 0, inputMiss: 0, output: 0,
  })
  assert.equal(opencodePricePointAt('deepseek-v4.1-flash-ultra-fastx', peak), null)
})

test('OpenCode provider 与模型归类的边界', () => {
  assert.equal(isOpenCodeGoModel('opencode-go', 'deepseek-v4.1-flash'), true)
  assert.equal(isOpenCodeGoModel('opencode-go', 'deepseek-v4.1-flash-fast'), true)
  assert.equal(isOpenCodeGoModel('opencode-go', 'deepseek-v4-pro'), true)
  assert.equal(isOpenCodeGoModel('opencode-go', 'deepseek-v4.1-flash-free'), false)
  assert.equal(isOpenCodeGoModel('opencode-go', 'deepseek-chat'), false)
  assert.equal(isOpenCodePaygModel('opencode', 'deepseek-v4.1-flash'), true)
  assert.equal(isOpenCodePaygModel('opencode', 'deepseek-v4.1-flash-ultra-fast'), true)
  assert.equal(isOpenCodePaygModel('opencode', 'deepseek-v4.1-flash-free'), true)
  assert.equal(isOpenCodePaygModel('opencode', 'deepseek-v4.1-flash-fast'), true)
  assert.equal(isOpenCodePaygModel('opencode', 'deepseek-v4-pro'), true)
  assert.equal(isOpenCodePaygModel('opencode-go', 'deepseek-v4.1-flash'), false)
  assert.equal(isOpenCodeGoModel('opencode', 'deepseek-v4.1-flash'), false)
  assert.equal(isOpenCodePaygModel('opencode', 'gpt-6'), false)
  assert.equal(isOpenCodeGoModel('opencode-go2', 'deepseek-v4.1-flash'), false)
  assert.equal(isOpenCodeProvider('opencode'), true)
  assert.equal(isOpenCodeProvider('opencode-go'), true)
  assert.equal(isOpenCodeProvider('opencode-other'), false)
  assert.equal(isOpenCodeProvider('deepseek-official'), false)
})

test('OpenCode Go 投影：按官方月限额折算百分比（三档）', () => {
  // 2027-01-01（周五）北京 20:00（UTC 12:00）空闲。
  const at = Date.UTC(2027, 0, 1, 12)
  const state = pricedStep(costLogProjection.init(), {
    provider: 'opencode-go', model: 'deepseek-v4.1-flash', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 1,
  })
  const value = costLogProjection.wire.view(state)
  // 空闲：$0.15 输入 + $0.60 输出 = $0.75；收入单位是额度美元，不产生 CNY 现金费用。
  assert.equal(value.cost, 0)
  assert.equal(value.costUsd, 0.75)
  assert.equal(value.mode, 'quota')
  assert.equal(value.hasOpenCode, true)
  assert.equal(value.complete, true)
  assert.equal(value.quota.usageUsd, 0.75)
  // Flash 月限额：Go $100 / Go Plus $200 / Go Teams $105。
  assert.equal(value.quota.percentByPlan.go, 0.75)
  assert.equal(value.quota.percentByPlan['go-plus'], 0.375)
  assert.equal(value.quota.percentByPlan['go-teams'], 0.7142857143)
  assert.equal(value.byModel[0].priced, true)
  assert.equal(value.latest.billing, 'opencode-go')
  assert.equal(value.latest.rate, null)
  assert.equal(value.latest.rateUsd.mode, 'offpeak')
})

test('OpenCode Go 投影：同一会话跨模型共用额度，百分比按各自月限额相加', () => {
  const at = Date.UTC(2027, 0, 1, 12) // 空闲
  let state = costLogProjection.init()
  state = pricedStep(state, {
    provider: 'opencode-go', model: 'deepseek-v4.1-flash', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 1,
  }) // $0.75，Go 额度 0.75%
  state = pricedStep(state, {
    provider: 'opencode-go', model: 'deepseek-v4-pro', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 2,
  }) // $0.66 + $1.98 = $2.64；Go $15 月限额 -> 17.6%
  const value = costLogProjection.wire.view(state)
  assert.equal(value.costUsd, 3.39)
  assert.equal(value.mode, 'quota')
  assert.equal(value.quota.usageUsd, 3.39)
  assert.equal(value.quota.percentByPlan.go, 18.35)
  assert.equal(value.quota.percentByPlan['go-plus'], 4.775)
  assert.equal(value.quota.percentByPlan['go-teams'], 13.9142857143)
})

test('OpenCode 按量投影：按 USD 金额计费，免费模型零价且完整计价', () => {
  const at = Date.UTC(2027, 0, 1, 2) // 高峰时段，但按量价无倍率
  let state = pricedStep(costLogProjection.init(), {
    provider: 'opencode', model: 'deepseek-v4.1-flash', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 1,
  })
  let value = costLogProjection.wire.view(state)
  // 按量：$0.12 输入 + $0.48 输出 = $0.60，不随峰谷变化。
  assert.equal(value.costUsd, 0.6)
  assert.equal(value.cost, 0)
  assert.equal(value.mode, 'money')
  assert.equal(value.hasOpenCode, true)
  assert.equal(value.complete, true)
  assert.equal(value.quota.usageUsd, 0)
  assert.equal(value.byModel[0].priced, true)
  assert.equal(value.latest.billing, 'opencode')
  assert.equal(value.latest.rateUsd.mode, 'flat')

  state = pricedStep(costLogProjection.init(), {
    provider: 'opencode', model: 'deepseek-v4.1-flash-free', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 1,
  })
  value = costLogProjection.wire.view(state)
  assert.equal(value.costUsd, 0)
  assert.equal(value.cost, 0)
  assert.equal(value.complete, true)
  assert.equal(value.mode, 'money')
  assert.equal(value.byModel[0].priced, true)
  assert.equal(value.latest.rateUsd.output, 0)
})

test('模型混用：额度制 + 按量时优先按金额，金额合并两者', () => {
  const at = Date.UTC(2027, 0, 1, 12) // 空闲
  let state = costLogProjection.init()
  state = pricedStep(state, {
    provider: 'opencode-go', model: 'deepseek-v4.1-flash', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 1,
  }) // 额度等值 $0.75
  state = pricedStep(state, {
    provider: 'opencode', model: 'deepseek-v4.1-flash', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 2,
  }) // 按量 $0.60
  const value = costLogProjection.wire.view(state)
  assert.equal(value.mode, 'money')
  assert.equal(value.hasOpenCode, true)
  assert.equal(value.costUsd, 1.35)
  assert.equal(value.cost, 0)
  assert.equal(value.complete, true)
  assert.equal(value.quota.usageUsd, 0.75)
  assert.equal(value.quota.percentByPlan.go, 0.75)
})

test('模型混用：OpenCode Go + 官方直连时优先按金额（USD 合并两者）', () => {
  const at = Date.UTC(2027, 0, 1, 12) // 空闲（也是 2027 元旦，对官方直连为空闲）
  let state = costLogProjection.init()
  state = pricedStep(state, {
    provider: 'opencode-go', model: 'deepseek-v4.1-flash', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 1,
  }) // 额度等值 $0.75
  state = pricedStep(state, {
    provider: 'deepseek-official', model: 'deepseek-flash', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 2,
  }) // 官方直连空闲：CNY 5 元；USD $0.15 + $0.60 = $0.75
  const value = costLogProjection.wire.view(state)
  assert.equal(value.mode, 'money')
  assert.equal(value.hasOpenCode, true)
  assert.equal(value.cost, 5)
  assert.equal(value.costUsd, 1.5)
  assert.equal(value.complete, true)
  assert.equal(value.quota.usageUsd, 0.75)
})

test('未知 OpenCode 模型不猜价并计入未计价', () => {
  const at = Date.UTC(2027, 0, 1, 2)
  const state = pricedStep(costLogProjection.init(), {
    provider: 'opencode', model: 'gpt-6', at,
    usage: usage(1_000_000, 1_000_000), turn: 1, step: 1,
  })
  const value = costLogProjection.wire.view(state)
  assert.equal(value.mode, 'money')
  assert.equal(value.hasOpenCode, true)
  assert.equal(value.complete, false)
  assert.equal(value.costUsd, 0)
  assert.equal(value.quota.usageUsd, 0)
  assert.equal(value.byModel[0].priced, false)
})
