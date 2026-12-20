'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.gguf': 'application/octet-stream',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
});

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

/**
 * Safely resolve a request URL against rootDir, rejecting path traversal.
 * Returns null if the request path is malformed or escapes rootDir.
 */
function resolveStaticFilePath(rootDir, requestUrl) {
  if (typeof requestUrl !== 'string') return null;

  const rawPathPart = requestUrl.split('?')[0].split('#')[0];
  let decodedRawPath;
  try {
    decodedRawPath = decodeURIComponent(rawPathPart);
  } catch {
    return null;
  }
  if (
    decodedRawPath.includes('\0') ||
    decodedRawPath.includes('\\') ||
    decodedRawPath.split('/').includes('..')
  ) {
    return null;
  }

  let pathname;
  try {
    const parsed = new URL(requestUrl, 'http://127.0.0.1');
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }

  if (pathname.includes('\0') || pathname.split('/').includes('..')) return null;

  const normalizedRoot = path.resolve(rootDir);
  let relativePath = pathname.replace(/^\/+/, '');
  if (!relativePath || relativePath.endsWith('/')) {
    relativePath = path.join(relativePath, 'index.html');
  }

  const candidate = path.resolve(normalizedRoot, relativePath);
  const rel = path.relative(normalizedRoot, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }

  return candidate;
}

/**
 * Start a loopback-only static file server on 127.0.0.1:0 serving files from rootDir.
 */
function startStaticServer(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  if (!fs.existsSync(path.join(resolvedRoot, 'index.html'))) {
    return Promise.reject(
      new Error(`Static dist directory is missing index.html: ${resolvedRoot}`)
    );
  }

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const method = (req.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, {
          'Content-Type': 'text/plain; charset=utf-8',
          Allow: 'GET, HEAD',
        });
        res.end('Method Not Allowed');
        return;
      }

      const filePath = resolveStaticFilePath(resolvedRoot, req.url || '/');
      if (!filePath) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }

      fs.stat(filePath, (statErr, stat) => {
        if (statErr || !stat) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }

        const targetPath = stat.isDirectory() ? path.join(filePath, 'index.html') : filePath;
        fs.stat(targetPath, (innerErr, targetStat) => {
          if (innerErr || !targetStat || !targetStat.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
          }

          const headers = {
            'Content-Type': getContentType(targetPath),
            'Content-Length': targetStat.size,
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
          };

          res.writeHead(200, headers);
          if (method === 'HEAD') {
            res.end();
            return;
          }

          const stream = fs.createReadStream(targetPath);
          stream.on('error', () => {
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('Internal Server Error');
            } else {
              res.destroy();
            }
          });
          stream.pipe(res);
        });
      });
    });

    const onError = (err) => {
      reject(err);
    };

    server.once('error', onError);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', onError);
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to bind static HTTP server to an ephemeral loopback port'));
        return;
      }
      const origin = `http://127.0.0.1:${addr.port}`;
      let closed = false;
      resolve({
        server,
        origin,
        port: addr.port,
        close() {
          if (closed) return Promise.resolve();
          closed = true;
          return new Promise((done) => {
            server.close(() => done());
            if (typeof server.closeAllConnections === 'function') {
              server.closeAllConnections();
            }
          });
        },
      });
    });
  });
}

module.exports = {
  MIME_TYPES,
  getContentType,
  resolveStaticFilePath,
  startStaticServer,
};
