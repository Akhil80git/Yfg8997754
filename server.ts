import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { handleFaviconRequest } from './api/_faviconCore.js';
import { handleRelayByUrl } from './api/_relayCore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const rawBodyParser = express.raw({ type: '*/*', limit: '1mb' });

  // Universal Frame Relay endpoint: /api/relay?u=<encoded-url>
  app.all('/api/relay', rawBodyParser, (req: Request, res: Response) => {
    const targetUrl = typeof req.query.u === 'string' ? req.query.u : '';
    if (!targetUrl) {
      res.status(400).send('Missing target URL parameter.');
      return;
    }
    const body = Buffer.isBuffer(req.body) ? req.body : undefined;
    void handleRelayByUrl(targetUrl, req, res, body);
  });

  // Real favicon/logo resolver endpoint: /api/favicon?u=<encoded-url>
  app.get('/api/favicon', (req: Request, res: Response) => {
    const targetUrl = typeof req.query.u === 'string' ? req.query.u : '';
    if (!targetUrl) {
      res.status(400).send('Missing target URL parameter.');
      return;
    }
    void handleFaviconRequest(targetUrl, req, res);
  });

  // Referer fallback for any missed root-relative request from inside a relayed iframe
  app.use((req: Request, res: Response, next: NextFunction) => {
    const referer = typeof req.headers.referer === 'string' ? req.headers.referer : '';
    let refTargetOrigin = '';
    if (referer) {
      try {
        const refUrl = new URL(referer);
        if (refUrl.pathname === '/api/relay' && refUrl.searchParams.has('u')) {
          refTargetOrigin = new URL(refUrl.searchParams.get('u')!).origin;
        }
      } catch {
        // Ignore invalid referer
      }
    }
    if (!refTargetOrigin) {
      next();
      return;
    }

    const reqPath = req.path;
    if (
      reqPath === '/' ||
      reqPath.startsWith('/api/') ||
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
    void handleRelayByUrl(refTargetOrigin + req.originalUrl, req, res, body);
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
