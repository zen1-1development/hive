'use strict';
/* Makes dist/hive-app.tar.gz: Hive for macOS and Linux. It holds hive/app, hive/install.sh and hive/LICENSE.
     node build/pack.js [--out folder] [--not-inside "My Game"] ...
   Works on every system and needs only Node. The same files always give the same pack. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'app');
// Only kinds of files Hive uses, and never tests, logs or anything a person left behind. The same list as in setup.ps1.
const KEEP = /\.(js|css|html|json|md|png|webp|svg|ico|woff2|txt|webmanifest)$/i, OUT = /^(test|build|data|node_modules)\/|(^|\/)\./, PICTURE = /\.(png|webp|ico|woff2)$/i;

function files(dir, rel = '') {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((d) => {
    const name = rel ? rel + '/' + d.name : d.name;
    if (OUT.test(d.isDirectory() ? name + '/' : name)) return [];
    if (d.isDirectory()) return files(dir, name);
    if (!d.isFile()) throw new Error(`This is not a plain file: ${name}`);
    return [name];
  }).sort();
}
// One entry of a tar file (POSIX ustar). Everything belongs to nobody.
function entry(name, data, mode) {
  const h = Buffer.alloc(512);
  let head = '';
  if (Buffer.byteLength(name) > 100) { const at = name.lastIndexOf('/', name.length - 1); head = name.slice(0, at); name = name.slice(at + 1); }
  if (Buffer.byteLength(name) > 100 || Buffer.byteLength(head) > 155) throw new Error(`This name is too long: ${head}/${name}`);
  const octal = (v, at, size) => h.write(v.toString(8).padStart(size - 1, '0'), at, 'latin1');
  h.write(name, 0); octal(mode, 100, 8); octal(0, 108, 8); octal(0, 116, 8); octal(data.length, 124, 12); octal(0, 136, 12);
  h.write('        ', 148); h.write('0', 156); h.write('ustar\x0000', 257, 'latin1'); h.write(head, 345);
  h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148, 'latin1');
  return [h, data, Buffer.alloc((512 - data.length % 512) % 512)];
}

function pack({ out = path.join(ROOT, 'dist'), notInside = [], app = APP } = {}) {
  const list = files(app), odd = list.filter((f) => !KEEP.test(f));
  if (odd.length) throw new Error(`These files don't belong in the app: ${odd.join(', ')}`);
  // Words that must not be in a file for strangers: this computer's account and folders, and any you pass with --not-inside.
  const user = os.userInfo();
  const words = [user.username, user.homedir, os.hostname(), ...notInside].filter((w) => w && w.length > 3 && !/^(runner|root|user|admin|ubuntu)$/i.test(w));
  const parts = [];
  const add = (name, file, mode) => {
    let data = fs.readFileSync(file);
    if (!PICTURE.test(file)) {
      const text = data.toString('utf8');
      for (const w of words) if (text.toLowerCase().includes(w.toLowerCase())) throw new Error(`Something personal is in ${name}: ${w}`);
      if (/\.sh$/.test(file)) data = Buffer.from(text.replace(/\r\n/g, '\n')); // sh trips over Windows line ends
    }
    parts.push(...entry('hive/' + name, data, mode));
  };
  add('install.sh', path.join(__dirname, 'install.sh'), 0o755);
  const licence = [path.join(ROOT, 'LICENSE'), path.join(ROOT, 'open-source', 'LICENSE')].find((f) => fs.existsSync(f));
  if (licence) add('LICENSE', licence, 0o644);
  for (const f of list) add('app/' + f, path.join(app, ...f.split('/')), 0o644);
  const data = zlib.gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]), { level: 9 });
  data[9] = 255; // the system it was made on
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, 'hive-app.tar.gz');
  fs.writeFileSync(file, data);
  return { file, size: data.length, count: list.length, sha: crypto.createHash('sha256').update(data).digest('hex'), version: JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).version };
}
module.exports = { pack, files };

if (require.main === module) {
  const args = process.argv.slice(2), given = { notInside: [] };
  for (let i = 0; i < args.length; i += 2) { if (args[i] === '--out') given.out = path.resolve(args[i + 1]); else if (args[i] === '--not-inside') given.notInside.push(args[i + 1]); else { console.error(`pack.js does not know ${args[i]}`); process.exit(1); } }
  try { const r = pack(given); console.log(`Made ${r.file} (${(r.size / 1e6).toFixed(1)} MB, version ${r.version}, ${r.count} files)\nsha256:${r.sha}`); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
