import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

// トップページを起点に、サイト全体を1つのアプリ（PWA）としてホーム画面に追加できるようにする
const SITE = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, SITE), 'utf8');
const PAGES = ['index.html', 'mygoodsbox/index.html', 'myreizokokun/index.html'];

test('the manifest describes one standalone app rooted at the top page', () => {
    const m = JSON.parse(read('manifest.webmanifest'));
    assert.equal(m.name, 'マイアプリ');
    assert.ok(m.short_name);
    assert.equal(m.start_url, './');
    assert.equal(m.scope, './');
    assert.equal(m.display, 'standalone');
    assert.equal(m.theme_color, '#2563eb');
    assert.ok(m.background_color);
    // Android のインストールに必要な 192px と 512px、形を合わせる版（maskable）
    const sizes = m.icons.map((i) => `${i.sizes}:${i.purpose || 'any'}`);
    for (const need of ['192x192:any', '512x512:any', '512x512:maskable']) assert.ok(sizes.includes(need), `icon ${need}`);
    for (const icon of m.icons) {
        assert.equal(icon.type, 'image/png');
        assert.ok(existsSync(new URL(icon.src, SITE)), `${icon.src} exists`);
    }
});

test('every page links the manifest and an icon', () => {
    for (const page of PAGES) {
        const html = read(page);
        const prefix = page.includes('/') ? '../' : '';
        assert.match(html, new RegExp(`<link rel="manifest" href="${prefix}manifest\\.webmanifest">`), `${page} links the manifest`);
        const icons = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map((x) => x[1]);
        assert.ok(icons.length >= 1, `${page} has an icon link`);
        for (const href of icons) assert.ok(existsSync(new URL(href, new URL(page, SITE))), `${page}: ${href} exists`);
    }
});

test('the top page and the goods app register the service worker at the site root', () => {
    assert.match(read('index.html'), /serviceWorker\.register\('sw\.js'\)/);
    assert.match(read('mygoodsbox/index.html'), /serviceWorker\.register\('\.\.\/sw\.js'\)/);
});

test('the service worker only falls back to the offline page for navigations', () => {
    const sw = read('sw.js');
    assert.ok(existsSync(new URL('offline.html', SITE)));
    assert.match(sw, /'offline\.html'/);
    assert.match(sw, /request\.mode !== 'navigate'/, 'other requests go straight to the network');
    // timer/ だけは電波なしでも開けるよう保存する（下のテスト）。それ以外のページは保存しない
    const outsideTimer = sw.replace(/function timerNetworkFirst[\s\S]*?\n}\n/, '');
    assert.doesNotMatch(outsideTimer, /cache\.put/, 'other pages are not cached, so updates appear right away');
});

// --- 鍵付きのページ（timer/）：別のアプリとして追加でき、電波がなくても開ける ---
test('the locked page has its own install manifest', () => {
    const m = JSON.parse(read('timer/manifest.webmanifest'));
    assert.equal(m.name, 'タイマー');
    assert.equal(m.id, './');
    assert.equal(m.start_url, './');
    assert.equal(m.scope, './');
    assert.equal(m.display, 'standalone');
    const sizes = m.icons.map((i) => `${i.sizes}:${i.purpose || 'any'}`);
    for (const need of ['192x192:any', '512x512:any', '512x512:maskable']) assert.ok(sizes.includes(need), `icon ${need}`);
    for (const icon of m.icons) assert.ok(existsSync(new URL(`timer/${icon.src}`, SITE)), `${icon.src} exists`);
});

test('the locked page entry links its manifest, hides from search and registers the service worker', () => {
    const html = read('timer/index.html');
    assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
    assert.match(html, /<link rel="apple-touch-icon" href="icons\/apple-touch-icon\.png">/);
    assert.match(html, /<meta name="robots" content="noindex">/);
    assert.match(html, /serviceWorker\.register\('\.\.\/sw\.js'\)/);
    assert.match(html, /from '\.\/lock\.js'/);
    assert.doesNotMatch(html, /https?:\/\//, 'no external resources');
});

// トップページ（アプリ一覧）からは、中身のわからない名前「タイマー」でだけリンクする
test('the top page lists the locked page under a neutral name', () => {
    const card = read('index.html').match(/<a href="timer\/"[\s\S]*?<\/a>/)?.[0];
    assert.ok(card, 'the top page links timer/');
    assert.match(card, /タイマー/);
    assert.doesNotMatch(read('manifest.webmanifest'), /timer/);
});

test('the service worker caches only the locked page, network first', () => {
    const sw = read('sw.js');
    assert.match(sw, /'mywebapp-timer-v1'/);
    for (const file of ['timer/', 'timer/index.html', 'timer/lock.js', 'timer/payload.json', 'timer/manifest.webmanifest', 'timer/icons/icon-192.png']) {
        assert.ok(sw.includes(`'${file}'`), `${file} is saved on install`);
    }
    assert.equal((sw.match(/cache\.put\(/g) || []).length, 1, 'pages are saved in one place only');
    assert.match(sw, /isTimer\(/, 'saving is limited to the locked page');
    assert.match(sw, /TIMER_CACHE/, 'activate keeps the locked page cache');
});
