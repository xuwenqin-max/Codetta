import * as path from 'node:path';
import type { FileRole } from '../core/types';

const binaryExtensions = new Set([
  '.7z', '.a', '.bin', '.bmp', '.class', '.dll', '.dylib', '.elf', '.exe', '.gif', '.gz',
  '.hex', '.ico', '.jar', '.jpeg', '.jpg', '.lib', '.lock', '.model', '.mp3', '.mp4', '.o',
  '.obj', '.onnx', '.otf', '.pdf', '.png', '.pyc', '.so', '.tar', '.ttf', '.wav', '.weights',
  '.webp', '.woff', '.woff2', '.zip',
]);

const supportedLanguages = new Set([
  'python', 'c', 'cpp', 'javascript', 'javascriptreact', 'typescript', 'typescriptreact', 'java',
  'sql', 'json', 'jsonc', 'yaml', 'toml', 'makefile', 'cmake', 'shellscript', 'dockerfile',
]);

export interface FilePolicyOptions {
  readonly explainTests: boolean;
  readonly explainDocumentation: boolean;
  readonly explainVendor: boolean;
}

export function classifyFile(filePath: string): FileRole {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(normalized);
  const ext = path.posix.extname(base);

  if (isSensitivePath(normalized)) {
    return 'sensitive';
  }
  if (binaryExtensions.has(ext)) {
    return 'binary';
  }
  if (/(^|\/)(node_modules|vendor|third_party|third-party|externals?|cmsis|hal)(\/|$)/.test(normalized)) {
    return 'vendor';
  }
  if (/(^|\/)(dist|build|out|target|coverage|\.next|\.cache|__pycache__)(\/|$)/.test(normalized)) {
    return 'artifact';
  }
  if (/(^|\/)(generated|gen)(\/|$)/.test(normalized) || /(?:\.g\.|\.generated\.)/.test(base)) {
    return 'generated';
  }
  if (/(^|\/)(test|tests|spec|specs|__tests__)(\/|$)/.test(normalized) || /(?:\.test|\.spec)\.[^.]+$/.test(base)) {
    return 'test';
  }
  if (['.md', '.mdx', '.rst', '.txt', '.adoc'].includes(ext) || /^readme(?:\.|$)/.test(base)) {
    return 'documentation';
  }
  if (/^(dockerfile|makefile|cmakelists\.txt)$/.test(base)
    || /(?:^|\/)(\.github\/workflows|ci|scripts)(?:\/|$)/.test(normalized)) {
    return 'build';
  }
  if (['.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.xml', '.gradle'].includes(ext)
    || ['package.json', 'pyproject.toml', 'pom.xml'].includes(base)) {
    return 'configuration';
  }
  return 'first-party';
}

export function canExplainInline(
  filePath: string,
  languageId: string,
  options: FilePolicyOptions,
): boolean {
  const role = classifyFile(filePath);
  if (role === 'sensitive' || role === 'binary' || role === 'artifact') {
    return false;
  }
  if ((role === 'vendor' || role === 'generated') && !options.explainVendor) {
    return false;
  }
  if (role === 'documentation' && !options.explainDocumentation) {
    return false;
  }
  if (role === 'test' && !options.explainTests) {
    return false;
  }
  return supportedLanguages.has(languageId) || role === 'configuration' || role === 'build';
}

/**
 * Broad automatic mode: explain every readable code-like text document, including
 * languages Codetta has not seen before. Secret, binary, build-output and ordinary
 * documentation files stay outside this promise.
 */
export function canExplainAllCode(filePath: string, languageId: string, options: FilePolicyOptions): boolean {
  const role = classifyFile(filePath);
  if (role === 'sensitive' || role === 'binary' || role === 'artifact') return false;
  if (role === 'documentation') return options.explainDocumentation;
  return !['plaintext', 'log', 'search-result'].includes(languageId);
}

export function canSendToExternalProvider(filePath: string): boolean {
  const role = classifyFile(filePath);
  return role !== 'sensitive' && role !== 'binary' && role !== 'artifact';
}

export function isSensitivePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(normalized);
  return base === '.env'
    || base.startsWith('.env.') && base !== '.env.example'
    || /(?:^|[._-])(secret|secrets|credential|credentials|token|tokens|private[_-]?key)(?:[._-]|$)/.test(base)
    || ['id_rsa', 'id_ed25519', 'credentials.json'].includes(base)
    || ['.pem', '.p12', '.pfx', '.key', '.crt'].includes(path.posix.extname(base));
}

export function redactPotentialSecrets(source: string): string {
  return source
    .replace(
      /((?:api[_-]?key|access[_-]?token|secret|password|passwd|authorization)\s*[:=]\s*)(["']?)[^\s,"'}]+\2/gi,
      '$1$2<redacted>$2',
    )
    .replace(/(bearer\s+)[a-z0-9._~+/-]+=*/gi, '$1<redacted>');
}
