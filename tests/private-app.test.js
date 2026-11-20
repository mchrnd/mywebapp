import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// 手元だけに置くフォルダー（private/）の中身が、公開されるファイルに混ざらないことを確かめる。
// このテスト自体にも中身の文言は書かない（比べる文字列は、実行時に手元のファイルから読む）
const SITE = fileURLToPath(new URL('../', import.meta.url));
const PRIVATE_SOURCE = join(SITE, 'private', 'game.html');
const TIMER_DIR = join(SITE, 'timer');
// timer/ に置いてよいファイル（暗号化したデータと、それを開く入口だけ）
const TIMER_FILES = [
    'index.html',
    'lock.js',
    'payload.json',
    'manifest.webmanifest',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/maskable-512.png',
    'icons/apple-touch-icon.png',
];

const git = (...args) => execFileSync('git', args, { cwd: SITE, encoding: 'utf8' });
const trackedFiles = () => git('ls-files', '-z').split('\0').filter(Boolean);
function listFiles(dir) {
    if (!existsSync(dir)) return [];
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        return statSync(full).isDirectory() ? listFiles(full) : [full];
    });
}
const timerFiles = () => listFiles(TIMER_DIR).map((p) => relative(TIMER_DIR, p).replaceAll('\\', '/'));

test('the private folder is ignored by git', () => {
    const lines = readFileSync(join(SITE, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
    assert.ok(lines.includes('private/'), '.gitignore must list private/');
});

test('nothing under private/ is tracked', () => {
    assert.equal(git('ls-files', 'private').trim(), '');
});

test('only the expected files are published under timer/', () => {
    for (const file of timerFiles()) assert.ok(TIMER_FILES.includes(file), `unexpected file timer/${file}`);
});

test('no long line of the private source appears in a published file', (t) => {
    if (!existsSync(PRIVATE_SOURCE)) {
        t.skip('no local private source');
        return;
    }
    const lines = [...new Set(readFileSync(PRIVATE_SOURCE, 'utf8').split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.replace(/\s/g, '').length >= 30)
        // <meta> や <link> だけの行は、どのページにもある設定の行なので比べない
        .filter((l) => !/^<(meta|link)\b[^>]*>$/i.test(l)))];
    const published = new Set([
        ...trackedFiles().map((f) => join(SITE, f)),
        ...listFiles(TIMER_DIR),
    ]);
    for (const file of published) {
        if (!existsSync(file) || /\.(png|jpe?g|ico|webp)$/i.test(file)) continue;
        const text = readFileSync(file, 'utf8');
        const leaked = lines.find((l) => text.includes(l));
        assert.equal(leaked, undefined, `${relative(SITE, file)} contains a line of the private source`);
    }
});

// --- 暗号化の部品（timer/lock.js）---
const lock = () => import('../timer/lock.js');
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const SAMPLE = '<!doctype html><p>テスト 🎈 本文</p>';

test('encryptText and decryptWithKey round-trip the text', async () => {
    const { encryptText, deriveKey, decryptWithKey } = await lock();
    const payload = await encryptText('pw', SAMPLE, { iter: 1000 });
    assert.equal(await decryptWithKey(await deriveKey('pw', payload), payload), SAMPLE);
});

test('a wrong password cannot decrypt', async () => {
    const { encryptText, deriveKey, decryptWithKey } = await lock();
    const payload = await encryptText('pw', SAMPLE, { iter: 1000 });
    await assert.rejects(async () => decryptWithKey(await deriveKey('wrong', payload), payload));
});

test('each encryption uses a new salt and iv', async () => {
    const { encryptText } = await lock();
    const a = await encryptText('pw', SAMPLE, { iter: 1000 });
    const b = await encryptText('pw', SAMPLE, { iter: 1000 });
    assert.notEqual(a.salt, b.salt);
    assert.notEqual(a.iv, b.iv);
    assert.notEqual(a.data, b.data);
});

test('the payload has the agreed shape and a strong default', async () => {
    const { encryptText, DEFAULT_ITER } = await lock();
    assert.equal(DEFAULT_ITER, 600000);
    const p = await encryptText('pw', SAMPLE, { iter: 1000 });
    assert.equal(p.v, 1);
    assert.equal(p.kdf, 'PBKDF2-SHA256');
    assert.equal(p.iter, 1000);
    assert.equal(bytes(p.salt).length, 16);
    assert.equal(bytes(p.iv).length, 12);
});

test('a remembered key can be exported and imported', async () => {
    const { encryptText, deriveKey, decryptWithKey, exportKey, importKey } = await lock();
    const payload = await encryptText('pw', SAMPLE, { iter: 1000 });
    const saved = await exportKey(await deriveKey('pw', payload));
    assert.equal(typeof saved, 'string');
    assert.equal(await decryptWithKey(await importKey(saved), payload), SAMPLE);
});

// --- 手元で使う暗号化の道具（tools/encrypt-timer.mjs）---
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
const tool = () => import('../tools/encrypt-timer.mjs');
const TEST_ONLY_PASSWORD = 'test-only-password';

test('encryptFile writes a payload that decrypts back to the input', async () => {
    const { encryptFile } = await tool();
    const { deriveKey, decryptWithKey } = await lock();
    const dir = mkdtempSync(join(tmpdir(), 'lock-'));
    try {
        const inPath = join(dir, 'in.html');
        const outPath = join(dir, 'out.json');
        writeFileSync(inPath, SAMPLE);
        await encryptFile({ inPath, outPath, password: 'pw', iter: 1000 });
        const payload = JSON.parse(readFileSync(outPath, 'utf8'));
        assert.equal(await decryptWithKey(await deriveKey('pw', payload), payload), SAMPLE);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('encryptFile explains a missing input file', async () => {
    const { encryptFile } = await tool();
    await assert.rejects(
        encryptFile({ inPath: join(tmpdir(), 'no-such-file.html'), outPath: join(tmpdir(), 'x.json'), password: 'pw', iter: 1000 }),
        /見つかりません/,
    );
});

test('the published payload is strong and not a test build', async (t) => {
    const path = join(TIMER_DIR, 'payload.json');
    if (!existsSync(path)) {
        t.skip('no published payload yet');
        return;
    }
    const { deriveKey, decryptWithKey, DEFAULT_ITER } = await lock();
    const payload = JSON.parse(readFileSync(path, 'utf8'));
    assert.ok(payload.iter >= DEFAULT_ITER, 'payload must use the full iteration count');
    await assert.rejects(async () => decryptWithKey(await deriveKey(TEST_ONLY_PASSWORD, payload), payload),
        'payload must not open with the test-only password');
});
