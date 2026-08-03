import * as path from 'node:path';
import type { ProjectFile } from '../core/types';

export function decodeProjectText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = new Uint8Array(bytes.length - 2);
    for (let index = 2; index + 1 < bytes.length; index += 2) {
      swapped[index - 2] = bytes[index + 1] ?? 0;
      swapped[index - 1] = bytes[index] ?? 0;
    }
    return new TextDecoder('utf-16le').decode(swapped);
  }
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  const replacementRatio = (utf8.match(/�/g)?.length ?? 0) / Math.max(1, utf8.length);
  if (replacementRatio < 0.002) return utf8.replace(/^\uFEFF/, '');
  try {
    return new TextDecoder('gb18030').decode(bytes);
  } catch {
    return utf8;
  }
}

export function detectProjectType(files: readonly ProjectFile[]): string {
  const paths = files.map((file) => file.relativePath.toLowerCase());
  const extensions = countByExtension(paths);
  if (paths.some((value) => /(?:^|\/)stm32|\.ioc$|cmsis|keil|mdk-arm/.test(value))) return 'C/C++ 嵌入式工程';
  if (paths.includes('pyproject.toml') || paths.some((value) => /(?:train|model|dataset)\.py$/.test(value))) {
    return paths.some((value) => /(?:train|model|dataset)\.py$/.test(value)) ? 'Python / AI 科研工程' : 'Python 工程';
  }
  if (paths.some((value) => value.endsWith('.ipynb'))) return 'Python / Notebook 科研工程';
  if (paths.includes('package.json')) {
    const frontend = paths.some((value) => /(?:^|\/)(?:src\/)?(?:app|pages|components)(?:\/|\.)/.test(value) || /(?:^|\/)routes?\//.test(value));
    const backend = paths.some((value) => /(?:server|controller|middleware|api|routes?)\.(?:js|ts)$/.test(value));
    return frontend && !backend ? 'JavaScript / TypeScript 前端工程'
      : backend && !frontend ? 'JavaScript / TypeScript 后端工程'
        : 'JavaScript / TypeScript 工程';
  }
  if (paths.includes('pom.xml') || paths.some((value) => /(?:^|\/)build\.gradle(?:\.kts)?$/.test(value))) return 'Java 工程';
  if ((extensions.get('.c') ?? 0) + (extensions.get('.cpp') ?? 0) + (extensions.get('.h') ?? 0) > 3) return 'C/C++ 工程';
  return '通用软件工程';
}

function countByExtension(paths: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of paths) {
    const extension = path.posix.extname(value);
    counts.set(extension, (counts.get(extension) ?? 0) + 1);
  }
  return counts;
}
