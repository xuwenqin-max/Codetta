# Codetta 中文安装与使用手册

> 适用版本：Codetta 1.1.2｜适用软件：VS Code 1.85+、兼容版本的 Cursor

这份手册写给第一次安装编辑器插件的用户。按顺序操作即可，不需要会写代码，也不需要使用命令行。

## 一、你需要准备什么

1. 一台已经安装 VS Code 或 Cursor 的电脑。
2. 从官方或卖家提供的可信渠道取得 `codetta-1.1.2.vsix`。
3. 如果准备使用默认的 Editor AI，需要编辑器中已有可供扩展调用的 AI 服务和额度，例如 GitHub Copilot。具体模型由编辑器提供，可能随编辑器账户和服务配置变化。

`.vsix` 是 VS Code / Cursor 插件安装包。请不要直接双击它；Windows 可能错误地用 Visual Studio Installer 打开，然后提示安装失败。这不表示文件损坏。

## 二、安装 Codetta（推荐方法）

1. 打开 VS Code 或 Cursor。
2. 按键盘上的 `Ctrl+Shift+X`，打开“扩展”页面。
3. 点击扩展页面右上角的 `…`。
4. 点击 **Install from VSIX… / 从 VSIX 安装…**。
5. 找到并选择 `codetta-1.1.2.vsix`。
6. 等待右下角出现安装成功提示。
7. 点击“重新加载”，或者完全关闭编辑器后重新打开。

安装成功后，编辑器左侧会出现 Codetta 图标，底部状态栏会出现类似 `Codetta · L4 · 中文` 的文字。

## 三、第一次配置

首次设置建议选择：

- 解释程度：`L4`；如果完全不懂代码，可以选择 `L5`。
- 解释语言：简体中文。
- AI：Editor AI（推荐）。
- 自动显示讲解：开启（默认）。

三种解释引擎的区别：

| 选项 | 是否需要自己填写 Key | 适合谁 |
| --- | --- | --- |
| Editor AI | 通常不需要 | 编辑器已经提供 AI 的用户；默认推荐 |
| 自己的 AI（BYOK） | 需要 | 已有 OpenAI、DeepSeek、Qwen 或兼容服务 API Key 的用户 |
| 本地结构模式 | 不需要 | 离线、敏感代码或 AI 暂时不可用的情况；解释能力较基础 |

“API Key”可以理解为 AI 服务的密码。不要把它发送给别人，也不要写进项目文件。Codetta 只会把 BYOK Key 保存到编辑器的 Secret Storage（系统保护的秘密存储）中。

## 四、最常用的使用方法

1. 用 VS Code / Cursor 打开一个项目文件夹。
2. 在左侧文件目录中打开代码文件。
3. 等待片刻，Codetta 会自动在值得讲解的代码上方显示中文解释。

不需要点击左侧 Codetta 图标才能启动讲解。左侧图标主要用于复杂设置、项目速览和管理个人偏好。

Codetta 的解释只是一层编辑器画面，不会把文字写入源代码，也不会改变 Git 项目。

默认自动讲解支持 Python、C、C++、JavaScript、TypeScript、JSX、TSX、Java，以及部分 SQL、JSON、YAML、TOML、Shell、Makefile、CMake 和 Dockerfile 文件。文档、依赖目录、构建产物和敏感文件默认不会自动发送给外部 AI。

## 五、打开或关闭自动讲解

最简单的方法：

1. 点击编辑器底部的 `Codetta · L… · 中文`。
2. 点击“自动显示讲解 · 已开启”或“自动显示讲解 · 已关闭”。

也可以打开设置，搜索 `Codetta Auto Show`。

- 自动显示讲解开启：每次打开受支持的代码文件都会自动分析。
- 自动显示讲解关闭：不再自动调用 AI；需要时运行 **Codetta: Refresh Explanations**，或者在当前行按 `Ctrl+Alt+E`。
- 关闭 Codetta：整个讲解层停止工作。

这个开关是全局设置，也就是以后打开其他项目仍然沿用。每个项目和每类文件还可以在 Codetta 面板里设置更细的规则。

## 六、让解释越来越适合你

把鼠标移动到某条解释附近，或者在代码编辑区右键，可以使用：

- 讲深一点：补充影响、原因和注意事项。
- 讲简单一点：改成更容易理解的表达。
- 多讲这类：以后提高同类知识的出现频率。
- 少讲这类：以后降低同类知识的出现频率。
- 始终解释这类：固定显示该类别。
- 不再解释这类：隐藏该类别。
- 撤销偏好：撤销最近一次学习设置。
- 重置阅读偏好：按当前文件、当前项目、语言或全部范围恢复默认值。

## 七、查看整个项目在做什么

点击左侧 Codetta 图标，然后选择“生成项目速览”，或按 `Ctrl+Shift+P` 后运行 **Codetta: Generate Project Overview**。

项目速览会帮助你寻找：

- 项目解决的问题和程序入口；
- 核心模块及其职责；
- 数据和控制流程；
- 运行、构建或测试命令；
- 推荐阅读顺序；
- 仍不能确定的结论。

基础目录扫描在本地进行。首次使用外部 AI 增强项目级内容前，Codetta 会说明当前 Provider，并再次询问是否继续。

## 八、切换 AI 或填写自己的 API Key

1. 点击底部 Codetta 状态项，选择 AI；或者按 `Ctrl+Shift+P`。
2. 运行 **Codetta: Configure AI Provider**。
3. 选择 Editor AI、自己的 AI（BYOK）或本地结构模式。

选择 BYOK 后，按提示选择服务商、模型并粘贴 Key。可以运行 **Codetta: Test AI Connection** 检查连接。不要把 Key 写进 `settings.json`、README、代码、聊天截图或 GitHub。

## 九、没有出现解释怎么办

按顺序检查，一般不需要重装：

1. 确认打开的是代码文件，而不是欢迎页、图片、压缩包或普通文档。
2. 看底部是否显示 `Codetta · Off`；如果是，点击它并开启 Codetta。
3. 点击底部 Codetta 状态项，确认“自动显示讲解”已开启。
4. 按 `Ctrl+Shift+P`，运行 **Codetta: Refresh Explanations**。
5. 再运行 **Codetta: Test AI Connection**。
6. 运行 **Developer: Reload Window** 重新加载编辑器窗口。
7. 按 `Ctrl+Shift+X`，确认 Codetta 没有被禁用。

如果 Editor AI 不可用，Codetta 会尽可能退回本地结构模式。若解释仍然偏基础，请恢复 Editor AI 或配置 BYOK。

## 十、隐私和费用

- Codetta 不会把解释写入源代码。
- `.env`、密钥、证书、二进制文件、依赖和常见构建产物默认不会发送给外部 AI。
- AI 模式只发送当前需要理解的有限代码上下文，并在发送前清理疑似凭据。
- Editor AI 使用编辑器账户提供的模型和额度；BYOK 费用由对应 AI 服务商账户承担。
- AI 解释可能不完整或出错，修改重要程序前应回到代码、测试和官方文档确认。

## 十一、升级、修复和卸载

升级时，下载新版本 VSIX，然后重复第二节的“从 VSIX 安装”。同名扩展会被升级；完成后重新加载编辑器。

卸载：按 `Ctrl+Shift+X`，搜索 Codetta，点击齿轮，再点击“卸载”。卸载后重新加载编辑器。

如果双击 VSIX 出现 Visual Studio 安装失败窗口，直接关闭它，回到第二节从 VS Code / Cursor 内部安装即可。

## 十二、从编辑器内重新打开本手册

按 `Ctrl+Shift+P`，输入并运行：

```text
Codetta: Open User Guide
```

也可以在 Codetta 左侧面板或项目仓库中打开 `USER_GUIDE.zh-CN.md`。
