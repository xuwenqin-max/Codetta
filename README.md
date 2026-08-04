# Codetta

Codetta 是面向 VS Code、Cursor 及兼容编辑器的“沉浸式代码理解层”。它保留原始代码，在值得解释的位置增加简洁的人类语言说明，帮助第一次接触陌生项目的人更快看懂控制流、数据流、框架行为、风险与工程结构。

Codetta never inserts comments into source files. The original code remains the source of truth; every explanation is a reversible editor-only visual layer.

## 主要能力

- 在代码上方显示安静、可折叠的解释，不遮挡也不改写原文。
- L1–L5 五档密度，以及“讲深一点 / 讲简单一点”的单条调节。
- 对某一类解释执行“多讲、少讲、始终讲、不再讲”，偏好会在重启后保留。
- 支持隐藏单条解释、撤销最近偏好、按范围重置，以及随时清空缓存。
- 当前行或选区即时解释；当前行快捷键为 `Ctrl+Alt+E`（macOS 为 `Cmd+Alt+E`）。
- 本地生成项目地图：项目类型、入口文件、核心流程、模块、构建/运行命令、关键参数、推荐阅读顺序、不确定项和可跳转证据。
- 默认完全本地运行；也可选择编辑器内置 AI，或配置自己的 OpenAI、DeepSeek、Qwen 与其他 OpenAI-compatible 服务。
- 解释语言支持简体中文、English、繁體中文、日本語、한국어、Español、Français、Deutsch，以及跟随编辑器。
- 深色、浅色、自动外观，以及 Rose、Lilac、Azure、Neutral 四组强调色。

## 安装

需要 VS Code 1.85 或更高版本，或兼容版本的 Cursor。

> Windows 用户不要在文件资源管理器里双击 `.vsix`。双击通常会打开 Visual Studio 的 VSIX Installer，而 Codetta 是 VS Code / Cursor 扩展。请在编辑器内安装，或使用下方命令行方法。

1. 下载 `codetta-1.0.0.vsix`。
2. 在编辑器的扩展页面打开 `…` 菜单。
3. 选择 **Install from VSIX… / 从 VSIX 安装…**。
4. 安装完成后重新加载编辑器。

也可以在 PowerShell 中运行：

```powershell
code --install-extension ".\codetta-1.0.0.vsix" --force
```

完整的安装、验证、升级、卸载和故障排查流程见 [INSTALLATION.md](INSTALLATION.md)。

首次启动会依次询问解释等级、解释语言和解释引擎。推荐第一次使用时保留默认的 **L4 + 简体中文 + 本地模式**；之后可点击状态栏中的 `Codetta · L4 · ZH` 随时更改。

## 使用方法

打开 Python、C/C++、JavaScript、TypeScript、JSX、TSX 或 Java 文件后，Codetta 会只分析当前可见区域，并在值得讲解的代码附近显示解释。

- 将鼠标停在解释附近，可查看依据、置信度和个性化动作。
- 单击解释可在简洁与更深入的表达之间切换。
- 在代码编辑区右键，也能使用讲深、讲浅、多讲这类、少讲这类等显式命令；右键不是唯一入口。
- 点击活动栏中的 Codetta 图标，可打开项目地图、阅读偏好、文件策略、AI 配置和维护操作。
- 打开一个工程文件夹后运行 **Codetta: Generate Project Overview**，即可生成本地项目地图；点击其中的文件证据会跳到对应位置。

## 解释引擎

### 本地模式（默认）

无需账号、API Key 或网络。Codetta 使用确定性的结构分析识别值得解释的代码，因此相同代码和设置会得到稳定结果。这也是隐私要求最高时的推荐模式。

### 编辑器内置 AI

当编辑器提供兼容的 Language Model API 时，Codetta 会在设置中显示此选项。模型访问由编辑器自身管理；旧版 VS Code 或不支持该 API 的编辑器会自动隐藏它，不会影响本地模式。

### 自带密钥（BYOK）

运行 **Codetta: Configure AI Provider**，选择 OpenAI、DeepSeek、Qwen 或自定义 OpenAI-compatible 服务。API Key 保存在编辑器的 Secret Storage（系统保护的秘密存储）中，不会写入项目文件或普通设置。

只有在用户明确选择外部服务后，Codetta 才可能发送当前需要解释的有限代码上下文。项目地图首次使用外部 AI 增强时还会单独请求同意；拒绝后仍会保留已经完成的本地项目地图。

## 隐私与源代码安全

- 不修改、格式化、保存或生成打开工程中的源文件。
- 默认不联网；外部 AI 是明确的可选项。
- `.env`、密钥、证书、令牌、凭据、二进制文件和常见构建产物不会发送给外部服务。
- 发送前会再次清理疑似凭据；日志不记录 API Key 或源代码正文。
- 解释缓存和个人偏好位于扩展私有存储，可分别清除或重置。
- 项目扫描有文件数、证据数和单文件大小上限，并排除 `node_modules`、构建目录、vendor 与敏感路径。

## 支持范围

Codetta 1.0 已在 VS Code 1.85.2 和 Cursor 2.0.11 的真实界面中验证。当前本地解释器重点支持 Python、C/C++、JavaScript/TypeScript/JSX/TSX 和 Java；Notebook、UTF-8、UTF-16 与 GB18030 项目文本可用于本地项目地图。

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
