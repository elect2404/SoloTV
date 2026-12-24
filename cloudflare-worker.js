// Cloudflare Worker gratuito para reproducir Cubavisión y Canal Caribe (cdn.teveo.cu) desde GitHub Pages.
// 1. Entra a https://dash.cloudflare.com -> Workers & Pages -> Create Worker -> pega este código y haz Deploy.
// 2. Copia la URL de tu Worker (ej. https://solotv-proxy.tu-usuario.workers.dev) y pégala en REMOTE_PROXY_URL dentro de app.js.

const ALLOWED_HOSTS = new Set(['cdn.teveo.cu', 'tv.picta.cu']);

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': '*'
        }
      });
    }

    const reqUrl = new URL(request.url);
    const targetParam = reqUrl.searchParams.get('url');
    if (!targetParam) {
      return new Response('Missing url parameter', { status: 400 });
    }

    let targetUrl;
    try {
      targetUrl = new URL(targetParam);
    } catch {
      return new Response('Invalid url', { status: 400 });
    }

    if (!ALLOWED_HOSTS.has(targetUrl.hostname)) {
      return new Response('Host not allowed', { status: 403 });
    }

    const isPicta = targetUrl.hostname === 'tv.picta.cu';
    const upstream = await fetch(targetUrl.toString(), {
      headers: {
        'Referer': isPicta ? 'https://www.picta.cu/' : 'https://teveo.cu/',
        'Origin': isPicta ? 'https://www.picta.cu' : 'https://teveo.cu',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      }
    });

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const isPlaylist = targetUrl.pathname.endsWith('.m3u8') || contentType.includes('mpegurl');

    if (isPlaylist && upstream.ok) {
      const text = await upstream.text();
      const rewritten = text.split(/\r?\n/).map(line => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return line;
        try {
          const abs = new URL(trimmed, targetUrl).toString();
          return `${reqUrl.origin}${reqUrl.pathname}?url=${encodeURIComponent(abs)}`;
        } catch {
          return line;
        }
      }).join('\n');

      return new Response(rewritten, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache'
        }
      });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      }
    });
  }
};
