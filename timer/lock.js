// ページ本体をパスワードで暗号化・復号する小さな部品（ブラウザと Node の両方で動く）。
// パスワードから PBKDF2-SHA256 で鍵を作り、AES-GCM で暗号化する。中身には依存しない
export const DEFAULT_ITER = 600000;

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();

function toBase64(buffer) {
    const view = new Uint8Array(buffer);
    let text = '';
    for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000));
    return btoa(text);
}
const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

async function keyFrom(password, salt, iter) {
    const base = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter },
        base,
        { name: 'AES-GCM', length: 256 },
        true,
        ['encrypt', 'decrypt'],
    );
}

// payload: { v: 1, kdf: 'PBKDF2-SHA256', iter, salt, iv, data }（バイナリは base64）
export async function encryptText(password, text, { iter = DEFAULT_ITER } = {}) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = await keyFrom(password, salt, iter);
    const data = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(text));
    return { v: 1, kdf: 'PBKDF2-SHA256', iter, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data) };
}

export function deriveKey(password, payload) {
    return keyFrom(password, fromBase64(payload.salt), payload.iter);
}

// 鍵が違えば AES-GCM の検証で例外になる
export async function decryptWithKey(key, payload) {
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(payload.iv) }, key, fromBase64(payload.data));
    return new TextDecoder().decode(plain);
}

// 「この端末で覚える」用：鍵そのもの（パスワードではない）を文字にして保存・読み込みする
export async function exportKey(key) {
    return toBase64(await subtle.exportKey('raw', key));
}

export function importKey(b64) {
    return subtle.importKey('raw', fromBase64(b64), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}
