import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canExplainInline,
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
