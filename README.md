# dsh-plugins

[super-97j](https://github.com/super-97j) 的 DeepSeek Harness（DSH）插件系列。

| 插件 | 用途 |
| --- | --- |
| [dsh-loom-quote](packages/loom-quote) | 摘句：划选对话文字，写感悟、加图片、收藏、搜索，原文划线与气泡。 |
| [dsh-turn-headings](packages/turn-headings) | 本轮目录：把当前这一轮回复的 Markdown 标题做成浮动目录，点击跳转，滚动高亮。 |
| [dsh-channel-manager](packages/channel-manager) | 渠道管家：左侧渠道列表 + 右侧全部渠道卡片，查看余额 / 额度与今日用量，测速、设默认模型、增删改渠道，支持自定义排序。 |

之后会陆续加入更多插件。每个子目录都是一个独立的 DSH 组合包（bundle），可以单独安装。在 DSH 的「插件」页安装对应包名，或在终端运行：

```sh
dsh plugin --profile <profile> add dsh-loom-quote
dsh plugin --profile <profile> add dsh-turn-headings
dsh plugin --profile <profile> add dsh-channel-manager
```

把 `<profile>` 换成你的 profile 名（例如 `desktop`）。

## 开发

每个包都是自包含的 npm 包。进入 `packages/<name>` 后：

- `npm test` —— 跑该包的测试
- `npm pack --dry-run` —— 查看会打进 npm 包的文件
- 装进本地 profile 后刷新 DSH 页面或新开会话验证

## 许可

[MIT](LICENSE)
