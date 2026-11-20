// 手元で実行する道具：ページ本体をパスワードで暗号化して、公開用のデータに書き出す。
// 使い方: node tools/encrypt-timer.mjs [--in private/game.html] [--out timer/payload.json]
// パスワードは画面に出さずに2回入力する（テストだけ、環境変数 TIMER_PASSWORD で渡せる）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { encryptText, deriveKey, decryptWithKey, DEFAULT_ITER } from '../timer/lock.js';

const SITE = fileURLToPath(new URL('../', import.meta.url));
const MIN_LENGTH = 12;

export async function encryptFile({ inPath, outPath, password, iter = DEFAULT_ITER }) {
    if (!existsSync(inPath)) throw new Error(`入力ファイルが見つかりません: ${inPath}`);
    const text = readFileSync(inPath, 'utf8');
    const payload = await encryptText(password, text, { iter });
    // 書き出す前に、同じパスワードで元に戻ることを確かめる
    if (await decryptWithKey(await deriveKey(password, payload), payload) !== text) {
        throw new Error('暗号化したデータを元に戻せませんでした');
    }
    writeFileSync(outPath, `${JSON.stringify(payload)}\n`);
    return payload;
}

// 画面に文字を出さずに1行読む
function askHidden(question) {
    return new Promise((done, fail) => {
        const { stdin, stdout } = process;
        if (!stdin.isTTY) {
            fail(new Error('パスワードを入力できる画面（ターミナル）で実行してください'));
            return;
        }
        stdout.write(question);
        stdin.setRawMode(true);
        stdin.resume();
        stdin.setEncoding('utf8');
        let text = '';
        const onData = (chunk) => {
            for (const ch of chunk) {
                if (ch === '\r' || ch === '\n') {
                    stdin.setRawMode(false);
                    stdin.pause();
                    stdin.off('data', onData);
                    stdout.write('\n');
                    done(text);
                    return;
                }
                if (ch === '\u0003') { // Ctrl+C
                    stdin.setRawMode(false);
                    stdout.write('\n');
                    process.exit(130);
                }
                if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1);
                else text += ch;
            }
        };
        stdin.on('data', onData);
    });
}

async function askVisible(question) {
    const { createInterface } = await import('node:readline/promises');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        return await rl.question(question);
    } finally {
        rl.close();
    }
}

async function readPassword() {
    if (process.env.TIMER_PASSWORD) return process.env.TIMER_PASSWORD;
    const first = await askHidden('パスワード: ');
    const second = await askHidden('もう一度: ');
    if (first !== second) throw new Error('2回のパスワードが違います。やり直してください');
    if (!first) throw new Error('パスワードが空です');
    if ([...first].length < MIN_LENGTH) {
        const answer = await askVisible(`パスワードが${MIN_LENGTH}文字より短いです。このまま使いますか？ (y/N): `);
        if (answer.trim().toLowerCase() !== 'y') throw new Error('中止しました');
    }
    return first;
}

function argValue(name, fallback) {
    const i = process.argv.indexOf(name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const inPath = resolve(argValue('--in', resolve(SITE, 'private/game.html')));
        const outPath = resolve(argValue('--out', resolve(SITE, 'timer/payload.json')));
        const iter = Number(process.env.TIMER_ITER) || DEFAULT_ITER;
        const password = await readPassword();
        console.log('暗号化しています（数秒かかります）…');
        await encryptFile({ inPath, outPath, password, iter });
        console.log(`書き出しました: ${outPath}`);
    } catch (err) {
        console.error(err.message);
        process.exit(1);
    }
}
