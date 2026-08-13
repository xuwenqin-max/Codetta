import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canExplainInline,
  canExplainAllCode,
  canSendToExternalProvider,
  classifyFile,
  redactPotentialSecrets,
} from '../services/privacy';

const defaults = {
  explainTests: true,
  explainDocumentation: false,
  explainVendor: false,
};

test('classifies sensitive, vendor, generated, test, documentation and source paths', () => {
  assert.equal(classifyFile('.env'), 'sensitive');
  assert.equal(classifyFile('config/private-key.pem'), 'sensitive');
  assert.equal(classifyFile('node_modules/pkg/index.js'), 'vendor');
  assert.equal(classifyFile('src/generated/client.g.ts'), 'generated');
  assert.equal(classifyFile('src/user.test.ts'), 'test');
  assert.equal(classifyFile('README.md'), 'documentation');
  assert.equal(classifyFile('src/main.ts'), 'first-party');
});

test('default explain-all mode accepts every safe code language while preserving hard safety exclusions', () => {
  assert.equal(canExplainAllCode('src/device.customlang', 'my-new-language', defaults), true);
  assert.equal(canExplainAllCode('vendor/library.rs', 'rust', defaults), true);
  assert.equal(canExplainAllCode('generated/client.go', 'go', defaults), true);
  assert.equal(canExplainAllCode('.env', 'properties', defaults), false);
  assert.equal(canExplainAllCode('dist/app.js', 'javascript', defaults), false);
  assert.equal(canExplainAllCode('firmware/app.bin', 'plaintext', defaults), false);
  assert.equal(canExplainAllCode('notes.txt', 'plaintext', defaults), false);
});

test('default inline policy protects secrets and avoids docs/vendor noise', () => {
  assert.equal(canExplainInline('src/main.ts', 'typescript', defaults), true);
  assert.equal(canExplainInline('tests/main.test.ts', 'typescript', defaults), true);
  assert.equal(canExplainInline('README.md', 'markdown', defaults), false);
  assert.equal(canExplainInline('vendor/lib.c', 'c', defaults), false);
  assert.equal(canExplainInline('.env', 'properties', defaults), false);
});

test('external provider never receives sensitive or binary files', () => {
  assert.equal(canSendToExternalProvider('src/main.ts'), true);
  assert.equal(canSendToExternalProvider('.env.production'), false);
  assert.equal(canSendToExternalProvider('certs/server.key'), false);
  assert.equal(canSendToExternalProvider('weights/model.onnx'), false);
});

test('redaction removes likely inline credentials without changing ordinary code', () => {
  const redacted = redactPotentialSecrets('const apiKey = "example-secret-value";\nconst count = 3;');
  assert.doesNotMatch(redacted, /example-secret-value/);
  assert.match(redacted, /<redacted>/);
  assert.match(redacted, /const count = 3/);
});
