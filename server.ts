import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { handleRelayRequest } from './lib/relay.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const rawBodyParser = express.raw({ type: '*/*', limit: '1mb' });

  // Primary Frame Relay route: /api/p/:originToken/<path>
  app.use('/api/p/:originToken', rawBodyParser, (req: Request, res: Response) => {
    const token = Array.isArray(req.params.originToken)
      ? req.params.originToken[0]
      : req.params.originToken;
    const body = Buffer.isBuffer(req.body) ? req.body : undefined;
    void handleRelayRequest(token, req.url, req, res, body);
  });

  // Referer fallback for dynamic root-relative assets/APIs
  app.use((req: Request, res: Response, next: NextFunction) => {
    const referer = typeof req.headers.referer === 'string' ? req.headers.referer : '';
    const refMatch = referer.match(/\/api\/p\/([A-Za-z0-9_-]+)/);
    if (!refMatch) {
      next();
      return;
    }

    const reqPath = req.path;
    if (
      reqPath === '/' ||
      reqPath.startsWith('/api/p/') ||
      reqPath.startsWith('/src/') ||
      reqPath.startsWith('/@') ||
      reqPath.startsWith('/node_modules/') ||
      reqPath === '/sw.js' ||
      reqPath === '/dev-sw.js' ||
      reqPath === '/manifest.webmanifest' ||
      reqPath === '/icon.svg' ||
      reqPath === '/apple-touch-icon.png' ||
      reqPath.startsWith('/workbox-') ||
      reqPath.startsWith('/pwa-')
    ) {
      next();
      return;
    }

    if (IS_PROD && reqPath.startsWith('/assets/')) {
      const localAsset = path.resolve(__dirname, 'dist', reqPath.slice(1));
      if (localAsset.startsWith(path.resolve(__dirname, 'dist') + path.sep) && fs.existsSync(localAsset)) {
        next();
        return;
      }
    }

    const body = Buffer.isBuffer(req.body) ? req.body : undefined;
    void handleRelayRequest(refMatch[1], req.originalUrl, req, res, body);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`WebDock server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
