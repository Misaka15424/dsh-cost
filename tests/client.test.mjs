// 客户端 bundle 契约测试：在 Node 里按 DSH 客户端模块系统的形状加载 bundle，
// 并用一个「迷你 SlotCore」复核注册语义。
//
// 这里刻意复刻真实 SlotCore 的 kind 规则（list 必须有 id、keyed 必须有 key）：
// DSH 0.1.5 起 `settings.plugin.item` 由 list 变成按设置命名空间索引的 keyed 槽，
// 旧写法不带 key 会在注册时抛错并连带整个客户端插件加载失败，徽标一起消失。
// 该规则留在测试里，退化会立刻失败。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const MANIFEST = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

const SLOT_KINDS = {
  'conversation.input.right': 'list',
  'settings.general.item': 'list',
  // 历史插槽：现行 DSH 已是 keyed。保留声明即锁定回归。
  'settings.plugin.item': 'keyed',
}

const READY_USD = { status: 'ready', value: { currency: 'USD' }, writable: true }
const READY_CNY = { status: 'ready', value: { currency: 'CNY' }, writable: true }
const READY_GO_PLUS = { status: 'ready', value: { currency: 'CNY', goPlan: 'go-plus' }, writable: true }
const UNAVAILABLE = { status: 'unavailable', value: undefined, writable: false }

function createReact() {
  return {
    createElement(type, props) {
      return { type, props: props || {}, children: Array.prototype.slice.call(arguments, 2) }
    },
    useSyncExternalStore(_subscribe, getSnapshot) {
      return getSnapshot()
    },
    useState(initial) {
      return [initial, () => {}]
    },
  }
}

/** 迷你 SlotRegistry：只实现 bundle 用到的 inject/register 与 kind 校验。 */
function createSlots() {
  const registrations = []
  return {
    registrations,
    inject(name, callback) {
      assert.equal(typeof name, 'string')
      callback()
    },
    register(options, component) {
      const kind = SLOT_KINDS[options.name]
      assert.ok(kind !== undefined, `注册到未声明的插槽: ${options.name}`)
      if (kind === 'list') assert.ok(options.id !== undefined, `list 槽 ${options.name} 需要 id`)
      if (kind === 'keyed') assert.ok(options.key !== undefined, `keyed 槽 ${options.name} 需要 key`)
      registrations.push({ name: options.name, options, component })
      return () => {}
    },
    faceOf(name) {
      const found = registrations.find((entry) => entry.name === name)
      assert.ok(found !== undefined, `未注册插槽 ${name}`)
      return found
    },
  }
}

/**
 * 迷你设置后端：
 * - `configForms`（DSH 0.2+，按 profile 条目 id 取 volatile 配置表单）；
 * - `settingsScope`（DSH 0.1.5 及以前，按命名空间绑定用户设置文档）；
 * - `none`：两者都缺席，设置行注册后应自行渲染 null；
 * - `late`：configForms 在 apply 之后才出现（0.2 里 ui-settings 可能晚于本插件），
 *   用 inject 回调模拟它上线。
 */
function createHarness({ backend = 'configForms', snapshot = READY_USD } = {}) {
  const slots = createSlots()
  const dictionaries = []
  const writes = []
  const requested = []
  const lateInjections = []
  let attached = backend !== 'late'
  const scope = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    set: (field, value) => {
      writes.push([field, value])
      return Promise.resolve()
    },
  }
  const configForms = {
    get(namespace) {
      requested.push(namespace)
      return scope
    },
  }
  const ctx = {
    get(name) {
      if (name === 'slots') return slots
      if (name === 'locale') {
        return {
          register(ns, dicts) {
            dictionaries.push({ ns, dicts })
            return () => {}
          },
          bind: (ns) => (key) => `${ns}.${key}`,
        }
      }
      if (name === 'configForms') {
        if (backend === 'configForms') return configForms
        if (backend === 'late' && attached) return configForms
        return undefined
      }
      if (name === 'settingsScope' && backend === 'settingsScope') {
        return {
          bind(spec) {
            requested.push(spec.namespace)
            return scope
          },
        }
      }
      return undefined
    },
    inject(names, callback) {
      if (names.includes('configForms')) lateInjections.push(callback)
    },
    effect(callback) {
      const disposer = callback()
      return typeof disposer === 'function' ? disposer : () => {}
    },
  }
  /** 模拟 ui-settings 上线：configForms 出现并触发等待中的 inject 回调。 */
  const startConfigForms = () => {
    attached = true
    for (const callback of lateInjections.splice(0)) callback(ctx)
  }
  return { ctx, slots, dictionaries, writes, requested, startConfigForms }
}

async function loadBundle({ dateNow } = {}) {
  const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  let handoff
  const window = {
    __ModuleLoader__: {
      load(registration) {
        handoff = registration
      },
    },
  }
  const document = {
    createElement: () => ({ dataset: {}, parentNode: null, textContent: '' }),
    head: { appendChild() {} },
  }
  const sandbox = { window, document, console }
  if (dateNow !== undefined) {
    // 只冻结 Date.now()，构造与解析仍走真实实现。
    sandbox.Date = class extends Date {
      static now() { return dateNow }
    }
  }
  vm.runInNewContext(code, sandbox)
  return handoff
}

function createPlugin(handoff) {
  return handoff.factory((id) => {
    if (id === 'react') return createReact()
    if (id === '@deepseek-ai/dsh-client-ui-primitives') {
      return {
        Tooltip: function Tooltip() {},
        Menu: function Menu() {},
        IconChevronDownOutlineRegular: function IconChevronDownOutlineRegular() {},
      }
    }
    throw new Error(`客户端 bundle 依赖了非平台模块: ${id}`)
  })
}

/** 组件 props = 注入面 + 框架标准座；这里按渲染器的合成顺序拼装。 */
function composeProps(face, standard) {
  return { ...face, ...standard }
}

/** React 的 children 可变参数：单个数组实参要展平一层再断言。 */
function childrenOf(node) {
  const out = []
  for (const child of node.children) {
    if (Array.isArray(child)) out.push(...child)
    else out.push(child)
  }
  return out
}

function amountText(tree) {
  return tree.children[0].children[0].children[0]
}

test('bundle 以包名注册，且只依赖平台 seed 模块', async () => {
  const handoff = await loadBundle()
  assert.equal(handoff.id, MANIFEST.name)
  assert.equal(typeof handoff.factory, 'function')

  const plugin = createPlugin(handoff)
  assert.equal(typeof plugin.apply, 'function')
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])
})

test('manifest 声明的客户端注入是字符串数组并覆盖所用插槽的宿主包', () => {
  const inject = MANIFEST.dsh.client.inject
  assert.ok(Array.isArray(inject) && inject.every((id) => typeof id === 'string'))
  for (const required of [
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-ui-settings-general',
    '@deepseek-ai/dsh-client-ui-primitives',
  ]) {
    assert.ok(inject.includes(required), `manifest 缺少 ${required}`)
  }
})

test('注册 list 槽（徽标 + 货币行 + Go 套餐行），不再触碰 keyed 的 settings.plugin.item', async () => {
  const { ctx, slots, dictionaries } = createHarness()
  createPlugin(await loadBundle()).apply(ctx)

  const names = slots.registrations.map((entry) => entry.name)
  assert.deepEqual(names, ['conversation.input.right', 'settings.general.item', 'settings.general.item'])
  assert.ok(!names.includes('settings.plugin.item'))

  const badge = slots.faceOf('conversation.input.right')
  assert.equal(badge.options.id, 'cost-log')
  assert.equal(badge.options.order, 40)
  assert.equal(badge.options.locale, 'costLog')
  assert.equal(typeof badge.options.label, 'function')

  const row = slots.faceOf('settings.general.item')
  assert.equal(row.options.id, 'cost-log-currency')
  assert.equal(row.options.order, 30)
  assert.equal(row.options.locale, 'costLog')
  const planRow = slots.registrations.find((entry) => entry.options.id === 'cost-log-goplan')
  assert.ok(planRow !== undefined)
  assert.equal(planRow.name, 'settings.general.item')
  assert.equal(planRow.options.order, 31)
  assert.equal(planRow.options.locale, 'costLog')

  // 两行文案共用 costLog 命名空间，中英字典键必须一一对应。
  assert.equal(dictionaries.length, 1)
  assert.equal(dictionaries[0].ns, 'costLog')
  assert.deepEqual(
    Object.keys(dictionaries[0].dicts.zh).sort(),
    Object.keys(dictionaries[0].dicts.en).sort(),
  )
})

test('DSH 0.2+ 经 configForms 按条目 id 取表单（货币行照常注册）', async () => {
  const { ctx, slots, requested, writes } = createHarness()
  createPlugin(await loadBundle()).apply(ctx)

  assert.deepEqual(requested, ['cost-log'])
  const row = slots.faceOf('settings.general.item')
  const tree = row.component(composeProps(row.options.inject(), { t: (key) => key }))
  const menu = menuOf(tree)
  assert.equal(menu.props.selectedId, 'USD')
  menu.props.onSelect('CNY')
  assert.deepEqual(writes, [['currency', 'CNY']])
})

test('缺少设置服务时徽标照常，设置行注册但自行渲染 null', async () => {
  const { ctx, slots } = createHarness({ backend: 'none' })
  createPlugin(await loadBundle()).apply(ctx)

  assert.deepEqual(
    slots.registrations.map((entry) => entry.name),
    ['conversation.input.right', 'settings.general.item', 'settings.general.item'],
  )

  const badge = slots.faceOf('conversation.input.right')
  const view = { complete: true, cost: 6, costUsd: 0.84, tokens: {}, byModel: [], latest: null }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(tree), '¥6.00')

  const row = slots.faceOf('settings.general.item')
  assert.equal(row.component(composeProps(row.options.inject(), { t: (key) => key })), null)
  const planRow = slots.registrations.find((entry) => entry.options.id === 'cost-log-goplan')
  assert.equal(planRow.component(composeProps(planRow.options.inject(), { t: (key) => key })), null)
})

test('设置服务晚于插件就绪时，货币行仍会出现（0.2 的 ui-settings 顺序）', async () => {
  const { ctx, slots, startConfigForms, writes } = createHarness({ backend: 'late' })
  createPlugin(await loadBundle()).apply(ctx)

  // 服务尚未上线：注入面给不可用快照，行不渲染。
  const row = slots.faceOf('settings.general.item')
  const before = row.component(composeProps(row.options.inject(), { t: (key) => key }))
  assert.equal(before, null)

  // ui-settings 上线后：注入面接上真实表单，同一行立刻渲染出来。
  startConfigForms()
  const after = row.component(composeProps(row.options.inject(), { t: (key) => key }))
  const menu = menuOf(after)
  assert.equal(menu.props.selectedId, 'USD')

  menu.props.onSelect('CNY')
  assert.deepEqual(writes, [['currency', 'CNY']])
})

test('DSH 0.1.5 的 settingsScope 后端仍可用（旧版本回退路径）', async () => {
  const { ctx, slots, requested } = createHarness({ backend: 'settingsScope', snapshot: READY_CNY })
  createPlugin(await loadBundle()).apply(ctx)

  assert.deepEqual(requested, ['cost-log'])
  const badge = slots.faceOf('conversation.input.right')
  const view = { complete: true, cost: 6, costUsd: 0.84, tokens: {}, byModel: [], latest: null }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(tree), '¥6.00')
})

test('最近一次调用不在计价范围内时，提示显式标注「未计价模型」', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_CNY })
  createPlugin(await loadBundle()).apply(ctx)

  const badge = slots.faceOf('conversation.input.right')
  const view = {
    complete: false,
    cost: 0,
    costUsd: 0,
    tokens: {},
    byModel: [],
    latest: { model: 'claude-opus', rate: null, rateUsd: null },
  }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))

  assert.equal(
    tree.children[0].props['aria-label'],
    'model claude-opus\nunpricedModel · currentNew · offpeak',
  )
})

test('提示文案的当前时段跟随法定节假日（客户端与 Host 同一份口径）', async () => {
  const holiday = Date.UTC(2026, 9, 1, 2) // 2026-10-01 北京 10:00（周四），节内空闲
  const workday = Date.UTC(2026, 9, 8, 2) // 2026-10-08 北京 10:00（周四），节后高峰
  const makeView = () => ({
    complete: true,
    cost: 1,
    costUsd: 0.2,
    tokens: {},
    byModel: [],
    latest: { model: 'deepseek-v4-pro', rate: null, rateUsd: null },
  })

  const holidayHarness = createHarness()
  createPlugin(await loadBundle({ dateNow: holiday })).apply(holidayHarness.ctx)
  const holidayBadge = holidayHarness.slots.faceOf('conversation.input.right')
  const holidayTree = holidayBadge.component(composeProps(holidayBadge.options.inject(), {
    useProjection: makeView,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.match(holidayTree.children[0].props['aria-label'], /currentNew · offpeak/)

  const workdayHarness = createHarness()
  createPlugin(await loadBundle({ dateNow: workday })).apply(workdayHarness.ctx)
  const workdayBadge = workdayHarness.slots.faceOf('conversation.input.right')
  const workdayTree = workdayBadge.component(composeProps(workdayBadge.options.inject(), {
    useProjection: makeView,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.match(workdayTree.children[0].props['aria-label'], /currentNew · peak/)
})

test('2027 年节假日下提示时段跟随法定节假日', async () => {
  const holiday = Date.UTC(2027, 0, 1, 2) // 2027-01-01 北京 10:00（周五，元旦），节假日空闲
  const workday = Date.UTC(2027, 0, 4, 2) // 2027-01-04 北京 10:00（周一），节后高峰
  const makeView = () => ({
    complete: true,
    cost: 1,
    costUsd: 0.2,
    tokens: {},
    byModel: [],
    latest: { model: 'deepseek-flash', rate: null, rateUsd: null },
  })

  const holidayHarness = createHarness()
  createPlugin(await loadBundle({ dateNow: holiday })).apply(holidayHarness.ctx)
  const holidayBadge = holidayHarness.slots.faceOf('conversation.input.right')
  const holidayTree = holidayBadge.component(composeProps(holidayBadge.options.inject(), {
    useProjection: makeView,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.match(holidayTree.children[0].props['aria-label'], /currentNew · offpeak/)

  const workdayHarness = createHarness()
  createPlugin(await loadBundle({ dateNow: workday })).apply(workdayHarness.ctx)
  const workdayBadge = workdayHarness.slots.faceOf('conversation.input.right')
  const workdayTree = workdayBadge.component(composeProps(workdayBadge.options.inject(), {
    useProjection: makeView,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.match(workdayTree.children[0].props['aria-label'], /currentNew · peak/)
})

test('悬浮提示 portal 到 document.body（DSH 0.4 composer 槽要求）', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_CNY })
  createPlugin(await loadBundle()).apply(ctx)

  const badge = slots.faceOf('conversation.input.right')
  const view = { complete: true, cost: 1, costUsd: 0.2, tokens: {}, byModel: [], latest: null }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))

  // DSH 0.4 的 docked composer 会裁剪/压住固定定位浮层；Tooltip 默认 portal=false。
  assert.equal(tree.props.portal, true)
  assert.equal(tree.props.side, 'top')
})

test('悬浮提示只有两行：当前模型 + 它的价格（用量明细已移除）', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_CNY })
  createPlugin(await loadBundle()).apply(ctx)

  const badge = slots.faceOf('conversation.input.right')
  const view = {
    complete: true,
    cost: 0.0978,
    costUsd: 0.0147,
    tokens: { inputTokens: 42932, outputTokens: 11443 },
    byModel: [],
    latest: {
      model: 'deepseek-flash',
      rate: { mode: 'offpeak', inputHit: 0.02, inputMiss: 1, output: 4 },
      rateUsd: { mode: 'offpeak', inputHit: 0.003, inputMiss: 0.15, output: 0.6 },
    },
  }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))

  assert.equal(
    tree.children[0].props['aria-label'],
    'model deepseek-flash\noffpeak · rateHit ¥0.02/M · rateMiss ¥1/M · rateOutput ¥4/M',
  )
})

test('USD 下提示里的价格换成官方美元价', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_USD })
  createPlugin(await loadBundle()).apply(ctx)

  const badge = slots.faceOf('conversation.input.right')
  const view = {
    complete: true,
    cost: 0.0978,
    costUsd: 0.0147,
    tokens: {},
    byModel: [],
    latest: {
      model: 'deepseek-flash',
      rate: { mode: 'peak', inputHit: 0.04, inputMiss: 2, output: 8 },
      rateUsd: { mode: 'peak', inputHit: 0.006, inputMiss: 0.3, output: 1.2 },
    },
  }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))

  assert.equal(
    tree.children[0].props['aria-label'],
    'model deepseek-flash\npeak · rateHit $0.006/M · rateMiss $0.3/M · rateOutput $1.2/M',
  )
})

test('徽标按 Host 设置里的货币渲染金额', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_USD })
  createPlugin(await loadBundle()).apply(ctx)

  const badge = slots.faceOf('conversation.input.right')
  const view = { complete: true, cost: 6, costUsd: 0.84, tokens: {}, byModel: [], latest: null }
  const tree = badge.component(composeProps(badge.options.inject('session-1'), {
    useProjection: () => view,
    useSession: (select) => select({ running: true }),
    t: (key) => key,
  }))

  assert.equal(amountText(tree), '$0.84')
  assert.equal(tree.children[0].props['data-complete'], 'true')
  // running=true 时应带脉冲点。
  assert.equal(tree.children[0].children[1].props.className, 'dcl-dot')
})

test('投影尚无值时不渲染徽标', async () => {
  const { ctx, slots } = createHarness()
  createPlugin(await loadBundle()).apply(ctx)

  const badge = slots.faceOf('conversation.input.right')
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => undefined,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(tree, null)
})

test('不可计价部分用 ≈ 前缀提示', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_CNY })
  createPlugin(await loadBundle()).apply(ctx)

  const badge = slots.faceOf('conversation.input.right')
  const view = { complete: false, cost: 1.5, costUsd: 0.2, tokens: {}, byModel: [], latest: null }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(tree), '≈¥1.50')
})

/** 取设置行右侧的 Menu 元素（原生 PreferenceRow 同款：button + chevron + Menu）。 */
function menuOf(rowTree) {
  return rowTree.children[1]
}

test('设置行是原生设置行同款结构，并把选择写回设置命名空间', async () => {
  const { ctx, slots, writes } = createHarness({ snapshot: READY_USD })
  createPlugin(await loadBundle()).apply(ctx)

  const row = slots.faceOf('settings.general.item')
  const tree = row.component(composeProps(row.options.inject(), { t: (key) => key }))

  assert.equal(tree.props.className, 'dcl-row')
  assert.equal(tree.children[0].props.className, 'dcl-row-text')

  const menu = menuOf(tree)
  assert.deepEqual(Array.from(menu.props.items, (item) => item.id), ['CNY', 'USD'])
  assert.equal(menu.props.selectedId, 'USD')
  assert.equal(menu.props.align, 'end')
  assert.equal(menu.props.portal, true)

  // 选择器本体：button + chevron，显示当前值，`aria-haspopup` 指向菜单。
  const selector = menu.props.anchor
  assert.equal(selector.type, 'button')
  assert.equal(selector.props.className, 'dcl-selector')
  assert.equal(selector.props.disabled, false)
  assert.equal(selector.props['aria-haspopup'], 'menu')
  assert.equal(selector.children[0], 'currency.USD')
  assert.equal(selector.children[1].props.className, 'dcl-chevron')

  menu.props.onSelect('CNY')
  assert.deepEqual(writes, [['currency', 'CNY']])
})

test('命名空间不可用时设置行不占用设置页，且选择器禁用', async () => {
  const unavailable = createHarness({ snapshot: UNAVAILABLE })
  createPlugin(await loadBundle()).apply(unavailable.ctx)
  const row = unavailable.slots.faceOf('settings.general.item')
  assert.equal(row.component(composeProps(row.options.inject(), { t: (key) => key })), null)

  // 已有 provider 但尚未就绪：保留行，禁用选择器。
  const loading = createHarness({ snapshot: { status: 'loading', value: undefined, writable: false } })
  createPlugin(await loadBundle()).apply(loading.ctx)
  const pendingRow = loading.slots.faceOf('settings.general.item')
  const tree = pendingRow.component(composeProps(pendingRow.options.inject(), { t: (key) => key }))
  const menu = menuOf(tree)
  assert.equal(menu.props.anchor.props.disabled, true)
  assert.equal(menu.props.selectedId, 'CNY')
})

test('OpenCode Go 徽标按所选套餐档位显示月额度百分比', async () => {
  const quotaView = {
    complete: true,
    cost: 0,
    costUsd: 0.75,
    mode: 'quota',
    hasOpenCode: true,
    quota: { usageUsd: 0.75, percentByPlan: { go: 0.75, 'go-plus': 0.375, 'go-teams': 0.7142857143 } },
    tokens: {},
    byModel: [],
    latest: {
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
      time: 1798804800000,
      billing: 'opencode-go',
      rate: null,
      rateUsd: { mode: 'offpeak', inputHit: 0.003, inputMiss: 0.15, output: 0.6 },
    },
  }
  const goHarness = createHarness({ snapshot: { status: 'ready', value: { currency: 'CNY', goPlan: 'go' }, writable: true } })
  createPlugin(await loadBundle()).apply(goHarness.ctx)
  const goBadge = goHarness.slots.faceOf('conversation.input.right')
  const goTree = goBadge.component(composeProps(goBadge.options.inject(), {
    useProjection: () => quotaView,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(goTree), 'quotaPrefix 0.75%')
  assert.equal(goTree.children[0].props['data-mode'], 'quota')
  assert.equal(
    goTree.children[0].props['aria-label'],
    'model deepseek-v4.1-flash\n'
      + 'providerOpenCodeGo · offpeak · rateHit $0.003/M · rateMiss $0.15/M · rateOutput $0.6/M\n'
      + 'goAllowanceUsed 0.75% · plan.go',
  )

  const plusHarness = createHarness({ snapshot: READY_GO_PLUS })
  createPlugin(await loadBundle()).apply(plusHarness.ctx)
  const plusBadge = plusHarness.slots.faceOf('conversation.input.right')
  const plusTree = plusBadge.component(composeProps(plusBadge.options.inject(), {
    useProjection: () => quotaView,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(plusTree), 'quotaPrefix 0.38%')
  assert.match(plusTree.children[0].props['aria-label'], /goAllowanceUsed 0\.38% · plan\.go-plus$/)
  // 即使货币设的是 CNY，OpenCode 额度仍按 USD 价卡展示。
  assert.match(plusTree.children[0].props['aria-label'], /rateHit \$0\.003\/M/)
})

test('OpenCode Go 额度百分比在存在未计价模型时带 ≈ 前缀', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_CNY })
  createPlugin(await loadBundle()).apply(ctx)
  const badge = slots.faceOf('conversation.input.right')
  const view = {
    complete: false,
    mode: 'quota',
    hasOpenCode: true,
    cost: 0,
    costUsd: 0.75,
    quota: { usageUsd: 0.75, percentByPlan: { go: 0.75, 'go-plus': 0.375, 'go-teams': 0.7142857143 } },
    tokens: {},
    byModel: [],
    latest: {
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
      billing: 'opencode-go',
      rate: null,
      rateUsd: { mode: 'peak', inputHit: 0.006, inputMiss: 0.3, output: 1.2 },
    },
  }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(tree), '≈quotaPrefix 0.75%')
  assert.equal(tree.children[0].props['data-complete'], 'false')
})

test('OpenCode 按量按 USD 金额显示与提示（即使设置货币为 CNY）', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_CNY })
  createPlugin(await loadBundle()).apply(ctx)
  const badge = slots.faceOf('conversation.input.right')
  const view = {
    complete: true,
    cost: 0,
    costUsd: 0.6,
    mode: 'money',
    hasOpenCode: true,
    quota: { usageUsd: 0, percentByPlan: { go: 0, 'go-plus': 0, 'go-teams': 0 } },
    tokens: {},
    byModel: [],
    latest: {
      provider: 'opencode',
      model: 'deepseek-v4.1-flash',
      billing: 'opencode',
      rate: null,
      rateUsd: { mode: 'flat', inputHit: 0.0024, inputMiss: 0.12, output: 0.48 },
    },
  }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(tree), '$0.60')
  assert.equal(tree.children[0].props['data-mode'], 'money')
  assert.equal(
    tree.children[0].props['aria-label'],
    'model deepseek-v4.1-flash\n'
      + 'providerOpenCode · flat · rateHit $0.0024/M · rateMiss $0.12/M · rateOutput $0.48/M',
  )

  const freeView = {
    ...view,
    costUsd: 0,
    latest: {
      provider: 'opencode',
      model: 'deepseek-v4.1-flash-free',
      billing: 'opencode',
      rate: null,
      rateUsd: { mode: 'flat', inputHit: 0, inputMiss: 0, output: 0 },
    },
  }
  const freeTree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => freeView,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(freeTree), '$0.00')
  assert.equal(
    freeTree.children[0].props['aria-label'],
    'model deepseek-v4.1-flash-free\nproviderOpenCode · free',
  )
})

test('额度制与按量混用：徽标优先按金额显示，悬浮提示保留额度占比', async () => {
  const { ctx, slots } = createHarness({ snapshot: READY_CNY })
  createPlugin(await loadBundle()).apply(ctx)
  const badge = slots.faceOf('conversation.input.right')
  const view = {
    complete: true,
    cost: 0,
    costUsd: 1.35,
    mode: 'money',
    hasOpenCode: true,
    quota: { usageUsd: 0.75, percentByPlan: { go: 0.75, 'go-plus': 0.375, 'go-teams': 0.7142857143 } },
    tokens: {},
    byModel: [],
    latest: {
      provider: 'deepseek-flash',
      model: 'deepseek-flash',
      billing: 'official',
      rate: { mode: 'offpeak', inputHit: 0.02, inputMiss: 1, output: 4 },
      rateUsd: { mode: 'offpeak', inputHit: 0.003, inputMiss: 0.15, output: 0.6 },
    },
  }
  const tree = badge.component(composeProps(badge.options.inject(), {
    useProjection: () => view,
    useSession: (select) => select({ running: false }),
    t: (key) => key,
  }))
  assert.equal(amountText(tree), '$1.35')
  // 混用后按 USD 显示：官方直连的价卡也切到 USD；并附上额度占比一行。
  assert.equal(
    tree.children[0].props['aria-label'],
    'model deepseek-flash\n'
      + 'offpeak · rateHit $0.003/M · rateMiss $0.15/M · rateOutput $0.6/M\n'
      + 'goAllowanceUsed 0.75% · plan.go',
  )
})

test('设置行可选择 OpenCode Go 套餐档位并写回 goPlan', async () => {
  const { ctx, slots, writes } = createHarness({ snapshot: READY_USD })
  createPlugin(await loadBundle()).apply(ctx)
  const planRow = slots.registrations.find((entry) => entry.options.id === 'cost-log-goplan')
  const tree = planRow.component(composeProps(planRow.options.inject(), { t: (key) => key }))
  assert.equal(tree.props.className, 'dcl-row')
  const menu = menuOf(tree)
  assert.deepEqual(Array.from(menu.props.items, (item) => item.id), ['go', 'go-plus', 'go-teams'])
  assert.equal(menu.props.selectedId, 'go')
  assert.equal(menu.props.portal, true)
  const selector = menu.props.anchor
  assert.equal(selector.props['aria-haspopup'], 'menu')
  assert.equal(selector.children[0], 'plan.go')
  menu.props.onSelect('go-plus')
  assert.deepEqual(writes, [['goPlan', 'go-plus']])
})
