import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';

const file = path => new URL('../' + path, import.meta.url);
const load = async path => (await readFile(file(path), 'utf8')).replace(/\r\n?/g, '\n');
const digest = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const [html, css, engine, ui] = await Promise.all(
  ['index.html', 'ui.css', 'src/core.mjs', 'ui.mjs'].map(load)
);

// Only inline our two known modules. Fail on an unexpected import or markup change.
const bridge = /^import\s*\{\s*lint\s*\}\s*from\s*['"]\.\/src\/core\.mjs['"];?\s*$/m;
if (!bridge.test(ui)) throw new Error('Unexpected UI import');
const bundle = engine + '\n{\n' + ui.replace(bridge, '') + '\n}';
if (/^import\s/m.test(bundle) || /<\/script/i.test(bundle) || /<\/style/i.test(css)) {
  throw new Error('Cannot produce a self-contained page');
}
const replace = (input, token, next) => {
  if (!input.includes(token)) throw new Error('Missing template marker ' + token);
  return input.replace(token, () => next);
};
let output = replace(html, '<link rel="stylesheet" href="./ui.css">', '<style>' + css + '</style>');
output = replace(output, '<script type="module" src="./ui.mjs"></script>', '<script type="module">' + bundle + '</script>');
output = replace(output, "script-src 'self'", 'script-src ' + digest(bundle));
output = replace(output, "style-src 'self'", 'style-src ' + digest(css));

await mkdir(file('dist/'), { recursive: true });
await writeFile(file('dist/cueproof.html'), output);
console.log('Created dist/cueproof.html');
