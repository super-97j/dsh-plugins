# 渠道管家（dsh-channel-manager）

在 DSH 左侧边栏的「渠道」里，用一个页面管理你所有的模型渠道。

## 安装

在 DSH 的「插件」页安装 `dsh-channel-manager`，或在终端：

```sh
dsh plugin --profile <profile> add dsh-channel-manager
```

安装后刷新页面。需要 DSH `^0.4.0-alpha.1`。

## 能做什么

- 汇总当前已注册的路由，以及 `llm-pi-ai` 里配置的自定义渠道
- 查看渠道的模型、协议、Base URL、密钥引用、密钥是否已配置（只显示来源与脱敏预览，从不显示完整密钥）
- **金额统一显示为人民币（¥）**：套餐额度、额度余额 / 已用 / 总额、月费等源数据为 USD 的，按固定汇率 6.7038 折算成人民币展示；存储里仍保留原币种与原始数值（输入框仍可选 USD/CNY）
- 展示**今日用量**（插件自己读本机会话日志统计，`state.usage`）：
  - 左侧列表每行：今日消耗金额（当前显示币种，如 ¥746.81）、今日 tokens（如 66.3M tokens）、最紧张的额度摘要；有会员价时主数字显示「折算后」，下面再跟一行「折算前」
  - 右侧详情：今日用量 = **折算前**（原价：DeepSeek 官方价，按官方峰谷时段计价）· **折算后**（会员价）· tokens · 调用次数，以及输入 / 输出 / 缓存的 token 明细
  - **折算后（会员价）** = 折算前 × 会员折扣，折扣 = 月费 ÷ 每月额度。只有额度接口给出美元额度、且套餐月费已知的渠道才算得出：Ollama Cloud 的额度 $60 → Pro $20/月（1/3 价）、$300 → Max $100/月、$1000 → Team $500/月。其余渠道只显示折算前
  - 统计口径：扫 `~/.dsh/sessions` 里今天的会话日志（zstd JSONL），按 `assistant/message` 上报的 usage 汇总；DeepSeek 系列模型按 DeepSeek 官方价目（谷时基准、峰时 ×2，周末与法定节假日全天谷时）计价，非 DeepSeek 模型用内置的小价格表（gpt-6.3-astra、minimax-m4）。数据按文件 mtime 缓存，只重读有变化的会话。
  - 现在不依赖 `dsh-cost-meter`（该插件已卸载）；额度卡片本来就是本插件自己查询的，不受影响。
  - 订阅渠道（如 MiniMax、OpenCode Go）没有月费数据时只显示按刊例价算出的金额，不是当月实付
  - 每日数据随「刷新」重新读取账本；测速成功后也会刷新
- **会员套餐记录**（每个渠道手动填一次）：档次（如 Pro / Max）、月费、币种（USD/CNY）、每月额度（选填，可单独选 USD/CNY 币种，按汇率换算后算折扣）、开通日期（选填）
  - 在渠道卡片「管理」里点「记录会员套餐」填写；保存在 `~/.dsh/storages/channel-manager/state.json` 的 `plans` 字段
  - **折算后（会员价）** = 折算前 × 月费 ÷ 每月额度；没填额度时按月费 ÷ 当月天数摊
  - **本周期**：填了开通日期 → 当前订阅周期 = 最近一个开通日周月纪念日 → 下个纪念日（如 12-19 开通，当前周期 12-19 → 01-19）；没填开通日期 → 自然月（1 号 → 下月 1 号）。统一显示本周期原价 / 月费 → 本周期是否回本
  - **回本**：填了开通日期 → 本周期原价对比月费（卡片还有一行「累计 原价 / 已付（月费 × 已开月数）」）；没填 → 本周期原价对比一个月月费
  - 页面顶部有「套餐合计」：今日折算后合计、本周期原价 / 月费、已回本几个套餐
  - 左侧栏底部（sidebar.footer.action）列出**全部渠道的今日原价**（原价，不含会员折算），包括没有记录会员套餐的渠道——例如 DeepSeek 账号（deepseek-account）与 DeepSeek API（deepseek-official），今日没有用量也显示 ¥0.00；记录过套餐的渠道下方继续显示**本周期原价 / 月费 / 每月额度**，渠道名字后面显示它**占本周期原价合计的百分比**（例如 36.6%，后面跟一条 24×3px 的小进度条，长度同百分比），悬停可看占比说明；本周期合计为 0 时占比不显示；套餐汇总行「本周期 原价 / 月费」只在有记录套餐时显示；卡片顶部「今日原价」合计覆盖全部渠道；渠道顺序与「渠道」页的渠道排序一致；悬停可看周期起止日期与累计明细；另有一张单独的小卡片显示 **DeepSeek 账号（deepseek-account）钱包余额**；卡片每 15 秒自动刷新一次
- **对话费用（按原价）**：抄回原 dsh-cost-meter 的「每次对话花了多少钱」——
  - 每条助手回复下方（turnTail 插槽）显示 **本轮原价 ¥X**，点击可展开：调用次数、输入 / 缓存读 / 缓存写 / 输出 tokens、按供应商 + 模型的费用明细
  - 输入框下方（composer dock）显示 **本会话原价 ¥X**（整个会话所有轮次的原价合计）
  - 口径都是**原价**：DeepSeek 系列按 DeepSeek 官方价（峰谷计价），非 DeepSeek 模型用内置价目表；**不含会员套餐折算**。会话费用由 Host 的 `channelManagerSessionCost` 会话投影（本轮/本会话）计算，浏览器不重放事件。
  - 左侧工作区会话列表不显示费用（按用户要求不展示）。
- 在渠道卡片里展示**剩余额度**：
  - **MiniMax M Plan**：官方额度接口，5 小时窗口（不适用时显示不限量）与每周窗口剩余百分比、重置时间
  - **OpenCode Go**：官方 `/inference/go/v1/usage`，5 小时 / 每周 / 每月剩余百分比、重置时间
  - **DeepSeek 官方 API**：`/user/balance` 账户余额
  - **DeepSeek Account**：账号钱包可用余额（充值 + 赠金）
  - **Ollama Cloud**：`https://ollama.com/api/balance`，月度额度剩余百分比（含额度余额 / 额度、重置时间）与账户余额（USD）
  - **fxapi（new-api 中转）**：`/api/usage/token/` 返回用户额度（quota 单位），再用 `/v1/dashboard/billing/usage` 的总额换算成 USD，显示可用余额与已用金额
  - 其他 https 的自定义渠道如果也是 new-api 系中转，会自动尝试同一组接口；识别不到就保持「未接入自动额度查询」
  - Nexus（Fireworks）没有公开的余额接口（控制面只有近 30 天消费汇总），百炼 Token Plan 的模型 Key 也不能直接查额度，都仍可用「手动记录额度」保存一份剩余额度快照（单位、总额、重置日、备注）；手动快照不会自动扣减，自动额度可用时以自动结果为准
- 在面板里新增、编辑、删除自定义渠道（写入 `llm-pi-ai` 的 `providers` 配置）
- 在面板里保存或清除凭据库中的 API Key（保存到 DSH 凭据库，不写进配置文件）
- 为任意模型设置默认模型与思考等级（写入 `agent-default-model`）
- 自定义渠道列表顺序：列表右上角「排序」进入排序模式，拖动条目或点 ↑ ↓ 调整；顺序保存在 `~/.dsh/storages/channel-manager/state.json` 的 `order` 字段，左侧列表与右侧卡片同步按该顺序展示；新渠道追加在末尾，删除渠道会从顺序里移除
- 对单个模型做一次轻量流式测速：首 token / 首字延迟、总耗时、输出 tok/s；结果保存在 `~/.dsh/storages/channel-manager/state.json`
- 给助手两个工具：`channels_status` 查看渠道状态，`channels_manage` 测速、切换默认模型、增删改渠道、`reorder_channels` 调整渠道顺序（密钥相关操作只能在面板里完成）。工具说明要求写操作仅在用户明确要求时执行。

## 入口与使用

1. 安装并启用 `dsh-channel-manager`。
2. 点击左侧边栏的「渠道」图标。
3. 页面左侧是渠道快捷列表：每行显示渠道名、状态圆点、今日消耗（「今日 ¥…」）、今日 tokens，以及一个关键额度摘要（最紧张的百分比窗口，或余额；手动记录显示为「数量 · 单位 · 手动」）。
   - 右侧**同时展示全部渠道的详情卡片**；在左侧点选任意一项，右侧对应卡片会同步高亮（品牌色描边 + 左侧竖条）并滚动到可见位置；直接点击右侧卡片也会同步选中左侧对应项。默认选中当前默认模型所在的渠道。
   - 列表顶部搜索框可按渠道名、provider id 或模型 id / 名称过滤；按 Esc 清空（只过滤左侧快捷列表，右侧仍展示全部渠道）。
   - 窗口宽度 ≤ 900px 时，左侧列表自动变为横向可滚动的条带，详情卡片显示在下方。
4. 排序：点左侧「渠道列表」右上角的「排序」进入排序模式——拖动条目，或点每行右侧的 ↑ / ↓ 按钮调整顺序；点「完成」退出。设置过自定义顺序后，切换默认模型不会再把默认渠道自动排到第一位（默认渠道仍有「默认」标记）；没有自定义顺序时保持默认排序（默认渠道最前，其次按名称）。
5. 渠道详情卡片里：
   - 「测速」只发一条极短的 `Reply with exactly: OK` 请求，会计入所选渠道的实际用量；
   - 「管理」展开密钥设置与编辑 / 删除入口；
   - 模型行右侧的下拉框选择思考等级后，点「设为默认」即可切换默认模型。

## 限制与注意

- 只有 `llm-pi-ai` 字典里的路由可在此新增、编辑、删除；内置账户、其他插件注册、含 `!!js` 表达式的路由会列出但只读。
- 当前默认模型所在的渠道不能直接删除，先把默认模型切到别的渠道。
- 修改密钥引用（`apiKeyEnv`）不会自动迁移旧密钥：编辑对话框会在引用变化时明确提示，旧引用下保存的密钥仍然存在，新引用需要重新填写密钥或使用同名环境变量。清除已存密钥需要二次确认，并会提示同一引用被哪些渠道共用。
- 新增渠道时如果配置已写入但密钥保存失败，渠道仍会保留并自动切回可重试状态：面板显示明确警告，之后可在该渠道的「管理」里重新设置密钥。
- 测速默认超时 45 秒，可在插件配置里用 `testTimeoutMs` 调整（5000–120000）。
- **额度查询说明**：额度数据来自各厂商的只读接口，查询结果在内存中缓存 60 秒；「刷新」会强制重查。自动额度需要对应渠道的 API Key（MiniMax 使用渠道的密钥引用或 `MINIMAX_CN_API_KEY`，OpenCode Go 使用 `OPENCODE_GO_API_KEY`，DeepSeek 官方 API 使用 `DEEPSEEK_API_KEY`，DeepSeek Account 使用已登录的账号钱包）。
  - 千问/百炼的 Token Plan 额度接口需要控制台登录、百炼 CLI 或阿里云 AccessKey，**`sk-sp-` 模型 Key 本身不能查询额度**，因此当前版本不自动查询，只能手动记录；阿里云账户余额等也不在自动查询范围内。
  - fxapi 是 new-api 中转，额度用 `/api/usage/token/`（用户额度）和 `/v1/dashboard/billing/usage`（已用金额）换算成 USD；不同中转站可能改过 quota-per-unit，换算优先用该站自己的已用金额反推，拿不到时按 new-api 默认 500000 quota = $1。
  - Nexus（Fireworks）没有公开的余额接口：控制面 API 只有 `GET /v1/accounts` 与 `GET /v1/accounts/{id}/billing/summary`（近 30 天消费），账户对象里带 `suspendState`；真正的余额只有内部 gRPC `GetBalance`，未接入。
  - 千问 Token Plan 的 `sk-sp-` 模型 Key 不能查额度（本插件暂未接入）。
  - 额度查询失败不会影响渠道列表、测速或其它功能；卡片会显示失败原因（凭据无效、限流、网络、无数据等）并允许稍后刷新。
  - 自动额度展示的是接口返回的账号级用量，可能包含你在其它客户端上的调用。
- **密钥安全**：本插件不保存任何密钥到自身状态文件；密钥只存放在 DSH 凭据库。测速记录只保存渠道、模型、时延、token 数、tok/s 与思考等级，不保存模型输出预览；上游错误写入状态、日志或返回给调用方前，会把已知密钥值及 `Bearer …`、`sk-…`、`api_key=…` 等常见凭据形态替换为 `[REDACTED]`。清除密钥只删除凭据库中保存的值，同名环境变量会重新生效。

## English

Channel manager adds a **Channels** page to the sidebar. It lists every registered model route plus `llm-pi-ai` providers, shows safe credential status (never secret values), lets you add/edit/remove custom pi-ai providers, set per-channel API keys in DSH's credential store, switch the default model, and run a tiny streaming speed probe. Built-in or other-plugin routes are listed read-only. See the Chinese sections above for details.
