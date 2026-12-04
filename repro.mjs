// Reproduces: TypeScript 7 offers an export twice for auto-import when a module augmentation
// that names the module by a non-relative specifier declares it too.
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const tsVersion = require('typescript/package.json').version;
const tsc = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin/tsc');
const root = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, '/');

async function autoImportsOfOptions(dir) {
	const project = `${root}/${dir}`;
	const proc = spawn(process.execPath, [tsc, '--lsp', '--stdio'], { cwd: project, stdio: ['pipe', 'pipe', 'ignore'] });
	const pending = new Map();
	let buffer = Buffer.alloc(0);
	let nextId = 0;
	const send = message => {
		const text = JSON.stringify({ jsonrpc: '2.0', ...message });
		proc.stdin.write(`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
	};
	proc.stdout.on('data', chunk => {
		buffer = Buffer.concat([buffer, chunk]);
		while (true) {
			const headerEnd = buffer.indexOf('\r\n\r\n');
			if (headerEnd < 0) return;
			const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, headerEnd).toString())[1]);
			if (buffer.length < headerEnd + 4 + length) return;
			const message = JSON.parse(buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString());
			buffer = buffer.subarray(headerEnd + 4 + length);
			if (message.method === undefined) {
				pending.get(message.id)?.(message);
				pending.delete(message.id);
			}
			else if (message.id !== undefined) {
				// requests from the server, e.g. workspace/configuration
				send({ id: message.id, result: message.method === 'workspace/configuration' ? message.params.items.map(() => ({})) : null });
			}
		}
	});
	const request = (method, params) =>
		new Promise((resolve, reject) => {
			const id = ++nextId;
			pending.set(id, m => m.error ? reject(new Error(m.error.message)) : resolve(m.result));
			send({ id, method, params });
		});
	const notify = (method, params) => send({ method, params });

	const file = `${project}/main.ts`;
	const text = fs.readFileSync(file, 'utf8');
	const uri = pathToFileURL(file).href;
	await request('initialize', {
		processId: process.pid,
		rootUri: pathToFileURL(project).href,
		capabilities: { textDocument: { completion: { completionItem: { labelDetailsSupport: true, resolveSupport: { properties: ['additionalTextEdits'] } } } } },
	});
	notify('initialized', {});
	notify('textDocument/didOpen', { textDocument: { uri, languageId: 'typescript', version: 1, text } });
	let result;
	do {
		result = await request('textDocument/completion', { textDocument: { uri }, position: { line: 0, character: text.length } });
	}
	while (result?.isIncomplete);
	const items = (result?.items ?? result ?? []).filter(item => item.label === 'Options' && item.data?.autoImport);
	const edits = [];
	for (const item of items) {
		const resolved = await request('completionItem/resolve', item);
		edits.push(resolved.additionalTextEdits?.map(edit => edit.newText.trim()).join(' ') ?? '(no edit)');
	}
	proc.kill();
	return edits;
}

console.log(`typescript ${tsVersion}`);
let failed = false;
for (const [dir, specifier] of [['project', '"lib"'], ['control', '"./lib"']]) {
	const edits = await autoImportsOfOptions(dir);
	const ok = edits.length === 1;
	failed ||= !ok;
	console.log(`${ok ? 'PASS' : 'FAIL'}  declare module ${specifier}: ${edits.length} auto-import ${edits.length === 1 ? 'entry' : 'entries'} for \`Options\``);
	for (const edit of edits) console.log(`      ${edit}`);
}
process.exit(failed ? 1 : 0);
