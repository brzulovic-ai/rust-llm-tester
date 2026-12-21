import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  buildTroubleshootingAdvice,
  getAllProviderEnvStatuses,
  getProviderClient,
  isServerProviderKind,
  stripUnsupportedParamsOn400,
  validateUpstreamUrl,
  type ProviderChatMessage,
  type ProviderChatRequest,
  type ProviderModelsRequest,
} from './server/providerClients.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

function normalizeBasePath(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '/') return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function detectBasePathFromDist(distIndexPath: string): string {
  try {
    if (!fs.existsSync(distIndexPath)) return '';
    const html = fs.readFileSync(distIndexPath, 'utf8');
    // Match Vite-emitted script/stylesheet asset URLs like /rust-llm-tester/assetsProjectA/index-xxx.js
    const assetDirMatch = html.match(/(?:src|href)=["'](\/[^"'?#]+?)\/assets[^/"']*\/[^"']+["']/i);
    if (assetDirMatch?.[1]) {
      return normalizeBasePath(assetDirMatch[1]);
    }
    // Also match flat Vite builds (assetsDir: '') like /rust-llm-tester/index-DCTH8l4T.js
    const flatEntryMatch = html.match(/(?:src|href)=["'](\/[^"'?#]+?)\/index-[^/"']+\.(?:js|mjs|css)["']/i);
    if (flatEntryMatch?.[1]) {
      return normalizeBasePath(flatEntryMatch[1]);
    }
  } catch {
    // Ignore read errors
  }
  return '';
}

function findAssetInDist(distPath: string, requestPath: string): string | null {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  const cleanRel = decodedPath.replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('\0')) return null;

  const distRoot = path.resolve(distPath);
  const directCandidate = path.resolve(distRoot, cleanRel);
  if (
    directCandidate.startsWith(distRoot + path.sep) &&
    fs.existsSync(directCandidate) &&
    fs.statSync(directCandidate).isFile()
  ) {
    return path.relative(distRoot, directCandidate);
  }

  // Fallback for flattened asset requests (e.g. /rust-llm-tester/index-HASH.js when file lives in dist/assetsProjectA/)
  const fileName = path.basename(cleanRel);
  if (!fileName || fileName === '.' || fileName === '..') return null;
  try {
    const entries = fs.readdirSync(distRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith('assets')) continue;
      const nestedCandidate = path.resolve(distRoot, entry.name, fileName);
      if (
        nestedCandidate.startsWith(distRoot + path.sep) &&
        fs.existsSync(nestedCandidate) &&
        fs.statSync(nestedCandidate).isFile()
      ) {
        return path.relative(distRoot, nestedCandidate);
      }
    }
  } catch {
    // Ignore directory read errors
  }
  return null;
}

const distPath = path.join(__dirname, 'dist');
const distIndexPath = path.join(distPath, 'index.html');
const envBasePath = normalizeBasePath(process.env.APP_BASE_PATH || process.env.VITE_BASE || '');
const APP_BASE_PATH = envBasePath || detectBasePathFromDist(distIndexPath);

const STATIC_EXT_RE = /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|otf|json|xml|txt|wasm)$/i;

interface ProxyChatBody extends ProviderChatRequest {
  providerKind?: string;
}

interface ProxyModelsBody extends ProviderModelsRequest {
  providerKind?: string;
}

interface GeminiChatBody {
  model?: string;
  messages: ProviderChatMessage[];
  stream?: boolean;
  timeoutMs?: number;
  seed?: number;
  webSearch?: string;
}

interface SupabaseProxyBody {
  supabaseUrl: string;
  supabaseKey: string;
  tableName?: string;
  action: 'test' | 'push' | 'pull';
  payload?: unknown;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Strip optional cPanel sub-URI mount prefix so a single app serves both API & static routes
  if (APP_BASE_PATH) {
    app.use((req, _res, next) => {
      if (req.url === APP_BASE_PATH || req.url.startsWith(`${APP_BASE_PATH}/`) || req.url.startsWith(`${APP_BASE_PATH}?`)) {
        req.url = req.url.slice(APP_BASE_PATH.length) || '/';
        if (!req.url.startsWith('/')) req.url = `/${req.url}`;
      }
      next();
    });
  }

  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const statuses = getAllProviderEnvStatuses();
    const providersConfigured: Record<string, boolean> = {};
    for (const s of statuses) {
      providersConfigured[s.kind] = s.configured;
    }
    res.json({
      ok: true,
      geminiConfigured: Boolean(providersConfigured['gemini-builtin']),
      providersConfigured,
      timestamp: Date.now(),
    });
  });

  app.get('/api/providers/status', (_req: Request, res: Response) => {
    res.json({
      providers: getAllProviderEnvStatuses(),
      timestamp: Date.now(),
    });
  });

  app.post('/api/providers/:kind/models', async (req: Request, res: Response) => {
    const rawKind = String(req.params.kind ?? '');
    if (!isServerProviderKind(rawKind)) {
      res.status(400).json({ error: `Unsupported provider kind: "${rawKind}"` });
      return;
    }
    const client = getProviderClient(rawKind);
    const body = (req.body ?? {}) as ProviderModelsRequest;
    const result = await client.listModels(body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/providers/:kind/chat', async (req: Request, res: Response) => {
    const rawKind = String(req.params.kind ?? '');
    if (!isServerProviderKind(rawKind)) {
      res.status(400).json({ error: `Unsupported provider kind: "${rawKind}"` });
      return;
    }
    const client = getProviderClient(rawKind);
    const body = (req.body ?? {}) as ProviderChatRequest;
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });
    await client.chat(body, res, controller.signal);
  });

  app.post('/api/proxy/models', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as ProxyModelsBody;
    const kind = body.providerKind && isServerProviderKind(body.providerKind)
      ? body.providerKind
      : 'custom';
    if (!body.baseUrl && kind === 'custom') {
      res.status(400).json({ error: 'baseUrl is required' });
      return;
    }
    const client = getProviderClient(kind);
    const result = await client.listModels(body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/proxy/chat', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as ProxyChatBody;
    const kind = body.providerKind && isServerProviderKind(body.providerKind)
      ? body.providerKind
      : 'custom';
    if ((!body.baseUrl && kind === 'custom') || !body.model || !Array.isArray(body.messages)) {
      res.status(400).json({ error: 'baseUrl, model, and messages are required' });
      return;
    }
    const client = getProviderClient(kind);
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });
    await client.chat(body, res, controller.signal);
  });

  app.post('/api/proxy/endpoint', async (req: Request, res: Response) => {
    const body = req.body as {
      endpointUrl?: string;
      apiKey?: string;
      headers?: Record<string, string>;
      multipart?: boolean;
      fields?: Record<string, string>;
      files?: Array<{ fieldName?: string; name?: string; mimeType?: string; base64Data?: string }>;
      jsonBody?: Record<string, unknown>;
      timeoutMs?: number;
    };

    const validatedTarget = validateUpstreamUrl(body?.endpointUrl ?? '');
    if (!validatedTarget.ok) {
      res.status(400).json({ error: validatedTarget.error });
      return;
    }
    const targetUrl = validatedTarget.url;

    const timeoutMs = Math.min(Math.max(body.timeoutMs ?? 300000, 1000), 600000);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    req.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    const headers: Record<string, string> = {
      ...(body.headers ?? {}),
    };
    if (body.apiKey && !headers['Authorization'] && !headers['authorization']) {
      headers['Authorization'] = `Bearer ${body.apiKey}`;
    }

    let requestInit: RequestInit;
    if (body.multipart) {
      delete headers['Content-Type'];
      delete headers['content-type'];
      const form = new FormData();
      if (body.fields) {
        for (const [k, v] of Object.entries(body.fields)) {
          if (v !== undefined && v !== null) {
            form.append(k, String(v));
          }
        }
      }
      if (Array.isArray(body.files)) {
        for (const f of body.files) {
          if (!f?.base64Data) continue;
          const bytes = Buffer.from(f.base64Data, 'base64');
          const blob = new Blob([bytes], { type: f.mimeType || 'application/octet-stream' });
          form.append(f.fieldName || 'file', blob, f.name || 'upload.bin');
        }
      }
      requestInit = {
        method: 'POST',
        headers,
        body: form,
        signal: controller.signal,
      };
    } else {
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      requestInit = {
        method: 'POST',
        headers,
        body: JSON.stringify(body.jsonBody ?? {}),
        signal: controller.signal,
      };
    }

    try {
      let upstream = await fetch(targetUrl, requestInit);
      if (!upstream.ok && upstream.status === 400 && !body.multipart && body.jsonBody) {
        const errorText = await upstream.text();
        const retryJson: Record<string, unknown> = { ...body.jsonBody };
        if (stripUnsupportedParamsOn400(retryJson, errorText)) {
          upstream = await fetch(targetUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(retryJson),
            signal: controller.signal,
          });
        } else {
          clearTimeout(timeoutId);
          res.status(upstream.status).json({
            error: `Upstream API error (${upstream.status})`,
            details: errorText.slice(0, 1200),
            advice: buildTroubleshootingAdvice(upstream.status, undefined, targetUrl),
          });
          return;
        }
      }

      if (!upstream.ok) {
        clearTimeout(timeoutId);
        const errorText = await upstream.text();
        res.status(upstream.status).json({
          error: `Upstream API error (${upstream.status})`,
          details: errorText.slice(0, 1200),
          advice: buildTroubleshootingAdvice(upstream.status, undefined, targetUrl),
        });
        return;
      }

      const contentType = upstream.headers.get('content-type') ?? '';
      if (contentType.includes('text/event-stream') && upstream.body) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              res.write(decoder.decode(value, { stream: true }));
            }
          }
          clearTimeout(timeoutId);
          res.end();
        } catch (streamErr: unknown) {
          clearTimeout(timeoutId);
          const errObj = streamErr as { name?: string; message?: string };
          if (!res.writableEnded) {
            const errorEvent = JSON.stringify({
              error: {
                message: errObj?.message ?? 'Stream interrupted',
                code: errObj?.name,
                advice: buildTroubleshootingAdvice(504, errObj?.name, targetUrl),
              },
            });
            res.write(`data: ${errorEvent}\n\n`);
            res.end();
          }
        }
      } else if (
        contentType.startsWith('audio/') ||
        contentType.startsWith('image/') ||
        contentType.includes('application/octet-stream')
      ) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        clearTimeout(timeoutId);
        res.json({
          binaryBase64: buf.toString('base64'),
          mimeType: contentType.split(';')[0].trim() || 'application/octet-stream',
          sizeBytes: buf.length,
        });
      } else {
        const bodyText = await upstream.text();
        clearTimeout(timeoutId);
        res.setHeader('Content-Type', contentType || 'application/json; charset=utf-8');
        res.send(bodyText);
      }
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const errObj = err as { name?: string; message?: string; cause?: { code?: string } };
      const code = errObj?.cause?.code ?? errObj?.name;
      const status = code === 'AbortError' ? 504 : 502;
      res.status(status).json({
        error: errObj?.message ?? 'Network failure calling upstream endpoint',
        code,
        advice: buildTroubleshootingAdvice(status, code, targetUrl),
      });
    }
  });

  app.post('/api/gemini/chat', async (req: Request, res: Response) => {
    const client = getProviderClient('gemini-builtin');
    const body = (req.body ?? {}) as GeminiChatBody;
    const timeoutMs = Math.min(Math.max(body?.timeoutMs ?? 300000, 1000), 600000);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    try {
      await client.chat(body, res, controller.signal);
    } finally {
      clearTimeout(timeoutId);
    }
  });

  app.post('/api/supabase/proxy', async (req: Request, res: Response) => {
    const body = req.body as SupabaseProxyBody;
    if (!body?.supabaseUrl || !body?.supabaseKey) {
      res.status(400).json({ error: 'supabaseUrl and supabaseKey are required' });
      return;
    }

    const validatedSupabase = validateUpstreamUrl(body.supabaseUrl);
    if (!validatedSupabase.ok) {
      res.status(400).json({ error: validatedSupabase.error });
      return;
    }
    const baseUrl = validatedSupabase.url;
    const table = (body.tableName || 'benchmark_runs').replace(/[^a-zA-Z0-9_]/g, '');
    const restEndpoint = `${baseUrl}/rest/v1/${table}`;

    const headers: Record<string, string> = {
      apikey: body.supabaseKey,
      Authorization: `Bearer ${body.supabaseKey}`,
      'Content-Type': 'application/json',
    };

    try {
      if (body.action === 'test') {
        const resp = await fetch(`${restEndpoint}?select=id&limit=1`, { method: 'GET', headers });
        const text = await resp.text();
        res.status(resp.status).json({
          ok: resp.ok,
          status: resp.status,
          message: resp.ok ? `Connected to table "${table}"` : text.slice(0, 400),
        });
        return;
      }

      if (body.action === 'push') {
        const resp = await fetch(restEndpoint, {
          method: 'POST',
          headers: {
            ...headers,
            Prefer: 'resolution=merge-duplicates,return=representation',
          },
          body: JSON.stringify(body.payload),
        });
        const text = await resp.text();
        res.status(resp.status).json({
          ok: resp.ok,
          status: resp.status,
          data: resp.ok ? JSON.parse(text || '[]') : undefined,
          error: resp.ok ? undefined : text.slice(0, 500),
        });
        return;
      }

      if (body.action === 'pull') {
        const resp = await fetch(`${restEndpoint}?select=*&order=created_at.desc&limit=50`, {
          method: 'GET',
          headers,
        });
        const text = await resp.text();
        res.status(resp.status).json({
          ok: resp.ok,
          status: resp.status,
          data: resp.ok ? JSON.parse(text || '[]') : undefined,
          error: resp.ok ? undefined : text.slice(0, 500),
        });
        return;
      }

      res.status(400).json({ error: 'Invalid action' });
    } catch (err: unknown) {
      const errObj = err as { message?: string };
      res.status(502).json({
        ok: false,
        status: 502,
        error: errObj?.message ?? 'Supabase network error',
      });
    }
  });

  // Return JSON 404 for unknown API routes instead of falling through to SPA HTML
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found' });
  });

  const publicPath = path.join(__dirname, 'public');
  const isCompiledServer = !__filename.endsWith('.ts');
  const shouldServeStatic =
    process.env.NODE_ENV === 'production' ||
    process.env.SERVE_STATIC === 'true' ||
    (isCompiledServer && fs.existsSync(distIndexPath));

  if (shouldServeStatic) {
    // Serve optional root public/ static files (e.g. robots.txt, custom assets)
    if (fs.existsSync(publicPath)) {
      app.use(express.static(publicPath, { index: false, maxAge: '1h', etag: true }));
    }

    // Serve Vite build output (including assetsProject* folders) through the single Node app
    app.use(
      express.static(distPath, {
        index: false,
        etag: true,
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (/\/assets[^/]*\//.test(normalized)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (normalized.endsWith('/index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );

    // Resolve flattened asset paths inside dist/assets* and never fall back to index.html for missing static files
    app.get('*', (req: Request, res: Response) => {
      if (STATIC_EXT_RE.test(req.path)) {
        const matchedRel = findAssetInDist(distPath, req.path);
        if (matchedRel) {
          const normalizedRel = matchedRel.replace(/\\/g, '/');
          if (/^assets[^/]*\//.test(normalizedRel)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
          res.sendFile(matchedRel, { root: distPath }, (err) => {
            if (err && !res.headersSent) {
              res.status(404).type('text/plain').send('Not Found');
            }
          });
          return;
        }
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      if (!fs.existsSync(distIndexPath)) {
        res
          .status(503)
          .type('text/plain')
          .send('Frontend build not found. Run "npm run build" (or "npm run build:cpanel").');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile('index.html', { root: distPath }, (err) => {
        if (err && !res.headersSent) {
          res.status(404).type('text/plain').send('Not Found');
        }
      });
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const parsedPort = Number(PORT);
  if (Number.isNaN(parsedPort)) {
    app.listen(PORT, () => {
      console.log(`LLM Benchmark Workbench listening on socket ${PORT}`);
    });
  } else {
    app.listen(parsedPort, HOST, () => {
      console.log(`LLM Benchmark Workbench listening on http://${HOST}:${parsedPort}`);
    });
  }
}

startServer();
