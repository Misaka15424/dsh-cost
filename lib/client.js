// dsh-cost-log —— Client bundle（手写，无构建步骤）
// 格式与 tsdown clientBundle 产物一致：CJS 闭包注册到 window.__ModuleLoader__，
// 工厂通过注入的 require 从 loader 模块表解析外部依赖（react 与
// @deepseek-ai/dsh-client-ui-primitives 都是 web 平台 seed 模块）。
//
// UI：
// 1) ui-conversation 的 `conversation.input.right`（list / session）——
//    输入框卡片工具行右端、模型选择器左边，始终贴着输入区。金额读取 Host
//    注册的 durable 会话投影 `costLog`，不访问外部站点。
// 2) ui-settings-general 的 `settings.general.item`（list / root）——
//    「设置 > 通用」里的货币选择行。
//
// 货币是唯一的跨端状态，命名空间 `cost-log`（= cordis.patch.yml 里的条目 id）：
// - DSH 0.2 起，设置页按条目 id 投影插件的 volatile 配置字段，客户端经
//   ctx.configForms.get('cost-log') 读写，写入落进 profile 的 cordis patch；
// - DSH 0.1.5 及以前，经 ctx.settingsScope.bind({ namespace }) 走用户设置文档。
// 两条路径都由 resolveCurrencyScope 探测，徽标与设置行订阅同一份快照，因此永远一致。
// 悬浮提示文案通过 locale 服务与系统语言保持一致。

window.__ModuleLoader__.load({ id: 'dsh-cost-log', factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
var React = require('react');
var primitives = require('@deepseek-ai/dsh-client-ui-primitives');
var Tooltip = primitives.Tooltip;
var Menu = primitives.Menu;
var IconChevronDownOutlineRegular = primitives.IconChevronDownOutlineRegular;

var NS = 'costLog';
// 必须与 Host 半体的 SETTINGS_NAMESPACE / CURRENCY_FIELD / CURRENCIES 保持一致。
var SETTINGS_NAMESPACE = 'cost-log';
var CURRENCY_FIELD = 'currency';
var EFFECTIVE_AT_MS = Date.UTC(2026, 7, 16, 16, 0, 0); // 北京 2026-08-17 00:00
var BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
var DEFAULT_CURRENCY = 'CNY';
var CURRENCIES = ['CNY', 'USD'];
var GO_PLAN_FIELD = 'goPlan';
var GO_PLANS = ['go', 'go-plus', 'go-teams'];
var DEFAULT_GO_PLAN = 'go';

// 必须与 Host 半体的 CN_HOLIDAY_RANGES 保持一致：中国法定节假日的放假日区间
// （北京时间日期，闭区间）。只影响「当前时段」提示文案，金额仍由 Host 计算。
var CN_HOLIDAY_RANGES = [
  ['2026-09-25', '2026-09-27'],
  ['2026-10-01', '2026-10-07'],
  ['2027-01-01', '2027-01-03'],
  ['2027-02-05', '2027-02-13'],
  ['2027-04-03', '2027-04-05'],
  ['2027-05-01', '2027-05-05'],
  ['2027-06-09', '2027-06-09'],
  ['2027-09-15', '2027-09-15'],
  ['2027-10-01', '2027-10-07'],
];

var CN_HOLIDAYS = (function () {
  var days = {};
  var DAY_MS = 24 * 60 * 60 * 1000;
  for (var i = 0; i < CN_HOLIDAY_RANGES.length; i++) {
    var from = Date.parse(CN_HOLIDAY_RANGES[i][0] + 'T00:00:00Z');
    var to = Date.parse(CN_HOLIDAY_RANGES[i][1] + 'T00:00:00Z');
    for (var cursor = from; cursor <= to; cursor += DAY_MS) {
      days[new Date(cursor).toISOString().slice(0, 10)] = true;
    }
  }
  return days;
})();

var DICT_ZH = {
  'costBadge': '对话花费',
  'model': '模型',
  'unpricedModel': '未计价模型',
  'legacy': '旧价格表',
  'peak': '高峰时段',
  'offpeak': '空闲时段',
  'currentLegacy': '当前：旧价格表（新表 2026-08-17 00:00 北京时间生效）',
  'currentNew': '当前：新价格表',
  'rateHit': '命中',
  'rateMiss': '未命中',
  'rateOutput': '输出',
  'quotaPrefix': '额度',
  'goAllowanceUsed': 'OpenCode Go 月额度已用',
  'providerOpenCodeGo': 'OpenCode Go',
  'providerOpenCode': 'OpenCode',
  'free': '免费',
  'flat': '按量',
  'settings.title': '费用货币',
  'settings.description': '选择费用徽标使用的货币',
  'settings.unavailable': '当前部署不提供该设置，暂时无法修改',
  'goPlan.title': 'OpenCode Go 套餐',
  'goPlan.description': '选择订阅档位，用于计算月额度百分比',
  'plan.go': 'Go',
  'plan.go-plus': 'Go Plus',
  'plan.go-teams': 'Go Teams',
  'currency.CNY': '人民币 (CNY)',
  'currency.USD': '美元 (USD)',
};

var DICT_EN = {
  'costBadge': 'Conversation cost',
  'model': 'Model',
  'unpricedModel': 'Unpriced model',
  'legacy': 'Legacy pricing',
  'peak': 'Peak hours',
  'offpeak': 'Off-peak hours',
  'currentLegacy': 'Current: legacy pricing (new pricing effective 2026-08-17 00:00 Beijing time)',
  'currentNew': 'Current: new pricing',
  'rateHit': 'hit',
  'rateMiss': 'miss',
  'rateOutput': 'output',
  'quotaPrefix': 'Quota',
  'goAllowanceUsed': 'OpenCode Go monthly allowance used',
  'providerOpenCodeGo': 'OpenCode Go',
  'providerOpenCode': 'OpenCode',
  'free': 'Free',
  'flat': 'Pay-as-you-go',
  'settings.title': 'Cost currency',
  'settings.description': 'Choose the currency used in the cost badge',
  'settings.unavailable': 'This deployment does not expose this setting; it cannot be changed here',
  'goPlan.title': 'OpenCode Go plan',
  'goPlan.description': 'Subscription tier used for the monthly allowance percentage',
  'plan.go': 'Go',
  'plan.go-plus': 'Go Plus',
  'plan.go-teams': 'Go Teams',
  'currency.CNY': 'CNY',
  'currency.USD': 'USD',
};

var CSS =
  '.dcl-root{display:inline-flex;align-items:center;justify-content:center;height:24px;padding:0 8px;border:1px solid var(--dsw-static-deepseek-500,#4D6BFE);border-radius:12px;background:var(--dsw-static-deepseek-500,#4D6BFE);color:#fff;font-family:var(--dsw-font-family);font-size:12px;line-height:18px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;box-sizing:border-box;cursor:default;gap:5px}' +
  '.dcl-root .dcl-amount{color:#fff}' +
  '.dcl-root[data-complete="false"] .dcl-amount{color:rgba(255,255,255,.9)}' +
  '.dcl-root .dcl-dot{width:5px;height:5px;border-radius:50%;background:#fff;animation:dcl-pulse 1.2s ease-in-out infinite}' +
  '@keyframes dcl-pulse{0%,100%{opacity:.3}50%{opacity:1}}' +
  '@media (prefers-reduced-motion:reduce){.dcl-root .dcl-dot{animation:none}}' +
  // 设置行与 DSH 原生设置行（ui-chat 的 PreferenceRow、locale 的 LanguageRow）同款：
  // 同一条 .5px 分隔线、同样的标题/说明字号与内边距，右侧是一个可点开的 Menu 选择器
  // （button + chevron），而不是自绘的 <select>。
  '.dcl-row{border-bottom:.5px solid var(--dsw-alias-border-l2);align-items:center;gap:8px;padding:16px 0;display:flex}' +
  '.dcl-row-text{flex-direction:column;flex:1;gap:4px;min-width:0;padding-right:48px;display:flex}' +
  '.dcl-row-title{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px}' +
  '.dcl-row-desc{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400;line-height:18px}' +
  '.dcl-selector{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);height:36px;font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;border:none;align-items:center;gap:12px;padding:0 14px;font-size:14px;line-height:22px;display:inline-flex}' +
  '.dcl-selector:hover{background:var(--dsw-alias-interactive-bg-hover)}' +
  '.dcl-selector:disabled{color:var(--dsw-alias-label-tertiary);background:transparent;cursor:not-allowed}' +
  '.dcl-chevron{flex:none}';

function fallbackTranslate(key) {
  return DICT_ZH[key] || key;
}

function currencySymbol(currency) {
  return currency === 'USD' ? '$' : '¥';
}

function formatCost(n, currency) {
  var value = Number(n);
  var symbol = currencySymbol(currency);
  if (!Number.isFinite(value) || value < 0) return symbol + '—';
  if (value === 0) return symbol + '0.00';
  if (value < 0.01) return '<' + symbol + '0.01';
  return symbol + (Math.round(value * 100) / 100).toFixed(2);
}

function formatPercent(n) {
  var value = Number(n);
  if (!Number.isFinite(value) || value < 0) return '0.00%';
  if (value === 0) return '0.00%';
  if (value < 0.01) return '<0.01%';
  return value.toFixed(2) + '%';
}

function beijingClock(ms) {
  var shifted = new Date(ms + BEIJING_OFFSET_MS);
  return {
    weekday: shifted.getUTCDay(), // 0 = 周日、6 = 周六
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    date: shifted.toISOString().slice(0, 10),
  };
}

/**
 * 高峰为北京时间周一至周五（不含中国法定节假日）9:00-12:00、14:00-18:00；
 * 其余（含周末、法定节假日全天、调休上班的周末）空闲。
 */
function isPeakAt(ms) {
  var clock = beijingClock(ms);
  if (clock.weekday === 0 || clock.weekday === 6) return false;
  if (CN_HOLIDAYS[clock.date] === true) return false;
  return (clock.minutes >= 9 * 60 && clock.minutes < 12 * 60)
    || (clock.minutes >= 14 * 60 && clock.minutes < 18 * 60);
}

function currentTierLabel(now, t) {
  if (now < EFFECTIVE_AT_MS) return t('currentLegacy');
  return t('currentNew') + ' · ' + (isPeakAt(now) ? t('peak') : t('offpeak'));
}

function rateName(rate, t) {
  if (rate.mode === 'legacy') return t('legacy');
  if (rate.mode === 'peak') return t('peak');
  return t('offpeak');
}

function rateDetail(rate, currency, t) {
  var symbol = currencySymbol(currency);
  return t('rateHit') + ' ' + symbol + rate.inputHit + '/M · ' +
    t('rateMiss') + ' ' + symbol + rate.inputMiss + '/M · ' +
    t('rateOutput') + ' ' + symbol + rate.output + '/M';
}

/**
 * 悬浮提示：当前使用的模型 + 它对应的价格；额度制会话再附一行 OpenCode Go
 * 月额度已用百分比。用量明细与 flash/pro 花费不再展示——徽标上的金额/百分比已经是总额。
 * 最近一次调用不在计价范围内时显式标注「未计价模型」，避免把兜底文案读成单价。
 */
function buildTooltip(value, t, currency, mode, goPlan) {
  var latest = value.latest;
  if (latest === null || latest === undefined || !latest.model) {
    // 还没有任何已计价调用：只报当前所处的价格时段，避免出现空白气泡。
    var emptyLines = [currentTierLabel(Date.now(), t)];
    return appendQuotaLine(emptyLines, value, t, mode, goPlan);
  }
  var lines = [t('model') + ' ' + latest.model];
  var billing = latest.billing || 'official';
  if (billing === 'opencode-go') {
    var goRate = latest.rateUsd;
    lines.push(goRate === null || goRate === undefined
      ? t('unpricedModel') + ' · ' + currentTierLabel(Date.now(), t)
      : t('providerOpenCodeGo') + ' · ' + rateName(goRate, t) + ' · ' + rateDetail(goRate, 'USD', t));
  } else if (billing === 'opencode') {
    var ocRate = latest.rateUsd;
    if (ocRate === null || ocRate === undefined) {
      lines.push(t('unpricedModel') + ' · ' + currentTierLabel(Date.now(), t));
    } else if (ocRate.inputHit === 0 && ocRate.inputMiss === 0 && ocRate.output === 0) {
      lines.push(t('providerOpenCode') + ' · ' + t('free'));
    } else {
      lines.push(t('providerOpenCode') + ' · ' + t('flat') + ' · ' + rateDetail(ocRate, 'USD', t));
    }
  } else {
    var rate = currency === 'USD' ? latest.rateUsd : latest.rate;
    lines.push(rate === null || rate === undefined
      ? t('unpricedModel') + ' · ' + currentTierLabel(Date.now(), t)
      : rateName(rate, t) + ' · ' + rateDetail(rate, currency, t));
  }
  return appendQuotaLine(lines, value, t, mode, goPlan);
}

function appendQuotaLine(lines, value, t, mode, goPlan) {
  var quota = value.quota;
  var hasQuota = mode === 'quota' || (quota !== undefined && quota !== null && Number(quota.usageUsd) > 0);
  if (!hasQuota) return lines.join('\n');
  var plan = goPlan === undefined ? DEFAULT_GO_PLAN : goPlan;
  var percent = quota !== undefined && quota !== null && quota.percentByPlan
    ? Number(quota.percentByPlan[plan]) : 0;
  lines.push(t('goAllowanceUsed') + ' ' + formatPercent(percent) + ' · ' + t('plan.' + plan));
  return lines.join('\n');
}

/** 从 scope 快照取出合法货币；快照缺失或值不合法时回落到默认货币。 */
function currencyOf(snapshot) {
  var section = snapshot === null || snapshot === undefined ? undefined : snapshot.value;
  var currency = section === null || section === undefined ? undefined : section[CURRENCY_FIELD];
  return CURRENCIES.indexOf(currency) === -1 ? DEFAULT_CURRENCY : currency;
}

/** 从同一份设置快照取 Go 订阅档位，非法或缺省时回落到 Go。 */
function goPlanOf(snapshot) {
  var section = snapshot === null || snapshot === undefined ? undefined : snapshot.value;
  var plan = section === null || section === undefined ? undefined : section[GO_PLAN_FIELD];
  return GO_PLANS.indexOf(plan) === -1 ? DEFAULT_GO_PLAN : plan;
}

/**
 * 解析货币设置的来源，两者都只暴露 getSnapshot / subscribe / set：
 * - DSH 0.2+：`configForms` 按 profile 条目 id 给出本插件的 volatile 配置表单；
 * - DSH 0.1.5 及以前：`settingsScope` 按命名空间绑定用户设置文档。
 * 都缺席时返回 undefined，createCurrencyFace 退化为只读默认货币。
 */
function resolveCurrencyScope(ctx) {
  var forms = ctx.get('configForms');
  if (forms !== undefined && typeof forms.get === 'function') {
    return forms.get(SETTINGS_NAMESPACE);
  }
  var legacy = ctx.get('settingsScope');
  if (legacy !== undefined && typeof legacy.bind === 'function') {
    return legacy.bind({ namespace: SETTINGS_NAMESPACE });
  }
  return undefined;
}

/** 设置服务缺席时对外恒定返回的「不可用」快照（uSES 要求引用稳定）。 */
var UNAVAILABLE_SNAPSHOT = { status: 'unavailable', value: undefined, writable: false };

/**
 * 货币注入面。设置来源可能是**稍后**才出现的：0.2 的 `configForms` 由
 * ui-settings 提供，它在 bundle 顺序里可能晚于本插件（实测确实如此），所以这里
 * 先给不可用快照，等 attach 到真实来源后再转发订阅，组件随快照变化自行重渲染。
 */
function createCurrencyFace() {
  var current;
  var detachCurrent;
  var listeners = [];

  function notify() {
    for (var i = 0; i < listeners.length; i += 1) listeners[i]();
  }

  return {
    /** 供 apply 在来源就绪时调用；重复 attach 同一来源无副作用。 */
    attach: function (scope) {
      if (scope === undefined || scope === current) return;
      if (detachCurrent !== undefined) detachCurrent();
      current = scope;
      detachCurrent = typeof scope.subscribe === 'function' ? scope.subscribe(notify) : undefined;
      notify();
    },
    getCurrencySnapshot: function () {
      return current === undefined ? UNAVAILABLE_SNAPSHOT : current.getSnapshot();
    },
    subscribeCurrency: function (listener) {
      listeners.push(listener);
      return function () {
        var index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      };
    },
    setCurrency: function (currency) {
      if (current === undefined || CURRENCIES.indexOf(currency) === -1) return;
      // 写入失败由来源自己回读 Host 状态，这里无需额外处理。
      void current.set(CURRENCY_FIELD, currency);
    },
    setGoPlan: function (plan) {
      if (current === undefined || GO_PLANS.indexOf(plan) === -1) return;
      void current.set(GO_PLAN_FIELD, plan);
    },
  };
}

/** 订阅设置快照（uSES：getSnapshot 在变更前保持同一引用）。 */
function useCurrency(props) {
  var snapshot = React.useSyncExternalStore(
    props.subscribeCurrency,
    props.getCurrencySnapshot,
    props.getCurrencySnapshot,
  );
  return { snapshot: snapshot, currency: currencyOf(snapshot), goPlan: goPlanOf(snapshot) };
}

function CostBadge(props) {
  var value = props.useProjection('costLog');
  var running = props.useSession(function (snapshot) { return snapshot.running; });
  var t = props.t || fallbackTranslate;
  var settings = useCurrency(props);
  var displayCurrency = value !== undefined && value.hasOpenCode === true ? 'USD' : settings.currency;
  if (value === undefined) return null;

  var complete = value.complete !== false;
  var mode = value.mode === 'quota' ? 'quota' : 'money';
  var goPlan = settings.goPlan;
  var amountText;
  if (mode === 'quota') {
    var percent = value.quota !== undefined && value.quota !== null && value.quota.percentByPlan
      ? Number(value.quota.percentByPlan[goPlan]) : 0;
    amountText = t('quotaPrefix') + ' ' + formatPercent(percent);
    if (!complete) amountText = '≈' + amountText;
  } else {
    var amount = displayCurrency === 'USD' ? (Number(value.costUsd) || 0) : (Number(value.cost) || 0);
    amountText = formatCost(amount, displayCurrency);
    if (!complete && amount > 0) amountText = '≈' + amountText;
    else if (!complete) amountText = (displayCurrency === 'USD' ? '$0.00+' : '¥0.00+');
  }
  var summary = buildTooltip(value, t, displayCurrency, mode, goPlan);

  return React.createElement(
    Tooltip,
    {
      label: function () { return buildTooltip(value, t, displayCurrency, mode, goPlan); },
      side: 'top',
      delayMs: 450,
      maxWidth: 360,
      // DSH 0.4 的 conversation.input.right 位于 docked composer 内，槽位契约要求
      // 固定定位浮层 portal 到 document.body，否则气泡会被裁剪/压住；Tooltip 默认
      // portal=false，必须显式开启。
      portal: true,
    },
    React.createElement(
      'div',
      {
        className: 'dcl-root',
        'data-complete': complete ? 'true' : 'false',
        'data-mode': mode,
        'aria-label': summary,
      },
      React.createElement('span', { className: 'dcl-amount' }, amountText),
      running ? React.createElement('span', { className: 'dcl-dot', 'aria-hidden': true }) : null,
    ),
  );
}

function CurrencyRow(props) {
  var t = props.t || fallbackTranslate;
  var state = useCurrency(props);
  var snapshot = state.snapshot;
  // 命名空间未暴露给本客户端（或连接处于 memory 模式）时不占用设置页。
  if (snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable') return null;
  var writable = snapshot !== undefined && snapshot !== null && snapshot.writable === true;
  var openPair = React.useState(false);
  var open = openPair[0];
  var setOpen = openPair[1];

  // 与原生设置行一致：右侧是显示当前值的 button + chevron，选项交给 primitives.Menu。
  var selector = React.createElement(
    'button',
    {
      type: 'button',
      className: 'dcl-selector',
      disabled: !writable,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      onClick: function () { if (writable) setOpen(!open); },
    },
    t('currency.' + state.currency),
    React.createElement(IconChevronDownOutlineRegular, { className: 'dcl-chevron' }),
  );

  return React.createElement(
    'div',
    { className: 'dcl-row' },
    React.createElement(
      'div',
      { className: 'dcl-row-text' },
      React.createElement('div', { className: 'dcl-row-title' }, t('settings.title')),
      React.createElement(
        'div',
        { className: 'dcl-row-desc' },
        writable ? t('settings.description') : t('settings.unavailable'),
      ),
    ),
    React.createElement(Menu, {
      open: open,
      onClose: function () { setOpen(false); },
      items: CURRENCIES.map(function (id) { return { id: id, label: t('currency.' + id) }; }),
      selectedId: state.currency,
      onSelect: function (id) {
        setOpen(false);
        props.setCurrency(id);
      },
      align: 'end',
      portal: true,
      anchor: selector,
    }),
  );
}

function GoPlanRow(props) {
  var t = props.t || fallbackTranslate;
  var state = useCurrency(props);
  var snapshot = state.snapshot;
  if (snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable') return null;
  var writable = snapshot !== undefined && snapshot !== null && snapshot.writable === true;
  var openPair = React.useState(false);
  var open = openPair[0];
  var setOpen = openPair[1];

  var selector = React.createElement(
    'button',
    {
      type: 'button',
      className: 'dcl-selector',
      disabled: !writable,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      onClick: function () { if (writable) setOpen(!open); },
    },
    t('plan.' + state.goPlan),
    React.createElement(IconChevronDownOutlineRegular, { className: 'dcl-chevron' }),
  );

  return React.createElement(
    'div',
    { className: 'dcl-row' },
    React.createElement(
      'div',
      { className: 'dcl-row-text' },
      React.createElement('div', { className: 'dcl-row-title' }, t('goPlan.title')),
      React.createElement(
        'div',
        { className: 'dcl-row-desc' },
        writable ? t('goPlan.description') : t('settings.unavailable'),
      ),
    ),
    React.createElement(Menu, {
      open: open,
      onClose: function () { setOpen(false); },
      items: GO_PLANS.map(function (id) { return { id: id, label: t('plan.' + id) }; }),
      selectedId: state.goPlan,
      onSelect: function (id) {
        setOpen(false);
        props.setGoPlan(id);
      },
      align: 'end',
      portal: true,
      anchor: selector,
    }),
  );
}

function apply(ctx) {
  var slots = ctx.get('slots');
  if (slots === undefined) return;
  var style = document.createElement('style');
  style.dataset.plugin = 'dsh-cost-log';
  style.textContent = CSS;
  document.head.appendChild(style);
  ctx.effect(function () {
    return function () {
      if (style.parentNode) style.parentNode.removeChild(style);
    };
  });

  var locale = ctx.get('locale');
  if (locale !== undefined) {
    ctx.effect(function () {
      return locale.register(NS, { zh: DICT_ZH, en: DICT_EN });
    }, 'cost-log: dictionaries');
  }

  var currencyFace = createCurrencyFace();
  var immediate = resolveCurrencyScope(ctx);
  if (immediate !== undefined) {
    currencyFace.attach(immediate);
  } else if (typeof ctx.inject === 'function') {
    // 0.2 的 configForms 由 ui-settings 提供，可能在本插件之后才挂载（实测如此）：
    // 等它就绪再接线，避免设置行因为「取服务那一刻还没有」而永远不出现。
    ctx.inject(['configForms'], function (childCtx) {
      currencyFace.attach(resolveCurrencyScope(childCtx));
    });
  }

  // 输入框卡片内、工具行右侧：位于模型选择器左侧，紧贴发送区。
  slots.inject('conversation.input.right', function () {
    var options = {
      name: 'conversation.input.right',
      id: 'cost-log',
      order: 40,
      label: locale !== undefined ? function () { return locale.bind(NS)('costBadge'); } : '对话花费',
      inject: function () { return currencyFace; },
    };
    if (locale !== undefined) options.locale = NS;
    return slots.register(options, CostBadge);
  });

  // 设置 > 通用：货币选择行（list 槽，按 id/order 落位）。设置面缺席时组件自己
  // 渲染 null，因此这里无条件注册，等服务就绪后由注入面驱动出现。
  slots.inject('settings.general.item', function () {
    var options = {
      name: 'settings.general.item',
      id: 'cost-log-currency',
      order: 30,
      inject: function () { return currencyFace; },
    };
    if (locale !== undefined) options.locale = NS;
    return slots.register(options, CurrencyRow);
  });

  // 设置 > 通用：OpenCode Go 套餐档位（决定额度百分比的分母）。
  slots.inject('settings.general.item', function () {
    var options = {
      name: 'settings.general.item',
      id: 'cost-log-goplan',
      order: 31,
      inject: function () { return currencyFace; },
    };
    if (locale !== undefined) options.locale = NS;
    return slots.register(options, GoPlanRow);
  });
}

module.exports = { name: 'cost-log', inject: ['slots', 'locale'], apply: apply };
return module.exports; } });
