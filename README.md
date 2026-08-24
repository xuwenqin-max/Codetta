# Codetta

> Codetta 1.2.1 automatically explains every safely readable code file and builds a project guide in the native Explorer area. Opening the Codetta Activity Bar view is only needed for advanced settings. Disable the corresponding automatic options if you prefer on-demand use.

Codetta 是面向 VS Code、Cursor 及兼容编辑器的“沉浸式代码理解层”。它保留原始代码，在值得解释的位置增加简洁的人类语言说明，帮助第一次接触陌生项目的人更快看懂控制流、数据流、框架行为、风险与工程结构。

Codetta never inserts comments into source files. The original code remains the source of truth; every explanation is a reversible editor-only visual layer.

## 主要能力

- 在代码上方显示安静、可折叠的解释，不遮挡也不改写原文。
- 生成期间只显示旋转的 Loading 提示；最终讲解完成后一次性稳定显示。
- L5 对当前分析窗口中的每一行非空代码生成独立讲解。
- L1–L5 五档密度，以及“讲深一点 / 讲简单一点”的单条调节。
- 对某一类解释执行“多讲、少讲、始终讲、不再讲”，偏好会在重启后保留。
- 支持隐藏单条解释、撤销最近偏好、按范围重置，以及随时清空缓存。
- 当前行或选区即时解释；当前行快捷键为 `Ctrl+Alt+E`（macOS 为 `Cmd+Alt+E`）。
- 本地生成项目地图：项目类型、入口文件、核心流程、模块、构建/运行命令、关键参数、推荐阅读顺序、不确定项和可跳转证据。
- 打开工程后，在 VS Code 原生资源管理器区域自动显示文件/文件夹的一行职责与悬停详情。
- 默认优先使用编辑器已有 AI 生成项目意图、函数职责和数据流解释；也可配置自己的 OpenAI、DeepSeek、Qwen、Claude / Anthropic-compatible 服务，或切回完全离线的本地结构模式。
- 解释语言支持简体中文、English、繁體中文、日本語、한국어、Español、Français、Deutsch，以及跟随编辑器。
- 深色、浅色、自动外观，以及 Rose、Lilac、Azure、Neutral 四组强调色。

## 安装

需要 VS Code 1.85 或更高版本，或兼容版本的 Cursor。

> Windows 用户不要在文件资源管理器里双击 `.vsix`。双击通常会打开 Visual Studio 的 VSIX Installer，而 Codetta 是 VS Code / Cursor 扩展。请在编辑器内安装，或使用下方命令行方法。

1. 下载 `codetta-1.2.1.vsix`。
2. 在编辑器的扩展页面打开 `…` 菜单。
3. 选择 **Install from VSIX… / 从 VSIX 安装…**。
4. 安装完成后重新加载编辑器。

也可以在 PowerShell 中运行：

```powershell
code --install-extension ".\codetta-1.2.1.vsix" --force
```

完整的安装部署、首次配置、功能使用、升级卸载和故障排查统一见 [用户使用手册](用户使用手册.md)。安装后也可以在命令面板运行 **Codetta: Open User Guide**。

首次启动会依次询问解释等级、解释语言和解释引擎。推荐使用 **L4 + 简体中文 + 编辑器已有 AI**；如果编辑器没有开放模型能力，则配置自己的 AI（BYOK）。本地结构模式作为离线、敏感文件和 AI 故障时的安全兜底。之后可点击状态栏中的 `Codetta · L4 · 中文` 随时更改。

## 使用方法

打开 Python、C/C++、JavaScript、TypeScript、JSX、TSX 或 Java 文件后，Codetta 会只分析当前可见区域，并在值得讲解的代码附近显示解释。

- 将鼠标停在解释附近，可查看依据、置信度和个性化动作。
- 单击解释可在简洁与更深入的表达之间切换。
- 在代码编辑区右键，也能使用讲深、讲浅、多讲这类、少讲这类等显式命令；右键不是唯一入口。
- 在资源管理器中展开 **Codetta 项目导览**，可直接阅读文件职责、悬停详情并点击打开文件。
- 点击活动栏中的 Codetta 图标，可打开阅读偏好、文件策略、AI 配置和维护操作。

## 解释引擎

### 编辑器内置 AI（默认优先）

当编辑器提供兼容的 Language Model API 时，Codetta 默认推荐使用它。模型负责主动挑选能建立项目心智模型的位置，优先解释函数真正完成什么、数据如何流动、后续依赖什么以及为什么这样设计，而不是机械翻译语法。模型访问、授权和配额由编辑器自身管理。

### 自带密钥（BYOK）

运行 **Codetta: Configure AI Provider**，选择 OpenAI、DeepSeek、Qwen 或自定义 OpenAI-compatible 服务。API Key 保存在编辑器的 Secret Storage（系统保护的秘密存储）中，不会写入项目文件或普通设置。

Claude 官方 API 或 Claude Code 中转应选择独立的 **Claude / Anthropic API** 入口；它使用 Anthropic Messages API，并与 OpenAI-compatible Key 分开保存。第三方中转能够接触发送给它的请求内容，请只使用你信任的服务。

只有在用户明确选择外部服务后，Codetta 才可能发送当前需要解释的有限代码上下文。项目地图首次使用外部 AI 增强时还会单独请求同意；拒绝后仍会保留已经完成的本地项目地图。

### 本地结构模式（可选与自动降级）

无需账号、API Key 或网络。它负责识别文件、函数、类、调用关系、并发、资源生命周期和代码变化范围，并提供确定性的基础解释。它不会真正理解完整业务意图，因此主要用于离线阅读、敏感文件，以及 AI 未配置、超时或不可用时的稳定降级。

## 隐私与源代码安全

- 不修改、格式化、保存或生成打开工程中的源文件。
- 完成首次设置前不会发送代码；选择 Editor AI 或 BYOK 后，只发送当前需要理解的有限、已脱敏上下文。
- `.env`、密钥、证书、令牌、凭据、二进制文件和常见构建产物不会发送给外部服务。
- 发送前会再次清理疑似凭据；日志不记录 API Key 或源代码正文。
- 解释缓存和个人偏好位于扩展私有存储，可分别清除或重置。
- 项目扫描有文件数、证据数和单文件大小上限，并排除 `node_modules`、构建目录、vendor 与敏感路径。

## 支持范围

Codetta 1.2 的本地结构层重点支持 Python、C/C++、JavaScript/TypeScript/JSX/TSX 和 Java；默认自动模式也会尝试所有可安全读取的代码文本类型。Notebook、UTF-8、UTF-16 与 GB18030 项目文本可用于本地项目地图。AI 语义层仍会把输出严格锚定在真实代码行，并拒绝不存在的行、类别、文件或无证据命令。

AI 生成内容仍可能不完整或出错。Codetta 会保留证据、不把推断冒充事实，并拒绝 AI 返回的不存在文件或无证据命令，但重要工程决策仍应回到代码、测试和官方文档确认。

## 从源码构建

需要 Node.js 18 或更高版本。

```powershell
npm install
npm run check
npm run package
```

`npm run check` 会完成 TypeScript 编译和全部自动化测试；`npm run package` 会在仓库根目录生成可安装的 VSIX。

产品要求见 [Codetta_Final_Product_Spec_v1.0.md](Codetta_Final_Product_Spec_v1.0.md)，版本记录见 [CHANGELOG.md](CHANGELOG.md)。

## License

Copyright (c) 2026 xuwenqin-max. All rights reserved. See [LICENSE](LICENSE).
