# Changelog

## 1.2.2

- Claude / Anthropic configuration now preserves the endpoint, model and encrypted Key when a third-party relay is temporarily unavailable.
- After a failed connection test, users may explicitly switch to the saved provider and retry later without disabling TLS certificate verification or re-entering credentials.

## 1.2.1

- Added a dedicated Claude / Anthropic-compatible provider using the Anthropic Messages API instead of incorrectly routing Claude Code relay credentials through OpenAI-compatible endpoints.
- Added separate encrypted Secret Storage for Anthropic credentials, validated HTTPS endpoints, configurable Claude model IDs, connection testing and independent key deletion.
- Updated onboarding, provider selection, settings and the single bundled user manual with official-Anthropic and third-party-relay guidance.

## 1.2.0

- Automatic explanations now start independently at extension activation and every active-file change; opening the Codetta Activity Bar view is never a trigger requirement.
- Prevented CodeLens layout changes from recursively restarting in-flight AI requests.
- Added a single spinner-only loading state and atomic final-result display.
- L5 now covers every non-empty code line in the analyzed window and fills any missing AI locations with deterministic local coverage.
- Added an automatically generated Codetta project guide to VS Code's native Explorer area, with one-line file/folder roles, hover details, direct file opening and AI enhancement after consent.
- Expanded BYOK setup into a validated four-step wizard with editable provider URL/model values, Secret Storage, connection testing and optional automatic project-map consent.
- Updated the bundled user manual for installation, automatic behavior, project navigation, API setup and troubleshooting.

## 1.1.3

- Added the default-on **默认全部自动讲解** master switch.
- With the master switch on, every safely readable code-text type is explained automatically, including unknown languages, tests, generated code and vendor code; users no longer need to configure each extension first.
- With the master switch off, automatic explanations become opt-in through the existing current-file and extension rules.
- Secret files, binaries, build artifacts and ordinary plaintext remain hard safety exclusions.
- Updated the single customer user manual for the new policy hierarchy.

## 1.1.2

- Added a beginner-oriented Chinese installation and usage manual covering setup, automatic explanations, providers, personalization, privacy, upgrades, and troubleshooting.
- The single product user manual is now included in the installed VSIX; duplicate installation documentation was removed.
- Added **Codetta: Open User Guide** and dashboard/Quick Actions entries so users can reopen the bundled guide inside the editor.
- Corrected stale 1.1.0 installation examples in the README.

## 1.1.1

- Codetta now activates independently of whether its Activity Bar view has ever been opened.
- Automatic explanations are enabled by default for every supported code file and workspace.
- Added the earlier automatic-display preference plus Quick Actions and dashboard controls for users who prefer manual, on-demand explanations.
- Manual refresh and instant explanation continue to work when automatic display is disabled.

## 1.1.0 — 2026-08-04

- 将首次设置的默认推荐改为 Editor AI；编辑器未开放模型时优先引导配置 BYOK，本地结构模式保留为明确可选项和自动降级。
- 重构 AI 行内解释：模型不再只能润色本地规则候选，而是可以在真实可见代码范围内主动选择函数、代码块和关键行。
- 将解释优先级固定为“意图 → 项目/数据影响 → 原因 → 行为 → 语法”，重点生成函数职责、模块边界、业务规则、数据流和隐藏约束。
- 已生成的项目地图会作为紧凑上下文帮助后续行内解释理解当前文件在工程中的作用。
- AI 返回的解释必须锚定真实代码行并使用受控类别；不存在的行和类别会被丢弃，本地确认的正确性警告不会被 AI 覆盖。
- 将个人阅读偏好传入语义选择并加入缓存身份；“不再解释这类”仍会在本地强制执行。
- 首次引导取消或稍后设置时保持本地模式，避免未明确选择 Provider 就发送代码。
- 首次引导不再阻塞扩展激活；未完成 Provider 选择时先显示本地结果，即使编辑器开启“请勿打扰”也不会让阅读层空白。
- AI 返回空解释列表时自动保留本地结果，避免模型或权限异常造成空白编辑体验。
- Editor AI 连接成功后显示编辑器实际返回的模型供应方和模型名称，不再只显示笼统的“Editor AI”。
- 保留敏感文件阻断、发送前凭据脱敏、Secret Storage、超时取消、缓存和 AI 失败本地降级。
- 自动化测试增加到 35 项。

## 1.0.0 — 2026-08-03

- 发布可直接安装的 VS Code / Cursor 沉浸式代码理解层。
- 加入 L1–L5 解释等级、当前行与选区即时解释、单条深浅调节和解释类型偏好学习。
- 加入撤销、分范围重置、当前文件策略、私有缓存和跨重启偏好。
- 加入完全本地解释器、可选编辑器内置 AI，以及 OpenAI、DeepSeek、Qwen 和自定义 OpenAI-compatible BYOK 配置。
- 加入本地优先的项目地图、证据跳转和经用户同意的可选 AI 增强。
- 加入简体中文、英文、繁体中文、日语、韩语、西班牙语、法语和德语输出。
- 加入响应式 Codetta 控制面板、深浅色外观和四组强调色。
- 加入 Python、C/C++、JavaScript/TypeScript 和 Java 的重点语义识别，以及 Notebook、UTF-16、GB18030 项目文本读取。
- 加入敏感文件阻断、凭据清理、HTTPS 限制、Secret Storage、取消、增量刷新和 AI 失败本地降级。
- 完成 31 项自动化测试、万人造代码行性能测试、VSIX 内容审计，以及 VS Code 1.85.2 / Cursor 2.0.11 实机验证。
