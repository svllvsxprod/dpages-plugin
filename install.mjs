// Run the client's own installer. Keep credentials and unrelated settings untouched.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const client = process.argv[2];
const [major, minor] = process.versions.node.split('.').map(Number);
function fail(message) {
  console.error(message);
  process.exit(1);
}
if (major < 22 || (major === 22 && minor < 13)) fail('Нужен Node.js 22.13 или новее.');
if (!['codex', 'claude'].includes(client) || process.argv.length !== 3) {
  fail('Запустите node install.mjs codex или node install.mjs claude');
}
if (!existsSync(join(root, 'dpages/server.mjs'))) fail('Распакуйте архив целиком.');
const bundledCodex = [
  '/Applications/Codex.app/Contents/Resources/codex',
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
];
function run(args) {
  const options = { cwd: root, stdio: 'inherit' };
  let result = spawnSync(client, args, options);
  if (result.error?.code === 'ENOENT' && process.platform === 'darwin' && client === 'codex') {
    const binary = bundledCodex.find(existsSync);
    if (binary) result = spawnSync(binary, args, options);
  }
  if (result.error?.code === 'ENOENT' && process.platform === 'win32') {
    // npm's Windows shims are .cmd files. Only fixed literals go into cmd.
    result = spawnSync('cmd.exe', ['/d', '/c', client + '.cmd', ...args], options);
  }
  if (result.error) fail('Не удалось запустить ' + client + '. Проверьте установку CLI и PATH. ' + result.error.message);
  if (result.status !== 0) fail('Установка прервана. Проверьте сообщение ' + client + ' выше.');
}
run(['plugin', 'marketplace', 'add', './']);
run(['plugin', client === 'codex' ? 'add' : 'install', 'dpages@dpages-team']);
console.log('Перезапустите приложение. Для входа попросите в чате «Войти в delsteg» и подтвердите подключение в браузере.');
