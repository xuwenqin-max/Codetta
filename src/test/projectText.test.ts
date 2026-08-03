import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProjectFile } from '../core/types';
import { decodeProjectText, detectProjectType } from '../project/text';

function file(relativePath: string): ProjectFile {
  return { uri: `file:///${relativePath}`, relativePath, role: 'first-party' };
}

test('project type templates distinguish embedded, scientific Python, web backend and Java', () => {
  assert.match(detectProjectType([file('board.ioc'), file('Core/Src/main.c')]), /嵌入式/);
  assert.match(detectProjectType([file('pyproject.toml'), file('train.py'), file('model.py')]), /AI 科研/);
  assert.match(detectProjectType([file('package.json'), file('src/server.ts'), file('src/routes.ts')]), /后端/);
  assert.equal(detectProjectType([file('pom.xml'), file('src/main/App.java')]), 'Java 工程');
  assert.match(detectProjectType([file('research.ipynb')]), /Notebook/);
});

test('project text decoding handles UTF-8, UTF-16LE and common GB18030 bytes', () => {
  assert.equal(decodeProjectText(new TextEncoder().encode('中文 UTF-8')), '中文 UTF-8');
  const utf16 = new Uint8Array([0xff, 0xfe, 0x2d, 0x4e, 0x87, 0x65]);
  assert.equal(decodeProjectText(utf16), '中文');
  const gb18030 = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]);
  assert.equal(decodeProjectText(gb18030), '中文');
});
