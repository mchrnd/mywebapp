// サイト全体（マイアプリ）の Service Worker。
// 電波があるときは何もせず、いつもどおりネットから最新を読み込む（更新はすぐ反映される）。
// 電波がなくて画面を開けないときだけ、オフラインの案内（offline.html）を出す。
// offline.html を変えたら、CACHE の番号を上げる（古い保存分は activate で消える）
const CACHE = 'mywebapp-offline-v1';
const OFFLINE_URL = 'offline.html';
const PRECACHE = [OFFLINE_URL];

// timer/ だけは、電波がなくても開けるように保存する（ネット優先。つながれば最新を保存し直す）
const TIMER_CACHE = 'mywebapp-timer-v1';
const TIMER_FILES = [
    'timer/',
    'timer/index.html',
    'timer/lock.js',
    'timer/payload.json',
    'timer/manifest.webmanifest',
    'timer/icons/icon-192.png',
    'timer/icons/icon-512.png',
    'timer/icons/maskable-512.png',
    'timer/icons/apple-touch-icon.png',
];
const TIMER_SCOPE = new URL('timer/', self.registration.scope).href;
const isTimer = (url) => url.startsWith(TIMER_SCOPE);

self.addEventListener('install', (event) => {
    event.waitUntil(Promise.all([
        caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)),
        // 1つ読めなくても（まだ置いていないファイルなど）、ほかは保存する
        caches.open(TIMER_CACHE).then((cache) => Promise.allSettled(TIMER_FILES.map((file) => cache.add(file)))),
    ]).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    const keep = [CACHE, TIMER_CACHE];
    event.waitUntil(caches.keys()
        .then((keys) => Promise.all(keys.filter((key) => !keep.includes(key)).map((key) => caches.delete(key))))
        .then(() => self.clients.claim()));
});

// ネット優先：つながれば最新を返して保存し直す。つながらなければ保存分を返す
function timerNetworkFirst(request) {
    return fetch(request)
        .then((response) => {
            if (response.ok) {
                const copy = response.clone();
                caches.open(TIMER_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
        })
        .catch(() => caches.match(request, { ignoreSearch: true })
            .then((saved) => saved || (request.mode === 'navigate' ? caches.match(TIMER_SCOPE) : Response.error())));
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method === 'GET' && isTimer(request.url)) {
        event.respondWith(timerNetworkFirst(request));
        return;
    }
    // 画面の読み込み（ページを開く・移動する）以外は、触らずにネットへ任せる
    if (request.mode !== 'navigate') return;
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
});
