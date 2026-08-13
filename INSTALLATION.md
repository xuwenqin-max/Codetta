# Codetta 安装与部署指南

本文适用于 Codetta 1.1.2，以及 VS Code 1.85 或更高版本和兼容版本的 Cursor。第一次安装插件的用户，建议优先阅读 [Codetta 中文安装与使用手册](USER_GUIDE.zh-CN.md)。

## 1. 安装前准备

准备以下两项：

- 已安装的 VS Code 或 Cursor。
- 从可信来源取得的 `codetta-1.1.2.vsix`。

Windows PowerShell 可用以下命令核对文件是否完整：

```powershell
Get-FileHash -Algorithm SHA256 ".\codetta-1.1.1.vsix"
```

将命令输出与购买页面或 GitHub Release 对应版本公布的 SHA-256 比较；完全一致才表示安装包未损坏、未被替换。由于本指南也包含在安装包内，包内文档不写自身固定哈希值，应始终以包外发布页面的值为准。

## 2. 不要双击 VSIX

不要在 Windows 文件资源管理器里直接双击 `.vsix`。Windows 往往会把它交给 Visual Studio 2022 的 VSIX Installer；该安装器只负责 Visual Studio 扩展，无法安装 VS Code 扩展，因而会显示 `NoApplicableSKUsException` 或“扩展适用于 Visual Studio Code”。这不代表 Codetta 安装包损坏。

请选择下面任意一种正确方法。

## 3. 方法一：在编辑器中安装（推荐）

1. 打开 VS Code。
2. 按 `Ctrl+Shift+X` 打开“扩展”。
3. 点击扩展面板右上角的 `…`。
4. 选择 **Install from VSIX… / 从 VSIX 安装…**。
5. 选择 `codetta-1.1.2.vsix`。
6. 等待安装完成，然后点击“重新加载”，或关闭并重新打开 VS Code。

Cursor 的操作相同：必须从 Cursor 自己的扩展页面选择 **Install from VSIX…**。

## 4. 方法二：使用命令行安装

在 VSIX 所在目录打开 PowerShell，然后运行：

```powershell
code --install-extension ".\codetta-1.1.2.vsix" --force
```

安装 Cursor 时改用：

```powershell
cursor --install-extension ".\codetta-1.1.2.vsix" --force
```

`--force` 表示已安装同版本时也重新覆盖安装，适合部署和修复。如果系统提示无法识别 `code` 或 `cursor` 命令，请改用方法一；也可以重新运行编辑器安装程序，并启用“添加到 PATH”选项，然后重新打开 PowerShell。

## 5. 验证安装

VS Code 用户运行：

```powershell
code --list-extensions --show-versions
```

列表中应出现：

```text
xuwenqin-max.codetta@1.1.2
```

还要进行一次界面验证：

1. 打开任意 Python、C/C++、JavaScript、TypeScript、JSX、TSX 或 Java 文件。
2. 确认左侧活动栏出现 Codetta 图标。
3. 确认底部状态栏出现类似 `Codetta · L4 · 中文` 的状态。
4. 确认值得解释的代码上方出现中文讲解。

## 6. 首次使用

推荐首次使用保留以下配置：

- 解释等级：`L4 · 详细`
- 解释语言：简体中文
- 解释引擎：优先选择“使用编辑器已有 AI”；编辑器不支持时配置自己的 AI（BYOK）

Editor AI 使用编辑器账户已有的模型能力和配额，不需要在 Codetta 中粘贴 Key。BYOK 支持 OpenAI、DeepSeek、Qwen 和其他 OpenAI-compatible 服务；API Key 只保存到 VS Code Secret Storage，不会进入项目文件、普通设置或 Git。选择 AI 后，当前需要理解的有限代码上下文会经过敏感文件阻断和凭据脱敏，再交给所选 Provider，调用可能产生服务商费用。

本地结构模式仍可随时选择。它无需账号、网络或 API Key，适合离线、敏感源码和 AI 故障时使用，但对项目业务意图的理解有限。点击左侧 Codetta 图标可以调整解释程度、语言、当前文件规则和阅读偏好。右键代码或解释可使用“讲深一点”“讲简单一点”“多讲这类”“少讲这类”等功能。偏好支持撤销和按范围重置。

## 7. 没有出现解释时

按顺序检查：

1. 执行命令面板中的 **Developer: Reload Window**。
2. 确认打开的是上述支持的源代码文件，而不是纯文本或二进制文件。
3. 点击底部 Codetta 状态项，确认阅读层已经开启。
4. 在命令面板运行 **Codetta: Refresh Explanations**。
5. 在扩展页面搜索 Codetta，确认它没有被禁用。

如果双击 VSIX 后只看到 Visual Studio 安装失败窗口，请关闭该窗口并重新执行第 3 节或第 4 节；不需要重新下载安装包。

## 8. 升级、修复与卸载

升级或修复时，用新 VSIX 重复安装命令：

```powershell
code --install-extension ".\codetta-新版本.vsix" --force
```

卸载 VS Code 版本：

```powershell
code --uninstall-extension xuwenqin-max.codetta
```

卸载 Cursor 版本：

```powershell
cursor --uninstall-extension xuwenqin-max.codetta
```

卸载后重新加载编辑器即可。通过可信来源发布的本地 VSIX 可能显示“未签名”；它不影响本地安装，但不要安装来源不明的未签名文件。
