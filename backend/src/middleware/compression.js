import zlib from 'node:zlib';

const COMPRESSIBLE_CONTENT_TYPE_RE = /^(text\/|application\/(?:json|javascript|xml|svg\+xml|x-javascript))/i;
const MIN_COMPRESS_BYTES = 1024;

/**
 * Lightweight zero-dependency Brotli / Gzip response compression middleware
 * for text and JSON API payloads >= 1 KB. Skips binary responses (images, PDF, xlsx).
 */
export function responseCompression() {
  return (req, res, next) => {
    if (req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }

    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    let encoding = null;
    if (/\bbr\b/i.test(acceptEncoding)) {
      encoding = 'br';
    } else if (/\bgzip\b/i.test(acceptEncoding)) {
      encoding = 'gzip';
    }
    if (!encoding) {
      return next();
    }

    const originalJson = res.json.bind(res);
    res.json = function compressedJson(body) {
      // Avoid double compression or compressing already-set encoding
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return originalJson(body);
      }
      const payload = Buffer.from(JSON.stringify(body), 'utf8');
      if (payload.length < MIN_COMPRESS_BYTES) {
        return originalJson(body);
      }

      const contentType = String(res.getHeader('Content-Type') || 'application/json; charset=utf-8');
      if (!COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) {
        return originalJson(body);
      }

      const finish = (err, compressed) => {
        if (err || !compressed || compressed.length >= payload.length) {
          return originalJson(body);
        }
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Encoding', encoding);
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(compressed.length));
        return res.send(compressed);
      };

      if (encoding === 'br') {
        zlib.brotliCompress(
          payload,
          { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
          finish
        );
      } else {
        zlib.gzip(payload, { level: 6 }, finish);
      }
      return res;
    };

    return next();
  };
}
