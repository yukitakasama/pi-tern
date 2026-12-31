# pi-tern

> pi 在 Tern 里的原生前端 · [MIT License](./LICENSE)

pi 在 Tern 里的原生前端。它是一个小小的包装器：把 `pi --mode rpc` 的 JSONL 事件流，翻译成 Tern Surface Protocol（TSP）的节点树，直接交给 Tern 原生渲染。

因为节点使用和 omp 相同的语义词汇（`chat: true`、`role: "omp.session"`、`chatPart: prompt/reply/thought/working`、`composerPart: composer/model/effort/usage`、`tool` / `code` / `diff` / `md` 节点），Tern 内置的 `omp-*.css` 样式表、用户选的聊天风格（Reader / Spine / Console）和 omp 主题会直接套上来，**不需要自己写 CSS，也不需要改 pi**。

## 安装

前置：**Tern**、**pi**（`@earendil-works/pi-coding-agent`，`pi` 在 PATH 上）、**Bun ≥ 1.4**（`bun --version`）。

全局安装（推荐，一条命令，依赖 `@stencil-hq/tern` 会自动装好）：

```sh
npm install -g github:yukitakasama/pi-tern
# 或者
bun add -g github:yukitakasama/pi-tern
```

> Windows 上 `bun add -g` 的 shim 放在 `%USERPROFILE%\.bun\bin`，需要把这个目录加进 PATH；`npm install -g` 直接落在现有的 npm 全局目录里，无需再改 PATH。
>
> 安装完成后运行 `pi-tern --help`，能看到用法说明就成功了。

从源码（改代码时用）：

```sh
git clone https://github.com/yukitakasama/pi-tern
cd pi-tern
bun install
bun run src/main.tsx --help     # 或 npm link / bun link 挂到全局
```

## 运行

`pi-tern` 必须在 **Tern 的窗格**里运行（它要连 Tern 的 TSP 连接来画界面，工作目录就是你给 pi 的项目目录）。所有参数原样透传给 pi：

```sh
# 在 Tern 的标签页里直接运行
pi-tern
pi-tern --continue                          # 恢复本目录上一个会话
pi-tern --model ginka/deepseek-v4.1-flash -e ./my-extension.ts

# 或者从终端里开一个 Tern 标签页
tern new tab --no-agent --cwd D:/path/to/project -- pi-tern --continue
```

不在 Tern 里（或设置 `TERN_TSP=0`）时，它会回退成直接执行 `pi` 本身（继承 pi 原来的 ANSI TUI），所以把 `pi` 命令别名到 `pi-tern` 也不会出错：

```sh
alias pi=pi-tern            # 只有 Tern 里是漂亮界面，其它终端还是 pi
```

调试日志：设置环境变量 `PI_TERN_DEBUG=1`（写到 `cwd/pi-tern.log`），或在工作目录放一个 `.debug` 文件。

## 更新记录

见 [CHANGELOG.md](./CHANGELOG.md)。

## 功能

- 对话流：用户气泡（`card role=omp.user chatPart=prompt`）、助手回复（`col role=omp.assistant chatPart=reply`）、思考（`section chatPart=thought`，流式时是 `omp.thinking.live`，带 spinner、实时秒表和 `tok/s`）、流式 Markdown（`md stream`，由 Tern 的 `pace` 能力逐字打出）
- 布局动效：对话与输入区各是一个 `transition="layout"` 容器，节点带 `motionKey`；新消息淡入、折叠/展开与流式增长推动下方内容时平滑滑移（200ms，跟随系统的“减少动态效果”设置）
- 斜杠命令弹窗：在输入框里以 `/` 开头即弹出 Tern 原生 `overlay role=omp.autocomplete`，锚定在光标处（与 omp 同一个组件）；列出内置命令 + pi 的扩展命令/提示模板/skills，支持模糊匹配、高亮、↑↓ 选择，Tab 或 Enter 补全，Esc 关闭
- 工具卡片：`tool` 节点，内置 presenter 覆盖 `bash / read / edit / write / grep / glob / find / ls` 及通用兜底（`code` / `diff` / `ansi` 正文）；diff 自动统计 `+N −N`，折叠与展开、悬停复制由 Tern 负责
- 工作折叠：连续的工具调用会被 Tern 的 *Fold work* 自动归到「Worked for …」下面
- 输入框：`composerPart=composer` 的 dock 编辑器，原生选区/剪贴板/IME（`edit`/`undo`/`send` 能力），Shift+Enter 换行
- 输入框底栏：上下文用量条（`meter`）、模型 chip（点击或 `/model` 打开 Tern 原生 `picker`）、思考强度 chip（点击或循环切换 `cycle_thinking_level`）、会话花费、扩展 `setStatus` 片段
- 扩展 UI：`ctx.ui.select / confirm / input / editor / notify / setStatus / setWidget / set_editor_text` 都映射成 Tern 的 `picker` / `overlay` / `toast` / `status` / `text`
- 会话：`--continue` / `--resume` 恢复历史（`get_messages` 重建整棵树）；`/new` 开新会话；`/compact`、`/quit`
- 状态上报：通过 OSC 7501 向 Tern 报告 `working / done / idle`（标签页、Agents 面板、通知可用）

## 键位

| 键 | 行为 |
| --- | --- |
| Enter | 发送（运行中则作为 steer 消息排队） |
| Shift+Enter | 换行 |
| Esc | 运行中：中止；有草稿：清空；空草稿：退出 |
| ↑ / ↓ | 输入框首/末行时翻历史，否则按行移动光标 |
| Ctrl+C | 运行中：中止；否则退出 |
| Ctrl+D | 空草稿且空闲时退出 |
| Ctrl+A / Ctrl+E | 行首 / 行尾 |
| Ctrl+U / Ctrl+K / Ctrl+W | 删到行首 / 删到行尾 / 删前一个词 |
| Ctrl+P / Ctrl+N | 上一条 / 下一条历史 |
| ⌘Z / Ctrl+Z | 撤销输入（Tern 的 `undo` 事件） |
| Ctrl+O | 展开/折叠（使用 Tern 原生交互） |
| 点击工具头 / 卡片 | 展开折叠（Tern 原生） |
| `/` | 输入 `/` 在光标上方弹出命令面板 |
| Tab | 命令面板打开时补全选中的命令（不发送） |

斜杠命令（发往 pi 之前由 pi-tern 拦截）：

| 命令 | 行为 |
| --- | --- |
| `/model` | 打开模型 picker（分组、搜索、上下文列，⌘风格） |
| `/new` | 新会话 |
| `/compact` | 压缩上下文 |
| `/abort` | 中止当前运行 |
| `/quit`、`/exit` | 退出 |

其它 `/xxx` 原样发给 pi（由 pi 的扩展命令、prompt 模板、skill 处理），都可以在 `/` 弹窗里搜到。

扩展的 `ctx.ui.select` / `confirm` / `input` / `editor` 弹窗现在按 omp 的样子画在 dock 里、盖在收起的输入框上方（`omp.dock.dialog`，`transition="layout"` 滑入滑出），字段仍是 Tern 原生 `input`/`editor`；`select` 用可点可键选的原生 `list`。

## 结构

```
src/
  main.tsx     入口：连接 Tern、启动 pi RPC、键/事件分发、overlay 状态机
  rpc.ts       pi --mode rpc 的 JSONL 客户端（请求/响应配对、事件流）
  state.ts     对话模型：turn / reply / block / tool，事件归并，历史重建
  field.ts     文本字段模型（UTF-16 光标、编辑、撤销），供输入框与对话框共用
  view.tsx     Tern 节点树：main（对话流）/ dock（输入框与底栏）/ layer（overlay）
  tools.tsx    工具 presenter：pi 工具调用 → tool 节点语义（head 事实 + body 节点）
  ../test/     手动测试用的 pi 扩展（/test-select、/test-confirm、/test-input、/test-editor）
```

## 与 omp 的对应关系

| omp 在 Tern 里发的 | pi-tern 发的 |
| --- | --- |
| `o { role: "omp.session", chat: true, font: "sans", mode: "inline" }` | 相同 |
| 用户消息：`card role=omp.user tone=user chatPart=prompt` + `md` | 相同 |
| 助手回复：`col role=omp.assistant chatPart=reply` + `md stream` | 相同 |
| 思考：`section chatPart=thought live took role=omp.thinking[.live]` | 相同 |
| 工具：`tool role=omp.tool.<name>` + `code` / `diff` / `ansi` | 相同 |
| 输入框：`col role=omp.editor composerPart=composer` > `row composerPart=composer` 内 `editor` + `row composerPart=bar` | 相同（bar 内 `model` / `effort` / `usage` 子部件） |
| 工作行：`row role=omp.working chatPart=working` + starburst spinner + elapsed + shimmer + stop | 相同 |
| picker：`picker size=md title="Model"` + `actions [Cancel, Use]` | 相同 |

区别只在 presenter 的丰富程度：omp 有 50 个工具的专属 presenter（bash 命令高亮、read 图片画廊、edit LSP 诊断等），pi-tern 目前是一个通用 presenter + 8 个常见工具的特化，后续可以逐个补。

## 致谢

- [oh-my-pi](https://github.com/can1357/oh-my-pi)（MIT）——Tern 中 omp 的界面语义、节点词汇和样式约定源于其 `@oh-my-pi/pi-tui` native 层与工具 presenter，本项目的节点映射参考了它。
- [@stencil-hq/tern](https://www.npmjs.com/package/@stencil-hq/tern)——Tern Surface Protocol 的 TypeScript SDK。
- [pi](https://github.com/badlogic/pi-mono)（`@earendil-works/pi-coding-agent`）——本项目的 agent 后端，通过官方 RPC 模式驱动，未修改其代码。

## 许可证

[MIT](./LICENSE) © 2026 yuki
