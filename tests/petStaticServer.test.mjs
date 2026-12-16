import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  resolveStaticFilePath,
  startStaticServer,
} = require('../electron/petStaticServer.cjs');

test('resolveStaticFilePath maps root to index.html and blocks path traversal', () => {
  const root = '/tmp/pet-static-root';
  assert.equal(resolveStaticFilePath(root, '/'), path.resolve(root, 'index.html'));
  assert.equal(
    resolveStaticFilePath(root, '/?mode=pet&character=sample-char&lang=ja'),
    path.resolve(root, 'index.html')
  );
  assert.equal(
    resolveStaticFilePath(root, '/characters/sample-char/rig.json'),
    path.resolve(root, 'characters/sample-char/rig.json')
  );
  assert.equal(resolveStaticFilePath(root, '/../secret.txt'), null);
  assert.equal(resolveStaticFilePath(root, '/%2e%2e/secret.txt'), null);
  assert.equal(resolveStaticFilePath(root, '/%E0%A4%A'), null);
});

test('startStaticServer serves index.html, rig.json, png, and wasm on 127.0.0.1 ephemeral port', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-static-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'index.html'), '<!doctype html><title>Pet</title>');
    fs.mkdirSync(path.join(tmpDir, 'characters', 'sample-char', 'parts'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'characters', 'sample-char', 'rig.json'),
      JSON.stringify({ id: 'sample-char' })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'characters', 'sample-char', 'parts', 'face.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47])
    );
    fs.writeFileSync(path.join(tmpDir, 'vision.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]));

    const srv = await startStaticServer(tmpDir);
    try {
      assert.match(srv.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.ok(srv.port > 0);

      const htmlRes = await fetch(`${srv.origin}/?mode=pet&character=sample-char&lang=ja`);
      assert.equal(htmlRes.status, 200);
      assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
      assert.match(await htmlRes.text(), /<title>Pet<\/title>/);

      const rigRes = await fetch(`${srv.origin}/characters/sample-char/rig.json`);
      assert.equal(rigRes.status, 200);
      assert.match(rigRes.headers.get('content-type') || '', /application\/json/);
      assert.deepEqual(await rigRes.json(), { id: 'sample-char' });

      const pngRes = await fetch(`${srv.origin}/characters/sample-char/parts/face.png`);
      assert.equal(pngRes.status, 200);
      assert.equal(pngRes.headers.get('content-type'), 'image/png');
      assert.equal((await pngRes.arrayBuffer()).byteLength, 4);

      const wasmRes = await fetch(`${srv.origin}/vision.wasm`);
      assert.equal(wasmRes.status, 200);
      assert.equal(wasmRes.headers.get('content-type'), 'application/wasm');

      const missingRes = await fetch(`${srv.origin}/does-not-exist.png`);
      assert.equal(missingRes.status, 404);

      const postRes = await fetch(`${srv.origin}/`, { method: 'POST' });
      assert.equal(postRes.status, 405);
    } finally {
      await srv.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
