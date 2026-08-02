# Codetta

Codetta is an adaptive code-understanding layer for VS Code and compatible editors such as Cursor. It leaves source files untouched and adds short, contextual explanations beside the code that is worth explaining.

The current version is an early development preview focused on a complete Reader Mode loop:

- quiet, non-invasive explanations shown on their own rows above the original code, with an optional inline layout;
- L1–L5 presets with visibly different explanation density;
- Instant Explain for the current line or selection;
- deeper, simpler, more/less-like-this, always/never-this-kind, hide, undo, and scoped reset actions;
- concept-level reader preferences that persist across editor restarts;
- local deterministic explanations that require no account or network access;
- optional OpenAI-compatible BYOK provider, with keys stored in VS Code Secret Storage;
- sensitive-file exclusion, inline credential redaction, caching, cancellation, and incremental refresh;
- a local Project view with project classification, likely entry points, and a recommended reading path;
- first-class activation for Python, C/C++, JavaScript/TypeScript/JSX/TSX, and Java files.

## Try the development build

Prerequisites: Node.js 18 or newer and VS Code 1.85 or newer.

```powershell
npm install
npm run check
npm run package
```

Install the generated `.vsix` through **Extensions → … → Install from VSIX**. For extension development, open this folder in VS Code and press `F5`.

Codetta starts in **Local Preview** mode. Open a supported source file and either wait for the visible region to be analyzed or run **Codetta: Explain This Line** (`Ctrl+Alt+E`). Hover an explanation for reader controls.

## Configure your own AI

Run **Codetta: Configure AI Provider**, select **OpenAI-compatible**, and enter the provider base URL, model ID, and API key.

- API keys are stored in VS Code Secret Storage, not in the workspace or ordinary settings.
- Remote providers must use HTTPS; plain HTTP is allowed only for localhost.
- Selecting and configuring an external provider means visible code context may be sent to that provider when explanations are generated.
- `.env`, private-key, credential, token, certificate, binary, and build-artifact files are blocked from external analysis.
- Codetta never logs the API key or source text.

Switch back to **Local Preview** at any time to keep explanation generation fully on-device.

## Source integrity

Codetta uses editor decorations and private extension storage. It does not insert comments, create analysis files in an opened project, or otherwise change source files. Turning Codetta on or off only changes the editor's visual layer.

The authoritative product requirements are in [Codetta_Final_Product_Spec_v1.0.md](Codetta_Final_Product_Spec_v1.0.md).

## Development checks

```powershell
npm run lint
npm test
npm run check
```

The repository is currently unlicensed (`UNLICENSED`) while the commercial and distribution policy is being decided.
