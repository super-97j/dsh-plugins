# dsh-plugins

[super-97j](https://github.com/super-97j) 的 DeepSeek Harness（DSH）插件系列。

| 插件 | 用途 |
| --- | --- |
| [dsh-loom-quote](packages/loom-quote) | 摘句：划选对话文字，写感悟、加图片、收藏、搜索，原文划线与气泡；摘句与感悟可按工作区隔离（本工作区 / 全局）。 |
| [dsh-glossary](packages/glossary) | 词典：记录行业术语和名称，每条带说明、别名与补充，按分类整理在悬浮词典窗里；在对话里圈选文字后，助手自动挑出候选术语，你改好、勾选并确认后才入库。 |
| [dsh-turn-headings](packages/turn-headings) | 本轮目录：把当前这一轮回复的 Markdown 标题做成浮动目录，点击跳转，滚动高亮。 |
| [dsh-channel-manager](packages/channel-manager) | 渠道管家：左侧渠道列表 + 右侧全部渠道卡片，查看余额 / 额度与今日用量，测速、设默认模型、增删改渠道，支持自定义排序。 |
| [dsh-turn-speed](packages/turn-speed) | 每轮输出速度：生成中在「深度求索中，用时 …」右侧实时显示本轮整轮模型速度（tok/s），回复完成后在下方显示「本轮均速」并可展开明细；只算模型解码时间，不含工具调用与首字等待。 |
| [dsh-model-selector-fit](packages/model-selector-fit) | 模型名与等级完整显示：让输入框的模型选择按钮按内容变宽，完整显示供应商标签、模型名和当前推理等级，不再被省略号截断。 |
| [dsh-model-effort-memory](packages/model-effort-memory) | 模型推理等级记忆：记住每个模型上次手动选的推理等级，下次切回这个模型自动选回它；没选过的模型沿用默认等级。 |
| [dsh-model-provider-label](packages/model-provider-label) | 模型供应商标签：在模型选择按钮和菜单里把供应商名显示在模型名前，第三方供应商用柔和的小标签，DeepSeek 官方路由用灰色文字（替代 dsh-model-provider-info 的自有实现）。 |
| [dsh-proterm](packages/proterm) | 行话：把含糊的大白话翻成当前场景里准确、可执行、可验收的专业表达，给出术语解释、验收指标和换对象说的版本；可结合当前对话，也能参考并收进你的「词典」。 |
| [dsh-rewind-plugin](packages/rewind) | 就地回退：把当前对话回退到更早的用户消息，可一并还原工作区文件。基于 SiriLee/dsh-rewind v0.29.0 的本地兼容分支。 |
| [dsh-session-list-guard](packages/session-list-guard) | 会话列表自愈：DSH 启动或回到窗口时，如果工作区成员里有会话没出现在界面列表，自动重新拉取会话列表；当前会话缺少权限投影时补拉，恢复「访问模式 / 自动审查」入口。只调用公开刷新接口，不改会话数据或权限设置。 |
| [dsh-workspace-mcp](packages/workspace-mcp) | 工作区 MCP：按工作区选择启用哪些 MCP 服务器，未启用服务器的工具、资源入口和指令会在该工作区的会话中隐藏；未配置的工作区沿用全部 MCP，不卸载全局连接。 |

之后会陆续加入更多插件。每个子目录都是一个独立的 DSH 组合包（bundle），可以单独安装。在 DSH 的「插件」页安装对应包名，或在终端运行：

```sh
dsh plugin --profile <profile> add dsh-loom-quote
dsh plugin --profile <profile> add dsh-glossary
dsh plugin --profile <profile> add dsh-turn-headings
dsh plugin --profile <profile> add dsh-channel-manager
dsh plugin --profile <profile> add dsh-turn-speed
dsh plugin --profile <profile> add dsh-model-selector-fit
dsh plugin --profile <profile> add dsh-model-effort-memory
dsh plugin --profile <profile> add dsh-model-provider-label
dsh plugin --profile <profile> add dsh-proterm
dsh plugin --profile <profile> add link:<仓库绝对路径>/packages/rewind
dsh plugin --profile <profile> add github:super-97j/dsh-plugins#path:/packages/session-list-guard
dsh plugin --profile <profile> add link:<仓库绝对路径>/packages/workspace-mcp
```

把 `<profile>` 换成你的 profile 名（例如 `desktop`）。
`dsh-rewind-plugin` 是本地兼容分支，请用 `link:` 指向本仓库的 `packages/rewind`，不要安装 npm 上的同名上游版本。

## 开发

每个包都是自包含的 npm 包。进入 `packages/<name>` 后：

- `npm test` —— 跑该包的测试
- `npm pack --dry-run` —— 查看会打进 npm 包的文件
- 装进本地 profile 后刷新 DSH 页面或新开会话验证

## 许可

[MIT](LICENSE)
