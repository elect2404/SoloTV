const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { URL } = require('url');

const PORT = 8081;
const ROOT_DIR = __dirname;
const ALLOWED_HOSTS = new Set(['cdn.teveo.cu', 'tv.picta.cu']);

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.m3u': 'audio/x-mpegurl; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

function proxyRequest(targetUrlStr, res) {
    let targetUrl;
    try {
        targetUrl = new URL(targetUrlStr);
    } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('URL inválida');
        return;
    }

    if (!ALLOWED_HOSTS.has(targetUrl.hostname)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Host no permitido');
        return;
    }

    const isPicta = targetUrl.hostname === 'tv.picta.cu';
    const client = targetUrl.protocol === 'https:' ? https : http;
    const req = client.get(targetUrl, {
        headers: {
            'Referer': isPicta ? 'https://www.picta.cu/' : 'https://teveo.cu/',
            'Origin': isPicta ? 'https://www.picta.cu' : 'https://teveo.cu',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept-Encoding': 'identity'
        },
        timeout: 15000
    }, (upstream) => {
        if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location) {
            const redirected = new URL(upstream.headers.location, targetUrl).toString();
            upstream.resume();
            proxyRequest(redirected, res);
            return;
        }

        const contentType = upstream.headers['content-type'] || 'application/octet-stream';
        const isPlaylist = targetUrl.pathname.endsWith('.m3u8') || contentType.includes('mpegurl');

        if (isPlaylist && upstream.statusCode === 200) {
            const chunks = [];
            upstream.on('data', chunk => chunks.push(chunk));
            upstream.on('end', () => {
                let raw = Buffer.concat(chunks);
                const isGzip = (upstream.headers['content-encoding'] || '').includes('gzip') ||
                    (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b);
                if (isGzip) {
                    try {
                        raw = zlib.gunzipSync(raw);
                    } catch (e) {
                        res.writeHead(502, { 'Content-Type': 'text/plain' });
                        res.end('Error al descomprimir playlist: ' + e.message);
                        return;
                    }
                }
                const body = raw.toString('utf8');
                const rewritten = body.split(/\r?\n/).map(line => {
                    const trimmed = line.trim();
                    if (!trimmed || trimmed.startsWith('#')) return line;
                    try {
                        const absolute = new URL(trimmed, targetUrl).toString();
                        return `/hls-proxy?url=${encodeURIComponent(absolute)}`;
                    } catch {
                        return line;
                    }
                }).join('\n');

                res.writeHead(200, {
                    'Content-Type': 'application/vnd.apple.mpegurl',
                    'Access-Control-Allow-Origin': '*',
                    'Cache-Control': 'no-cache'
                });
                res.end(rewritten);
            });
        } else {
            res.writeHead(upstream.statusCode || 502, {
                'Content-Type': contentType,
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'no-cache'
            });
            upstream.pipe(res);
        }
    });

    req.on('error', (err) => {
        if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain' });
            res.end('Error de conexión con la señal: ' + err.message);
        }
    });

    req.on('timeout', () => req.destroy());
}

const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, `http://localhost:${PORT}`);

    if (reqUrl.pathname === '/hls-proxy') {
        const target = reqUrl.searchParams.get('url');
        if (!target) {
            res.writeHead(400, { 'Content-Type': 'text/plain' });
            res.end('Falta el parámetro url');
            return;
        }
        proxyRequest(target, res);
        return;
    }

    const safePath = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
    const filePath = path.normalize(path.join(ROOT_DIR, safePath));

    if (!filePath.startsWith(ROOT_DIR)) {
        res.writeHead(403);
        res.end('Access denied');
        return;
    }

    fs.readFile(filePath, (err, content) => {
        if (err) {
            res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain' });
            res.end(err.code === 'ENOENT' ? 'File not found' : 'Server error');
            return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(content);
    });
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`SoloTV listo en http://localhost:${PORT}`);
});
