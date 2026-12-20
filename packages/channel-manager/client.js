window.__ModuleLoader__.load({
  id: 'dsh-channel-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'channelManager'
    const API = '/channel-manager/api'
    const PROTOCOLS = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']
    let translate = (key, params) => {
      if (!params) return key
      return String(key).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
    }

    /* ------------------------------------------------------------------ *
     * Locale dictionaries
     * ------------------------------------------------------------------ */
    const zh = {
      navLabel: '渠道',
      title: '渠道管家',
      subtitle: '管理所有模型渠道的配置、密钥、默认模型与速度。',
      navListTitle: '渠道列表',
      navSearchPlaceholder: '搜索渠道或模型…',
      navNoMatch: '没有匹配的渠道',
      navDefaultTag: '默认',
      sortBtn: '排序',
      sortDone: '完成',
      sortBtnHint: '自定义渠道顺序',
      sortDoneHint: '退出排序',
      sortHint: '拖动条目，或用 ↑ ↓ 调整顺序',
      moveUp: '上移',
      moveDown: '下移',
      usageToday: '今日',
      usageTodayHint: '来自本机会话日志的今日用量。折算前 = 原价（DeepSeek 官方价，按官方峰谷时段计价）；折算后 = 原价 × 会员折扣（月费 ÷ 每月额度，如 Ollama Cloud Pro $20/月含 $60 额度 → 1/3 价）。没有会员数据的渠道只显示折算前。',
      usageAfter: '折算后',
      usageBefore: '折算前',
      planSection: '会员套餐',
      planBadge: '会员',
      planNone: '还没有记录会员套餐。填一下档次、月费和额度，就能看到按原价用 API 要花多少钱、会员折算多少钱、本周期回本没有。',
      planAdd: '记录会员套餐',
      planEdit: '编辑会员套餐',
      planDialogTitle: '会员套餐',
      planDialogSubtitle: '{name} · 只保存在本机',
      planFieldTier: '档次（如 Pro / Max）',
      planFieldTierPlaceholder: 'Pro',
      planFieldFee: '月费',
      planFieldCurrency: '币种',
      planFieldAllowance: '每月额度（选填）',
      planFieldAllowancePlaceholder: '如 60',
      planFieldAllowanceCurrency: '额度币种',
      planHint: '折算后的会员价 = 原价 × 月费 ÷ 每月额度；没填额度就按月费 ÷ 当月天数。回本 = 本周期 API 原价 ÷ 月费。',
      planSave: '保存套餐',
      planSaved: '已保存会员套餐',
      planCleared: '已清除会员套餐',
      planClearRecord: '清除套餐记录',
      planClearConfirmBtn: '再点一次确认清除',
      planInvalidFee: '月费必须是正数',
      planInvalidAllowance: '每月额度必须是正数',
      planLine: '会员 {tier} · {fee}/月',
      planAllowanceSuffix: ' · 额度 {amount}',
      planPaybackDone: '已回本（多省 {over}）',
      planPaybackLeft: '还差 {left} 回本',
      planTodayLine: '今日原价 {list} → 会员折算 {member}',
      planTodayTitle: '今日套餐',
      planCycleLine: '本周期 {from} → {next} · 原价 {used} / 月费 {paid}',
      planCumulativeLine: '累计 原价 {used} / 已付 {paid}（{months} 个月）',
      planFieldStartedAt: '开通日期（选填）',
      planSummaryTitle: '套餐合计',
      planSummaryToday: '今日 {amount}',
      planSummaryCumulative: '本周期原价 {used} / 月费 {paid}',
      planSummaryPayback: '已回本 {done}/{total}',
      planFooterCycle: '本周期 原价 {used} / {fee}',
      planFooterSummary: '本周期 原价 {used} / 月费 {fee}',
      planFooterAllowanceUnset: '额度 —',
      deepseekAccountBalance: 'DeepSeek 账号余额',
      turnCostLabel: '本轮原价',
      turnCostHint: '本轮费用（原价）· 点击展开明细',
      turnCostNote: '按原价估算：DeepSeek 官方价（峰谷计价）；非 DeepSeek 模型用内置价目表。不含会员套餐折算。',
      sessionCostLabel: '本会话原价',
      sessionCostNote: '按原价估算：DeepSeek 官方价（峰谷计价）；非 DeepSeek 模型用内置价目表。不含会员套餐折算。',
      costCalls: '{n} 次调用',
      costInput: '输入',
      costCacheRead: '缓存读',
      costCacheWrite: '缓存写',
      costOutput: '输出',
      costUnpriced: '有 {n} 次调用没有价格数据，未计入金额',
      rowCostTitle: '本会话累计原价 {cost} · {calls} 次调用',
      rowCostDetail: '累计原价 {cost} · 输入 {input} · 缓存 {cache} · 输出 {output}',
      usageDetailTitle: '今日用量',
      usageCalls: '{n} 次调用',
      usageInput: '输入',
      usageOutput: '输出',
      usageCache: '缓存',
      refresh: '刷新',
      refreshing: '刷新中…',
      addChannel: '添加渠道',
      loading: '正在读取渠道…',
      loadError: '无法读取渠道信息',
      retry: '重试',
      noChannels: '还没有可用渠道',
      noChannelsHint: '点击「添加渠道」配置第一个自定义渠道。',
      noEditorWarn: '当前 profile 没有可用的配置编辑器，只能查看渠道，无法新增或编辑。',
      noLlmWarn: 'LLM 服务不可用，模型列表可能不完整。',
      summaryDefault: '默认',
      channelsUnit: '个渠道',
      modelsUnit: '个可用模型',
      modelsOnlyUnit: '个模型',
      none: '未设置',
      defaultBadge: '当前默认',
      ready: '已就绪',
      needsKey: '缺少密钥',
      notRegistered: '未注册',
      lockedBadge: '只读（表达式）',
      credentialUnknown: '密钥状态未知',
      managedTag: '可管理',
      builtinTag: '内置',
      apiInherited: '协议沿用 pi-ai 默认',
      builtinEndpoint: '端点由内置适配器决定',
      keyLabelShort: '密钥',
      keyMaskedTitle: '脱敏预览',
      keyUnset: '未配置',
      keyConfigured: '已配置',
      keyMissing: '缺少密钥',
      nativeAuth: '适配器自带认证',
      test: '测速',
      testing: '测速中…',
      manage: '管理',
      collapse: '收起',
      setDefault: '设为默认',
      updateDefault: '更新默认',
      currentDefaultBtn: '当前默认',
      defaultUpdated: '已切换默认模型',
      testPass: '测速完成',
      testFail: '测速失败',
      ttft: '首字',
      total: '总耗时',
      speed: '速度',
      effortLabel: '思考等级',
      defaultEffort: '默认',
      showAllModels: '展开全部模型',
      showFewerModels: '收起模型',
      noModels: '这个渠道还没有可用模型。',
      keySection: '密钥与认证',
      keyEnvRef: '密钥引用',
      keySource: '来源',
      keyStoredSource: 'DSH 凭据库',
      keyClear: '清除已存密钥',
      keyClearConfirmBtn: '确认清除',
      keyClearConfirm: '再次点击「确认清除」将删除凭据库中该引用的值；若存在同名环境变量，它会重新生效。',
      keyClearConfirmShared: '再次点击将清除凭据库中该引用的值，以下渠道也会受影响：',
      keySetNew: '设置新密钥',
      keyCancel: '取消',
      keySave: '保存密钥',
      keyWorking: '处理中…',
      keyPlaceholder: '粘贴新的 API Key',
      keyEmpty: '请输入 API Key',
      keySaved: '密钥已保存到 DSH 凭据库',
      keyCleared: '已清除凭据库中保存的密钥',
      keyHint: '密钥只保存在 DSH 凭据库，不会写入配置文件或页面状态；修改后对下一次请求生效。',
      keyClearHint: '清除只会移除凭据库里保存的值；若仍有同名环境变量，它会重新生效。',
      keyNoneManagedHint: '该渠道没有填写密钥引用（apiKeyEnv），会使用提供方自带的认证方式；如需 API Key，请点击下方「编辑渠道」补上引用。',
      keyNoneHint: '此渠道未声明密钥引用（apiKeyEnv）；它会使用适配器自带的认证方式。',
      recordConfigured: '已登录',
      recordHint: '通过适配器保存的账户登录记录；如需退出登录，请使用对应提供方的登录入口。',
      editChannel: '编辑渠道',
      editHint: '改动会直接写入当前 profile 的渠道配置，保存后立即生效。',
      builtinReadonlyHint: '内置或其他插件注册的渠道在此只读；请到对应的设置或插件里修改。',
      deleteChannel: '删除渠道',
      deleteConfirm: '再次点击确认删除',
      deleteDefaultBlocked: '当前默认渠道不能删除，请先切换默认模型',
      deleteWarn: '仅删除渠道配置，不会删除凭据库中已保存的密钥。',
      lockedHint: '该渠道配置包含 !!js 表达式，请直接在 cordis.patch.yml 里修改。',
      edited: '渠道配置已保存',
      deleted: '已删除渠道',
      dialogAddTitle: '添加渠道',
      dialogEditTitle: '编辑渠道',
      dialogHint: '写入 llm-pi-ai 的 providers 配置，保存后立即生效。',
      fieldProvider: '渠道标识（provider key）',
      fieldProviderHint: '请求时使用的路由名，例如 my-gateway；创建后不可修改。',
      fieldName: '显示名称',
      fieldNamePlaceholder: '例如 我的中转站',
      fieldApi: 'API 协议',
      fieldApiKeep: '沿用 pi-ai 内置默认',
      fieldBaseUrl: 'Base URL',
      fieldBaseUrlHint: '编辑时留空会移除自定义地址，回退到 pi-ai 默认端点（如存在）。',
      fieldKeyRef: '密钥引用（apiKeyEnv）',
      fieldKeyRefHint: '环境变量名，例如 MY_GATEWAY_API_KEY；留空且填写密钥时自动生成 CHM_<ID>_API_KEY。',
      fieldKey: 'API Key',
      fieldKeyEditHint: '留空则保持现有密钥不变；填写后会保存到 DSH 凭据库。',
      fieldKeyEditHintChanged: '引用已修改：留空不会带上旧密钥，新引用将暂时没有可用密钥（旧密钥仍在旧引用下）。',
      keyRefChangedWarning: '密钥引用已修改：旧引用下保存的密钥不会自动迁移。若要立即生效，请在下方填写新密钥，或保存后在卡片里为新引用设置密钥。',
      fieldKeyAddHint: '可选，同时保存到 DSH 凭据库；不会写入配置文件。',
      fieldKeyPlaceholder: '可留空',
      fieldModels: '模型列表',
      fieldModelsHint: '每行一个：id | 显示名称 | 上下文窗口 | 最大输出（后三项可省略）。',
      fieldModelsPlaceholder: 'deepseek-v4.1-flash-1214 | DeepSeek V4.1 Flash 1214 | 1000000 | 384000',
      cancel: '取消',
      saving: '保存中…',
      saveChannel: '保存渠道',
      deleting: '删除中…',
      modelsError: '模型列表格式有误：',
      modelsLineMissingId: '第 {line} 行缺少模型 ID',
      modelsLinePositiveInt: '{label}（第 {line} 行）必须是正整数',
      providerRequired: '请填写渠道标识',
      modelsRequired: '至少填写一个模型',
      serviceConnectFailed: '渠道服务连接失败，请确认插件已启用',
      serviceError: '渠道服务出错（{status}）',
      close: '关闭',
      minAgo: '分钟前',
      hourAgo: '小时前',
      dayAgo: '天前',
      justNow: '刚刚',
      unexpected: '操作失败，请稍后重试',
      testResultUnknown: '未知错误',
      validationContext: '上下文窗口',
      validationMaxTokens: '最大输出',
      quotaTitle: '剩余额度',
      quotaLoading: '正在查询额度…',
      quotaFetchError: '额度查询失败',
      quotaSourceMinimax: 'MiniMax M Plan',
      quotaSourceGo: 'OpenCode Go',
      quotaSourceDeepSeekBalance: 'DeepSeek API 余额',
      quotaSourceDeepSeekAccount: 'DeepSeek 账户钱包',
      quotaSourceOllama: 'Ollama Cloud 余额',
      quotaSourceNewApi: '中转站额度',
      quotaSourceManual: '手动记录',
      quotaFiveHour: '5 小时',
      quotaWeekly: '每周',
      quotaMonthly: '每月',
      quotaBalance: '余额',
      quotaRemaining: '剩余',
      quotaUsed: '已用',
      quotaReset: '重置',
      quotaUnlimited: '不限量',
      quotaExhausted: '已用尽',
      quotaAt: '更新于',
      quotaNotConfigured: '缺少可用的查询凭据，无法自动查询额度。',
      quotaUnsupported: '该渠道暂未接入自动额度查询。',
      quotaAuth: '查询凭据无效或未获授权。',
      quotaForbidden: '该凭据没有额度查询权限或订阅。',
      quotaRateLimited: '额度接口暂时限流，请稍后刷新。',
      quotaNetwork: '无法连接额度接口，请检查网络后刷新。',
      quotaHttp: '额度接口返回 HTTP {status}。',
      quotaNoData: '额度接口没有返回可识别的用量。',
      quotaUnknownError: '额度查询出错，请稍后重试。',
      quotaManualBtn: '手动记录额度',
      quotaManualEditBtn: '修改额度记录',
      quotaManualBadge: '手动',
      quotaManualHint: '手动记录只保存你填写的快照，不会自动扣减；自动额度查询可用时以自动结果为准。',
      quotaDialogTitle: '手动记录额度',
      quotaDialogSubtitle: '为「{name}」记录当前剩余的额度快照。',
      quotaFieldRemaining: '剩余额度',
      quotaFieldTotal: '总额度（可选）',
      quotaFieldUnit: '单位',
      quotaFieldResetDate: '重置日期（可选）',
      quotaFieldNote: '备注（可选）',
      quotaFieldNotePlaceholder: '例如：来自百炼控制台',
      quotaSave: '保存记录',
      quotaClearRecord: '清除记录',
      quotaClearConfirmBtn: '确认清除',
      quotaSaved: '额度记录已保存',
      quotaCleared: '手动额度记录已清除',
      quotaInvalidRemaining: '剩余额度必须是非负数',
      quotaInvalidTotal: '总额度必须是正数',
      quotaRemainingOverTotal: '剩余额度不能大于总额度',
      quotaResetInvalid: '重置日期格式应为 YYYY-MM-DD',
      quotaAvailableBalance: '可用余额',
      quotaGranted: '赠金',
      quotaAllowance: '额度',
      quotaManualWindow: '手动快照',
      quotaExpires: '到期日',
      quotaResetPassed: '已过',
      quotaRefreshing: '额度更新中…',
      quotaSourceAuto: '自动查询',
      quotaAccountWide: '账号级',
    }

    const en = {
      navLabel: 'Channels',
      title: 'Channel manager',
      subtitle: 'Manage every model channel: routes, keys, the default model and speed.',
      navListTitle: 'Channels',
      navSearchPlaceholder: 'Search channels or models…',
      navNoMatch: 'No matching channels',
      navDefaultTag: 'Default',
      sortBtn: 'Sort',
      sortDone: 'Done',
      sortBtnHint: 'Customize channel order',
      sortDoneHint: 'Exit sorting',
      sortHint: 'Drag items, or use ↑ ↓ to reorder',
      moveUp: 'Move up',
      moveDown: 'Move down',
      usageToday: 'Today',
      usageTodayHint: 'Today’s usage, summed from the local Session logs. Before = list price (DeepSeek official rates, peak/off-peak aware); After = list price × membership discount (monthly fee ÷ monthly allowance; e.g. Ollama Cloud Pro $20/month incl. $60 → one third). Channels without membership data show the list price only.',
      usageAfter: 'After',
      usageBefore: 'Before',
      planSection: 'Membership plan',
      planBadge: 'Plan',
      planNone: 'No membership plan recorded yet. Fill in the tier, monthly fee and allowance to see the API list price, the member-discounted price, and whether the plan has paid for itself this cycle.',
      planAdd: 'Record membership plan',
      planEdit: 'Edit membership plan',
      planDialogTitle: 'Membership plan',
      planDialogSubtitle: '{name} · stored on this machine only',
      planFieldTier: 'Tier (e.g. Pro / Max)',
      planFieldTierPlaceholder: 'Pro',
      planFieldFee: 'Monthly fee',
      planFieldCurrency: 'Currency',
      planFieldAllowance: 'Monthly allowance (optional)',
      planFieldAllowancePlaceholder: 'e.g. 60',
      planFieldAllowanceCurrency: 'Allowance currency',
      planHint: 'Member price = list price × monthly fee ÷ monthly allowance; without an allowance the fee is spread over the days of the month. Payback = cycle list price ÷ monthly fee.',
      planSave: 'Save plan',
      planSaved: 'Membership plan saved',
      planCleared: 'Membership plan cleared',
      planClearRecord: 'Clear plan record',
      planClearConfirmBtn: 'Click again to confirm',
      planInvalidFee: 'Monthly fee must be a positive number',
      planInvalidAllowance: 'Monthly allowance must be a positive number',
      planLine: '{tier} plan · {fee}/mo',
      planAllowanceSuffix: ' · {amount} allowance',
      planPaybackDone: 'Paid back (+{over})',
      planPaybackLeft: '{left} short of paying back',
      planTodayLine: 'Today list {list} → member {member}',
      planTodayTitle: 'Plans today',
      planCycleLine: 'This cycle {from} → {next} · list {used} / fee {paid}',
      planCumulativeLine: 'Total list {used} / paid {paid} ({months} mo)',
      planFieldStartedAt: 'Start date (optional)',
      planSummaryTitle: 'Plans total',
      planSummaryToday: 'today {amount}',
      planSummaryCumulative: 'cycle list {used} / fee {paid}',
      planSummaryPayback: 'paid back {done}/{total}',
      planFooterCycle: 'Cycle list {used} / {fee}',
      planFooterSummary: 'Cycle list {used} / fee {fee}',
      planFooterAllowanceUnset: 'allowance —',
      deepseekAccountBalance: 'DeepSeek account balance',
      turnCostLabel: 'Turn list price',
      turnCostHint: 'Turn cost at list price · click for details',
      turnCostNote: 'Estimated at list price: DeepSeek official rates (peak/off-peak); a small built-in table for other models. Excludes membership discounts.',
      sessionCostLabel: 'Session list price',
      sessionCostNote: 'Estimated at list price: DeepSeek official rates (peak/off-peak); a small built-in table for other models. Excludes membership discounts.',
      costCalls: '{n} calls',
      costInput: 'Input',
      costCacheRead: 'Cache read',
      costCacheWrite: 'Cache write',
      costOutput: 'Output',
      costUnpriced: '{n} calls had no price data and are not included in the amount',
      rowCostTitle: 'Session total at list price {cost} · {calls} calls',
      rowCostDetail: 'Total at list price {cost} · input {input} · cache {cache} · output {output}',
      usageDetailTitle: 'Today’s usage',
      usageCalls: '{n} calls',
      usageInput: 'in',
      usageOutput: 'out',
      usageCache: 'cache',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      addChannel: 'Add channel',
      loading: 'Loading channels…',
      loadError: 'Could not load channels',
      retry: 'Retry',
      noChannels: 'No channels yet',
      noChannelsHint: 'Click Add channel to configure your first custom route.',
      noEditorWarn: 'This profile has no config editor; channels are read-only.',
      noLlmWarn: 'LLM service unavailable; model lists may be incomplete.',
      summaryDefault: 'Default',
      channelsUnit: 'channels',
      modelsUnit: 'models',
      modelsOnlyUnit: 'models',
      none: 'not set',
      defaultBadge: 'Default',
      ready: 'Ready',
      needsKey: 'Key missing',
      notRegistered: 'Not registered',
      lockedBadge: 'Read-only (expressions)',
      credentialUnknown: 'Key status unknown',
      managedTag: 'Editable',
      builtinTag: 'Built-in',
      apiInherited: 'Protocol: pi-ai default',
      builtinEndpoint: 'Endpoint owned by the built-in adapter',
      keyLabelShort: 'Key',
      keyMaskedTitle: 'Masked preview',
      keyUnset: 'Not configured',
      keyConfigured: 'Configured',
      keyMissing: 'Missing',
      nativeAuth: 'Adapter-managed auth',
      test: 'Test',
      testing: 'Testing…',
      manage: 'Manage',
      collapse: 'Collapse',
      setDefault: 'Set default',
      updateDefault: 'Update default',
      currentDefaultBtn: 'Current default',
      defaultUpdated: 'Default model updated',
      testPass: 'Probe finished',
      testFail: 'Probe failed',
      ttft: 'First token',
      total: 'Total',
      speed: 'Speed',
      effortLabel: 'Reasoning effort',
      defaultEffort: 'Default',
      showAllModels: 'Show all models',
      showFewerModels: 'Show fewer models',
      noModels: 'This channel has no available models yet.',
      keySection: 'Credentials & auth',
      keyEnvRef: 'Credential reference',
      keySource: 'Source',
      keyStoredSource: 'DSH credential store',
      keyClear: 'Clear stored key',
      keyClearConfirmBtn: 'Confirm clear',
      keyClearConfirm: 'Click Confirm clear again to remove the stored value for this reference; a same-named environment variable then takes effect again.',
      keyClearConfirmShared: 'Click again to clear the stored value for this reference; these channels are affected too: ',
      keySetNew: 'Set a new key',
      keyCancel: 'Cancel',
      keySave: 'Save key',
      keyWorking: 'Working…',
      keyPlaceholder: 'Paste a new API key',
      keyEmpty: 'Enter an API key',
      keySaved: 'Key saved to the DSH credential store',
      keyCleared: 'Removed the stored key',
      keyHint: 'The key lives only in the DSH credential store; it is never written to config files or page state, and applies to the next request.',
      keyClearHint: 'Clearing removes only the stored value; a same-named environment variable takes effect again.',
      keyNoneManagedHint: 'This channel has no credential reference (apiKeyEnv), so its provider-native auth is used. Click Edit channel below to add a reference before saving a key.',
      keyNoneHint: 'This channel declares no credential reference (apiKeyEnv); the adapter handles auth itself.',
      recordConfigured: 'Signed in',
      recordHint: 'This account login was saved by the adapter. Use the provider’s own login entry to sign out.',
      editChannel: 'Edit channel',
      editHint: 'Changes are written directly to the profile channel config and apply immediately.',
      builtinReadonlyHint: 'Built-in and other-plugin routes are read-only here; edit them in their own settings or plugin.',
      deleteChannel: 'Delete channel',
      deleteConfirm: 'Click again to delete',
      deleteDefaultBlocked: 'The default channel cannot be deleted; switch the default model first',
      deleteWarn: 'The channel config is removed; its stored key in the credential store is kept.',
      lockedHint: 'This channel contains !!js expressions; edit it directly in cordis.patch.yml.',
      edited: 'Channel saved',
      deleted: 'Channel deleted',
      dialogAddTitle: 'Add channel',
      dialogEditTitle: 'Edit channel',
      dialogHint: 'Writes the llm-pi-ai providers config; the change applies on save.',
      fieldProvider: 'Channel id (provider key)',
      fieldProviderHint: 'Route name used by requests, e.g. my-gateway. It cannot change after creation.',
      fieldName: 'Display name',
      fieldNamePlaceholder: 'e.g. My gateway',
      fieldApi: 'API protocol',
      fieldApiKeep: 'Keep the pi-ai catalog default',
      fieldBaseUrl: 'Base URL',
      fieldBaseUrlHint: 'Leaving it empty while editing removes the override and falls back to the pi-ai default endpoint if one exists.',
      fieldKeyRef: 'Credential reference (apiKeyEnv)',
      fieldKeyRefHint: 'An env-var name such as MY_GATEWAY_API_KEY. Leave empty with a key filled in to derive CHM_<ID>_API_KEY.',
      fieldKey: 'API Key',
      fieldKeyEditHint: 'Leave blank to keep the current key; a new value is saved to the DSH credential store.',
      fieldKeyEditHintChanged: 'Reference changed: leaving this blank does not carry the old key over, so the new reference has no usable key yet (the old key stays under the old reference).',
      keyRefChangedWarning: 'The credential reference changed: the key stored under the old reference is not migrated. Enter a new key below, or set one for the new reference from the card after saving.',
      fieldKeyAddHint: 'Optional; saved to the DSH credential store and never written to config.',
      fieldKeyPlaceholder: 'Optional',
      fieldModels: 'Models',
      fieldModelsHint: 'One per line: id | display name | context window | max output (the last three are optional).',
      fieldModelsPlaceholder: 'deepseek-v4.1-flash-1214 | DeepSeek V4.1 Flash 1214 | 1000000 | 384000',
      cancel: 'Cancel',
      saving: 'Saving…',
      saveChannel: 'Save channel',
      deleting: 'Deleting…',
      modelsError: 'Could not parse the model list: ',
      modelsLineMissingId: 'Line {line}: missing model id',
      modelsLinePositiveInt: '{label} (line {line}) must be a positive integer',
      providerRequired: 'Enter a channel id',
      modelsRequired: 'Add at least one model',
      serviceConnectFailed: 'Could not reach the channel service; make sure the plugin is enabled',
      serviceError: 'Channel service error ({status})',
      close: 'Close',
      minAgo: 'min ago',
      hourAgo: 'h ago',
      dayAgo: 'd ago',
      justNow: 'just now',
      unexpected: 'Something went wrong, please try again',
      testResultUnknown: 'Unknown error',
      validationContext: 'context window',
      validationMaxTokens: 'max output',
      quotaTitle: 'Remaining quota',
      quotaLoading: 'Checking quota…',
      quotaFetchError: 'Quota check failed',
      quotaSourceMinimax: 'MiniMax M Plan',
      quotaSourceGo: 'OpenCode Go',
      quotaSourceDeepSeekBalance: 'DeepSeek API balance',
      quotaSourceDeepSeekAccount: 'DeepSeek account wallet',
      quotaSourceOllama: 'Ollama Cloud balance',
      quotaSourceNewApi: 'Relay quota',
      quotaSourceManual: 'Manual snapshot',
      quotaFiveHour: '5-hour',
      quotaWeekly: 'Weekly',
      quotaMonthly: 'Monthly',
      quotaBalance: 'Balance',
      quotaRemaining: 'remaining',
      quotaUsed: 'used',
      quotaReset: 'Resets',
      quotaUnlimited: 'Unlimited',
      quotaExhausted: 'Exhausted',
      quotaAt: 'Updated',
      quotaNotConfigured: 'No usable credential for automatic quota lookup.',
      quotaUnsupported: 'No automatic quota source for this channel.',
      quotaAuth: 'The quota credential is invalid or not authorized.',
      quotaForbidden: 'This credential has no quota permission or subscription.',
      quotaRateLimited: 'The quota endpoint is rate-limiting; refresh again later.',
      quotaNetwork: 'Could not reach the quota endpoint; check the network and refresh.',
      quotaHttp: 'The quota endpoint returned HTTP {status}.',
      quotaNoData: 'The quota endpoint returned no recognizable usage.',
      quotaUnknownError: 'Quota lookup failed; please try again later.',
      quotaManualBtn: 'Record quota',
      quotaManualEditBtn: 'Edit quota record',
      quotaManualBadge: 'Manual',
      quotaManualHint: 'A manual record is a snapshot you enter; it does not decrease automatically. Automatic quota data takes precedence when available.',
      quotaDialogTitle: 'Record remaining quota',
      quotaDialogSubtitle: 'Record a snapshot of the remaining quota for {name}.',
      quotaFieldRemaining: 'Remaining',
      quotaFieldTotal: 'Total (optional)',
      quotaFieldUnit: 'Unit',
      quotaFieldResetDate: 'Reset date (optional)',
      quotaFieldNote: 'Note (optional)',
      quotaFieldNotePlaceholder: 'e.g. copied from the provider console',
      quotaSave: 'Save record',
      quotaClearRecord: 'Clear record',
      quotaClearConfirmBtn: 'Confirm clear',
      quotaSaved: 'Quota record saved',
      quotaCleared: 'Manual quota record cleared',
      quotaInvalidRemaining: 'Remaining must be a non-negative number',
      quotaInvalidTotal: 'Total must be a positive number',
      quotaRemainingOverTotal: 'Remaining cannot exceed total',
      quotaResetInvalid: 'Reset date should be YYYY-MM-DD',
      quotaAvailableBalance: 'Available balance',
      quotaGranted: 'Bonus',
      quotaAllowance: 'Allowance',
      quotaManualWindow: 'Manual snapshot',
      quotaExpires: 'Expires',
      quotaResetPassed: 'passed',
      quotaRefreshing: 'updating quota…',
      quotaSourceAuto: 'Auto lookup',
      quotaAccountWide: 'account-wide',
    }

    /* ------------------------------------------------------------------ *
     * HTTP API
     * ------------------------------------------------------------------ */
    async function api(action, input = {}) {
      let response
      try {
        response = await fetch(API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Channel-Manager': '1' },
          cache: 'no-store',
          body: JSON.stringify({ action, input }),
        })
      } catch {
        throw new Error(translate('serviceConnectFailed'))
      }
      const data = await response.json().catch(() => null)
      if (!response.ok || !data || data.ok !== true) {
        throw new Error(data && typeof data.error === 'string' ? data.error : translate('serviceError', { status: response.status }))
      }
      return data.result
    }

    /* ------------------------------------------------------------------ *
     * Small display helpers
     * ------------------------------------------------------------------ */
    function formatDuration(ms) {
      if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'
      if (ms < 1000) return `${Math.round(ms)} ms`
      return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`
    }

    function formatTps(value, estimated) {
      if (value === null || value === undefined || !Number.isFinite(value)) return '—'
      const text = value >= 100 ? String(Math.round(value)) : value.toFixed(1)
      return `${estimated ? '≈' : ''}${text} tok/s`
    }

    function formatContext(value) {
      if (!Number.isFinite(value) || value <= 0) return ''
      if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`
      if (value >= 1_000) return `${(value / 1_000).toFixed(value % 1_000 === 0 ? 0 : 1)}K`
      return String(value)
    }

    function testKey(provider, model) {
      return `${provider}\u0000${model}`
    }

    function timeAgo(at, t) {
      if (!at) return ''
      const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000))
      if (seconds < 60) return t('justNow')
      if (seconds < 3600) return `${Math.floor(seconds / 60)} ${t('minAgo')}`
      if (seconds < 86400) return `${Math.floor(seconds / 3600)} ${t('hourAgo')}`
      return `${Math.floor(seconds / 86400)} ${t('dayAgo')}`
    }

    function sourceLabel(source, t) {
      if (!source) return ''
      if (/store|credential|keyring|file/i.test(source)) return t('keyStoredSource')
      return String(source).length > 48 ? `${String(source).slice(0, 47)}…` : String(source)
    }

    /** Credential services may return a long mask; keep the preview compact. */
    function shortMask(value) {
      const text = String(value ?? '')
      if (text.length <= 26) return text
      return `${text.slice(0, 10)}…${text.slice(-6)}`
    }

    function formatTokens(value) {
      const n = Number(value)
      if (!Number.isFinite(n) || n < 0) return '—'
      if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
      if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`
      if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K`
      return String(Math.round(n))
    }

    function formatCount(value) {
      const n = Number(value)
      if (!Number.isFinite(n) || n < 0) return '—'
      try {
        return Math.round(n).toLocaleString()
      } catch {
        return String(Math.round(n))
      }
    }

    function formatUsageMoney(amount, usage) {
      const value = Number(amount)
      if (!Number.isFinite(value)) return '—'
      const currency = usage?.currency || 'CNY'
      const symbol = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : ''
      const prefix = symbol || `${currency} `
      if (value <= 0) return `${prefix}0`
      if (value < 0.01) return `<${prefix}0.01`
      const text = value >= 1000
        ? value.toLocaleString(undefined, { maximumFractionDigits: 0 })
        : value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      return `${prefix}${text}`
    }

    /**
     * Ollama Cloud plan fees (USD per month) keyed by the monthly included
     * allowance the quota endpoint reports: Pro $20 → $60, Max $100 → $300,
     * Team $500 → $1,000. Any other allowance has no known fee.
     */
    const OLLAMA_PLAN_FEE_BY_ALLOWANCE = { 60: 20, 300: 100, 1000: 500 }

    /**
     * 「折算后（会员价）」= 折算前（DeepSeek 原价）× 会员折扣。
     *
     * With a manually recorded plan: discount = 月费 ÷ 每月额度 (same currency),
     * or the fee spread over the days of the month when no allowance is given.
     * Without a plan, Ollama Cloud falls back to the plan fee implied by the
     * quota allowance ($60 → Pro $20, $300 → Max $100, $1000 → Team $500).
     *
     * @param entry - one provider bucket from `usage.byProvider` (cost = 折算前).
     * @param quota - that channel's quota snapshot, or null.
     * @param usage - the whole `state.usage` (currency, fx rates, day).
     * @param plan - the recorded membership plan of this channel, or null.
     * @returns `{ amount, currency, discount, fee, allowance, source }` or null.
     */
    function memberPriceOf(entry, quota, usage, plan = null) {
      const listCost = Number(entry?.cost)
      const safeListCost = Number.isFinite(listCost) && listCost > 0 ? listCost : 0
      const currency = usage?.currency || 'CNY'
      const usdToCny = Number(usage?.rates?.CNY) || 6.7038

      if (plan && Number.isFinite(Number(plan.fee)) && Number(plan.fee) > 0) {
        const fee = Number(plan.fee)
        const feeCurrency = plan.currency === 'CNY' ? 'CNY' : 'USD'
        const feeCny = feeCurrency === 'CNY' ? fee : fee * usdToCny
        let allowance = Number.isFinite(Number(plan.allowance)) && Number(plan.allowance) > 0 ? Number(plan.allowance) : null
        let allowanceCurrency = allowance === null
          ? null
          : (plan.allowanceCurrency === 'CNY' || plan.allowanceCurrency === 'USD' ? plan.allowanceCurrency : feeCurrency)
        if (allowance === null && quota && Array.isArray(quota.windows)) {
          const balance = quota.windows.find(w => w && w.unit === 'currency' && Number(w.allowance) > 0)
          if (balance) {
            allowance = Number(balance.allowance)
            allowanceCurrency = balance.currency === 'CNY' ? 'CNY' : 'USD'
          }
        }
        if (allowance !== null) {
          // 月费与额度可能不同币种（如 Ollama 月费 ¥140、额度 $60）：都换成人民币再比。
          const allowanceCny = allowanceCurrency === 'CNY' ? allowance : allowance * usdToCny
          const discount = feeCny / allowanceCny
          return {
            amount: safeListCost * discount, currency, discount, fee, feeCurrency,
            allowance, allowanceCurrency, source: 'plan',
          }
        }
        const days = daysInMonth(usage?.day)
        return { amount: feeCny / days, currency, discount: null, fee, feeCurrency, allowance: null, allowanceCurrency: null, source: 'plan-daily' }
      }

      if (safeListCost <= 0) return null
      if (!quota || quota.status !== 'ok' || !Array.isArray(quota.windows)) return null
      const balance = quota.windows.find(w => w && w.unit === 'currency' && Number(w.allowance) > 0)
      if (!balance) return null
      const allowance = Number(balance.allowance)
      const fee = OLLAMA_PLAN_FEE_BY_ALLOWANCE[allowance]
      if (!fee) return null
      const discount = fee / allowance
      return { amount: safeListCost * discount, currency, discount, fee, feeCurrency: 'USD', allowance, source: 'quota' }
    }

    /** Days in the month of a YYYY-MM-DD day key (fallback: current month). */
    function daysInMonth(dayKey) {
      const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(dayKey || ''))
      const now = new Date()
      const year = match ? Number(match[1]) : now.getFullYear()
      const month = match ? Number(match[2]) : now.getMonth() + 1
      return new Date(year, month, 0).getDate()
    }

    function formatQuotaNumber(value, digits = 6) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
      return Number(value).toLocaleString(undefined, { maximumFractionDigits: digits })
    }

    function formatMoney(amount, currency) {
      const value = Number(amount)
      if (!Number.isFinite(value)) return '—'
      const symbol = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : ''
      const magnitude = Math.abs(value)
      // Keep cents for normal balances, but never round a small positive
      // balance down to 0.00; show up to 8 fractional digits when needed.
      const maxFraction = magnitude > 0 && magnitude < 0.01 ? 8 : magnitude < 1 ? 4 : 4
      const text = value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: maxFraction })
      return symbol ? `${symbol}${text}` : `${text} ${currency || ''}`.trim()
    }

    function formatPercent(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return '—'
      const rounded = Math.round(number * 10) / 10
      return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`
    }

    function parseQuotaDate(value) {
      if (typeof value !== 'string' || !value) return null
      if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const [year, month, day] = value.split('-').map(Number)
        return new Date(year, month - 1, day)
      }
      const date = new Date(value)
      return Number.isFinite(date.getTime()) ? date : null
    }

    function formatQuotaReset(value, t) {
      const date = parseQuotaDate(value)
      if (!date) return ''
      const now = new Date()
      const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      const options = dateOnly
        ? { month: 'short', day: 'numeric', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }
        : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }
      let rendered
      try {
        rendered = date.toLocaleString(undefined, options)
      } catch {
        rendered = date.toLocaleString()
      }
      const passed = date.getTime() < now.getTime()
      return `${t('quotaReset')} ${rendered}${passed ? ` · ${t('quotaResetPassed')}` : ''}`
    }

    function formatQuotaUpdated(at, t) {
      if (!at) return ''
      const date = new Date(at)
      if (!Number.isFinite(date.getTime())) return ''
      const sameDay = date.toDateString() === new Date().toDateString()
      const options = sameDay
        ? { hour: '2-digit', minute: '2-digit' }
        : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
      try {
        return `${t('quotaAt')} ${date.toLocaleString(undefined, options)}`
      } catch {
        return `${t('quotaAt')} ${date.toLocaleString()}`
      }
    }

    function quotaSourceLabel(source, t) {
      switch (source) {
        case 'minimax': return t('quotaSourceMinimax')
        case 'opencode-go': return t('quotaSourceGo')
        case 'deepseek-balance': return t('quotaSourceDeepSeekBalance')
        case 'deepseek-account': return t('quotaSourceDeepSeekAccount')
        case 'ollama-cloud': return t('quotaSourceOllama')
        case 'new-api': return t('quotaSourceNewApi')
        default: return t('quotaSourceAuto')
      }
    }

    function quotaErrorMessage(quota, t) {
      switch (quota?.errorCode) {
        case 'not-configured': return t('quotaNotConfigured')
        case 'unsupported': return t('quotaUnsupported')
        case 'auth': return t('quotaAuth')
        case 'forbidden': return t('quotaForbidden')
        case 'rate-limit': return t('quotaRateLimited')
        case 'network': return t('quotaNetwork')
        case 'http': return t('quotaHttp', { status: quota.httpStatus || '?' })
        case 'no-data': return t('quotaNoData')
        default: return t('quotaUnknownError')
      }
    }

    function modelsToText(models) {
      return (Array.isArray(models) ? models : []).map(model => {
        const parts = [model.id, model.name || '', model.contextWindow ?? '', model.maxTokens ?? '']
        while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop()
        return parts.join(' | ')
      }).join('\n')
    }

    function parseModelsText(text, t) {
      const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      if (lines.length === 0) throw new Error(t('modelsRequired'))
      return lines.map((line, index) => {
        const parts = line.split('|').map(part => part.trim())
        const id = parts[0]
        if (!id) throw new Error(t('modelsLineMissingId', { line: index + 1 }))
        const model = { id }
        if (parts[1]) model.name = parts[1]
        for (const [position, field, labelKey] of [[2, 'contextWindow', 'validationContext'], [3, 'maxTokens', 'validationMaxTokens']]) {
          if (parts[position]) {
            const value = Number(parts[position])
            if (!Number.isInteger(value) || value <= 0) {
              throw new Error(t('modelsLinePositiveInt', { label: t(labelKey), line: index + 1 }))
            }
            model[field] = value
          }
        }
        return model
      })
    }

    const ICON_PATHS = {
      plus: ['M12 5v14', 'M5 12h14'],
      refresh: ['M20 11a8 8 0 0 0-14.8-4M4 4v4h4', 'M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4'],
      chevronDown: ['m6 9 6 6 6-6'],
      chevronUp: ['m18 15-6-6-6 6'],
      chevronRight: ['m9 6 6 6-6 6'],
      sort: ['M8 4v16', 'm4 8 4-4 4 4', 'M16 20V4', 'm12 16 4 4 4-4'],
      grip: ['M9 6h.01M15 6h.01', 'M9 12h.01M15 12h.01', 'M9 18h.01M15 18h.01'],
      key: ['M15 7a4 4 0 1 1-3.4 6.1L7 18H4v-3l4.9-4.6A4 4 0 0 1 15 7Z', 'M16.5 8.5h.01'],
      play: ['m8 5 11 7-11 7V5Z'],
      edit: ['M4 20h4L19 9l-4-4L4 16v4Z', 'm13.5 6.5 4 4'],
      trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v5M14 11v5'],
      x: ['M6 6l12 12M18 6 6 18'],
      check: ['m5 12 4.5 4.5L19 7'],
      alert: ['M12 3 2.5 20h19L12 3Z', 'M12 9v5', 'M12 17h.01'],
    }

    function Icon({ name, size = 14 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, style: { flex: 'none', display: 'block' },
      }, ...(ICON_PATHS[name] || []).map((d, index) => h('path', { key: index, d })))
    }

    function statusOf(channel, t) {
      const credential = channel.credential || { kind: 'none', configured: false }
      if (channel.locked) return { tone: 'warn', label: t('lockedBadge') }
      if (!channel.registered) return { tone: 'warn', label: t('notRegistered') }
      if (credential.error) return { tone: 'warn', label: t('credentialUnknown') }
      if (credential.kind === 'env' && !credential.configured) return { tone: 'warn', label: t('needsKey') }
      return { tone: 'success', label: t('ready') }
    }

    const AVATAR_HUES = [222, 165, 28, 270, 340, 196, 130, 48]

    function ChannelAvatar({ name, seed, size = 36 }) {
      const letter = String(name || '?').trim().slice(0, 1).toUpperCase() || '?'
      let hash = 0
      for (const char of String(seed || name || '')) hash = (hash * 31 + char.codePointAt(0)) % 100000
      const hue = AVATAR_HUES[Math.abs(hash) % AVATAR_HUES.length]
      return h('div', {
        className: 'chm-avatar',
        'aria-hidden': true,
        style: {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.28),
          fontSize: Math.round(size * 0.42),
          backgroundColor: `color-mix(in srgb, hsl(${hue} 68% 50%) 14%, var(--dsw-alias-bg-layer-1))`,
        },
      }, letter)
    }

    /** One-line quota summary for the left channel list. */
    function quotaQuickInfo(quota, t) {
      if (!quota) return null
      if (quota.status === 'ok' && Array.isArray(quota.windows) && quota.windows.length > 0) {
        const windows = quota.windows
        const percents = windows.filter(window =>
          window.unit === 'percent' && !window.unlimited && Number.isFinite(Number(window.remainingPercent)))
        if (percents.length > 0) {
          // Surface the tightest window; ties keep the provider's own order.
          let pick = percents[0]
          for (const candidate of percents) {
            if (Number(candidate.remainingPercent) < Number(pick.remainingPercent)) pick = candidate
          }
          const label = pick.id === 'fiveHour' ? t('quotaFiveHour')
            : pick.id === 'weekly' ? t('quotaWeekly')
              : pick.id === 'monthly' ? t('quotaMonthly') : pick.id
          return { text: formatPercent(pick.remainingPercent), label }
        }
        const money = windows.find(window => window.unit === 'currency' && Number.isFinite(Number(window.remaining)))
        if (money) return { text: formatMoney(money.remaining, money.currency), label: t('quotaBalance') }
        const unlimited = windows.find(window => window.unlimited)
        if (unlimited) return { text: '∞', label: t('quotaUnlimited') }
      }
      if (quota.manual) {
        return {
          text: formatQuotaNumber(Number(quota.manual.remaining)),
          label: `${quota.manual.unit} · ${t('quotaManualBadge')}`,
        }
      }
      return null
    }

    function Chip({ tone = 'neutral', children, title }) {
      return h('span', { className: `chm-chip chm-chip-${tone}`, title }, children)
    }

    /* ------------------------------------------------------------------ *
     * Model row
     * ------------------------------------------------------------------ */
    function ModelRow({ channel, model, isDefaultModel, defaultSel, test, testing, pendingDefault, onSetDefault, onTest, t }) {
      const efforts = useMemo(
        () => (Array.isArray(model.reasoning?.efforts) ? model.reasoning.efforts : []),
        [model],
      )
      const preferredEffort = useCallback(() => {
        if (isDefaultModel && typeof defaultSel?.reasoningEffort === 'string'
          && efforts.some(effort => effort.id === defaultSel.reasoningEffort)) {
          return defaultSel.reasoningEffort
        }
        const fallback = model.reasoning?.defaultEffort
        if (typeof fallback === 'string' && efforts.some(effort => effort.id === fallback)) return fallback
        return efforts[0]?.id || ''
      }, [isDefaultModel, defaultSel?.reasoningEffort, efforts, model.reasoning?.defaultEffort])
      const [effort, setEffort] = useState(preferredEffort)
      useEffect(() => { setEffort(preferredEffort()) }, [preferredEffort])

      const savedEffort = isDefaultModel ? (defaultSel?.reasoningEffort || '') : null
      const currentDefault = isDefaultModel && savedEffort === (effort || '')
      const canTest = Boolean(model.id) && !testing
      const testLabel = testing ? t('testing') : t('test')
      const testEffort = test && test.effort ? ` · ${t('effortLabel')} ${test.effort}` : ''
      const targetLabel = `${channel.name || channel.id} / ${model.name || model.id}`

      const meta = []
      if (model.name && model.name !== model.id) meta.push({ mono: true, text: model.id })
      if (model.contextWindow) meta.push({ text: `ctx ${formatContext(model.contextWindow)}` })
      if (model.maxTokens) meta.push({ text: `max ${formatContext(model.maxTokens)}` })

      return h('div', { className: `chm-model${isDefaultModel ? ' is-default' : ''}` },
        h('div', { className: 'chm-model-main' },
          h('div', { className: 'chm-model-title' },
            h('span', { className: 'chm-model-name' }, model.name || model.id),
            isDefaultModel ? h('span', { className: 'chm-model-default' }, t('defaultBadge')) : null,
          ),
          meta.length > 0 ? h('div', { className: 'chm-model-meta' }, meta.map((item, index) => h('span', {
            key: item.text,
            className: item.mono ? 'chm-model-id' : 'chm-model-dim',
          }, item.mono ? h('code', null, item.text) : item.text, index < meta.length - 1
            ? h('i', { className: 'chm-meta-sep', 'aria-hidden': true })
            : null))) : null,
          test ? h('p', {
            className: `chm-testline ${test.ok ? 'is-ok' : 'is-fail'}`,
            title: test.error || '',
          }, h('i', { className: 'chm-dot', 'aria-hidden': true }),
            test.ok
              ? `${t('testPass')}${testEffort} · ${t('ttft')} ${formatDuration(test.ttftMs)} · ${t('speed')} ${formatTps(test.tps, test.estimated)} · ${t('total')} ${formatDuration(test.totalMs)} · ${timeAgo(test.at, t)}`
              : `${t('testFail')}${testEffort}：${test.error || t('testResultUnknown')} · ${timeAgo(test.at, t)}`) : null,
        ),
        h('div', { className: 'chm-model-actions' },
          efforts.length > 0 ? h('span', { className: 'chm-select-wrap' },
            h('select', {
              className: 'chm-select',
              value: effort,
              'aria-label': `${t('effortLabel')}：${model.name || model.id}`,
              title: t('effortLabel'),
              disabled: testing || pendingDefault,
              onChange: event => setEffort(event.target.value),
            }, efforts.map(item => h('option', { key: item.id, value: item.id }, item.name || item.id))),
            h('span', { className: 'chm-select-caret', 'aria-hidden': true }, h(Icon, { name: 'chevronDown', size: 12 })),
          ) : null,
          h('button', {
            type: 'button',
            className: 'chm-btn chm-btn-sm chm-btn-quiet',
            disabled: !canTest,
            'aria-label': `${t('test')}：${targetLabel}${effort ? ` · ${effort}` : ''}`,
            onClick: () => onTest(channel.id, model.id, effort || undefined),
            title: `${t('test')}：${targetLabel}`,
          }, h(Icon, { name: 'play', size: 11 }), testLabel),
          currentDefault
            ? h('span', { className: 'chm-default-mark' }, h(Icon, { name: 'check', size: 13 }), t('currentDefaultBtn'))
            : h('button', {
                type: 'button',
                className: 'chm-btn chm-btn-sm chm-btn-quiet chm-set-default',
                disabled: Boolean(pendingDefault) || testing,
                'aria-label': `${isDefaultModel ? t('updateDefault') : t('setDefault')}：${targetLabel}`,
                onClick: () => onSetDefault(channel.id, model.id, effort || undefined),
                title: isDefaultModel ? t('updateDefault') : t('setDefault'),
              }, pendingDefault ? t('keyWorking') : isDefaultModel ? t('updateDefault') : t('setDefault')),
        ),
      )
    }

    /* ------------------------------------------------------------------ *
     * Quota strip & manual quota
     * ------------------------------------------------------------------ */
    function QuotaWindow({ win, t }) {
      const percentLabel = win.id === 'fiveHour' ? t('quotaFiveHour')
        : win.id === 'weekly' ? t('quotaWeekly')
          : win.id === 'monthly' ? t('quotaMonthly') : win.id
      const label = win.unit === 'percent' ? percentLabel
        : win.unit === 'currency' ? t('quotaBalance')
          : t('quotaManualWindow')

      let valueText = '—'
      let valueTitle = ''
      let barPercent = null
      let tone = 'success'
      const footParts = []
      let ariaValueText = ''

      if (win.unlimited) {
        valueText = '∞'
        footParts.push(t('quotaUnlimited'))
      } else if (win.unit === 'percent') {
        const remaining = Number(win.remainingPercent)
        if (Number.isFinite(remaining)) {
          valueText = formatPercent(remaining)
          valueTitle = `${remaining}%`
          barPercent = Math.max(0, Math.min(100, remaining))
          ariaValueText = `${t('quotaRemaining')} ${formatPercent(remaining)} · ${t('quotaUsed')} ${formatPercent(Math.max(0, 100 - remaining))}`
          footParts.push(`${t('quotaUsed')} ${formatPercent(Math.max(0, 100 - remaining))}`)
          if (win.status === 'rate-limited' || win.exhausted || remaining <= 0) {
            tone = 'error'
            footParts.unshift(t('quotaExhausted'))
          } else if (remaining <= 10) {
            tone = 'error'
          } else if (remaining <= 30) {
            tone = 'warn'
          }
          const reset = formatQuotaReset(win.resetsAt, t)
          if (reset) footParts.push(reset)
        }
      } else if (win.unit === 'currency') {
        valueText = formatMoney(win.remaining, win.currency)
        valueTitle = `${win.remaining} ${win.currency || ''}`.trim()
        footParts.push(t('quotaAvailableBalance'))
        if (Number(win.grantedBalance) > 0) {
          footParts.push(`${t('quotaGranted')} ${formatMoney(win.grantedBalance, win.currency)}`)
        }
        if (Number.isFinite(Number(win.used)) && Number(win.used) >= 0) {
          footParts.push(`${t('quotaUsed')} ${formatMoney(win.used, win.currency)}`)
        }
        if (Number(win.allowance) > 0) {
          footParts.push(`${t('quotaAllowance')} ${formatMoney(win.allowance, win.currency)}`)
        }
      } else {
        const remaining = Number(win.remaining)
        valueText = `${formatQuotaNumber(remaining)}${win.total ? ` / ${formatQuotaNumber(win.total)}` : ''} ${win.rawUnit || ''}`.trim()
        valueTitle = `${win.remaining}${win.total ? ` / ${win.total}` : ''} ${win.rawUnit || ''}`.trim()
        if (Number.isFinite(remaining) && win.total && Number(win.total) > 0) {
          barPercent = Math.max(0, Math.min(100, (remaining / Number(win.total)) * 100))
          ariaValueText = `${t('quotaRemaining')} ${formatQuotaNumber(remaining)} ${win.rawUnit || ''} · ${t('quotaUsed')} ${formatPercent(100 - barPercent)}`
          footParts.push(`${t('quotaUsed')} ${formatPercent(100 - barPercent)}`)
          if (barPercent <= 10) tone = 'error'
          else if (barPercent <= 30) tone = 'warn'
        }
        const reset = formatQuotaReset(win.resetsAt, t)
        if (reset) footParts.push(reset)
        if (win.note) footParts.push(win.note)
      }

      const fillColor = tone === 'error' ? 'var(--dsw-alias-state-error-primary)'
        : tone === 'warn' ? 'var(--dsw-alias-state-warn-primary)'
          : 'var(--dsw-alias-state-success-primary)'

      return h('div', { className: 'chm-qwin' },
        h('div', { className: 'chm-qwin-top' },
          h('span', { className: 'chm-qwin-label' }, label),
          h('span', { className: 'chm-qwin-value', title: valueTitle || valueText }, valueText),
        ),
        barPercent !== null ? h('div', {
          className: 'chm-qwin-bar',
          role: 'progressbar',
          'aria-label': `${label} ${t('quotaRemaining')}`,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': Math.round(barPercent),
          'aria-valuetext': ariaValueText || `${t('quotaRemaining')} ${Math.round(barPercent)}%`,
        }, h('div', { className: 'chm-qwin-fill', style: { width: `${Math.max(0, Math.min(100, barPercent))}%`, backgroundColor: fillColor } })) : null,
        footParts.length > 0 ? h('div', { className: 'chm-qwin-foot' }, footParts.join(' · ')) : null,
      )
    }

    function QuotaStrip({ channel, quota, loading, refreshing = false, onEditManual, t }) {
      const manual = quota?.manual || null
      const autoOk = quota?.status === 'ok' && Array.isArray(quota.windows) && quota.windows.length > 0
      const manualLabel = manual ? t('quotaManualEditBtn') : t('quotaManualBtn')
      const updating = refreshing ? ` · ${t('quotaRefreshing')}` : ''
      const editButton = h('button', {
        type: 'button',
        className: 'chm-linkbtn chm-quota-edit',
        'aria-label': `${manualLabel}：${channel.name}`,
        onClick: onEditManual,
      }, manualLabel)

      if (autoOk || manual) {
        const content = autoOk
          ? h('div', { className: 'chm-quota-grid' },
              quota.windows.map(win => h(QuotaWindow, { key: win.id, win, t })))
          : h('div', { className: 'chm-quota-grid' },
              h(QuotaWindow, {
                win: {
                  id: 'manual', unit: 'manual', remaining: Number(manual.remaining), total: manual.total,
                  rawUnit: manual.unit, resetsAt: manual.resetsAt, note: manual.note,
                },
                t,
              }))
        const meta = autoOk
          ? `${quotaSourceLabel(quota.source, t)} · ${t('quotaAccountWide')} · ${formatQuotaUpdated(quota.fetchedAt, t)}${updating}`
          : `${t('quotaManualBadge')} · ${formatQuotaUpdated(manual.updatedAt, t)}${updating}`
        return h('div', { className: 'chm-quota' },
          h('div', { className: 'chm-quota-head' },
            h('span', { className: 'chm-quota-title' }, t('quotaTitle')),
            h('span', { className: 'chm-quota-source' }, meta),
            editButton,
          ),
          h('div', { className: 'chm-quota-body', 'aria-live': 'polite' },
            content,
            !autoOk && quota.errorCode && quota.errorCode !== 'unsupported'
              ? h('p', { className: 'chm-quota-note' }, `${t('quotaFetchError')}：${quotaErrorMessage(quota, t)}`)
              : null,
          ),
        )
      }

      const note = loading ? t('quotaLoading') : !quota ? t('quotaFetchError') : quotaErrorMessage(quota, t)
      const isError = !loading && (!quota || quota.status === 'error')
      return h('div', { className: 'chm-quota-slim' },
        h('span', { className: 'chm-quota-title' }, t('quotaTitle')),
        h('span', {
          className: `chm-quota-slim-text${isError ? ' is-error' : ''}`,
          'aria-live': 'polite',
        }, note),
        editButton,
      )
    }

    /* ------------------------------------------------------------------ *
     * Channel card
     * ------------------------------------------------------------------ */
    function UsageLine({ usage, provider, quota = null, plan = null, t }) {
      if (!usage || usage.available !== true) return null
      const entry = usage.byProvider?.[provider]
      if (!entry || (entry.calls === 0 && entry.cost === 0)) return null
      const member = memberPriceOf(entry, quota, usage, plan)
      const breakdown = []
      if (entry.input > 0) breakdown.push(`${t('usageInput')} ${formatTokens(entry.input)}`)
      if (entry.output > 0) breakdown.push(`${t('usageOutput')} ${formatTokens(entry.output)}`)
      if (entry.cacheRead > 0) breakdown.push(`${t('usageCache')} ${formatTokens(entry.cacheRead)}`)
      const prices = [
        member
          ? h('span', { key: 'after', className: 'chm-usage-price' },
            h('span', { className: 'chm-usage-tag' }, t('usageAfter')),
            ' ',
            h('strong', { className: 'chm-usage-member' }, formatUsageMoney(member.amount, usage)),
          )
          : null,
        member ? h('span', { key: 'dot', className: 'chm-usage-dot', 'aria-hidden': 'true' }, ' · ') : null,
        h('span', { key: 'before', className: 'chm-usage-price' },
          h('span', { className: 'chm-usage-tag' }, t('usageBefore')),
          ' ',
          h('strong', { className: 'chm-usage-listprice' }, formatUsageMoney(entry.cost, usage)),
        ),
      ]
      const title = member
        ? `${t('usageAfter')} ${formatUsageMoney(member.amount, usage)}（${t('usageBefore')} ${formatUsageMoney(entry.cost, usage)}）· ${t('usageTodayHint')}`
        : t('usageTodayHint')
      return h('div', { className: 'chm-usage', title },
        h('span', { className: 'chm-usage-title' }, t('usageDetailTitle')),
        h('span', { className: 'chm-usage-main' },
          ...prices,
          ` · ${formatTokens(entry.tokens)} tokens · ${t('usageCalls', { n: formatCount(entry.calls) })}`,
        ),
        breakdown.length > 0 ? h('span', { className: 'chm-usage-breakdown' }, breakdown.join(' · ')) : null,
      )
    }

    function ChannelCard({ channel, defaultSel, tests, testingMap, pendingDefaultKey, otherRefUsers = [], quota = null, quotaLoading = false, usage = null, plan = null, selected = false, onSelect = null, cardRef = null, onOpenQuota, onOpenPlan, onState, onNotice, onError, onOpenEdit, onTest, onSetDefault, t }) {
      const [expanded, setExpanded] = useState(false)
      const [showAllModels, setShowAllModels] = useState(false)
      const [keyOpen, setKeyOpen] = useState(false)
      const [keyValue, setKeyValue] = useState('')
      const [keyBusy, setKeyBusy] = useState('')
      const [keyError, setKeyError] = useState('')
      const [clearConfirm, setClearConfirm] = useState(false)
      const keyInputRef = useRef(null)

      useEffect(() => {
        if (keyOpen && keyInputRef.current) keyInputRef.current.focus()
      }, [keyOpen])

      const credential = channel.credential || { kind: 'none', configured: false, writable: false }
      const credentialLabel = credential.error ? t('credentialUnknown') : credential.configured ? t('keyConfigured') : t('keyMissing')
      const status = statusOf(channel, t)
      const isDefaultChannel = Boolean(defaultSel && defaultSel.provider === channel.id)

      useEffect(() => {
        if (!credential.configured) setClearConfirm(false)
      }, [credential.configured])

      const orderedModels = useMemo(() => {
        const models = Array.isArray(channel.models) ? [...channel.models] : []
        if (!isDefaultChannel) return models
        models.sort((a, b) => {
          const aDefault = a.id === defaultSel.model
          const bDefault = b.id === defaultSel.model
          if (aDefault !== bDefault) return aDefault ? -1 : 1
          return 0
        })
        return models
      }, [channel.models, isDefaultChannel, defaultSel?.model])

      const visibleModels = showAllModels ? orderedModels : orderedModels.slice(0, 2)
      const primaryModel = (isDefaultChannel ? orderedModels.find(model => model.id === defaultSel?.model) : null) || orderedModels[0]

      function primaryEffort() {
        if (!primaryModel) return undefined
        const efforts = primaryModel.reasoning?.efforts || []
        if (isDefaultChannel && primaryModel.id === defaultSel?.model && defaultSel.reasoningEffort
          && efforts.some(effort => effort.id === defaultSel.reasoningEffort)) {
          return defaultSel.reasoningEffort
        }
        const fallback = primaryModel.reasoning?.defaultEffort
        if (fallback && efforts.some(effort => effort.id === fallback)) return fallback
        return efforts[0]?.id
      }

      const primaryTestKey = primaryModel ? testKey(channel.id, primaryModel.id) : ''
      const primaryTesting = Boolean(primaryTestKey && testingMap[primaryTestKey])

      async function saveKey() {
        setKeyError('')
        if (!keyValue.trim()) { setKeyError(t('keyEmpty')); return }
        setKeyBusy('set')
        try {
          const result = await api('setKey', { provider: channel.id, key: keyValue })
          setKeyValue('')
          setKeyOpen(false)
          onState(result.state)
          onNotice(t('keySaved'))
        } catch (error) {
          setKeyError(error instanceof Error ? error.message : t('unexpected'))
        } finally {
          setKeyBusy('')
        }
      }

      async function clearKey() {
        setKeyError('')
        setKeyBusy('clear')
        try {
          const result = await api('clearKey', { provider: channel.id })
          setClearConfirm(false)
          onState(result.state)
          onNotice(t('keyCleared'))
        } catch (error) {
          setKeyError(error instanceof Error ? error.message : t('unexpected'))
        } finally {
          setKeyBusy('')
          setClearConfirm(false)
        }
      }

      const credentialBlock = (() => {
        if (credential.kind === 'env') {
          const writable = credential.writable !== false
          return h(React.Fragment, null,
            h('div', { className: 'chm-kv' },
              h('span', null, t('keyEnvRef')),
              h('code', null, credential.ref),
              h(Chip, { tone: credential.configured && !credential.error ? 'success' : 'warn' }, credentialLabel),
              credential.masked ? h('code', { title: t('keyMaskedTitle') }, shortMask(credential.masked)) : null,
              credential.source ? h('span', null, `${t('keySource')}：${sourceLabel(credential.source, t)}`) : null,
            ),
            credential.error ? h('p', { className: 'chm-inline-error' }, `${t('credentialUnknown')}：${credential.error}`) : null,
            channel.managed && !channel.locked ? h(React.Fragment, null,
              h('p', { className: 'chm-hint', style: { margin: 0 } }, t('keyHint')),
              keyOpen
                ? h('div', { className: 'chm-key-form' },
                    h('input', {
                      ref: keyInputRef,
                      className: 'chm-input chm-input-key',
                      type: 'password',
                      value: keyValue,
                      placeholder: t('keyPlaceholder'),
                      autoComplete: 'new-password',
                      'aria-label': `${t('fieldKey')}：${channel.name}`,
                      disabled: keyBusy === 'set',
                      onChange: event => setKeyValue(event.target.value),
                      onKeyDown: event => {
                        if (event.key === 'Enter' && !event.nativeEvent?.isComposing) {
                          event.preventDefault()
                          void saveKey()
                        }
                      },
                    }),
                    h('button', { type: 'button', className: 'chm-btn chm-btn-sm chm-btn-primary', disabled: keyBusy === 'set' || !keyValue.trim(), onClick: () => void saveKey() }, keyBusy === 'set' ? t('saving') : t('keySave')),
                    h('button', { type: 'button', className: 'chm-btn chm-btn-sm', disabled: keyBusy === 'set', onClick: () => { setKeyOpen(false); setKeyValue(''); setKeyError('') } }, t('keyCancel')),
                  )
                : h('div', { className: 'chm-key-form' },
                    h('button', { type: 'button', className: 'chm-btn chm-btn-sm', disabled: !writable || Boolean(keyBusy), 'aria-label': `${t('keySetNew')}：${channel.name}`, onClick: () => { setKeyOpen(true); setKeyError(''); setClearConfirm(false) } }, h(Icon, { name: 'key', size: 13 }), t('keySetNew')),
                    credential.configured ? h('button', {
                      type: 'button',
                      className: 'chm-btn chm-btn-sm',
                      disabled: !writable || Boolean(keyBusy),
                      'aria-label': `${clearConfirm ? t('keyClearConfirmBtn') : t('keyClear')}：${channel.name}`,
                      onClick: () => {
                        if (clearConfirm) void clearKey()
                        else { setClearConfirm(true); setKeyError('') }
                      },
                      title: t('keyClearHint'),
                    }, keyBusy === 'clear' ? t('keyWorking') : clearConfirm ? t('keyClearConfirmBtn') : t('keyClear')) : null,
                  ),
              credential.configured ? h('p', {
                className: 'chm-hint',
                style: { margin: 0, ...(clearConfirm ? { color: 'var(--dsw-alias-state-warn-primary)' } : {}) },
              }, clearConfirm
                ? (otherRefUsers.length > 0
                    ? `${t('keyClearConfirmShared')}${otherRefUsers.map(item => item.name || item.id).join('、')}`
                    : t('keyClearConfirm'))
                : t('keyClearHint')) : null,
            ) : null,
          )
        }
        if (credential.kind === 'record') {
          return h('div', { className: 'chm-kv' },
            h(Chip, { tone: 'success' }, t('recordConfigured')),
            h('code', null, credential.ref || `llm-pi-ai/${channel.id}`),
            h('span', null, t('recordHint')),
          )
        }
        return h('p', { className: 'chm-hint', style: { margin: 0 } }, channel.managed ? t('keyNoneManagedHint') : t('keyNoneHint'))
      })()

      const metaItems = []
      if (channel.source === 'pi-ai') {
        metaItems.push({ key: 'api', className: 'chm-meta-item', text: channel.api || t('apiInherited') })
      }
      metaItems.push({
        key: 'url',
        className: 'chm-meta-item chm-meta-url',
        text: channel.baseURL || (channel.source === 'pi-ai' ? t('builtinEndpoint') : ''),
        title: channel.baseURL || '',
      })
      metaItems.push({ key: 'models', className: 'chm-meta-item', text: `${channel.models?.length || 0} ${t('modelsOnlyUnit')}` })
      if (credential.kind === 'env') {
        metaItems.push({
          key: 'key',
          className: `chm-meta-item ${credential.configured && !credential.error ? 'chm-meta-ok' : 'chm-meta-warn'}`,
          text: `${t('keyLabelShort')} ${credential.ref} · ${credentialLabel}`,
        })
      } else {
        metaItems.push({
          key: 'key',
          className: 'chm-meta-item',
          text: `${t('keyLabelShort')} · ${credential.kind === 'record' ? t('recordConfigured') : t('nativeAuth')}`,
        })
      }

      return h('article', {
        ref: cardRef,
        className: `chm-card${isDefaultChannel ? ' is-default' : ''}${selected ? ' is-selected' : ''}`,
        'data-channel': channel.id,
        'data-selected': selected ? 'true' : undefined,
        'aria-label': channel.name,
        onClick: () => { if (onSelect) onSelect(channel.id) },
      },
        h('div', { className: 'chm-card-head' },
          h('div', { className: 'chm-card-ident' },
            h(ChannelAvatar, { name: channel.name, seed: channel.id }),
            h('div', { className: 'chm-card-info' },
              h('div', { className: 'chm-card-titleline' },
                h('span', { className: 'chm-card-name' }, channel.name),
                h('code', { className: 'chm-id' }, channel.id),
                isDefaultChannel ? h(Chip, { tone: 'brand' }, t('defaultBadge')) : null,
                channel.source !== 'pi-ai' ? h(Chip, { tone: 'neutral' }, t('builtinTag')) : null,
              ),
              h('div', { className: 'chm-card-meta' },
                h('span', { className: `chm-status chm-status-${status.tone}` },
                  h('i', { className: 'chm-dot', 'aria-hidden': true }),
                  status.label,
                ),
                metaItems.map(item => h(React.Fragment, { key: item.key },
                  h('i', { className: 'chm-meta-sep', 'aria-hidden': true }),
                  h('span', { className: item.className, title: item.title || undefined }, item.text),
                )),
              ),
            ),
          ),
          h('div', { className: 'chm-card-actions' },
            h('button', {
              type: 'button',
              className: 'chm-btn chm-btn-sm chm-btn-quiet',
              disabled: !primaryModel || primaryTesting,
              'aria-label': primaryModel ? `${t('test')}：${channel.name} / ${primaryModel.name || primaryModel.id}` : t('test'),
              onClick: () => primaryModel && onTest(channel.id, primaryModel.id, primaryEffort()),
              title: primaryModel ? `${t('test')}：${primaryModel.name || primaryModel.id}` : '',
            }, h(Icon, { name: 'play', size: 11 }), primaryTesting ? t('testing') : t('test')),
            h('button', {
              type: 'button',
              className: 'chm-btn chm-btn-sm chm-manage-btn',
              'aria-expanded': expanded,
              'aria-label': `${expanded ? t('collapse') : t('manage')}：${channel.name}`,
              onClick: () => setExpanded(value => !value),
            }, expanded ? t('collapse') : t('manage'), h(Icon, { name: expanded ? 'chevronDown' : 'chevronRight', size: 12 })),
          ),
        ),
        channel.modelError ? h('div', { className: 'chm-card-note' }, h('p', { className: 'chm-inline-error' }, channel.modelError)) : null,
        channel.locked ? h('div', { className: 'chm-card-note' }, h('p', { className: 'chm-hint', style: { margin: 0 } }, t('lockedHint'))) : null,
        h(UsageLine, { usage, provider: channel.id, quota, plan, t }),
        h(PlanLine, { plan, provider: channel.id, usage, t }),
        plan ? null : h('div', { className: 'chm-plan chm-plan-empty' },
          h('button', {
            type: 'button', className: 'chm-btn chm-btn-sm chm-btn-quiet', style: { paddingInline: '4px' },
            onClick: () => onOpenPlan?.(channel),
          }, h(Icon, { name: 'edit', size: 12 }), t('planAdd')),
        ),
        h(QuotaStrip, {
          channel,
          quota,
          loading: quotaLoading && !quota,
          refreshing: quotaLoading,
          onEditManual: () => onOpenQuota?.(channel),
          t,
        }),
        h('div', { className: 'chm-models' },
          orderedModels.length === 0
            ? h('p', { className: 'chm-hint', style: { margin: '2px 0' } }, t('noModels'))
            : visibleModels.map(model => h(ModelRow, {
                key: model.id,
                channel,
                model,
                isDefaultModel: isDefaultChannel && model.id === defaultSel?.model,
                defaultSel,
                test: tests[testKey(channel.id, model.id)] || null,
                testing: Boolean(testingMap[testKey(channel.id, model.id)]),
                pendingDefault: pendingDefaultKey === testKey(channel.id, model.id),
                onSetDefault,
                onTest,
                t,
              })),
          orderedModels.length > 2 ? h('div', { style: { marginTop: '4px' } },
            h('button', {
              type: 'button',
              className: 'chm-btn chm-btn-sm chm-btn-quiet',
              style: { paddingInline: '4px' },
              onClick: () => setShowAllModels(value => !value),
            }, showAllModels ? t('showFewerModels') : `${t('showAllModels')}（${orderedModels.length}）`),
          ) : null,
        ),
        expanded ? h('div', { className: 'chm-details' },
          h('div', { className: 'chm-section-title' }, h(Icon, { name: 'key', size: 14 }), t('keySection')),
          credentialBlock,
          keyError ? h('p', { className: 'chm-inline-error', role: 'alert' }, keyError) : null,
          h('div', { className: 'chm-plan-edit' },
            h('div', { className: 'chm-section-title' }, h(Icon, { name: 'key', size: 14 }), t('planSection')),
            h('p', { className: 'chm-hint', style: { margin: '0 0 6px' } }, plan ? '' : t('planNone')),
            h('button', {
              type: 'button', className: 'chm-btn chm-btn-sm',
              onClick: () => onOpenPlan?.(channel),
            }, h(Icon, { name: 'edit', size: 13 }), plan ? t('planEdit') : t('planAdd')),
          ),
          h('div', { className: 'chm-details-foot' },
            channel.managed && !channel.locked
              ? h('button', { type: 'button', className: 'chm-btn chm-btn-sm', 'aria-label': `${t('editChannel')}：${channel.name}`, onClick: () => onOpenEdit(channel) }, h(Icon, { name: 'edit', size: 13 }), t('editChannel'))
              : h('span', { className: 'chm-hint', style: { margin: 0 } }, channel.locked ? t('lockedHint') : t('builtinReadonlyHint')),
            channel.managed && !channel.locked ? h('span', { className: 'chm-hint', style: { margin: 0 } }, t('editHint')) : null,
          ),
        ) : null,
      )
    }

    /* ------------------------------------------------------------------ *
     * Add / edit dialog
     * ------------------------------------------------------------------ */
    function ChannelDialog({ mode, channel, isDefaultProvider, onClose, onDone, t }) {
      const cfg = channel?.config || {}
      const [form, setForm] = useState(() => ({
        provider: channel?.id || '',
        displayName: cfg.displayName || '',
        api: cfg.api || (mode === 'create' ? 'openai-completions' : ''),
        baseURL: cfg.baseURL || '',
        apiKeyEnv: cfg.apiKeyEnv || '',
        key: '',
        modelsText: modelsToText(cfg.models || []),
      }))
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [deleteConfirm, setDeleteConfirm] = useState(false)
      const titleId = 'chm-dialog-title'
      const firstInputRef = useRef(null)
      const dialogRef = useRef(null)
      const errorRef = useRef(null)
      const openerRef = useRef(null)

      useEffect(() => {
        openerRef.current = document.activeElement
        if (firstInputRef.current) firstInputRef.current.focus()
        return () => {
          const opener = openerRef.current
          if (opener && typeof opener.focus === 'function' && opener.isConnected) {
            try { opener.focus({ preventScroll: true }) } catch {}
          }
        }
      }, [])

      useEffect(() => {
        const onKeyDown = event => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            onClose()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const focusable = Array.from(root.querySelectorAll(
            'button:not([disabled]), input:not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
          )).filter(element => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true')
          if (focusable.length === 0) {
            event.preventDefault()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          const active = document.activeElement
          if (event.shiftKey && (active === first || !root.contains(active))) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && (active === last || !root.contains(active))) {
            event.preventDefault()
            first.focus()
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [busy, onClose])

      useEffect(() => {
        if (error && errorRef.current) errorRef.current.focus()
      }, [error])

      const set = (field, value) => setForm(prev => ({ ...prev, [field]: value }))
      const keyRefChanged = mode === 'edit' && form.apiKeyEnv.trim() !== String(cfg.apiKeyEnv || '').trim()

      const protocolOptions = (() => {
        const options = []
        if (mode === 'edit' && !form.api) options.push({ value: '', label: t('fieldApiKeep') })
        for (const protocol of PROTOCOLS) options.push({ value: protocol, label: protocol })
        if (form.api && !PROTOCOLS.includes(form.api)) options.push({ value: form.api, label: form.api })
        return options
      })()

      async function submit(event) {
        if (event) event.preventDefault()
        if (busy) return
        setError('')
        const provider = form.provider.trim()
        if (!provider) { setError(t('providerRequired')); return }
        let models
        try {
          models = parseModelsText(form.modelsText, t)
        } catch (parseError) {
          setError(`${t('modelsError')}${parseError instanceof Error ? parseError.message : String(parseError)}`)
          return
        }
        const payload = {
          mode,
          provider,
          displayName: form.displayName,
          api: form.api,
          baseURL: form.baseURL,
          apiKeyEnv: form.apiKeyEnv,
          models,
          ...(form.key.trim() ? { key: form.key } : {}),
        }
        setBusy('save')
        try {
          const result = await api('saveChannel', payload)
          onDone(result.state, result.warning || t('edited'), Boolean(result.warning))
        } catch (saveError) {
          setError(saveError instanceof Error ? saveError.message : t('unexpected'))
          setBusy('')
        }
      }

      async function remove() {
        if (busy || isDefaultProvider) return
        if (!deleteConfirm) { setDeleteConfirm(true); return }
        setError('')
        setBusy('delete')
        try {
          const result = await api('deleteChannel', { provider: channel.id })
          onDone(result.state, t('deleted'))
        } catch (deleteError) {
          setError(deleteError instanceof Error ? deleteError.message : t('unexpected'))
          setBusy('')
          setDeleteConfirm(false)
        }
      }

      const field = (label, control, hint) => h('div', { className: 'chm-field' },
        h('label', { className: 'chm-label', htmlFor: control.props.id }, label),
        control,
        hint ? h('p', { className: 'chm-hint' }, hint) : null,
      )

      return h('div', {
        className: 'chm-modal-backdrop',
        onMouseDown: event => {
          if (event.target === event.currentTarget && !busy) onClose()
        },
      }, h('div', {
        ref: dialogRef,
        className: 'chm-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
      },
        h('div', { className: 'chm-modal-head' },
          h('div', null,
            h('h2', { className: 'chm-modal-title', id: titleId }, mode === 'create' ? t('dialogAddTitle') : t('dialogEditTitle')),
            h('p', { className: 'chm-modal-sub' }, t('dialogHint')),
          ),
          h('button', {
            type: 'button', className: 'chm-btn chm-btn-sm chm-btn-quiet', 'aria-label': t('close'),
            disabled: Boolean(busy), onClick: onClose,
          }, h(Icon, { name: 'x', size: 15 })),
        ),
        h('form', { onSubmit: submit, noValidate: true },
          h('div', { className: 'chm-modal-body' },
            error ? h('div', { ref: errorRef, tabIndex: -1, className: 'chm-banner is-error', role: 'alert' }, h('span', null, error)) : null,
            h('div', { className: 'chm-field-row' },
              field(t('fieldProvider'),
                h('input', {
                  ref: firstInputRef,
                  id: 'chm-field-provider',
                  className: 'chm-input',
                  value: form.provider,
                  readOnly: mode === 'edit',
                  placeholder: 'my-gateway',
                  autoComplete: 'off',
                  spellCheck: false,
                  disabled: Boolean(busy),
                  onChange: event => set('provider', event.target.value),
                }),
                t('fieldProviderHint'),
              ),
              field(t('fieldName'),
                h('input', {
                  id: 'chm-field-name',
                  className: 'chm-input',
                  value: form.displayName,
                  placeholder: t('fieldNamePlaceholder'),
                  disabled: Boolean(busy),
                  onChange: event => set('displayName', event.target.value),
                }),
                '',
              ),
            ),
            h('div', { className: 'chm-field-row' },
              field(t('fieldApi'),
                h('select', {
                  id: 'chm-field-api',
                  className: 'chm-input',
                  value: form.api,
                  disabled: Boolean(busy),
                  onChange: event => set('api', event.target.value),
                }, protocolOptions.map(option => h('option', { key: option.value, value: option.value }, option.label))),
                '',
              ),
              field(t('fieldBaseUrl'),
                h('input', {
                  id: 'chm-field-baseurl',
                  className: 'chm-input',
                  value: form.baseURL,
                  placeholder: 'https://api.example.com/v1',
                  autoComplete: 'off',
                  spellCheck: false,
                  disabled: Boolean(busy),
                  onChange: event => set('baseURL', event.target.value),
                }),
                t('fieldBaseUrlHint'),
              ),
            ),
            h('div', { className: 'chm-field-row' },
              field(t('fieldKeyRef'),
                h('input', {
                  id: 'chm-field-keyref',
                  className: 'chm-input',
                  value: form.apiKeyEnv,
                  placeholder: 'MY_GATEWAY_API_KEY',
                  autoComplete: 'off',
                  spellCheck: false,
                  disabled: Boolean(busy),
                  onChange: event => set('apiKeyEnv', event.target.value),
                }),
                keyRefChanged ? t('keyRefChangedWarning') : t('fieldKeyRefHint'),
              ),
              field(t('fieldKey'),
                h('input', {
                  id: 'chm-field-key',
                  className: 'chm-input',
                  type: 'password',
                  value: form.key,
                  placeholder: t('fieldKeyPlaceholder'),
                  autoComplete: 'new-password',
                  disabled: Boolean(busy),
                  onChange: event => set('key', event.target.value),
                }),
                mode === 'create' ? t('fieldKeyAddHint') : keyRefChanged ? t('fieldKeyEditHintChanged') : t('fieldKeyEditHint'),
              ),
            ),
            field(t('fieldModels'),
              h('textarea', {
                id: 'chm-field-models',
                className: 'chm-input chm-textarea',
                value: form.modelsText,
                placeholder: t('fieldModelsPlaceholder'),
                rows: 6,
                spellCheck: false,
                disabled: Boolean(busy),
                onChange: event => set('modelsText', event.target.value),
              }),
              t('fieldModelsHint'),
            ),
          ),
          h('div', { className: 'chm-modal-foot' },
            mode === 'edit' ? h('div', { className: 'chm-modal-delete' },
              h('button', {
                type: 'button',
                className: 'chm-btn chm-btn-sm chm-btn-danger',
                disabled: Boolean(busy) || isDefaultProvider,
                title: isDefaultProvider ? t('deleteDefaultBlocked') : t('deleteWarn'),
                onClick: () => void remove(),
              }, h(Icon, { name: 'trash', size: 13 }), busy === 'delete' ? t('deleting') : deleteConfirm ? t('deleteConfirm') : t('deleteChannel')),
              h('span', { className: 'chm-hint', style: { margin: 0 } }, isDefaultProvider ? t('deleteDefaultBlocked') : t('deleteWarn')),
            ) : h('span'),
            h('div', { className: 'chm-modal-foot-right' },
              h('button', { type: 'button', className: 'chm-btn', disabled: Boolean(busy), onClick: onClose }, t('cancel')),
              h('button', { type: 'submit', className: 'chm-btn chm-btn-primary', disabled: Boolean(busy) }, busy === 'save' ? t('saving') : t('saveChannel')),
            ),
          ),
        ),
      ))
    }

    /* ------------------------------------------------------------------ *
     * Manual quota dialog
     * ------------------------------------------------------------------ */
    function QuotaDialog({ channel, manual, onClose, onDone, t }) {
      const [remaining, setRemaining] = useState(manual ? String(manual.remaining) : '')
      const [total, setTotal] = useState(manual && manual.total !== null && manual.total !== undefined ? String(manual.total) : '')
      const [unit, setUnit] = useState(manual?.unit || 'Credits')
      const [resetsAt, setResetsAt] = useState(manual?.resetsAt || '')
      const [note, setNote] = useState(manual?.note || '')
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [clearConfirm, setClearConfirm] = useState(false)
      const titleId = 'chm-quota-dialog-title'
      const dialogRef = useRef(null)
      const errorRef = useRef(null)
      const firstInputRef = useRef(null)
      const openerRef = useRef(null)

      useEffect(() => {
        openerRef.current = document.activeElement
        if (firstInputRef.current) firstInputRef.current.focus()
        return () => {
          const opener = openerRef.current
          if (opener && typeof opener.focus === 'function' && opener.isConnected) {
            try { opener.focus({ preventScroll: true }) } catch {}
          }
        }
      }, [])

      useEffect(() => {
        const onKeyDown = event => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            onClose()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const focusable = Array.from(root.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          )).filter(element => !element.hasAttribute('hidden'))
          if (focusable.length === 0) {
            event.preventDefault()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          const active = document.activeElement
          if (event.shiftKey && (active === first || !root.contains(active))) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && (active === last || !root.contains(active))) {
            event.preventDefault()
            first.focus()
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [busy, onClose])

      useEffect(() => {
        if (error && errorRef.current) errorRef.current.focus()
      }, [error])

      async function submit(event) {
        if (event) event.preventDefault()
        if (busy) return
        setError('')
        const remainingText = String(remaining).trim()
        const value = Number(remainingText)
        if (!remainingText || !Number.isFinite(value) || value < 0) {
          setError(t('quotaInvalidRemaining'))
          return
        }
        let totalValue = null
        if (String(total).trim() !== '') {
          totalValue = Number(total)
          if (!Number.isFinite(totalValue) || totalValue <= 0) {
            setError(t('quotaInvalidTotal'))
            return
          }
          if (value > totalValue) {
            setError(t('quotaRemainingOverTotal'))
            return
          }
        }
        if (resetsAt && !/^\d{4}-\d{2}-\d{2}$/.test(resetsAt)) {
          setError(t('quotaResetInvalid'))
          return
        }
        setBusy('save')
        try {
          const result = await api('saveManualQuota', {
            provider: channel.id,
            remaining: value,
            total: totalValue,
            unit,
            resetsAt: resetsAt || null,
            note,
          })
          onDone(result, t('quotaSaved'))
        } catch (saveError) {
          setError(saveError instanceof Error ? saveError.message : t('unexpected'))
          setBusy('')
        }
      }

      async function clearRecord() {
        if (busy) return
        if (!clearConfirm) {
          setClearConfirm(true)
          return
        }
        setError('')
        setBusy('clear')
        try {
          const result = await api('clearManualQuota', { provider: channel.id })
          onDone(result, t('quotaCleared'))
        } catch (clearError) {
          setError(clearError instanceof Error ? clearError.message : t('unexpected'))
          setBusy('')
          setClearConfirm(false)
        }
      }

      const units = ['Credits', 'CNY', 'USD', 'requests', 'tokens']
      const field = (label, control, hint) => h('div', { className: 'chm-field' },
        h('label', { className: 'chm-label', htmlFor: control.props.id }, label),
        control,
        hint ? h('p', { className: 'chm-hint' }, hint) : null,
      )

      return h('div', {
        className: 'chm-modal-backdrop',
        onMouseDown: event => {
          if (event.target === event.currentTarget && !busy) onClose()
        },
      }, h('div', {
        ref: dialogRef,
        className: 'chm-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
      },
        h('div', { className: 'chm-modal-head' },
          h('div', null,
            h('h2', { className: 'chm-modal-title', id: titleId }, t('quotaDialogTitle')),
            h('p', { className: 'chm-modal-sub' }, t('quotaDialogSubtitle', { name: channel.name || channel.id })),
          ),
          h('button', {
            type: 'button', className: 'chm-btn chm-btn-sm chm-btn-quiet', 'aria-label': t('close'),
            disabled: Boolean(busy), onClick: onClose,
          }, h(Icon, { name: 'x', size: 15 })),
        ),
        h('form', { onSubmit: submit, noValidate: true },
          h('div', { className: 'chm-modal-body' },
            error ? h('div', { ref: errorRef, tabIndex: -1, className: 'chm-banner is-error', role: 'alert' }, h('span', null, error)) : null,
            h('p', { className: 'chm-hint', style: { margin: 0 } }, t('quotaManualHint')),
            h('div', { className: 'chm-field-row' },
              field(t('quotaFieldRemaining'),
                h('input', {
                  ref: firstInputRef, id: 'chm-quota-field-remaining', className: 'chm-input', type: 'number',
                  inputMode: 'decimal', min: '0', step: 'any', value: remaining, disabled: Boolean(busy),
                  onChange: event => setRemaining(event.target.value),
                }), ''),
              field(t('quotaFieldTotal'),
                h('input', {
                  id: 'chm-quota-field-total', className: 'chm-input', type: 'number',
                  inputMode: 'decimal', min: '0', step: 'any', value: total, disabled: Boolean(busy),
                  onChange: event => setTotal(event.target.value),
                }), ''),
            ),
            h('div', { className: 'chm-field-row' },
              field(t('quotaFieldUnit'),
                h('select', {
                  id: 'chm-quota-field-unit', className: 'chm-input', value: unit, disabled: Boolean(busy),
                  onChange: event => setUnit(event.target.value),
                }, units.map(item => h('option', { key: item, value: item }, item))), ''),
              field(t('quotaFieldResetDate'),
                h('input', {
                  id: 'chm-quota-field-reset', className: 'chm-input', type: 'date', value: resetsAt,
                  disabled: Boolean(busy), onChange: event => setResetsAt(event.target.value),
                }), ''),
            ),
            field(t('quotaFieldNote'),
              h('input', {
                id: 'chm-quota-field-note', className: 'chm-input', value: note, maxLength: 200,
                placeholder: t('quotaFieldNotePlaceholder'), disabled: Boolean(busy),
                onChange: event => setNote(event.target.value),
              }), ''),
          ),
          h('div', { className: 'chm-modal-foot' },
            manual ? h('div', { className: 'chm-modal-delete' },
              h('button', {
                type: 'button', className: 'chm-btn chm-btn-sm chm-btn-danger',
                disabled: Boolean(busy), onClick: () => void clearRecord(),
              }, h(Icon, { name: 'trash', size: 13 }), busy === 'clear' ? t('deleting') : clearConfirm ? t('quotaClearConfirmBtn') : t('quotaClearRecord')),
            ) : h('span'),
            h('div', { className: 'chm-modal-foot-right' },
              h('button', { type: 'button', className: 'chm-btn', disabled: Boolean(busy), onClick: onClose }, t('cancel')),
              h('button', { type: 'submit', className: 'chm-btn chm-btn-primary', disabled: Boolean(busy) }, busy === 'save' ? t('saving') : t('quotaSave')),
            ),
          ),
        ),
      ))
    }

    /* ------------------------------------------------------------------ *
     * Membership plan dialog (manual: tier, monthly fee, allowance)
     * ------------------------------------------------------------------ */
    function PlanDialog({ channel, plan, onClose, onDone, t }) {
      const [tier, setTier] = useState(plan?.tier || '')
      const [fee, setFee] = useState(plan ? String(plan.fee) : '')
      const [currency, setCurrency] = useState(plan?.currency === 'CNY' ? 'CNY' : 'USD')
      const [allowance, setAllowance] = useState(plan && plan.allowance ? String(plan.allowance) : '')
      const [startedAt, setStartedAt] = useState(plan?.startedAt || '')
      const [allowanceCurrency, setAllowanceCurrency] = useState(
        plan?.allowanceCurrency === 'CNY' ? 'CNY'
          : plan?.allowanceCurrency === 'USD' ? 'USD'
            : plan?.currency === 'CNY' ? 'CNY' : 'USD')
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [clearConfirm, setClearConfirm] = useState(false)
      const titleId = 'chm-plan-dialog-title'
      const errorRef = useRef(null)
      const firstInputRef = useRef(null)
      const openerRef = useRef(null)

      useEffect(() => {
        openerRef.current = document.activeElement
        if (firstInputRef.current) firstInputRef.current.focus()
        return () => {
          const opener = openerRef.current
          if (opener && typeof opener.focus === 'function' && opener.isConnected) {
            try { opener.focus({ preventScroll: true }) } catch {}
          }
        }
      }, [])

      useEffect(() => {
        const onKeyDown = event => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            onClose()
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [busy, onClose])

      useEffect(() => {
        if (error && errorRef.current) errorRef.current.focus()
      }, [error])

      async function submit(event) {
        if (event) event.preventDefault()
        if (busy) return
        setError('')
        const feeText = String(fee).trim()
        const feeValue = Number(feeText)
        if (!feeText || !Number.isFinite(feeValue) || feeValue <= 0) {
          setError(t('planInvalidFee'))
          return
        }
        let allowanceValue = null
        if (String(allowance).trim() !== '') {
          allowanceValue = Number(allowance)
          if (!Number.isFinite(allowanceValue) || allowanceValue <= 0) {
            setError(t('planInvalidAllowance'))
            return
          }
        }
        setBusy('save')
        try {
          const result = await api('savePlan', {
            provider: channel.id,
            tier,
            fee: feeValue,
            currency,
            allowance: allowanceValue,
            allowanceCurrency,
            startedAt: startedAt || null,
          })
          onDone(result, t('planSaved'))
        } catch (saveError) {
          setError(saveError instanceof Error ? saveError.message : t('unexpected'))
          setBusy('')
        }
      }

      async function clearRecord() {
        if (busy) return
        if (!clearConfirm) {
          setClearConfirm(true)
          return
        }
        setError('')
        setBusy('clear')
        try {
          const result = await api('clearPlan', { provider: channel.id })
          onDone(result, t('planCleared'))
        } catch (clearError) {
          setError(clearError instanceof Error ? clearError.message : t('unexpected'))
          setBusy('')
          setClearConfirm(false)
        }
      }

      const field = (label, control) => h('div', { className: 'chm-field' },
        h('label', { className: 'chm-label', htmlFor: control.props.id }, label),
        control,
      )

      return h('div', {
        className: 'chm-modal-backdrop',
        onMouseDown: event => { if (event.target === event.currentTarget && !busy) onClose() },
      }, h('div', {
        className: 'chm-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
      },
        h('div', { className: 'chm-modal-head' },
          h('div', null,
            h('h2', { className: 'chm-modal-title', id: titleId }, t('planDialogTitle')),
            h('p', { className: 'chm-modal-sub' }, t('planDialogSubtitle', { name: channel.name || channel.id })),
          ),
          h('button', {
            type: 'button', className: 'chm-btn chm-btn-sm chm-btn-quiet', 'aria-label': t('close'),
            disabled: Boolean(busy), onClick: onClose,
          }, h(Icon, { name: 'x', size: 15 })),
        ),
        h('form', { onSubmit: submit, noValidate: true },
          h('div', { className: 'chm-modal-body' },
            error ? h('div', { ref: errorRef, tabIndex: -1, className: 'chm-banner is-error', role: 'alert' }, h('span', null, error)) : null,
            h('p', { className: 'chm-hint', style: { margin: 0 } }, t('planHint')),
            field(t('planFieldTier'),
              h('input', {
                ref: firstInputRef, id: 'chm-plan-field-tier', className: 'chm-input', value: tier, maxLength: 80,
                placeholder: t('planFieldTierPlaceholder'), disabled: Boolean(busy),
                onChange: event => setTier(event.target.value),
              })),
            h('div', { className: 'chm-field-row' },
              field(t('planFieldFee'),
                h('input', {
                  id: 'chm-plan-field-fee', className: 'chm-input', type: 'number', inputMode: 'decimal',
                  min: '0', step: 'any', value: fee, disabled: Boolean(busy),
                  onChange: event => setFee(event.target.value),
                })),
              field(t('planFieldCurrency'),
                h('select', {
                  id: 'chm-plan-field-currency', className: 'chm-input', value: currency, disabled: Boolean(busy),
                  onChange: event => setCurrency(event.target.value),
                }, ['USD', 'CNY'].map(item => h('option', { key: item, value: item }, item)))),
            ),
            h('div', { className: 'chm-field-row' },
              field(t('planFieldAllowance'),
                h('input', {
                  id: 'chm-plan-field-allowance', className: 'chm-input', type: 'number', inputMode: 'decimal',
                  min: '0', step: 'any', value: allowance, placeholder: t('planFieldAllowancePlaceholder'),
                  disabled: Boolean(busy), onChange: event => setAllowance(event.target.value),
                })),
              field(t('planFieldAllowanceCurrency'),
                h('select', {
                  id: 'chm-plan-field-allowance-currency', className: 'chm-input', value: allowanceCurrency,
                  disabled: Boolean(busy),
                  onChange: event => setAllowanceCurrency(event.target.value),
                }, ['USD', 'CNY'].map(item => h('option', { key: item, value: item }, item)))),
            ),
            field(t('planFieldStartedAt'),
              h('input', {
                id: 'chm-plan-field-started', className: 'chm-input', type: 'date', value: startedAt,
                disabled: Boolean(busy), onChange: event => setStartedAt(event.target.value),
              })),
          ),
          h('div', { className: 'chm-modal-foot' },
            plan ? h('div', { className: 'chm-modal-delete' },
              h('button', {
                type: 'button', className: 'chm-btn chm-btn-sm chm-btn-danger',
                disabled: Boolean(busy), onClick: () => void clearRecord(),
              }, h(Icon, { name: 'trash', size: 13 }), busy === 'clear' ? t('deleting') : clearConfirm ? t('planClearConfirmBtn') : t('planClearRecord')),
            ) : h('span'),
            h('div', { className: 'chm-modal-foot-right' },
              h('button', { type: 'button', className: 'chm-btn', disabled: Boolean(busy), onClick: onClose }, t('cancel')),
              h('button', { type: 'submit', className: 'chm-btn chm-btn-primary', disabled: Boolean(busy) }, busy === 'save' ? t('saving') : t('planSave')),
            ),
          ),
        ),
      ))
    }

    /** Whole billing months started since `startedAt` (at least 1). */
    function monthsSince(startedAt, dayKey) {
      const m1 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startedAt || ''))
      const m2 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ''))
      if (!m1 || !m2) return 1
      let months = (Number(m2[1]) - Number(m1[1])) * 12 + (Number(m2[2]) - Number(m1[2]))
      if (Number(m2[3]) < Number(m1[3])) months -= 1
      return Math.max(1, months)
    }

    /** Calendar-month bounds (1st → next 1st) for a YYYY-MM-DD day key. */
    function monthBoundsOf(dayKey) {
      const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(dayKey || ''))
      if (!m) return { from: '', next: '' }
      const year = Number(m[1])
      const month = Number(m[2])
      const nextYear = month === 12 ? year + 1 : year
      const nextMonth = month === 12 ? 1 : month + 1
      return {
        from: `${year}-${String(month).padStart(2, '0')}-01`,
        next: `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`,
      }
    }

    /** Text of a recorded plan's monthly allowance (e.g. "$60"), or '' when unset. */
    function planAllowanceText(plan) {
      if (!plan || !(Number(plan.allowance) > 0)) return ''
      const allowanceCurrency = plan.allowanceCurrency === 'CNY' || plan.allowanceCurrency === 'USD'
        ? plan.allowanceCurrency
        : plan.currency
      return `${allowanceCurrency === 'CNY' ? '¥' : '$'}${formatQuotaNumber(plan.allowance)}`
    }

    /**
     * Payback comparison for one membership plan.
     * With a start date: list price accumulated since that date vs the fees
     * paid so far (monthly fee × months started). Without one: the current
     * calendar-month cycle's list price vs one monthly fee.
     */
    function planPayback(provider, plan, usage) {
      const rate = Number(usage?.rates?.CNY) || 6.7038
      const feeCny = plan.currency === 'CNY' ? Number(plan.fee) : Number(plan.fee) * rate
      const startedAt = typeof plan.startedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(plan.startedAt) ? plan.startedAt : ''
      if (startedAt) {
        const months = monthsSince(startedAt, usage?.day)
        const cyc = usage?.cycle?.[provider] || {}
        const used = Number(cyc.cost) || 0
        const cumulative = Number(usage?.since?.[provider]?.cost) || 0
        const paidAll = feeCny * months
        return {
          basis: 'since', from: startedAt, months,
          cycleFrom: cyc.from || startedAt, cycleNext: cyc.next || '',
          used, paid: feeCny, done: used >= feeCny, diff: Math.abs(used - feeCny),
          cumulative, paidAll, allDone: cumulative >= paidAll, allDiff: Math.abs(cumulative - paidAll),
        }
      }
      const used = Number(usage?.month?.byProvider?.[provider]?.cost) || 0
      const bounds = monthBoundsOf(usage?.day)
      return {
        basis: 'month', from: '', months: 1,
        cycleFrom: bounds.from, cycleNext: bounds.next,
        used, paid: feeCny, done: used >= feeCny, diff: Math.abs(used - feeCny),
      }
    }

    /** One-line membership plan summary + payback status. */
    function PlanLine({ plan, provider, usage, t }) {

      if (!plan) return null
      const feeText = plan.currency === 'CNY' ? `¥${formatQuotaNumber(plan.fee)}` : `$${formatQuotaNumber(plan.fee)}`
      const allowanceText = planAllowanceText(plan)
      const payback = planPayback(provider, plan, usage)
      const money = value => formatUsageMoney(value, usage)
      const statusOf = (done, diff) => (done
        ? t('planPaybackDone', { over: money(diff) })
        : t('planPaybackLeft', { left: money(diff) }))
      return h('div', { className: 'chm-plan' },
        h('span', { className: 'chm-plan-badge' }, t('planBadge')),
        h('span', { className: 'chm-plan-text' },
          t('planLine', { tier: plan.tier || '—', fee: feeText }),
          allowanceText ? t('planAllowanceSuffix', { amount: allowanceText }) : '',
        ),
        payback.basis === 'since'
          ? h(React.Fragment, null,
              h('span', { className: 'chm-plan-payback' },
                t('planCycleLine', {
                  from: payback.cycleFrom, next: payback.cycleNext,
                  used: money(payback.used), paid: money(payback.paid),
                }),
                ' · ', statusOf(payback.done, payback.diff),
              ),
              h('span', { className: 'chm-plan-payback' },
                t('planCumulativeLine', {
                  used: money(payback.cumulative), paid: money(payback.paidAll), months: payback.months,
                }),
                ' · ', statusOf(payback.allDone, payback.allDiff),
              ),
            )
          : h('span', { className: 'chm-plan-payback' },
              t('planCycleLine', {
                from: payback.cycleFrom, next: payback.cycleNext,
                used: money(payback.used), paid: money(payback.paid),
              }),
              ' · ', statusOf(payback.done, payback.diff),
            ),
      )
    }

    /**
     * Data behind the sidebar footer card: for every recorded plan its
     * today member price plus the current billing-cycle (or calendar-month)
     * list price and payback, together with the card's header totals.
     */
    function planFooterSummary(plans, usage, names = {}, order = []) {
      const rows = []
      let today = 0
      let used = 0
      let paid = 0
      let done = 0
      const rank = new Map((Array.isArray(order) ? order : []).map((id, index) => [id, index]))
      const entries = Object.entries(plans || {})
      for (const [provider, plan] of entries) {
        const payback = planPayback(provider, plan, usage)
        used += payback.used
        paid += payback.paid
        if (payback.done) done += 1
        const member = memberPriceOf(usage?.byProvider?.[provider], null, usage, plan)
        if (!member) continue
        today += member.amount
        rows.push({ provider, name: names[provider] || provider, amount: member.amount, payback })
      }
      // Follow the channel manager's own channel order; providers missing
      // from it keep their original order at the end.
      rows.sort((a, b) => {
        const ra = rank.has(a.provider) ? rank.get(a.provider) : Number.MAX_SAFE_INTEGER
        const rb = rank.has(b.provider) ? rank.get(b.provider) : Number.MAX_SAFE_INTEGER
        return ra - rb
      })
      return { rows, today, used, paid, done, total: entries.length }
    }

    /* ------------------------------------------------------------------ *
     * Page
     * ------------------------------------------------------------------ */
    function ChannelsPage({ t }) {
      const [state, setState] = useState(null)
      const [loading, setLoading] = useState(true)
      const [refreshing, setRefreshing] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [dialog, setDialog] = useState(null)
      const [testingMap, setTestingMap] = useState({})
      const [pendingDefaultKey, setPendingDefaultKey] = useState('')
      const [quotaSnapshot, setQuotaSnapshot] = useState(null)
      const [quotaLoading, setQuotaLoading] = useState(true)
      const [quotaError, setQuotaError] = useState('')
      const [quotaDialog, setQuotaDialog] = useState(null)
      const [planDialog, setPlanDialog] = useState(null)
      const [selectedId, setSelectedId] = useState('')
      const [navQuery, setNavQuery] = useState('')
      const [sorting, setSorting] = useState(false)
      const [dragState, setDragState] = useState(null)
      const [orderSaving, setOrderSaving] = useState(false)
      const inFlight = useRef(false)
      const quotaInFlight = useRef(false)
      const pendingQuotaForce = useRef(false)
      const navItemRefs = useRef(new Map())
      const dragRef = useRef(null)
      const suppressClickRef = useRef(false)

      const cardRefs = useRef(new Map())

      const scrollToCard = useCallback(id => {
        const element = cardRefs.current.get(id)
        if (!element) return
        const scroller = element.closest('.chm-page')
        if (!scroller) return
        const rect = element.getBoundingClientRect()
        const box = scroller.getBoundingClientRect()
        // Already fully in view: keep the current reading position.
        if (rect.top >= box.top + 8 && rect.bottom <= box.bottom - 8) return
        const top = rect.top - box.top + scroller.scrollTop - 16
        scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
      }, [])

      const showNotice = useCallback(message => { setNotice(message); setError('') }, [])

      const refresh = useCallback(async (silent = false) => {
        if (inFlight.current) return
        inFlight.current = true
        if (silent) setRefreshing(true)
        else setLoading(true)
        try {
          const next = await api('state', { fresh: true })
          setState(next)
          setError('')
        } catch (loadError) {
          setError(loadError instanceof Error ? loadError.message : t('unexpected'))
        } finally {
          inFlight.current = false
          setRefreshing(false)
          setLoading(false)
        }
      }, [])

      const refreshQuotas = useCallback(async (force = false) => {
        if (quotaInFlight.current) {
          if (force) pendingQuotaForce.current = true
          return
        }
        quotaInFlight.current = true
        pendingQuotaForce.current = false
        setQuotaLoading(true)
        setQuotaError('')
        try {
          const snapshot = await api('quotas', force ? { force: true } : {})
          setQuotaSnapshot(snapshot)
        } catch (loadError) {
          setQuotaError(loadError instanceof Error ? loadError.message : t('unexpected'))
        } finally {
          quotaInFlight.current = false
          setQuotaLoading(false)
          if (pendingQuotaForce.current) {
            pendingQuotaForce.current = false
            void refreshQuotas(true)
          }
        }
      }, [])

      useEffect(() => { void refresh(false); void refreshQuotas(false) }, [refresh, refreshQuotas])

      useEffect(() => {
        if (!notice) return undefined
        const timer = setTimeout(() => setNotice(''), 4500)
        return () => clearTimeout(timer)
      }, [notice])

      const tests = useMemo(() => {
        const map = {}
        for (const item of state?.tests || []) {
          if (item && typeof item.provider === 'string' && typeof item.model === 'string') {
            map[testKey(item.provider, item.model)] = item
          }
        }
        return map
      }, [state?.tests])

      const handleTest = useCallback(async (provider, model, reasoningEffort) => {
        const key = testKey(provider, model)
        setTestingMap(prev => ({ ...prev, [key]: true }))
        setError('')
        setNotice('')
        try {
          const result = await api('test', {
            provider, model,
            ...(reasoningEffort ? { reasoningEffort } : {}),
          })
          setState(result.state)
          if (result.test.ok) {
            setNotice(`${t('testPass')}：${t('ttft')} ${formatDuration(result.test.ttftMs)} · ${t('speed')} ${formatTps(result.test.tps, result.test.estimated)}`)
            void refreshQuotas(true)
          } else {
            setError(`${t('testFail')}：${result.test.error || t('testResultUnknown')}`)
          }
        } catch (testError) {
          setError(testError instanceof Error ? testError.message : t('unexpected'))
        } finally {
          setTestingMap(prev => {
            const next = { ...prev }
            delete next[key]
            return next
          })
        }
      }, [refreshQuotas])

      const handleSetDefault = useCallback(async (provider, model, reasoningEffort) => {
        const key = testKey(provider, model)
        setPendingDefaultKey(key)
        setError('')
        setNotice('')
        try {
          const result = await api('setDefault', {
            provider, model,
            ...(reasoningEffort ? { reasoningEffort } : {}),
          })
          setState(result.state)
          setNotice(t('defaultUpdated'))
        } catch (defaultError) {
          setError(defaultError instanceof Error ? defaultError.message : t('unexpected'))
        } finally {
          setPendingDefaultKey('')
        }
      }, [])

      const dialogDone = useCallback((nextState, message, isWarning = false) => {
        setState(nextState)
        setDialog(null)
        if (isWarning) {
          setNotice('')
          setError(message)
        } else {
          setNotice(message)
          setError('')
        }
        void refreshQuotas(true)
      }, [refreshQuotas])

      const planDone = useCallback((_result, message) => {
        setPlanDialog(null)
        setNotice(message)
        setError('')
        void refresh(true)
      }, [refresh])

      const withState = useCallback(nextState => { setState(nextState); void refreshQuotas(true) }, [refreshQuotas])

      const quotaDone = useCallback((result, message) => {
        const provider = result?.provider
        if (provider) {
          setQuotaSnapshot(prev => {
            const base = prev?.quotas || {}
            const existing = base[provider] || {
              provider, source: 'none', status: 'unsupported', windows: [], errorCode: 'unsupported', fetchedAt: Date.now(),
            }
            const nextQuota = { ...existing }
            if (result.manual) nextQuota.manual = result.manual
            else delete nextQuota.manual
            return { ...(prev || { at: Date.now() }), at: Date.now(), quotas: { ...base, [provider]: nextQuota } }
          })
        }
        setQuotaDialog(null)
        setNotice(message)
        setError('')
      }, [])

      const actions = h('div', { className: 'chm-head-actions' },
        h('button', {
          type: 'button', className: 'chm-btn', disabled: refreshing || loading || quotaLoading || !state,
          onClick: () => { void refresh(true); void refreshQuotas(true) },
        }, h(Icon, { name: 'refresh', size: 14 }), refreshing ? t('refreshing') : t('refresh')),
        h('button', {
          type: 'button', className: 'chm-btn chm-btn-primary',
          disabled: !state || state.meta?.configEditable === false || loading,
          title: state && state.meta?.configEditable === false ? t('noEditorWarn') : '',
          onClick: () => setDialog({ mode: 'create', channel: null }),
        }, h(Icon, { name: 'plus', size: 14 }), t('addChannel')),
      )

      const header = h('div', { className: 'chm-head' },
        h('div', null,
          h('h1', { className: 'chm-title' }, t('title')),
          h('p', { className: 'chm-subtitle' }, t('subtitle')),
        ),
        actions,
      )

      if (loading && !state) {
        return h('div', { className: 'chm-page' },
          h('div', { className: 'chm-inner' }, header, h('div', { className: 'chm-loading', role: 'status' }, t('loading'))),
        )
      }

      if (!state) {
        return h('div', { className: 'chm-page' },
          h('div', { className: 'chm-inner' },
            header,
            h('div', { className: 'chm-banner is-error', role: 'alert' },
              h('span', null, `${t('loadError')}：${error || t('unexpected')}`),
              h('button', { type: 'button', className: 'chm-btn chm-btn-sm', onClick: () => void refresh(false) }, t('retry')),
            ),
          ),
        )
      }

      const channels = state.channels || []
      const refUsage = {}
      for (const channel of channels) {
        if (channel.credential?.kind !== 'env' || !channel.credential.ref) continue
        ;(refUsage[channel.credential.ref] ||= []).push({ id: channel.id, name: channel.name || channel.id })
      }
      const totalModels = channels.reduce((sum, channel) => sum + (channel.models?.length || 0), 0)
      const defaultSelection = state.default
      const defaultChannel = defaultSelection ? channels.find(channel => channel.id === defaultSelection.provider) : null
      const defaultModel = defaultChannel?.models?.find(model => model.id === defaultSelection.model)
      const defaultText = defaultSelection
        ? `${defaultChannel?.name || defaultSelection.provider} / ${defaultModel?.name || defaultSelection.model}${defaultSelection.reasoningEffort ? ` · ${defaultSelection.reasoningEffort}` : ''}`
        : t('none')
      const quotaMap = quotaSnapshot?.quotas || {}
      const planSummary = (() => {
        const planEntries = Object.entries(state.plans || {})
        if (planEntries.length === 0 || !state.usage?.available) return null
        let today = 0
        let used = 0
        let paid = 0
        let done = 0
        for (const [provider, plan] of planEntries) {
          const member = memberPriceOf(state.usage.byProvider?.[provider], quotaMap[provider] || null, state.usage, plan)
          if (member) today += member.amount
          const payback = planPayback(provider, plan, state.usage)
          used += payback.used
          paid += payback.paid
          if (payback.done) done += 1
        }
        return { today, used, paid, done, total: planEntries.length }
      })()
      const selectedChannel = channels.find(channel => channel.id === selectedId)
        || defaultChannel
        || channels[0]
        || null
      const navFilter = navQuery.trim().toLowerCase()
      const navChannels = navFilter
        ? channels.filter(channel => {
            const hay = [
              channel.name, channel.id,
              ...(channel.models || []).flatMap(model => [model.id, model.name]),
            ].join(' ').toLowerCase()
            return hay.includes(navFilter)
          })
        : channels

      const persistOrder = async ids => {
        if (orderSaving) return
        setOrderSaving(true)
        try {
          const result = await api('setOrder', { order: ids })
          if (result?.state) setState(result.state)
          setError('')
        } catch (orderError) {
          setError(orderError instanceof Error ? orderError.message : t('unexpected'))
        } finally {
          setOrderSaving(false)
        }
      }

      const moveChannel = (id, delta) => {
        const visible = navChannels.map(channel => channel.id)
        const at = visible.indexOf(id)
        const next = at + delta
        if (at < 0 || next < 0 || next >= visible.length) return
        const ids = channels.map(channel => channel.id)
        const a = ids.indexOf(id)
        const b = ids.indexOf(visible[next])
        if (a < 0 || b < 0) return
        ;[ids[a], ids[b]] = [ids[b], ids[a]]
        persistOrder(ids)
      }

      const beginPointerDrag = (event, id) => {
        if (!sorting) return
        if (event.button !== undefined && event.button !== 0) return
        const target = event.target
        if (target && typeof target.closest === 'function' && target.closest('.chm-navmove')) return
        dragRef.current = { id, startY: event.clientY, pointerId: event.pointerId, active: false, overId: null, position: 'before' }
      }

      const pointerDragMove = event => {
        const drag = dragRef.current
        if (!drag) return
        if (!drag.active) {
          if (Math.abs(event.clientY - drag.startY) < 4) return
          drag.active = true
          try { event.currentTarget.setPointerCapture(drag.pointerId) } catch {}
          setDragState({ id: drag.id, overId: null, position: 'before' })
        }
        const ids = navChannels.map(channel => channel.id)
        let overId = null
        let position = 'before'
        for (const cid of ids) {
          if (cid === drag.id) continue
          const el = navItemRefs.current.get(cid)
          if (!el) continue
          const rect = el.getBoundingClientRect()
          if (event.clientY < rect.top + rect.height / 2) { overId = cid; position = 'before'; break }
        }
        if (!overId) {
          const last = ids.filter(cid => cid !== drag.id).pop()
          if (last) { overId = last; position = 'after' }
        }
        if (drag.overId !== overId || drag.position !== position) {
          drag.overId = overId
          drag.position = position
          setDragState({ id: drag.id, overId, position })
        }
      }

      const endPointerDrag = event => {
        const drag = dragRef.current
        if (!drag) return
        dragRef.current = null
        if (!drag.active) return
        try { event.currentTarget.releasePointerCapture(drag.pointerId) } catch {}
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 0)
        setDragState(null)
        const dragId = drag.id
        const targetId = drag.overId
        if (!targetId || targetId === dragId) return
        const ids = channels.map(channel => channel.id)
        const from = ids.indexOf(dragId)
        if (from < 0) return
        ids.splice(from, 1)
        const to = ids.indexOf(targetId)
        if (to < 0) return
        ids.splice(drag.position === 'after' ? to + 1 : to, 0, dragId)
        persistOrder(ids)
      }

      const cancelPointerDrag = event => {
        const drag = dragRef.current
        dragRef.current = null
        setDragState(null)
        if (drag?.active) {
          try { event.currentTarget.releasePointerCapture(drag.pointerId) } catch {}
        }
      }

      const banners = []
      if (notice) {
        banners.push(h('div', { key: 'notice', className: 'chm-banner is-success', role: 'status' },
          h('span', null, notice),
          h('button', { type: 'button', className: 'chm-banner-close', 'aria-label': t('close'), onClick: () => setNotice('') }, h(Icon, { name: 'x', size: 13 })),
        ))
      }
      if (error) {
        banners.push(h('div', { key: 'error', className: 'chm-banner is-error', role: 'alert' },
          h('span', null, error),
          h('button', { type: 'button', className: 'chm-banner-close', 'aria-label': t('close'), onClick: () => setError('') }, h(Icon, { name: 'x', size: 13 })),
        ))
      }
      if (state.meta?.configEditable === false) {
        banners.push(h('div', { key: 'no-editor', className: 'chm-banner is-warn' }, h('span', null, t('noEditorWarn'))))
      }
      if (state.meta?.llmAvailable === false) {
        banners.push(h('div', { key: 'no-llm', className: 'chm-banner is-warn' }, h('span', null, t('noLlmWarn'))))
      }
      if (quotaError) {
        banners.push(h('div', { key: 'quota-error', className: 'chm-banner is-warn', role: 'alert' }, h('span', null, `${t('quotaFetchError')}：${quotaError}`)))
      }

      return h('div', { className: 'chm-page' },
        h('div', {
          className: 'chm-inner',
          inert: dialog || quotaDialog || planDialog ? true : undefined,
          'aria-hidden': dialog || quotaDialog || planDialog ? 'true' : undefined,
        },
          header,
          h('div', { className: 'chm-summary' },
            h('span', { className: 'chm-stat' }, h('strong', null, channels.length), h('span', null, t('channelsUnit'))),
            h('span', { className: 'chm-stat' }, h('strong', null, totalModels), h('span', null, t('modelsUnit'))),
            h('span', { className: 'chm-stat chm-stat-default' },
              h('span', { className: 'chm-stat-label' }, `${t('summaryDefault')}：`),
              h('strong', null, defaultText),
            ),
          ),
          banners,
          planSummary ? h('div', { className: 'chm-plan-summary' },
            h('span', { className: 'chm-plan-summary-label' }, t('planSummaryTitle')),
            h('span', { className: 'chm-plan-summary-item' }, t('planSummaryToday', { amount: formatUsageMoney(planSummary.today, state.usage) })),
            h('span', { className: 'chm-plan-summary-item' }, t('planSummaryCumulative', {
              used: formatUsageMoney(planSummary.used, state.usage),
              paid: formatUsageMoney(planSummary.paid, state.usage),
            })),
            h('span', { className: 'chm-plan-summary-item' }, t('planSummaryPayback', { done: planSummary.done, total: planSummary.total })),
          ) : null,
          channels.length === 0
            ? h('div', { className: 'chm-empty' },
                h('strong', null, t('noChannels')),
                h('p', { style: { margin: '0 0 14px' } }, t('noChannelsHint')),
                h('button', {
                  type: 'button', className: 'chm-btn chm-btn-primary',
                  disabled: state.meta?.configEditable === false,
                  onClick: () => setDialog({ mode: 'create', channel: null }),
                }, h(Icon, { name: 'plus', size: 14 }), t('addChannel')),
              )
            : h('div', { className: 'chm-split' },
                h('aside', { className: 'chm-nav', 'aria-label': t('navListTitle') },
                  h('div', { className: 'chm-nav-head' },
                    h('span', { className: 'chm-nav-title' }, t('navListTitle')),
                    h('span', { className: 'chm-nav-head-right' },
                      h('span', { className: 'chm-nav-count' }, navFilter
                        ? `${navChannels.length} / ${channels.length}`
                        : String(channels.length)),
                      channels.length > 1 ? h('button', {
                        type: 'button',
                        className: `chm-nav-sortbtn${sorting ? ' is-on' : ''}`,
                        'aria-pressed': sorting ? 'true' : 'false',
                        title: sorting ? t('sortDoneHint') : t('sortBtnHint'),
                        onClick: () => {
                          setSorting(value => !value)
                          setDragState(null)
                        },
                      }, h(Icon, { name: sorting ? 'check' : 'sort', size: 12 }), sorting ? t('sortDone') : t('sortBtn')) : null,
                    ),
                  ),
                  h('div', { className: 'chm-nav-search' },
                    h('input', {
                      className: 'chm-input chm-nav-input',
                      type: 'search',
                      value: navQuery,
                      placeholder: t('navSearchPlaceholder'),
                      'aria-label': t('navSearchPlaceholder'),
                      spellCheck: false,
                      onChange: event => setNavQuery(event.target.value),
                      onKeyDown: event => {
                        if (event.key === 'Escape' && navQuery) {
                          event.preventDefault()
                          setNavQuery('')
                        }
                      },
                    }),
                  ),
                  sorting ? h('p', { className: 'chm-nav-hint' }, t('sortHint')) : null,
                  h('div', { className: 'chm-nav-list' },
                    navChannels.length === 0
                      ? h('p', { className: 'chm-nav-empty' }, t('navNoMatch'))
                      : navChannels.map((channel, navIndex) => {
                          const active = Boolean(selectedChannel && selectedChannel.id === channel.id)
                          const status = statusOf(channel, t)
                          const quick = quotaQuickInfo(quotaMap[channel.id], t)
                          const usageEntry = state.usage?.available ? state.usage.byProvider?.[channel.id] : null
                          const hasUsage = Boolean(usageEntry && (usageEntry.calls > 0 || usageEntry.cost > 0))
                          const memberPrice = hasUsage ? memberPriceOf(usageEntry, quotaMap[channel.id], state.usage, state.plans?.[channel.id] || null) : null
                          const dragging = dragState?.id === channel.id
                          const dropTarget = dragState && dragState.id !== channel.id && dragState.overId === channel.id
                          const wrapClass = `chm-navitem-wrap${sorting ? ' is-sorting' : ''}${dragging ? ' is-dragging' : ''}${dropTarget ? ` is-drop-${dragState.position}` : ''}`
                          return h('div', {
                            key: channel.id,
                            ref: element => {
                              if (element) navItemRefs.current.set(channel.id, element)
                              else navItemRefs.current.delete(channel.id)
                            },
                            className: wrapClass,
                            onPointerDown: sorting ? event => beginPointerDrag(event, channel.id) : undefined,
                            onPointerMove: sorting ? pointerDragMove : undefined,
                            onPointerUp: sorting ? endPointerDrag : undefined,
                            onPointerCancel: sorting ? cancelPointerDrag : undefined,
                          },
                            h('button', {
                              type: 'button',
                              className: `chm-navitem${active ? ' is-active' : ''}`,
                              'aria-current': active ? 'true' : undefined,
                              onClick: () => {
                                if (suppressClickRef.current) return
                                setSelectedId(channel.id)
                                scrollToCard(channel.id)
                              },
                            },
                              sorting ? h('span', { className: 'chm-navitem-grip', 'aria-hidden': true }, h(Icon, { name: 'grip', size: 12 })) : null,
                              h(ChannelAvatar, { name: channel.name, seed: channel.id, size: 28 }),
                              h('span', { className: 'chm-navitem-body' },
                                h('span', { className: 'chm-navitem-title' },
                                  h('span', { className: 'chm-navitem-name' }, channel.name),
                                  defaultSelection?.provider === channel.id
                                    ? h('span', { className: 'chm-navitem-default' }, t('navDefaultTag'))
                                    : null,
                                ),
                                h('span', { className: 'chm-navitem-sub' },
                                  h('span', { className: `chm-status chm-status-${status.tone}` },
                                    h('i', { className: 'chm-dot', 'aria-hidden': true }),
                                    status.label,
                                  ),
                                  hasUsage && usageEntry.tokens > 0
                                    ? h('span', { className: 'chm-navitem-tokens' }, `· ${formatTokens(usageEntry.tokens)} tokens`)
                                    : null,
                                ),
                              ),
                              sorting ? null : (hasUsage || quick ? h('span', { className: 'chm-navitem-right' },
                                hasUsage ? h('span', {
                                  className: 'chm-navitem-spend',
                                  title: memberPrice
                                    ? `${t('usageAfter')} ${formatUsageMoney(memberPrice.amount, state.usage)} · ${t('usageBefore')} ${formatUsageMoney(usageEntry.cost, state.usage)}`
                                    : t('usageTodayHint'),
                                },
                                  h('small', null, t('usageToday')),
                                  h('strong', null, formatUsageMoney(memberPrice ? memberPrice.amount : usageEntry.cost, state.usage)),
                                ) : null,
                                memberPrice ? h('span', { className: 'chm-navitem-listprice', title: t('usageTodayHint') },
                                  `${t('usageBefore')} ${formatUsageMoney(usageEntry.cost, state.usage)}`,
                                ) : null,
                                quick ? h('span', {
                                  className: 'chm-navitem-quota',
                                  title: `${quick.label} ${quick.text}`,
                                }, h('small', null, quick.label), h('strong', null, quick.text)) : null,
                              ) : null),
                            ),
                            sorting ? h('span', { className: 'chm-navitem-move' },
                              h('button', {
                                type: 'button',
                                className: 'chm-navmove',
                                disabled: navIndex === 0 || orderSaving,
                                'aria-label': `${t('moveUp')}：${channel.name}`,
                                title: t('moveUp'),
                                onClick: () => moveChannel(channel.id, -1),
                              }, h(Icon, { name: 'chevronUp', size: 12 })),
                              h('button', {
                                type: 'button',
                                className: 'chm-navmove',
                                disabled: navIndex === navChannels.length - 1 || orderSaving,
                                'aria-label': `${t('moveDown')}：${channel.name}`,
                                title: t('moveDown'),
                                onClick: () => moveChannel(channel.id, 1),
                              }, h(Icon, { name: 'chevronDown', size: 12 })),
                            ) : null,
                          )
                        }),
                  ),
                ),
                h('section', { className: 'chm-detail', 'aria-label': t('navListTitle') },
                  channels.map(channel => h(ChannelCard, {
                    key: channel.id,
                    cardRef: element => {
                      if (element) cardRefs.current.set(channel.id, element)
                      else cardRefs.current.delete(channel.id)
                    },
                    selected: Boolean(selectedChannel && selectedChannel.id === channel.id),
                    onSelect: id => setSelectedId(id),
                    channel,
                    defaultSel: defaultSelection,
                    tests,
                    testingMap,
                    pendingDefaultKey,
                    otherRefUsers: channel.credential?.kind === 'env'
                      ? (refUsage[channel.credential.ref] || []).filter(item => item.id !== channel.id)
                      : [],
                    quota: quotaMap[channel.id] || null,
                    quotaLoading,
                    usage: state.usage || null,
                    plan: state.plans?.[channel.id] || null,
                    onOpenQuota: target => setQuotaDialog({ channel: target }),
                    onOpenPlan: target => setPlanDialog({ channel: target }),
                    onState: withState,
                    onNotice: showNotice,
                    onError: setError,
                    onOpenEdit: target => setDialog({ mode: 'edit', channel: target }),
                    onTest: handleTest,
                    onSetDefault: handleSetDefault,
                    t,
                  })),
                ),
              ),
        ),
        dialog ? h(ChannelDialog, {
          mode: dialog.mode,
          channel: dialog.channel,
          isDefaultProvider: Boolean(dialog.channel && defaultSelection?.provider === dialog.channel.id),
          onClose: () => setDialog(null),
          onDone: dialogDone,
          t,
        }) : null,
        quotaDialog ? h(QuotaDialog, {
          channel: quotaDialog.channel,
          manual: quotaSnapshot?.quotas?.[quotaDialog.channel.id]?.manual || null,
          onClose: () => setQuotaDialog(null),
          onDone: quotaDone,
          t,
        }) : null,
        planDialog ? h(PlanDialog, {
          channel: planDialog.channel,
          plan: state.plans?.[planDialog.channel.id] || null,
          onClose: () => setPlanDialog(null),
          onDone: planDone,
          t,
        }) : null,
      )
    }

    function ChannelsNavIcon({ size = 18, active = false }) {
      const fill = 'currentColor'
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
        style: { display: 'block' },
      },
        h('rect', { x: 3.5, y: 4.5, width: 17, height: 4, rx: 2, fill, opacity: active ? 0.9 : 0.58 }),
        h('rect', { x: 3.5, y: 10, width: 17, height: 4, rx: 2, fill }),
        h('rect', { x: 3.5, y: 15.5, width: 10, height: 4, rx: 2, fill, opacity: active ? 0.9 : 0.58 }),
        h('circle', { cx: 18, cy: 17.5, r: 2, fill }),
      )
    }

    /* ------------------------------------------------------------------ *
     * Styles (theme tokens only)
     * ------------------------------------------------------------------ */
    const CSS = `
.chm-page {
  height: 100%;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 28px 32px 80px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family, system-ui, -apple-system, "Segoe UI", sans-serif);
  -webkit-font-smoothing: antialiased;
}
.chm-page * { box-sizing: border-box; }
.chm-inner { width: 100%; max-width: 1060px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
.chm-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.chm-title { margin: 0; font-size: 26px; line-height: 34px; font-weight: 600; letter-spacing: -0.02em; }
.chm-subtitle { margin: 4px 0 0; max-width: 620px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.chm-head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.chm-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  height: 32px; padding: 0 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; line-height: 1; font-weight: 500;
  cursor: pointer; white-space: nowrap;
  transition: background .12s ease, border-color .12s ease, color .12s ease;
}
.chm-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.chm-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.chm-btn:disabled { opacity: .45; cursor: default; }
.chm-btn-sm { height: 26px; padding: 0 8px; font-size: 12px; border-radius: 8px; }
.chm-btn-primary {
  border-color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-base);
}
.chm-btn-primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 86%, var(--dsw-alias-bg-base));
  border-color: color-mix(in srgb, var(--dsw-alias-label-primary) 86%, var(--dsw-alias-bg-base));
}
.chm-btn-quiet { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); }
.chm-btn-quiet:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent);
  border-color: transparent; color: var(--dsw-alias-label-primary);
}
.chm-btn-danger {
  color: var(--dsw-alias-state-error-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent);
}
.chm-btn-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 42%, transparent);
}
.chm-linkbtn {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px; margin: -2px -4px;
  border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12px; line-height: 18px; font-weight: 500; cursor: pointer; white-space: nowrap;
  transition: color .12s ease, background .12s ease;
}
.chm-linkbtn:hover { color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); }
.chm-linkbtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.chm-summary {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 20px;
  padding: 0 2px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 20px;
}
.chm-stat { display: inline-flex; align-items: baseline; gap: 4px; min-width: 0; }
.chm-stat strong { color: var(--dsw-alias-label-primary); font-weight: 600; font-variant-numeric: tabular-nums; }
.chm-stat-label { white-space: nowrap; }
.chm-stat-default { flex-wrap: wrap; }
.chm-stat-default strong { overflow-wrap: anywhere; }
.chm-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1); font-size: 13px; line-height: 20px;
}
.chm-banner.is-error {
  color: var(--dsw-alias-state-error-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent);
}
.chm-banner.is-success {
  color: var(--dsw-alias-state-success-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 7%, transparent);
}
.chm-banner.is-warn {
  color: var(--dsw-alias-state-warn-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent);
}
.chm-banner-close {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px;
  background: transparent; color: inherit; cursor: pointer;
}
.chm-banner-close:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); }
.chm-loading { padding: 56px 24px; text-align: center; font-size: 13px; color: var(--dsw-alias-label-secondary); }
.chm-empty {
  padding: 44px 24px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 14px;
  text-align: center; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px;
}
.chm-empty strong { display: block; margin-bottom: 6px; color: var(--dsw-alias-label-primary); font-size: 15px; line-height: 22px; font-weight: 600; }
.chm-split { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; align-items: start; }
.chm-nav {
  position: sticky; top: 12px;
  display: flex; flex-direction: column; gap: 8px;
  max-height: calc(100vh - 24px);
  padding: 10px 8px 8px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1);
}
.chm-nav-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 8px; }
.chm-nav-title { font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-secondary); letter-spacing: .02em; }
.chm-nav-head-right { display: flex; align-items: center; gap: 6px; }
.chm-nav-count { font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.chm-nav-sortbtn {
  display: inline-flex; align-items: center; gap: 3px; height: 22px; padding: 0 6px;
  border: 0; border-radius: 6px; background: transparent;
  color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; cursor: pointer;
}
.chm-nav-sortbtn:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); color: var(--dsw-alias-label-primary); }
.chm-nav-sortbtn.is-on { color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent); }
.chm-nav-sortbtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.chm-nav-hint { margin: 0; padding: 0 8px; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-secondary); }
.chm-nav-search { padding: 0 2px; }
.chm-nav-input {
  height: 30px; padding: 4px 9px; font-size: 12.5px; border-radius: 8px;
  border-color: var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base);
}
.chm-nav-list { display: flex; flex-direction: column; gap: 2px; overflow-y: auto; min-height: 0; padding-bottom: 2px; }
.chm-navitem-wrap { position: relative; display: flex; align-items: center; gap: 2px; border-radius: 10px; }
.chm-navitem-wrap.is-sorting { cursor: grab; user-select: none; -webkit-user-select: none; }
.chm-navitem-wrap.is-dragging { opacity: .45; }
.chm-navitem-wrap.is-drop-before::before,
.chm-navitem-wrap.is-drop-after::after {
  content: ''; position: absolute; left: 6px; right: 6px; height: 2px; border-radius: 2px;
  background: var(--dsw-alias-brand-primary); pointer-events: none; z-index: 2;
}
.chm-navitem-wrap.is-drop-before::before { top: -2px; }
.chm-navitem-wrap.is-drop-after::after { bottom: -2px; }
.chm-navitem {
  position: relative; display: flex; align-items: center; gap: 9px;
  flex: 1; min-width: 0; width: auto; padding: 7px 8px; border: 0; border-radius: 10px;
  background: transparent; color: var(--dsw-alias-label-primary);
  font: inherit; text-align: left; cursor: pointer;
  transition: background .12s ease;
}
.chm-navitem-grip { flex: none; display: inline-flex; color: var(--dsw-alias-label-secondary); cursor: grab; margin-left: -3px; }
.chm-navitem-wrap.is-sorting .chm-navitem { cursor: grab; }
.chm-navitem-move { display: flex; align-items: center; gap: 1px; flex: none; padding-right: 2px; }
.chm-navmove {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px;
  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
}
.chm-navmove:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-label-primary) 9%, transparent); color: var(--dsw-alias-label-primary); }
.chm-navmove:disabled { opacity: .28; cursor: default; }
.chm-navmove:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.chm-navitem:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent); }
.chm-navitem:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.chm-navitem.is-active { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
.chm-navitem.is-active::before {
  content: ''; position: absolute; left: 0; top: 9px; bottom: 9px; width: 3px;
  border-radius: 999px; background: var(--dsw-alias-brand-primary);
}
.chm-navitem-body { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1; }
.chm-navitem-title { display: flex; align-items: center; gap: 5px; min-width: 0; }
.chm-navitem-name {
  font-size: 13px; line-height: 19px; font-weight: 500; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.chm-navitem.is-active .chm-navitem-name { font-weight: 600; }
.chm-navitem-default {
  flex: none; padding: 0 5px; border-radius: 4px; font-size: 10px; line-height: 15px; font-weight: 500;
  color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent);
  white-space: nowrap;
}
.chm-navitem-sub { display: flex; align-items: center; gap: 5px; font-size: 11px; line-height: 16px; min-width: 0; }
.chm-navitem-sub .chm-status { font-weight: 400; font-size: 11px; gap: 4px; flex: none; }
.chm-navitem-sub .chm-dot { width: 5px; height: 5px; }
.chm-navitem-tokens { color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.chm-navitem-right { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; flex: none; text-align: right; }
.chm-navitem-spend { display: inline-flex; align-items: baseline; gap: 4px; white-space: nowrap; }
.chm-navitem-spend small { font-size: 10px; line-height: 14px; color: var(--dsw-alias-label-secondary); }
.chm-navitem-spend strong { font-size: 12.5px; line-height: 17px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary); }
.chm-navitem-listprice { font-size: 10px; line-height: 14px; color: var(--dsw-alias-label-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.chm-navitem-quota { display: inline-flex; align-items: baseline; gap: 4px; white-space: nowrap; }
.chm-navitem-quota small { font-size: 10px; line-height: 14px; color: var(--dsw-alias-label-secondary); }
.chm-navitem-quota strong { font-size: 11.5px; line-height: 16px; font-weight: 500; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary); }
.chm-nav-empty { margin: 0; padding: 14px 8px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); text-align: center; }
.chm-detail { min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.chm-card {
  position: relative;
  scroll-margin-top: 16px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px; background: var(--dsw-alias-bg-layer-1);
  transition: border-color .15s ease;
  cursor: pointer;
}
.chm-card input, .chm-card textarea { cursor: text; }
.chm-card:hover { border-color: var(--dsw-alias-border-l2); }
.chm-card.is-default { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 36%, var(--dsw-alias-border-l1)); }
.chm-card.is-default:hover { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 52%, var(--dsw-alias-border-l1)); }
.chm-card.is-selected, .chm-card.is-selected:hover {
  border-color: var(--dsw-alias-brand-primary);
  box-shadow: 0 0 0 1px var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 3%, var(--dsw-alias-bg-layer-1));
}
.chm-card.is-selected::before {
  content: ''; position: absolute; left: -1px; top: 18px; bottom: 18px; width: 3px;
  border-radius: 999px; background: var(--dsw-alias-brand-primary);
}
.chm-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 16px 18px 12px; }
.chm-card-ident { display: flex; align-items: flex-start; gap: 12px; min-width: 0; flex: 1 1 340px; }
.chm-card-info { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.chm-avatar {
  flex: none; width: 36px; height: 36px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px; line-height: 1; font-weight: 600; color: var(--dsw-alias-label-primary);
}
.chm-card-titleline { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
.chm-card-name { font-size: 15px; line-height: 22px; font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
.chm-id {
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 11.5px; line-height: 18px; color: var(--dsw-alias-label-secondary);
  min-width: 0; overflow-wrap: anywhere;
}
.chm-card-meta {
  display: flex; flex-wrap: wrap; align-items: center; gap: 2px 0;
  font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); min-width: 0;
}
.chm-status { display: inline-flex; align-items: center; gap: 5px; font-weight: 500; white-space: nowrap; }
.chm-status-success { color: var(--dsw-alias-state-success-primary); }
.chm-status-warn { color: var(--dsw-alias-state-warn-primary); }
.chm-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
.chm-meta-sep { display: inline-block; width: 3px; height: 3px; border-radius: 50%; background: currentColor; opacity: .45; margin: 0 8px; flex: none; }
.chm-meta-item { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chm-meta-url { max-width: 360px; }
.chm-meta-ok { color: var(--dsw-alias-state-success-primary); }
.chm-meta-warn { color: var(--dsw-alias-state-warn-primary); }
.chm-card-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; padding-top: 1px; }
.chm-manage-btn { color: var(--dsw-alias-label-secondary); }
.chm-manage-btn:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
.chm-card-note { padding: 0 18px 8px; }
.chm-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border: 1px solid transparent;
  border-radius: 999px; font-size: 11px; line-height: 17px; font-weight: 500; white-space: nowrap;
}
.chm-chip-neutral { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.chm-chip-success {
  color: var(--dsw-alias-state-success-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent);
}
.chm-chip-warn {
  color: var(--dsw-alias-state-warn-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
}
.chm-chip-brand {
  color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent);
}
.chm-quota {
  display: flex; flex-direction: column; gap: 9px;
  margin: 0 18px 12px; padding: 11px 14px 12px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
  background: var(--dsw-alias-bg-base);
}
.chm-quota-head { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 8px; }
.chm-quota-title { font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.chm-quota-source { font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.chm-quota-edit { margin-left: auto; }
.chm-quota-body { display: flex; flex-direction: column; gap: 8px; }
.chm-quota-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px 24px; }
.chm-qwin { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.chm-qwin-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.chm-qwin-label { font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.chm-qwin-value {
  font-size: 20px; line-height: 26px; font-weight: 600; letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere;
}
.chm-qwin-bar { height: 5px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
.chm-qwin-fill { height: 100%; border-radius: 999px; transition: width .2s ease; }
.chm-qwin-foot { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.chm-quota-note { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.chm-quota-err { color: var(--dsw-alias-state-error-primary); }
.chm-quota-slim { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 10px; margin: 0 18px 10px; font-size: 12px; line-height: 18px; }
.chm-quota-slim-text { color: var(--dsw-alias-label-secondary); }
.chm-quota-slim-text.is-error { color: var(--dsw-alias-state-error-primary); }
.chm-quota-slim .chm-quota-edit { margin-left: auto; }
.chm-usage {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px;
  margin: 0 18px 10px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary);
}
.chm-plan { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; margin: 0 18px 10px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.chm-plan-badge { display: inline-flex; align-items: center; height: 16px; padding: 0 5px; border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-secondary); font-size: 10px; font-weight: 600; }
.chm-plan-text { color: var(--dsw-alias-label-primary); }
.chm-plan-payback { font-variant-numeric: tabular-nums; }
.chm-plan-edit { margin-top: 10px; }
.chm-plan-summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; margin: 0 0 12px; padding: 9px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.chm-plan-summary-label { font-weight: 600; color: var(--dsw-alias-label-primary); }
.chm-today-card { display: flex; flex-direction: column; gap: 5px; box-sizing: border-box; width: calc(100% - 16px); margin: 0 8px 8px; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.chm-today-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.chm-today-title { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.chm-today-total { font-size: 12px; line-height: 16px; font-weight: 600; color: var(--dsw-alias-label-primary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.chm-today-rows { display: flex; flex-direction: column; gap: 2px; padding-top: 5px; border-top: 1px solid var(--dsw-alias-border-l1); }
.chm-today-row { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 1px 8px; min-width: 0; }
.chm-today-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.chm-today-amount { flex: none; font-size: 11px; line-height: 17px; font-weight: 600; color: var(--dsw-alias-label-primary); font-variant-numeric: tabular-nums; }
.chm-today-summary { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 8px; margin-top: -2px; font-size: 10.5px; line-height: 15px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.chm-today-cycle { flex: 1 1 100%; min-width: 0; font-size: 10.5px; line-height: 15px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.chm-today-balance { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; min-width: 0; padding-top: 5px; border-top: 1px solid var(--dsw-alias-border-l1); }
.chm-today-balance-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.chm-today-balance-value { flex: none; font-size: 11px; line-height: 17px; font-weight: 600; color: var(--dsw-alias-label-primary); font-variant-numeric: tabular-nums; }
.chm-today-cost { display: inline-flex; align-items: baseline; gap: 4px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.chm-today-cost strong { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.chm-today-cost.is-rail strong { font-size: 10px; }
.chm-row-cost { flex: none; order: -1; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.chm-row-cost-detail { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.chm-turn-cost { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; min-width: 0; max-width: 100%; margin-top: -8px; }
.chm-turn-cost-trigger { display: inline-flex; align-items: center; gap: 4px; height: calc(28px + var(--dsh-content-font-delta, 0px)); min-width: 0; padding: 4px 6px; border: none; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); font-family: inherit; font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); font-variant-numeric: tabular-nums; white-space: nowrap; cursor: pointer; }
@media (hover: hover) { .chm-turn-cost-trigger:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); } }
.chm-turn-cost-trigger:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.chm-turn-cost-value { color: var(--dsw-alias-label-secondary); }
.chm-turn-cost-trigger svg.chm-cost-icon { width: calc(15px + var(--dsh-content-font-delta, 0px)); height: calc(15px + var(--dsh-content-font-delta, 0px)); flex: none; }
.chm-cost-chevron { width: 12px; height: 12px; flex: none; opacity: .75; transition: transform 120ms ease; }
.chm-cost-chevron.is-open { transform: rotate(180deg); }
.chm-cost-details { box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; max-width: min(440px, 100%); padding: 12px 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font-family: var(--dsw-font-family); font-size: 12px; line-height: 18px; }
.chm-cost-calls { color: var(--dsw-alias-label-primary); }
.chm-cost-grid { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 16px; margin: 0; }
.chm-cost-grid dt { color: var(--dsw-alias-label-tertiary); }
.chm-cost-grid dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
.chm-cost-models { display: flex; flex-direction: column; gap: 2px; padding-top: 6px; border-top: 1px solid var(--dsw-alias-border-l1); }
.chm-cost-model { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.chm-cost-model-name { min-width: 0; overflow-wrap: anywhere; color: var(--dsw-alias-label-tertiary); }
.chm-cost-model-value { flex: none; font-variant-numeric: tabular-nums; }
.chm-cost-note { margin: 0; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.chm-session-cost { display: inline-flex; align-items: center; gap: 6px; padding: 1px 8px; border-radius: var(--dsw-radius-sm); color: var(--dsw-alias-label-tertiary); font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px); line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px)); font-variant-numeric: tabular-nums; white-space: nowrap; }
.chm-session-cost svg.chm-cost-icon { width: 14px; height: 14px; flex: none; }
.chm-session-cost-value { color: inherit; }
.chm-usage-title { font-weight: 600; color: var(--dsw-alias-label-primary); white-space: nowrap; }
.chm-usage-main strong { color: var(--dsw-alias-label-primary); font-weight: 600; font-variant-numeric: tabular-nums; }
.chm-usage-tag { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.chm-usage-price { white-space: nowrap; }
.chm-usage-dot { color: var(--dsw-alias-label-tertiary); }
.chm-usage-listprice { color: var(--dsw-alias-label-secondary) !important; font-weight: 500 !important; }
.chm-usage-breakdown { margin-left: auto; font-size: 11.5px; }
@media (prefers-reduced-motion: reduce) {
  .chm-qwin-fill { transition: none; }
  .chm-card { transition: none; }
}
.chm-models { margin: 0 18px; padding: 2px 0 6px; border-top: 1px solid var(--dsw-alias-border-l1); display: flex; flex-direction: column; }
.chm-model { display: flex; align-items: center; justify-content: space-between; gap: 8px 14px; flex-wrap: wrap; padding: 9px 0; }
.chm-model + .chm-model { border-top: 1px solid var(--dsw-alias-border-l1); }
.chm-model-main { min-width: 0; flex: 1 1 280px; }
.chm-model-title { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
.chm-model-name { font-size: 13.5px; line-height: 20px; font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
.chm-model-default {
  display: inline-flex; align-items: center; padding: 0 6px; border-radius: 5px;
  font-size: 10.5px; line-height: 17px; font-weight: 500; white-space: nowrap;
  color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
}
.chm-model-meta { display: flex; flex-wrap: wrap; align-items: center; margin-top: 2px; font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-secondary); min-width: 0; }
.chm-model-id { min-width: 0; overflow-wrap: anywhere; }
.chm-model-id code {
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary);
}
.chm-model-dim { white-space: nowrap; }
.chm-model-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.chm-select-wrap { position: relative; display: inline-flex; align-items: center; }
.chm-select {
  appearance: none; -webkit-appearance: none;
  height: 26px; max-width: 118px; padding: 0 22px 0 8px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12px; line-height: 24px; cursor: pointer;
  transition: border-color .12s ease, color .12s ease, background .12s ease;
}
.chm-select:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
.chm-select:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.chm-select:disabled { opacity: .55; cursor: default; }
.chm-select-caret { position: absolute; right: 6px; display: inline-flex; color: var(--dsw-alias-label-secondary); pointer-events: none; }
.chm-default-mark {
  display: inline-flex; align-items: center; gap: 4px; padding: 0 6px;
  font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-success-primary); white-space: nowrap;
}
.chm-set-default { color: var(--dsw-alias-label-secondary); }
.chm-set-default:hover:not(:disabled) {
  color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent);
}
.chm-testline {
  display: flex; align-items: center; gap: 5px; margin: 3px 0 0;
  font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere;
}
.chm-testline .chm-dot { width: 5px; height: 5px; }
.chm-testline.is-ok { color: var(--dsw-alias-state-success-primary); }
.chm-testline.is-fail { color: var(--dsw-alias-state-error-primary); }
.chm-details {
  display: flex; flex-direction: column; gap: 9px; margin: 0 18px 16px; padding: 13px 14px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-base);
}
.chm-section-title { display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.chm-kv { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 9px; font-size: 12px; line-height: 19px; color: var(--dsw-alias-label-secondary); min-width: 0; overflow-wrap: anywhere; }
.chm-kv code {
  padding: 1px 5px; border-radius: 5px; background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary); font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 11.5px; line-height: 18px; overflow-wrap: anywhere;
}
.chm-key-form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.chm-input {
  width: 100%; padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; line-height: 20px;
}
.chm-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.chm-input[readonly] { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.chm-input:disabled { opacity: .65; }
.chm-input-key { flex: 1 1 260px; width: auto; }
.chm-textarea {
  min-height: 118px; resize: vertical;
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 12px; line-height: 18px;
}
.chm-hint { margin: 3px 0 0; font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.chm-inline-error { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.chm-details-foot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding-top: 9px; border-top: 1px solid var(--dsw-alias-border-l1); }
.chm-modal-backdrop {
  position: fixed; inset: 0; z-index: 200; display: flex; align-items: flex-start; justify-content: center;
  padding: 5vh 16px 24px; overflow-y: auto;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent);
}
.chm-modal {
  width: min(640px, 100%); margin: 0 auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 16px;
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary);
  box-shadow: 0 18px 48px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent);
}
.chm-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 20px 4px; }
.chm-modal-title { margin: 0; font-size: 17px; line-height: 24px; font-weight: 600; }
.chm-modal-sub { margin: 5px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.chm-modal-body { display: flex; flex-direction: column; gap: 12px; padding: 12px 20px 4px; }
.chm-field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.chm-field-row { display: flex; flex-wrap: wrap; gap: 12px; }
.chm-field-row > .chm-field { flex: 1 1 220px; }
.chm-label { font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.chm-modal-foot { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 12px 20px 18px; }
.chm-modal-delete { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
.chm-modal-foot-right { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-left: auto; }
@media (max-width: 900px) {
  .chm-split { grid-template-columns: minmax(0, 1fr); }
  .chm-nav { position: static; max-height: none; padding-bottom: 6px; }
  .chm-nav-list { flex-direction: row; overflow-x: auto; overflow-y: hidden; padding-bottom: 4px; }
  .chm-navitem { flex: 0 0 auto; width: auto; min-width: 176px; max-width: 240px; }
  .chm-navitem.is-active::before { top: auto; bottom: 0; left: 10px; right: 10px; width: auto; height: 3px; }
}
@media (max-width: 640px) {
  .chm-page { padding: 18px 14px 56px; }
  .chm-card-head { padding: 14px 14px 10px; }
  .chm-models, .chm-details, .chm-quota { margin-left: 14px; margin-right: 14px; }
  .chm-quota-slim { margin-left: 14px; margin-right: 14px; }
  .chm-usage { margin-left: 14px; margin-right: 14px; }
  .chm-card-note { padding-left: 14px; padding-right: 14px; }
  .chm-modal-body { padding: 10px 16px 4px; }
  .chm-modal-head { padding: 16px 16px 4px; }
  .chm-modal-foot { padding: 12px 16px 16px; }
}
`
    /* ------------------------------------------------------------------ *
     * Sidebar foot: today's consumption at a glance
     * ------------------------------------------------------------------ */
    function TodayCostFooter({ wide = true }) {
      const [data, setData] = useState(null)
      useEffect(() => {
        let alive = true
        const load = () => {
          api('usage', {}).then(value => { if (alive) setData(value) }).catch(() => {})
        }
        load()
        const timer = setInterval(load, 60_000)
        return () => { alive = false; clearInterval(timer) }
      }, [])
      if (!data || !data.usage || data.usage.available !== true) return null
      const usage = data.usage
      const plans = data.plans || {}
      const names = data.names || {}
      const summary = planFooterSummary(plans, usage, names, data.order)
      const money = value => formatUsageMoney(value, usage)
      const feeMoney = value => money(value).replace(/\.00$/, '')
      const balance = (() => {
        if (!data.balance) return null
        const remaining = Number(data.balance.remaining)
        if (!Number.isFinite(remaining)) return null
        return { text: formatMoney(remaining, data.balance.currency === 'USD' ? 'USD' : 'CNY') }
      })()
      const balanceRow = balance && wide
        ? h('div', {
            className: 'chm-today-balance',
            title: `${translate('deepseekAccountBalance')} ${balance.text}`,
          },
            h('span', { className: 'chm-today-balance-label' }, translate('deepseekAccountBalance')),
            h('span', { className: 'chm-today-balance-value' }, balance.text),
          )
        : null
      if (summary.rows.length === 0) {
        let total = 0
        for (const entry of Object.values(usage.byProvider || {})) total += Number(entry.cost) || 0
        if (!(total > 0) && !balanceRow) return null
        const totalText = money(total)
        const title = `${translate('usageDetailTitle')} ${totalText}`
        if (!wide) {
          if (!(total > 0)) return null
          return h('div', { className: 'chm-today-cost is-rail', title, 'aria-label': title }, h('strong', null, totalText))
        }
        return h('div', { className: 'chm-today-card', title },
          total > 0
            ? h('div', { className: 'chm-today-head' },
                h('span', { className: 'chm-today-title' }, translate('usageToday')),
                h('span', { className: 'chm-today-total' }, totalText),
              )
            : null,
          balanceRow,
        )
      }
      const totalText = money(summary.today)
      if (!wide) {
        const title = `${translate('planTodayTitle')} ${totalText}`
        return h('div', { className: 'chm-today-cost is-rail', title, 'aria-label': title },
          h('strong', null, totalText),
        )
      }
      return h('div', { className: 'chm-today-card' },
        h('div', { className: 'chm-today-head' },
          h('span', { className: 'chm-today-title' }, translate('planTodayTitle')),
          h('span', { className: 'chm-today-total' }, totalText),
        ),
        h('div', { className: 'chm-today-summary' },
          h('span', null, translate('planFooterSummary', {
            used: money(summary.used), fee: feeMoney(summary.paid),
          })),
        ),
        h('div', { className: 'chm-today-rows' },
          summary.rows.map(row => {
            const payback = row.payback
            const plan = plans[row.provider] || {}
            const cycleText = translate('planFooterCycle', { used: money(payback.used), fee: feeMoney(payback.paid) })
            const allowanceText = planAllowanceText(plan)
            const detail = [
              translate('planCycleLine', {
                from: payback.cycleFrom, next: payback.cycleNext,
                used: money(payback.used), paid: money(payback.paid),
              }),
            ]
            if (payback.basis === 'since') {
              detail.push(translate('planCumulativeLine', {
                used: money(payback.cumulative), paid: money(payback.paidAll), months: payback.months,
              }))
            }
            const title = [row.name, translate('planSummaryToday', { amount: money(row.amount) }), ...detail].join('\n')
            return h('div', { key: row.provider, className: 'chm-today-row', title },
              h('span', { className: 'chm-today-name' }, row.name),
              h('span', { className: 'chm-today-amount' }, money(row.amount)),
              h('span', { className: 'chm-today-cycle' },
                cycleText,
                allowanceText
                  ? translate('planAllowanceSuffix', { amount: allowanceText })
                  : ` · ${translate('planFooterAllowanceUnset')}`,
              ),
            )
          }),
        ),
        balanceRow,
      )
    }

    /* ------------------------------------------------------------------ *
     * Conversation cost: per-turn badge, session pill, sidebar list amount
     * ------------------------------------------------------------------ */
    const SESSION_COST_KEY = 'channelManagerSessionCost'

    /** ¥ amount with enough precision for sub-cent per-turn costs. */
    function formatCostCny(value) {
      const amount = Number(value)
      if (!Number.isFinite(amount) || amount < 0) return '—'
      if (amount === 0) return '¥0'
      if (amount < 0.0001) return '<¥0.0001'
      if (amount >= 1000) return `¥${amount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
      if (amount >= 10) return `¥${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      if (amount >= 1) return `¥${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })}`
      return `¥${amount.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`
    }

    /** Compact token count (K / M / B). */
    function formatTokenCount(value) {
      const n = Math.max(0, Number(value) || 0)
      if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
      if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
      if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
      return String(Math.round(n))
    }

    /** Per-session list amounts for the sidebar rows (batched HTTP lookups). */
    const sessionCostCache = new Map()
    const sessionCostPending = new Set()
    const sessionCostListeners = new Set()
    let sessionCostTimer = null
    let sessionCostBusy = false
    const SESSION_COST_TTL_MS = 25_000

    function notifySessionCost() {
      for (const listener of [...sessionCostListeners]) {
        try { listener() } catch { /* a broken subscriber must not stop the rest */ }
      }
    }

    async function flushSessionCosts() {
      sessionCostTimer = null
      if (sessionCostBusy || sessionCostPending.size === 0) return
      const ids = [...sessionCostPending].slice(0, 200)
      sessionCostPending.clear()
      sessionCostBusy = true
      try {
        const result = await api('sessionCosts', { sessionIds: ids })
        const costs = result?.costs || {}
        const at = Date.now()
        for (const id of ids) sessionCostCache.set(id, { at, value: costs[id] ?? null })
        notifySessionCost()
      } catch {
        // Leave the cache untouched; the next interval retries.
      } finally {
        sessionCostBusy = false
        if (sessionCostPending.size > 0) scheduleSessionCostFlush()
      }
    }

    function scheduleSessionCostFlush() {
      if (sessionCostTimer !== null) return
      sessionCostTimer = setTimeout(() => { void flushSessionCosts() }, 40)
    }

    function requestSessionCost(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      const hit = sessionCostCache.get(sessionId)
      if (hit && Date.now() - hit.at < SESSION_COST_TTL_MS) return
      sessionCostPending.add(sessionId)
      scheduleSessionCostFlush()
    }

    function useSessionCost(sessionId) {
      const [entry, setEntry] = useState(() => sessionCostCache.get(sessionId) || null)
      useEffect(() => {
        let alive = true
        const update = () => { if (alive) setEntry(sessionCostCache.get(sessionId) || null) }
        sessionCostListeners.add(update)
        update()
        requestSessionCost(sessionId)
        const timer = setInterval(() => requestSessionCost(sessionId), 30_000)
        return () => {
          alive = false
          clearInterval(timer)
          sessionCostListeners.delete(update)
        }
      }, [sessionId])
      return entry && entry.value ? entry.value : null
    }

    /** Price shown in each sidebar conversation row (resting + hover strip). */
    function SessionListCost({ sessionId }) {
      const value = useSessionCost(sessionId)
      if (!value) return null
      const costText = formatCostCny(value.cost)
      const tip = translate('rowCostTitle', { cost: costText, calls: value.calls })
      return h('span', { className: 'chm-row-cost', title: tip, 'aria-label': tip }, costText)
    }

    /** Detailed line inside the sidebar row hover card. */
    function SessionHoverCost({ sessionId }) {
      const value = useSessionCost(sessionId)
      if (!value) return null
      const costText = formatCostCny(value.cost)
      const text = translate('rowCostDetail', {
        cost: costText,
        input: formatTokenCount(value.input),
        cache: formatTokenCount((Number(value.cacheRead) || 0) + (Number(value.cacheWrite) || 0)),
        output: formatTokenCount(value.output),
      })
      return h('div', { className: 'chm-row-cost-detail' }, text)
    }

    const selectCostView = value => value ?? null

    /** Small ¥ coin glyph, drawn in the same line-icon style as the host's pills. */
    function CostCoinIcon() {
      return h('svg', {
        className: 'chm-cost-icon',
        viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false',
      },
        h('circle', { cx: 8, cy: 8, r: 5.7, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', {
          d: 'M5.7 5.1 8 7.9l2.3-2.8M8 7.9v4.1M6.1 8.9h3.8M6.1 10.6h3.8',
          stroke: 'currentColor', strokeWidth: 1.15, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      )
    }

    function CostChevron({ open }) {
      return h('svg', {
        className: open ? 'chm-cost-chevron is-open' : 'chm-cost-chevron',
        viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false',
      }, h('path', {
        d: 'M4 6l4 4 4-4', stroke: 'currentColor', strokeWidth: 1.3,
        strokeLinecap: 'round', strokeLinejoin: 'round',
      }))
    }

    /** Turn-tail badge: this turn's list-price cost, click to expand the breakdown. */
    function TurnCostBadge(props) {
      const [open, setOpen] = useState(false)
      const useProjection = typeof props.useProjection === 'function' ? props.useProjection : null
      const view = useProjection === null ? null : useProjection(SESSION_COST_KEY, selectCostView)
      const turn = props.turn
      const turnNumber = turn !== null && typeof turn === 'object' && typeof turn.turn === 'number' ? turn.turn : null
      if (view === null || turnNumber === null) return null
      const reading = view.turns ? view.turns[String(turnNumber)] : null
      if (!reading || !(reading.calls > 0)) return null
      const costText = formatCostCny(reading.costCny)
      const label = translate('turnCostLabel')
      const tip = `${label} ${costText} · ${translate('turnCostHint')}`
      return h('div', { className: 'chm-turn-cost' },
        h('button', {
          type: 'button',
          className: 'chm-turn-cost-trigger',
          'aria-expanded': open,
          title: tip,
          onClick: () => setOpen(value => !value),
        },
          h(CostCoinIcon, { key: 'icon' }),
          h('span', { className: 'chm-turn-cost-label' }, label),
          h('span', { className: 'chm-turn-cost-value' }, costText),
          h(CostChevron, { open }),
        ),
        open
          ? h('div', { className: 'chm-cost-details' },
            h('div', { className: 'chm-cost-calls' }, translate('costCalls', { n: reading.calls })),
            h('dl', { className: 'chm-cost-grid' },
              h('dt', null, translate('costInput')), h('dd', null, formatTokenCount(reading.input)),
              h('dt', null, translate('costCacheRead')), h('dd', null, formatTokenCount(reading.cacheRead)),
              h('dt', null, translate('costCacheWrite')), h('dd', null, formatTokenCount(reading.cacheWrite)),
              h('dt', null, translate('costOutput')), h('dd', null, formatTokenCount(reading.output)),
            ),
            reading.models && reading.models.length > 0
              ? h('div', { className: 'chm-cost-models' },
                reading.models.map((model, index) => h('div', { key: index, className: 'chm-cost-model' },
                  h('span', { className: 'chm-cost-model-name' }, `${model.provider || '—'} / ${model.model || '—'}`),
                  h('span', { className: 'chm-cost-model-value' }, formatCostCny(model.costCny)),
                )),
              )
              : null,
            reading.unpriced > 0
              ? h('p', { className: 'chm-cost-note' }, translate('costUnpriced', { n: reading.unpriced }))
              : null,
            h('p', { className: 'chm-cost-note' }, translate('turnCostNote')),
          )
          : null,
      )
    }

    /** Composer-dock pill: whole-session list-price cost. */
    function SessionCostPill(props) {
      const useProjection = typeof props.useProjection === 'function' ? props.useProjection : null
      const view = useProjection === null ? null : useProjection(SESSION_COST_KEY, selectCostView)
      if (view === null || !view.total || !(view.total.calls > 0)) return null
      const total = view.total
      const costText = formatCostCny(total.costCny)
      const label = translate('sessionCostLabel')
      const tip = [
        `${label} ${costText}`,
        translate('costCalls', { n: total.calls }),
        `${translate('costInput')} ${formatTokenCount(total.input)} · ${translate('costCacheRead')} ${formatTokenCount(total.cacheRead)} · ${translate('costOutput')} ${formatTokenCount(total.output)}`,
        translate('sessionCostNote'),
      ].join('\n')
      return h('span', { className: 'chm-session-cost', title: tip, 'aria-label': tip.replace(/\n/g, '; ') },
        h(CostCoinIcon, { key: 'icon' }),
        h('span', { className: 'chm-session-cost-label' }, label),
        h('span', { className: 'chm-session-cost-value' }, costText),
      )
    }

    /* ------------------------------------------------------------------ *
     * Client plugin export
     * ------------------------------------------------------------------ */
    return {
      inject: ['slots', 'locale'],
      /** Pure helpers exposed for tests; the renderer only uses inject/apply. */
      memberPriceOf,
      formatUsageMoney,
      planPayback,
      planFooterSummary,
      planAllowanceText,
      formatCostCny,
      formatTokenCount,
      monthsSince,
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        translate = t

        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-channel-manager', 'style')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'channel-manager: styles')

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'channel-manager: dictionaries')

        function Page() {
          return h(ChannelsPage, { t })
        }

        function NavIcon(props) {
          return h(ChannelsNavIcon, { size: props?.size || 18, active: Boolean(props?.active) })
        }

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'channel-manager',
          order: 20,
          label: () => t('navLabel'),
        }, NavIcon))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'channel-manager',
        }, Page))

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'channel-manager-today',
          order: 5,
        }, TodayCostFooter))

        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'channel-manager-turn-cost',
          order: 110,
        }, TurnCostBadge))

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'channel-manager-session-cost',
          order: 2,
        }, SessionCostPill))

        ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing',
          id: 'channel-manager-session-cost',
          order: 10,
        }, SessionListCost))

        ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.row.action',
          id: 'channel-manager-session-cost',
          order: 10,
        }, SessionListCost))

        ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register({
          name: 'sidebar.session.row.hover',
          id: 'channel-manager-session-cost',
          order: 10,
        }, SessionHoverCost))
      },
    }
  },
})
