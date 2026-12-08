import { copyFile, readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const allowed = new Set(['MIT', 'Apache-2.0']);
const read = path => readFile(new URL(`../${path}`, import.meta.url));
const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
const lock = JSON.parse(await read('package-lock.json'));
const packages = Object.entries(lock.packages).filter(([path]) => path);
for (const [path, { license }] of packages) {
    if (!allowed.has(license)) throw new Error(`Unsupported license for ${path}: ${license ?? 'missing'}`);
}

await mkdir(dist, { recursive: true });
const browser = { outdir: 'dist', bundle: true, minify: true, target: 'chrome124', legalComments: 'none', metafile: true };
const results = await Promise.all([
    build({ ...browser, entryPoints: { editor: 'src/editor.js', 'workbook-editor': 'src/workbook-editor.js', 'data-editor': 'src/data-editor.js', 'inspect-editor': 'src/inspect-editor.js' } }),
    build({ ...browser, entryPoints: ['src/model-editor.js'], format: 'esm' }),
    build({ entryPoints: ['src/workbook-file.js', 'src/inspect-file.js'], outdir: 'dist', outExtension: { '.js': '.cjs' },
        bundle: true, platform: 'node', target: 'node20', minify: true, legalComments: 'none', metafile: true })
]);

const draco = new URL('model-draco/', dist);
await mkdir(draco, { recursive: true });
await Promise.all(['draco_wasm_wrapper.js', 'draco_decoder.wasm'].map(file =>
    copyFile(new URL(`node_modules/three/examples/jsm/libs/draco/${file}`, root), new URL(file, draco))));

const bundledInputs = results.flatMap(result => Object.keys(result.metafile.inputs));
const notices = [];
for (const [path, { version, license }] of packages) {
    if (!bundledInputs.some(input => input.startsWith(`${path}/`))) continue;
    const files = (await readdir(new URL(`${path}/`, root))).filter(file => /^(LICENSE|COPYING|NOTICE)(\.|$)/i.test(file));
    if (!files.length) throw new Error(`Missing license file for ${path}`);
    const content = await Promise.all(files.map(file => read(`${path}/${file}`)));
    const attribution = path === 'node_modules/xlsx' ? 'This product includes software developed by SheetJS LLC (https://sheetjs.com/).\n\n' : '';
    notices.push(`${path.replace(/^node_modules\//, '')} ${version} (${license})\n\n${attribution}${content.join('\n\n').trim()}`);
}
notices.push('Draco decoder supplied with Three.js (Apache-2.0)\n\n' + (await read('scripts/licenses/draco.txt')).toString().trim());
await writeFile(new URL('THIRD-PARTY-NOTICES.txt', dist), notices.join('\n\n---\n\n') + '\n');
console.log(`Built editor and verified ${packages.length} dependency licenses (${notices.length} packages bundled).`);
