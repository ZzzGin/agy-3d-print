/**
 * 3D Printing Project Viewer Sidecar server.
 *
 * Supports the standardized `<project>/3d-output/` structure:
 *   - 3d-output/stl/*.stl     -> individual printable parts (Objects tab)
 *   - 3d-output/project.html  -> Three.js assembly/functional walkthrough (Walkthrough tab)
 *   - 3d-output/project.3mf   -> optional slicer plate file
 */
import { execFile } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  watchFile,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, 'public');
const ID_RE = /^[0-9a-f-]{8,}$/i;
const MAX_STL_BYTES = 100 * 1024 * 1024; // 100 MiB
const MAX_3MF_BYTES = 150 * 1024 * 1024; // 150 MiB
const MAX_HTML_BYTES = 20 * 1024 * 1024; // 20 MiB
const MAX_PNG_BYTES = 15 * 1024 * 1024;  // 15 MiB
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

const STATIC = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/bundle.js': ['bundle.js', 'application/javascript; charset=utf-8'],
  '/sdk-three.js': ['sdk-three.js', 'application/javascript; charset=utf-8'],
  '/sdk-walkthrough.js': ['sdk-walkthrough.js', 'application/javascript; charset=utf-8'],
  '/sdk-walkthrough.css': ['sdk-walkthrough.css', 'text/css; charset=utf-8'],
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

function isAllowedPath(real) {
  if (!real) return false;
  const allowedRoots = [
    safeRealpath(homedir()),
    safeRealpath('/tmp'),
    ...findAppDataDirs().map((d) => safeRealpath(d)),
  ].filter(Boolean);

  return allowedRoots.some((root) => {
    const prefix = root.endsWith(sep) ? root : root + sep;
    return real.startsWith(prefix);
  });
}

function resolveAnnotationDir(conv) {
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

function resolvePreferencesPath() {
  if (process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
    return join(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR, 'preferences.json');
  }
  const cfgDir = join(homedir(), '.gemini', 'config');
  if (existsSync(cfgDir)) {
    return join(cfgDir, 'antigravity-3d-print-preferences.json');
  }
  return join('/tmp', 'antigravity-3d-print-preferences.json');
}

function sanitizePrinterSpec(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  if (!name) return null;
  const out = { name };
  if (Number(raw.bedW) > 0 && Number(raw.bedD) > 0 && Number(raw.bedH) > 0) {
    out.bedW = Math.max(80, Math.min(1000, Math.round(Number(raw.bedW))));
    out.bedD = Math.max(80, Math.min(1000, Math.round(Number(raw.bedD))));
    out.bedH = Math.max(80, Math.min(1000, Math.round(Number(raw.bedH))));
  }
  return out;
}

function readUserPreferences() {
  const prefPath = resolvePreferencesPath();
  try {
    if (!existsSync(prefPath)) return {};
    const parsed = JSON.parse(readFileSync(prefPath, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeUserPreferences(patch) {
  const prev = readUserPreferences();
  const next = { ...prev };

  if (patch && typeof patch === 'object') {
    const pr = sanitizePrinterSpec(patch.printer);
    if (pr) next.printer = pr;

    if (Array.isArray(patch.customPrinters)) {
      const seen = new Set();
      const list = [];
      for (const item of patch.customPrinters) {
        const clean = sanitizePrinterSpec(item);
        if (!clean) continue;
        const key = clean.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push(clean);
        if (list.length >= 8) break;
      }
      next.customPrinters = list;
    }

    if (typeof patch.material === 'string' && patch.material.trim()) {
      next.material = patch.material.trim().slice(0, 32);
    }

    if (patch.infillPct !== undefined) {
      const inf = Math.round(Number(patch.infillPct));
      if (Number.isFinite(inf) && inf >= 0 && inf <= 100) next.infillPct = inf;
    }

    if (patch.viewer && typeof patch.viewer === 'object') {
      const prevViewer = prev.viewer && typeof prev.viewer === 'object' ? prev.viewer : {};
      const v = { ...prevViewer };
      const pv = patch.viewer;
      if (pv.plateSize !== undefined && [0, 180, 256, 350].includes(Number(pv.plateSize))) {
        v.plateSize = Number(pv.plateSize);
      }
      if (typeof pv.showEdges === 'boolean') v.showEdges = pv.showEdges;
      if (typeof pv.showBbox === 'boolean') v.showBbox = pv.showBbox;
      if (typeof pv.shadeMode === 'string' && ['solid', 'wireframe', 'xray'].includes(pv.shadeMode)) {
        v.shadeMode = pv.shadeMode;
      }
      if (typeof pv.drawColor === 'string' && /^#[0-9a-f]{6}$/i.test(pv.drawColor)) {
        v.drawColor = pv.drawColor;
      }
      if (typeof pv.partsCollapsed === 'boolean') v.partsCollapsed = pv.partsCollapsed;
      if (typeof pv.plateItemsCollapsed === 'boolean') v.plateItemsCollapsed = pv.plateItemsCollapsed;
      if (typeof pv.walkthroughAutoCam === 'boolean') v.walkthroughAutoCam = pv.walkthroughAutoCam;
      next.viewer = v;
    }
  }

  next.updatedAt = new Date().toISOString();
  const prefPath = resolvePreferencesPath();
  mkdirSync(dirname(prefPath), { recursive: true });
  const tmpPath = `${prefPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf-8');
  renameSync(tmpPath, prefPath);
  return next;
}

function validateStlPath(target) {
  if (!target || typeof target !== 'string' || target.includes('\0')) return null;
  if (!isAbsolute(target) || extname(target).toLowerCase() !== '.stl') return null;
  const real = safeRealpath(target);
  if (!isAllowedPath(real)) return null;
  const st = safeStat(real);
  if (!st || !st.isFile() || st.size > MAX_STL_BYTES) return null;
  return { real, st };
}

/**
 * Given a candidate path (a project root, a `3d-output` dir, a `project.html`,
 * or a `.stl` inside `3d-output/stl/`), infer the canonical `3d-output` dir if present.
 */
function inferProjectOutputDir(candidatePath) {
  if (!candidatePath || typeof candidatePath !== 'string' || !isAbsolute(candidatePath)) return null;
  const real = safeRealpath(candidatePath);
  if (!isAllowedPath(real)) return null;
  const st = safeStat(real);
  if (!st) return null;

  if (st.isDirectory()) {
    if (basename(real) === '3d-output') return real;
    const sub = join(real, '3d-output');
    if (safeStat(sub)?.isDirectory()) return safeRealpath(sub);
    if (basename(real) === 'stl' && basename(dirname(real)) === '3d-output') {
      return dirname(real);
    }
    if (
      existsSync(join(real, 'project.html')) ||
      existsSync(join(real, 'project.3mf')) ||
      safeStat(join(real, 'stl'))?.isDirectory()
    ) {
      return real;
    }
    return null;
  }

  // File path
  const parent = dirname(real);
  if (basename(real) === 'project.html' || basename(real) === 'project.3mf') return parent;
  if (basename(parent) === 'stl' && basename(dirname(parent)) === '3d-output') {
    return dirname(parent);
  }
  if (basename(parent) === '3d-output') return parent;
  return null;
}

function readProjectCotsFileSet(outputDir) {
  const cots = new Set();
  const printable = new Set();
  if (!outputDir) return cots;
  const htmlPath = join(outputDir, 'project.html');
  const st = safeStat(htmlPath);
  if (!st || !st.isFile() || st.size > MAX_HTML_BYTES) return cots;
  try {
    const html = readFileSync(htmlPath, 'utf-8');
    for (const m of html.matchAll(/\{[^{}]*?\bfile\s*:\s*['"](?:\.\/)?(?:stl\/)?([^'"]+\.stl)['"][^{}]*?\}/gi)) {
      const src = m[0];
      const fName = basename(m[1]);
      if (/\bprintable\s*:\s*false\b/i.test(src) || /\bcots\s*:\s*true\b/i.test(src)) {
        cots.add(fName);
      } else {
        printable.add(fName);
      }
    }
  } catch {}
  for (const p of printable) cots.delete(p);
  return cots;
}

function listProjectStls(outputDir) {
  if (!outputDir) return [];
  const stlDir = join(outputDir, 'stl');
  const dirToScan = safeStat(stlDir)?.isDirectory() ? stlDir : outputDir;
  let entries;
  try { entries = readdirSync(dirToScan, { withFileTypes: true }); } catch { return []; }

  const htmlCots = readProjectCotsFileSet(outputDir);
  const out = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || !e.isFile() || extname(e.name).toLowerCase() !== '.stl') continue;
    const full = join(dirToScan, e.name);
    const checked = validateStlPath(full);
    if (checked) {
      const fName = basename(checked.real);
      const isCots = /^cots[_-]/i.test(fName) || htmlCots.has(fName);
      out.push({
        path: checked.real,
        name: fName,
        dir: basename(dirname(checked.real)),
        size: checked.st.size,
        mtimeMs: Math.floor(checked.st.mtimeMs),
        isCots,
        printable: !isCots,
      });
    }
  }
  // Printable parts sort first (01_..., 02_...), followed by COTS hardware STLs (`cots_...`)
  out.sort((a, b) => {
    if (Boolean(a.isCots) !== Boolean(b.isCots)) return a.isCots ? 1 : -1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
  return out;
}

// Extract recent project output dirs & .stl paths from conversation transcript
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

function extractConversationContext(conv) {
  if (!conv || !ID_RE.test(conv)) return { projectDirs: [], stlFiles: [] };
  const stlByReal = new Map();
  const projectDirs = [];
  const seenProj = new Set();

  const recordProject = (p) => {
    const dir = inferProjectOutputDir(p);
    if (dir && !seenProj.has(dir)) {
      seenProj.add(dir);
      projectDirs.push(dir);
    }
  };

  let seq = 0;
  const addStl = (p) => {
    recordProject(p);
    const checked = validateStlPath(p);
    if (!checked) return;
    stlByReal.set(checked.real, {
      path: checked.real,
      name: basename(checked.real),
      dir: basename(dirname(checked.real)),
      size: checked.st.size,
      mtimeMs: Math.floor(checked.st.mtimeMs),
      order: ++seq,
    });
  };

  for (const appData of findAppDataDirs()) {
    const convDir = join(appData, 'brain', conv);
    if (!existsSync(convDir)) continue;

    const walkBrain = (dir, depth) => {
      if (depth > 3) return;
      let entries;
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = join(dir, e.name);
        if (e.isDirectory()) walkBrain(full, depth + 1);
        else if (e.isFile() && extname(e.name).toLowerCase() === '.stl') addStl(full);
      }
    };
    walkBrain(convDir, 0);

    const trPath = join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
    const st = safeStat(trPath);
    if (st && st.isFile()) {
      const key = `${st.mtimeMs}:${st.size}`;
      let cached = transcriptCache.get(trPath);
      if (!cached || cached.key !== key) {
        const text = readTailText(trPath).replace(/\\\//g, '/').replace(/\\n/g, '\n');
        const stlPaths = [];
        const projMatches = [];
        let m;
        const stlRe = /(\/[^\s"'`<>|(){}\[\]\\;,?=&]+\.stl)\b/gi;
        while ((m = stlRe.exec(text)) !== null) stlPaths.push(m[1]);
        const outDirRe = /(\/[^\s"'`<>|(){}\[\]\\;,?=&]*\/3d-output)(?:\/project\.(?:html|3mf)|\b)/gi;
        while ((m = outDirRe.exec(text)) !== null) projMatches.push(m[1]);
        cached = { key, stlPaths, projMatches };
        transcriptCache.set(trPath, cached);
      }
      for (const p of cached.projMatches) recordProject(p);
      for (const p of cached.stlPaths) addStl(p);
    }
  }

  // Newest mentioned project dir first
  projectDirs.reverse();
  const stlFiles = [...stlByReal.values()]
    .sort((a, b) => b.order - a.order || b.mtimeMs - a.mtimeMs)
    .map(({ order, ...rest }) => rest);

  return { projectDirs, stlFiles };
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

app.api('/api/project-state', (data) => {
  const conv = data.conversationId || app.config.conversationId || '';
  const reqProject = typeof data.project === 'string' ? data.project : '';
  const reqFile = typeof data.file === 'string' ? data.file : '';

  const ctx = extractConversationContext(conv);

  // Determine active 3d-output directory (explicit ?project= > inferred from ?file= > latest in conversation)
  const projectDir =
    inferProjectOutputDir(reqProject) ||
    inferProjectOutputDir(reqFile) ||
    ctx.projectDirs[0] ||
    null;

  const projectName = projectDir
    ? (basename(projectDir) === '3d-output' ? basename(dirname(projectDir)) : basename(projectDir))
    : null;

  const htmlPath = projectDir ? join(projectDir, 'project.html') : null;
  const htmlStat = htmlPath ? safeStat(htmlPath) : null;
  const hasWalkthrough = Boolean(htmlStat && htmlStat.isFile() && htmlStat.size <= MAX_HTML_BYTES);
  const walkthroughMtime = hasWalkthrough ? Math.floor(htmlStat.mtimeMs) : 0;

  const plate3mfPath = projectDir ? join(projectDir, 'project.3mf') : null;
  const plate3mfStat = plate3mfPath ? safeStat(plate3mfPath) : null;
  const has3mf = Boolean(plate3mfStat && plate3mfStat.isFile() && plate3mfStat.size <= MAX_3MF_BYTES);
  const plate3mfMtime = has3mf ? Math.floor(plate3mfStat.mtimeMs) : 0;
  const plate3mfSize = has3mf ? plate3mfStat.size : 0;

  const files = [];
  const seen = new Set();
  const pushFile = (f) => {
    if (f && !seen.has(f.path)) {
      seen.add(f.path);
      files.push(f);
    }
  };

  // If a project 3d-output dir is active, list all parts in 3d-output/stl/ first in natural order
  if (projectDir) {
    for (const f of listProjectStls(projectDir)) pushFile(f);
  }

  // Also ensure any explicitly requested ?file= is present
  if (reqFile) {
    const checked = validateStlPath(reqFile);
    if (checked) {
      pushFile({
        path: checked.real,
        name: basename(checked.real),
        dir: basename(dirname(checked.real)),
        size: checked.st.size,
        mtimeMs: Math.floor(checked.st.mtimeMs),
      });
    }
  }

  // Fallback to standalone conversation STLs only if no project output dir is active
  if (!projectDir) {
    for (const f of ctx.stlFiles) pushFile(f);
  }

  const etag = [
    projectDir || '',
    walkthroughMtime,
    `${has3mf ? 1 : 0}:${plate3mfMtime}:${plate3mfSize}`,
    ...files.map((f) => `${f.path}:${f.mtimeMs}:${f.size}:${f.isCots ? 1 : 0}`),
  ].join('|');

  if (data.etag && data.etag === etag) {
    return { conversationId: conv || null, unchanged: true, etag };
  }

  return {
    conversationId: conv || null,
    projectDir,
    projectName,
    hasWalkthrough,
    walkthroughMtime,
    has3mf,
    plate3mfMtime,
    plate3mfSize,
    plate3mfPath: has3mf ? plate3mfPath : null,
    files,
    etag,
  };
}, 'GET');

// Backward-compatible alias
app.api('/api/conversation-files', (data) => {
  const conv = data.conversationId || app.config.conversationId || '';
  const ctx = extractConversationContext(conv);
  return { conversationId: conv || null, files: ctx.stlFiles };
}, 'GET');

app.api('/api/project-html', (data) => {
  const dir = inferProjectOutputDir(data.dir);
  if (!dir) return new Response('Project directory not found', { status: 404 });
  const htmlPath = join(dir, 'project.html');
  const st = safeStat(htmlPath);
  if (!st || !st.isFile() || st.size > MAX_HTML_BYTES) {
    return new Response('project.html not found', { status: 404 });
  }
  return new Response(readFileSync(htmlPath, 'utf-8'), {
    contentType: 'text/html; charset=utf-8',
    headers: { 'Cache-Control': 'no-store' },
  });
}, 'GET');

app.api('/api/project-3mf', (data) => {
  const dir = inferProjectOutputDir(data.dir);
  if (!dir) return new Response('Project directory not found', { status: 404 });
  const plateNum = Math.round(Number(data?.plate || 0));
  const candidateName = plateNum >= 1 && existsSync(join(dir, `plate_${plateNum}.3mf`))
    ? `plate_${plateNum}.3mf`
    : 'project.3mf';
  const p3mf = join(dir, candidateName);
  const real = safeRealpath(p3mf);
  if (!real || !isAllowedPath(real)) return new Response('project.3mf not found', { status: 404 });
  const st = safeStat(real);
  if (!st || !st.isFile() || st.size > MAX_3MF_BYTES) {
    return new Response('project.3mf not found', { status: 404 });
  }
  return new Response(readFileSync(real), {
    contentType: 'model/3mf',
    headers: {
      'Cache-Control': 'no-store',
      'X-3MF-File': basename(real),
      'X-3MF-Mtime': String(Math.floor(st.mtimeMs)),
      'X-3MF-Size': String(st.size),
    },
  });
}, 'GET');

app.api('/api/open-in-slicer', async (data) => {
  const dir = inferProjectOutputDir(data?.dir);
  if (!dir) return new Response('Project directory not found', { status: 404 });
  const plateNum = Math.round(Number(data?.plate || 0));
  const candidateName = plateNum >= 1 && existsSync(join(dir, `plate_${plateNum}.3mf`))
    ? `plate_${plateNum}.3mf`
    : 'project.3mf';
  const p3mf = join(dir, candidateName);
  const real = safeRealpath(p3mf);
  if (!real || !isAllowedPath(real)) return new Response(`${candidateName} not found`, { status: 404 });
  const st = safeStat(real);
  if (!st || !st.isFile()) return new Response(`${candidateName} not found`, { status: 404 });

  await new Promise((resolveOpen, rejectOpen) => {
    const cb = (err) => (err ? rejectOpen(err) : resolveOpen());
    if (process.platform === 'darwin') {
      execFile('open', [real], cb);
    } else if (process.platform === 'win32') {
      execFile('cmd', ['/c', 'start', '', real], cb);
    } else {
      execFile('xdg-open', [real], cb);
    }
  });

  return { ok: true, path: real, fileName: basename(real) };
}, 'POST');

app.api('/api/stl', (data) => {
  let target = typeof data.path === 'string' ? data.path : '';
  // Allow resolving relative paths inside an active 3d-output directory (e.g. `stl/01_base.stl`)
  if (target && !isAbsolute(target) && typeof data.projectDir === 'string') {
    const baseDir = inferProjectOutputDir(data.projectDir);
    if (baseDir) {
      const candidate = resolve(baseDir, target);
      if (candidate.startsWith(baseDir + sep)) {
        target = candidate;
      }
    }
  }

  const checked = validateStlPath(target);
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

app.api('/api/preferences', () => {
  return { ok: true, preferences: readUserPreferences() };
}, 'GET');

app.api('/api/preferences', (data) => {
  try {
    const saved = writeUserPreferences(data || {});
    return { ok: true, preferences: saved };
  } catch (err) {
    return new Response(`Failed to save preferences: ${err.message}`, { status: 500 });
  }
}, 'POST');

// Auto-restart via sidecar `restart_policy: "always"` if main.mjs is updated on disk
const selfPath = fileURLToPath(import.meta.url);
watchFile(selfPath, { interval: 1500 }, (curr, prev) => {
  if (curr.mtimeMs !== prev.mtimeMs) process.exit(0);
});

app.run();
