# 更新日志

本项目遵循语义化版本：功能不变、仅跟随 DeepSeek 官方价格变化或 DSH 接口变化时递增补丁号。

## 1.1.0

兼容 OpenCode 平台的全部计价模式（价目取自 OpenCode 官方模型目录，2027-01-01 核对）。

### 新增：OpenCode 平台计价

- **OpenCode Go**（`opencode-go`，订阅额度制）：支持 `deepseek-v4.1-flash`、`deepseek-v4.1-flash-fast`、`deepseek-v4-pro`。按官方 Go 价目（工作日 UTC 高峰时段 2×，不排除中国法定节假日）计算等值消耗，再按所选套餐（Go / Go Plus / Go Teams）各模型月额度折算月额度百分比；多模型共用额度时，各模型占比相加。
- **OpenCode 按量**（`opencode`，Zen / Console）：支持 `deepseek-v4.1-flash`、`deepseek-v4.1-flash-fast`、`deepseek-v4.1-flash-ultra-fast`、`deepseek-v4-pro` 与免费模型 `deepseek-v4.1-flash-free`；固定 USD 价、无峰谷倍率。
- **显示规则**：全部调用都是 OpenCode Go 时，徽标显示「额度 x%」；存在任何按量或官方直连调用（模型混用）时优先显示金额；涉及 OpenCode 的会话按 USD 显示（OpenCode 仅公布美元价），金额合并额度等值美元与按量费用。
- 设置 → 通用新增「OpenCode Go 套餐」选择行。
- 悬停提示：OpenCode Go 显示官方 USD 价卡与月额度百分比；OpenCode 按量显示 USD 价卡，免费模型标「免费」。
- `stateVersion` 6 → 7，旧缓存重算。
- 测试新增 14 项，全量 74 项通过。

## 1.0.4

补充 2027 年法定节假日计价口径，并修复 DSH 0.4 下悬停提示不显示。

### 修复：DSH 0.4 下悬停费用徽标不显示提示气泡

- DSH 0.4 的 `conversation.input.right` 槽位位于 docked composer 内，槽位契约要求
  固定定位的浮层必须 `portal` 到 `document.body`，否则会被 composer 的裁剪/层叠上下文
  压住。`@deepseek-ai/dsh-client-ui-primitives` 的 `Tooltip` 默认 `portal=false`，
  旧代码未显式开启，表现为悬停徽标没有任何气泡。
- 现在给徽标 `Tooltip` 传入 `portal: true`。提示内容仍保持 1.0.3 的
  「当前模型 + 当前价卡」两行，不恢复已移除的 token 明细。

### 计价口径：补充 2027 年法定节假日

- 按国办发明电〔2026〕10 号（2026-11-05 公布）在 Host 与客户端两份
  `CN_HOLIDAY_RANGES` 同步登记 2027 年放假日：元旦 01-01~01-03、春节 02-05~02-13、
  清明 04-03~04-05、劳动节 05-01~05-05、端午 06-09、中秋 09-15、国庆 10-01~10-07。
  调休上班的周末（01-31、02-14、05-08、09-26、10-09）不登记——周末规则本就按空闲
  时段计费。
- `stateVersion` 5 → 6：节假日会改变同一事件的折叠结果，必须让持久化投影缓存失效并
  整体重折，否则节假日内的调用会沿用旧高峰价。
- 测试：2027 年七个放假区间及节前/节后边界、调休周末仍空闲、元旦节假日投影按空闲价
  折叠，以及 2027 年节假日下悬浮提示时段文案；全量 60 项通过。

## 1.0.3

### 修复：设置服务晚于插件就绪时「费用货币」行可能不注册

- `configForms` 由 `@deepseek-ai/dsh-client-ui-settings` 提供，它在客户端组合里可能
  **晚于本插件挂载**。旧代码在 `apply` 里一次性 `ctx.get('configForms')`，取不到就
  永久放弃注册设置行——表现为「设置 > 通用」里静默少一行，徽标与金额完全正常，因此
  难以察觉。现在改为：注入面先给「不可用」快照，`ctx.inject(['configForms'], …)` 等
  服务就绪后再接线，订阅随之转发；设置行改为无条件注册（无设置面时组件自渲染 null）。
  该修复把「赌挂载顺序」变成「确定出现」。

### 界面：悬浮提示精简为「当前模型 + 当前价格」

- 悬停徽标只显示两行：当前使用的模型，以及该次调用命中的价格卡
  （`命中/未命中/输出`，随所选货币换人民币或美元报价）。移除 `输入/输出 tokens`、
  `flash 花费`、`pro 花费` 与「含未计价模型」提示。
- 顺带修掉一个隐藏问题：旧 `flash 花费` / `pro 花费` 按 `deepseek-v4-flash` /
  `deepseek-v4-pro` 硬匹配，对现行官方名 `deepseek-flash` 匹配失败，这两行会显示
  `¥0.00`；整块移除后不再存在。
- 清理 11 个不再使用的本地化键与 `formatTokens`；中英 README 的悬停说明同步。
- 无已计价调用时，提示只显示「当前时段」一行，避免空白气泡。

### 计价范围：官方账号路由 `deepseek-account`

- DSH 的账号登录路由 `deepseek-account`（`@deepseek-ai/dsh-llm-deepseek-account`）与
  `deepseek-official` **共用同一套 Messages transport 与模型目录**，只是凭证不同
  （账号 token 而非 API Key，配额失败会改写成 `ACCOUNT_QUOTA` 并给出充值动作，说明
  仍按量扣余额）。此前它被当成第三方 provider：调用全部计入 `unpricedTokens`——
  金额少算、徽标带 `≈`，悬浮提示因取不到价卡而只显示兜底文案。
- 计价范围扩为两条官方路由；`stateVersion` 4 → 5，让已有会话的投影缓存失效并整体重折，
  这些调用才会被补上金额（否则旧会话里那部分 tokens 永远是"未计价"）。
- 悬浮提示在没有价卡时显式写作「未计价模型 · 当前：…」，不再让人把兜底文案读成单价。

### 测试

- 新增：官方账号路由的计价与投影折叠、「未计价模型」兜底文案；两行版 tooltip 的中文
  （CNY）与英文（USD）文案；设置服务晚就绪后货币行仍出现。
- 全量 55 项通过。

## 1.0.2

跟随 DSH 0.2.0 的设置服务变更修复货币设置、把设置行改成原生样式，并同步 DeepSeek 官方「中国法定节假日」计价口径。

### 修复：DSH 0.2.x 下设置项整体失效

- **客户端的 `settingsScope` 服务在 0.2.0 被 `configForms` 取代。** 旧代码
  `ctx.get('settingsScope')` 在 0.2.0 下恒为 `undefined`，插件按「部署不提供该设置」
  的既定降级路径**静默跳过整行注册**：设置 > 通用里的「费用货币」行消失、货币锁死
  人民币，而徽标与金额看上去完全正常，因此不容易被发现。现在按能力探测：
  `configForms.get('cost-log')` 优先，`settingsScope.bind({ namespace })` 作为 0.1.5
  及以前的回退，两者都缺席才退化为只读默认货币。
- **设置命名空间在 0.2.0 = profile 条目 id，且只投影插件的 volatile 配置字段。**
  `settings.register(namespace, schema)` 那份自由注册的用户设置命名空间已不存在，
  Host 半体改为导出 `Config`（`currency` 标 `.volatile()`），条目 id 沿用
  `cordis.patch.yml` 里的 `cost-log`，并在 `ctx.inject(['settings'], …)` 里声明
  `settings.configure({ auto: false }, ctx.fiber)`——货币行由客户端自绘，避免设置页
  再生成一张重复的表单。0.1.5 的 `settings.register` 路径保留为能力探测分支。
- 依赖下限 `@deepseek-ai/schemastery` `^3.18.2` → `^3.18.4`（`Schema.prototype.volatile`
  自该版本起提供）。

### 界面

- **设置行的控件改用原生样式。** 货币选择原本是自绘的 `<select>`（`1px` 边框 + `18px`
  圆角药丸），与「设置 > 通用」里原生行的观感不一致。现在与 `ui-chat` 的
  `PreferenceRow`、`locale` 的 `LanguageRow` 同款：`.5px` 分隔线、相同的标题/说明字号
  与内边距，右侧是显示当前值的 `button` + chevron，选项交给
  `@deepseek-ai/dsh-client-ui-primitives` 的 `Menu` 渲染（该包原本就在 manifest 的
  `dsh.client.inject` 里）。
- 两份 README 重写为简短介绍：功能列表、计费范围、安装/卸载、要求、致谢；价格表与
  实现细节只保留在本文件与源码注释里。

### 价格口径

- **高峰时段排除中国法定节假日。** 官方定价页脚注(2)：高峰为北京时间周一至周五
  （**不含中国法定节假日**）`9:00-12:00`、`14:00-18:00`；其余时段，包括周末与法定
  节假日全天均为空闲。DeepSeek 另于 2026-09-20 说明「调休上班的周末」同样按空闲时段
  计费——周末本就空闲，故只需排除放假日。
- 按国办发明电〔2025〕7 号登记 2026 年放假区间：中秋 `09-25 ~ 09-27`、国庆
  `10-01 ~ 10-07`（价格时代起点 `2026-08-17` 之前的节假日无需登记，那时是旧价格表、
  不分峰谷）。新年度的放假安排公布后需在 Host 与客户端两份 `CN_HOLIDAY_RANGES`
  里追加；未登记的日期按平常工作日（高峰）处理，宁可少算优惠。
- **`stateVersion` 3 → 4。** 节假日改变同一事件的折叠结果，必须让持久化投影缓存
  失效并整体重折，否则旧会话会沿用旧价、只有新步骤用新价。
- 价目本身未变：Flash 空闲 `0.02 / 1 / 4`、高峰 `0.04 / 2 / 8`；Pro 空闲
  `0.15 / 4.5 / 13.5`、高峰 `0.30 / 9 / 27`（元/百万 tokens）；美元报价同步核验
  （Flash `$0.003 / $0.15 / $0.6` 与 `$0.006 / $0.3 / $1.2`，Pro
  `$0.022 / $0.66 / $1.98` 与 `$0.044 / $1.32 / $3.96`）。

### 测试

- `tests/client.test.mjs`：迷你设置后端改为可选 `configForms` / `settingsScope` /
  两者皆无三种形态，锁死 0.2 的 `configForms.get('cost-log')` 寻址与 0.1.5 回退；
  另用冻结 `Date.now()` 的 sandbox 断言徽标提示里的「高峰 / 空闲」与节假日口径一致。
- `tests/contract.test.mjs`：新增 `Config` 契约（volatile 标记、默认值、非法货币拒绝）
  与「设置命名空间等于 patch 条目 id」守护；`stateVersion` 守护下限提到 4。
- `tests/pricing.test.mjs`：新增节假日用例（工作日节假日全天空闲、节前节后仍高峰、
  边界 10-07 23:59 / 10-08 09:00、节假日走空闲价卡、节假日窗口内的投影折叠）。

## 1.0.1

跟随 DSH 0.1.5 接口变更修复插件，并同步 DeepSeek 官方最新价格表。

### 修复：DSH 0.1.5 兼容性（插件此前整体失效）

- **客户端不再注册 `settings.plugin.item`。** 该插槽已由 list 槽改为按设置命名空间索引的
  **keyed** 槽，SlotCore 对缺少 `key` 的注册直接抛错
  （`keyed slot "settings.plugin.item" requires options.key`）。该异常沿 `apply` 抛出，
  导致**整个客户端插件加载失败**，连输入框旁的费用徽标一并消失。
  货币选择改落在 `settings.general.item`（设置 > 通用页），与官方主题/语言插件一致。
- **Host 投影改用现行契约** `{ key, stateSchema, init, apply, wire: { viewSchema, view }, stateVersion }`。
  旧写法把视图直挂顶层 `view`/`schema`，注册器因缺少 `wire` 把该单元当作 **host-only**，
  客户端 `useProjection('costLog')` 永远拿到 `undefined`，徽标渲染为 `null`。
- **schema 分工明确**：投影 schema 使用 `zod`（与 DSH 自带投影单元一致）；Host 设置命名空间
  `cost-log` 使用 `@deepseek-ai/schemastery`（`settings.register` 的要求）。
- **货币持久化迁移**：由浏览器 `localStorage` 改为 DSH 用户设置文档，徽标与设置行通过
  `ctx.settingsScope.bind({ namespace: 'cost-log' })` 共享同一份快照，跨浏览器一致；
  缺少 `settingsScope` 时优雅退化为只读默认货币。
- `assistant/chunk` 已不再是会话事件（用量只随 `assistant/message` 携带），该分支保留为
  **旧日志兼容**，现行路径不会命中。

### 价格表

- **新增第三段价格时代。** 价格按请求发生时刻取卡，不再一刀切换：
  - 2026-08-17 之前：旧价格表，不分峰谷；
  - 2026-08-17 ~ 2026-09-10 03:59 UTC：峰谷价格表（V4-Flash 降价前）；
  - 2026-09-10 04:00 UTC 起（现行）：V4.1-Flash 降价后的峰谷价格表。
- **Flash 降价**（官方 V4.1-Flash 发布公告，2026-09-10 04:00 UTC 生效）：
  空闲 `0.02 / 1 / 4`、高峰 `0.04 / 2 / 8`（元/百万 tokens）；
  美元空闲 `$0.003 / $0.15 / $0.6`、高峰 `$0.006 / $0.3 / $1.2`。
- **Pro 维持原价**：空闲 `0.15 / 4.5 / 13.5`、高峰 `0.30 / 9 / 27`（元/百万 tokens）。
  官方发布公告曾称 2026-09-14 起 `deepseek-v4-pro` 全部路由到 V4.1-Flash 并按 Flash 计费，
  但定价页脚注(2)与更新日志改口为「继续提供 V4 Pro，计费方式保持不变」，**该路由说法作废**，
  故不实现。
- **高峰时段加入工作日限制**：北京时间**周一至周五** `9:00-12:00`、`14:00-18:00`；
  其余时间（含周末全天）为空闲时段。
- **模型别名**：接受官方现行名 `deepseek-flash`；`deepseek-v4-flash` 与
  `deepseek-v4-flash-vision-exp` 已下线但仍被路由到 V4.1-Flash 并按 Flash 计费，一并接受。
- **`stateVersion` 2 → 3。** 价格表变化会改变同一事件的折叠结果，必须让持久化投影缓存
  （`(sessionId, key, ver, seq)`）失效并整体重折；否则旧会话会一直沿用旧价、只有新步骤用新价，
  总额自相矛盾。

### 测试

- 新增 `tests/contract.test.mjs`（10 项）：投影定义形状、状态与 wire 载荷的 JSON 往返、
  设置命名空间与 schema、`stateVersion` 递增守护。
- 重写 `tests/client.test.mjs`（9 项）：内置迷你 SlotCore 复刻 kind 规则（list 必须有 `id`、
  keyed 必须有 `key`），锁死本次的失败模式；校验货币接线与无 `settingsScope` 时的降级。
- `tests/pricing.test.mjs` 扩到 20 项：三段时代取价、降价生效点前后一秒、周末全天空闲、
  同一会话跨降价点分段计价、模型别名。

### 文档

- 两份 README 的价格表、设置入口、依赖说明与架构图同步更新。
- 新增本 CHANGELOG 与「调整价格表必须递增 `stateVersion`」的维护约定。

## 1.0.0

首个稳定版：`costLog` 会话投影（按模型与请求时刻折叠 provider token usage）+ 输入框旁费用徽标 +
CNY/USD 双币种 + 2026-08-17 起的峰谷价格表。
