# dsh-turn-headings

在 DSH 的对话右侧显示**当前这一轮**的目录：把这一轮回复里的 Markdown 标题（h1–h6）做成可点击的大纲，滚动时高亮当前所在的标题。

- 目录跟随当前正在阅读的那一轮，切到别的轮次会自动换成那一轮的标题；
- 点击某个标题就滚到对应位置；
- 窄窗口下先收起成一个按钮，点开才显示标题列表；
- 只读 DOM，不改对话内容，不发送任何数据。

## 安装

在 DSH 的「插件」页安装 `dsh-turn-headings`，或在终端：

```sh
dsh plugin --profile <profile> add dsh-turn-headings
```

安装后刷新页面。需要 DSH `^0.4.0-alpha.1`。

## 说明

这个插件是从 loom-next-2 的客户端里 `loom-next-2-outline.tsx` 的「本轮目录」拆出来的独立版本：
只保留当前轮的 Markdown 标题大纲，不包含 loom-next-2 workbench 的其他功能，也没有「你问的是」置顶条。
它通过对话 DOM 上的 `data-conversation-session` / `data-chat-turn` / `data-chat-node-key` 等属性读取已渲染的标题，
所以标题必须已经出现在 DOM 里；更早、还没加载的轮次不在目录范围内。

## 构建

`client.js` 由 `src/client` 构建（esbuild，React 从 DSH 的模块表取得）：

```sh
npm install
npm run build
```

## 许可

MIT
