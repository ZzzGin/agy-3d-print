/**
 * Minimal STL Viewer Sidecar server.
 *
 * Serves static viewer assets from public/, streams requested .stl files
 * read-only, resolves .stl files from the active Antigravity conversation,
 * and saves annotated 3D viewport PNG snapshots for the agent to inspect.
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, 'public');
const ID_RE = /^[0-9a-f-]{8,}$/i;
const MAX_STL_BYTES = 100 * 1024 * 1024; // 100 MiB
const MAX_PNG_BYTES = 15 * 1024 * 1024;  // 15 MiB
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

const STATIC = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/bundle.js': ['bundle.js', 'application/javascript; charset=utf-8'],
};

function safeStat(p) {
  try { return statSync(p); } catch { return null; }
}

function safeRealpath(p) {
  try { return realpathSync(p); } catch { return null; }
}

function findAppDataDirs() {
  const dirs = [];
  const dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (dataDir) {
    for (let d = dataDir; d !== dirname(d); d = dirname(d)) {
      if (basename(d) === 'sidecar_data') {
        const appData = dirname(d);
        if (existsSync(join(appData, 'brain'))) dirs.push(appData);
        break;
      }
    }
  }
  if (!dirs.length) {
    const fallback = join(homedir(), '.gemini', 'antigravity');
    if (existsSync(join(fallback, 'brain'))) dirs.push(fallback);
  }
  return dirs;
}

function resolveAnnotationDir(conv) {
  // Prefer the conversation's scratch/ dir so the agent can read_file without prompts
  if (conv && ID_RE.test(conv)) {
    for (const appData of findAppDataDirs()) {
      const convDir = join(appData, 'brain', conv);
      if (existsSync(convDir)) {
        return join(convDir, 'scratch', 'stl_annotations');
      }
    }
  }
  if (process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
    return join(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR, 'annotations');
  }
  return join('/tmp', 'antigravity-stl-annotations');
}

function validateStlPath(target) {
  if (!target || typeof target !== 'string' || target.includes('\0')) return null;
  if (!isAbsolute(target) || extname(target).toLowerCase() !== '.stl') return null;
  const real = safeRealpath(target);
  if (!real) return null;
  const st = safeStat(real);
  if (!st || !st.isFile() || st.size > MAX_STL_BYTES) return null;

  const allowedRoots = [
    safeRealpath(homedir()),
    safeRealpath('/tmp'),
    ...findAppDataDirs().map((d) => safeRealpath(d)),
  ].filter(Boolean);

  const inAllowed = allowedRoots.some((root) => {
    const prefix = root.endsWith(sep) ? root : root + sep;
    return real.startsWith(prefix);
  });
  return inAllowed ? { real, st } : null;
}

// Extract .stl file paths created or referenced in the active conversation
const transcriptCache = new Map();

function readTailText(filePath, maxBytes = 4 * 1024 * 1024) {
  const st = safeStat(filePath);
  if (!st || !st.isFile() || st.size === 0) return '';
  if (st.size <= maxBytes) return readFileSync(filePath, 'utf-8');
  const fd = openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const n = readSync(fd, buf, 0, maxBytes, st.size - maxBytes);
    return buf.subarray(0, n).toString('utf-8');
  } finally {
    closeSync(fd);
  }
}

function extractConversationStls(conv) {
  if (!conv || !ID_RE.test(conv)) return [];
  const byReal = new Map();

  const addIfValid = (p, order) => {
    const checked = validateStlPath(p);
    if (!checked) return;
    byReal.set(checked.real, {
      path: checked.real,
      name: basename(checked.real),
      dir: basename(dirname(checked.real)),
      size: checked.st.size,
      mtimeMs: Math.floor(checked.st.mtimeMs),
      order,
    });
  };

  let seq = 0;
  for (const appData of findAppDataDirs()) {
    const convDir = join(appData, 'brain', conv);
    if (!existsSync(convDir)) continue;

    // 1. Any .stl files inside brain/<conv> (excluding .system_generated)
    const walkBrain = (dir, depth) => {
      if (depth > 3) return;
      let entries;
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = join(dir, e.name);
        if (e.isDirectory()) walkBrain(full, depth + 1);
        else if (e.isFile() && extname(e.name).toLowerCase() === '.stl') addIfValid(full, ++seq);
      }
    };
    walkBrain(convDir, 0);

    // 2. Any .stl paths referenced in transcript.jsonl (cached by mtime + size)
    const trPath = join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
    const st = safeStat(trPath);
    if (st && st.isFile()) {
      const key = `${st.mtimeMs}:${st.size}`;
      let paths = transcriptCache.get(trPath)?.key === key ? transcriptCache.get(trPath).paths : null;
      if (!paths) {
        const text = readTailText(trPath).replace(/\\\//g, '/').replace(/\\n/g, '\n');
        const stlRe = /(\/[^\s"'`<>|(){}\[\]\\;,]+\.stl)\b/gi;
        const found = [];
        let m;
        while ((m = stlRe.exec(text)) !== null) found.push(m[1]);
        paths = found;
        transcriptCache.set(trPath, { key, paths });
      }
      for (const p of paths) addIfValid(p, ++seq);
    }
  }

  return [...byReal.values()]
    .sort((a, b) => b.order - a.order || b.mtimeMs - a.mtimeMs)
    .map(({ order, ...rest }) => rest);
}

const app = new SidecarApp();

app.page('/', () => readFileSync(join(PUBLIC_DIR, 'index.html'), 'utf-8'));

for (const [route, [file, contentType]] of Object.entries(STATIC)) {
  app.api(route, () => {
    const full = join(PUBLIC_DIR, file);
    if (!existsSync(full)) return new Response('not found', { status: 404 });
    return new Response(readFileSync(full), {
      contentType,
      headers: { 'Cache-Control': 'no-cache' },
    });
  }, 'GET');
}

app.api('/api/conversation-files', (data) => {
  const conv = data.conversationId || app.config.conversationId || '';
  const files = [];
  const seen = new Set();

  if (typeof data.file === 'string' && data.file) {
    const checked = validateStlPath(data.file);
    if (checked) {
      seen.add(checked.real);
      files.push({
        path: checked.real,
        name: basename(checked.real),
        dir: basename(dirname(checked.real)),
        size: checked.st.size,
        mtimeMs: Math.floor(checked.st.mtimeMs),
      });
    }
  }

  for (const f of extractConversationStls(conv)) {
    if (!seen.has(f.path)) {
      seen.add(f.path);
      files.push(f);
    }
  }

  const etag = files.map((f) => `${f.path}:${f.mtimeMs}:${f.size}`).join('|');
  if (data.etag && data.etag === etag) {
    return { conversationId: conv || null, unchanged: true, etag };
  }
  return { conversationId: conv || null, files, etag };
}, 'GET');

app.api('/api/stl', (data) => {
  const checked = validateStlPath(data.path);
  if (!checked) return new Response('not found', { status: 404 });
  try {
    return new Response(readFileSync(checked.real), {
      contentType: 'application/octet-stream',
      headers: {
        'Cache-Control': 'no-store',
        'X-STL-Mtime': String(Math.floor(checked.st.mtimeMs)),
        'X-STL-Size': String(checked.st.size),
      },
    });
  } catch {
    return new Response('read error', { status: 500 });
  }
}, 'GET');

app.api('/api/annotations', (data) => {
  const conv = (typeof data?.conversationId === 'string' && data.conversationId) || app.config.conversationId || '';
  const outDir = resolveAnnotationDir(conv);
  mkdirSync(outDir, { recursive: true });

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const stem = typeof data?.stlPath === 'string' && data.stlPath
    ? basename(data.stlPath, extname(data.stlPath)).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48)
    : 'model';

  // Support multi-angle snapshots (`images: [{ imageDataUrl, viewLabel }]`) as well as single `imageDataUrl`
  const rawList = Array.isArray(data?.images) && data.images.length
    ? data.images
    : (typeof data?.imageDataUrl === 'string' ? [{ imageDataUrl: data.imageDataUrl }] : []);

  if (!rawList.length || rawList.length > 8) {
    return new Response('Invalid or empty images payload', { status: 400 });
  }

  const imagePaths = [];
  for (let i = 0; i < rawList.length; i++) {
    const url = typeof rawList[i]?.imageDataUrl === 'string' ? rawList[i].imageDataUrl : '';
    if (!url.startsWith(PNG_DATA_URL_PREFIX)) {
      return new Response(`Invalid PNG data URL at index ${i}`, { status: 400 });
    }
    const buf = Buffer.from(url.slice(PNG_DATA_URL_PREFIX.length), 'base64');
    if (!buf.length || buf.length > MAX_PNG_BYTES) {
      return new Response(`Image too large or empty at index ${i}`, { status: 400 });
    }
    const suffix = rawList.length > 1 ? `_view${i + 1}` : '';
    const outPath = join(outDir, `${stem}_${ts}${suffix}.png`);
    writeFileSync(outPath, buf);
    imagePaths.push(outPath);
  }

  return { ok: true, imagePath: imagePaths[0], imagePaths };
}, 'POST');

app.run();
