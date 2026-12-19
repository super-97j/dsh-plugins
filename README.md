# dsh-plugins

[super-97j](https://github.com/super-97j) 的 DeepSeek Harness（DSH）插件系列。

| 插件 | 用途 |
| --- | --- |
| [dsh-loom-quote](packages/loom-quote) | 摘句：划选对话文字，写感悟、加图片、收藏、搜索，原文划线与气泡。 |

之后会陆续加入更多插件。每个子目录都是一个独立的 DSH 组合包（bundle），可以单独安装。当前只有 `dsh-loom-quote`；在 DSH 的「插件」页安装它，或在终端运行：

```sh
dsh plugin --profile <profile> add dsh-loom-quote
```

把 `<profile>` 换成你的 profile 名（例如 `desktop`）。

## 开发

每个包都是自包含的 npm 包。进入 `packages/<name>` 后：

- `npm test` —— 跑该包的测试
- `npm pack --dry-run` —— 查看会打进 npm 包的文件
- 装进本地 profile 后刷新 DSH 页面或新开会话验证

## 许可

[MIT](LICENSE)
