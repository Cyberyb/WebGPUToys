import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const port = Number(process.env.PORT || 5173);

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wgsl': 'text/plain; charset=utf-8',
};

const tscPath = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');

// Initial compile synchronously-like before starting watch
const watch = process.argv.includes('--watch');

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);

  if (!filePath.startsWith(rootDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  // Allow extensionless ES module imports inside /dist/
  if (!fs.existsSync(filePath) && fs.existsSync(filePath + '.js')) {
    filePath += '.js';
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found: ' + urlPath);
    return;
  }

  const ext = path.extname(filePath);
  res.writeHead(200, {
    'Content-Type': mimeTypes[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`ATELIER WebGPU dev server running at http://127.0.0.1:${port}/`);
});

if (watch) {
  const child = spawn(process.execPath, [tscPath, '--watch', '--preserveWatchOutput'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  process.on('SIGINT', () => {
    child.kill();
    server.close();
    process.exit(0);
  });
}
