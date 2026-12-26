# 模型供应商标签 · dsh-model-provider-label

在输入框右下角的**模型选择按钮**和**模型菜单的当前值**里，把供应商名称显示在模型名前面：

- **第三方供应商**（Nexus、Ollama Cloud、qwen、minimax、fxapi…）：一个柔和的中性小标签
  `Ollama Cloud`  `DeepSeek V4.1 Flash 1214 (Ollama)`
- **DeepSeek 官方路由**（deepseek-account / deepseek-official）：灰色文字 + 间隔号
  `DeepSeek Account · DeepSeek-V4.1-Flash`
- **模型菜单的选项行**：上方已有供应商分组标题，所以这里只显示模型名（和目录里的角标，若有）。

> 这是 `dsh-model-provider-info` 的自有替代实现：只做「供应商名 + 模型名」的显示，不带颜色设置页、不写 localStorage、不依赖任何第三方包。

## 实现

- 通过模型选择器的内联标签插槽 `conversation.input.model.label` 接入，宿主把 `provider`、`model`、`placement`（`trigger` / `menu` / `option`）和 `selected` 直接传进来。
- 不读取宿主 DOM，不写存储，无网络请求；卸载或禁用后回到宿主默认（只显示模型名）。
- 样式全部使用宿主主题 token（`--dsw-alias-bg-module-platform`、`--dsw-alias-border-l1`、`--dsw-alias-label-secondary`、`--dsw-alias-label-caption`、`--dsw-radius-xs`），自动跟随明暗主题；没有任何写死的颜色。
- 标签不参与布局挤压：供应商标签 `flex:none`，模型名 `min-width:0` + 省略号。窗口过窄时仍由宿主的控制行逻辑把整个模型座位收成图标。
- 目录角标（`model.badge`）保留：有角标时在模型名后面显示小标签，文字经 `ctx.locale.resolveText` 取当前语言。

## 与其它插件的关系

- 与 **dsh-model-selector-fit** 搭配：按钮宽度上限从 360px 放宽到 560px、推理等级不再收缩，所以供应商 + 长模型名 + 等级都能完整显示。
- 与 **dsh-model-effort-memory** 无关，互不影响。
- 若同时启用 `dsh-model-provider-info`，两者都占用同一个单值插槽，只有其中一个生效——请停用后者。

## 验证

- 8 个离线测试：模块 id、第三方标签（顺序/文案/无间隔号）、官方灰色文字 + 间隔号、选项行只显示模型名、缺供应商时回退、角标本地化、样式只用主题 token 且不写死颜色、注册/卸载清理。
- 安装后确认插槽条目 active（`conversation.input.model.label`）。
- 实际像素效果未做截图验证（本会话无浏览器控制权限）。

## 安装

- 需要 DSH `^0.4.0-alpha.1`。
- 插件管理器按本地目录安装 `packages/model-provider-label`（包名 `dsh-model-provider-label`）。
- 无配置项。停用或卸载后立即恢复宿主默认标签。

## 许可

MIT，见 [LICENSE](LICENSE)。
