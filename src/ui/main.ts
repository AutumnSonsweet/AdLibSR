// The page: wires the project page, the viewer, files from anywhere (pick, drop, paste) and the
// language together.

import { sweepDisk } from '../app/disk.ts';
import { EngineHost, probeEngine } from '../app/engine.ts';
import { fetchFile } from '../app/fetch.ts';
import { limitsFor } from '../core/limits.ts';
import { openPicture, prepareToOpen } from '../input/open.ts';
import { coarsePointer } from './dom.ts';
import { Facade, type Sample } from './facade.ts';
import { detectLang, getLang, type Lang, problemText, setLang, t } from './i18n.ts';
import { SizeStore } from './size-picker.ts';
import { type Picture, Viewer } from './viewer.ts';
import './style.css';

const LANG_KEY = 'adlibsr.lang';

function storedLang(): string | null {
  try {
    return localStorage.getItem(LANG_KEY);
  } catch {
    return null;
  }
}

setLang(detectLang(location.search, storedLang(), navigator.languages ?? [navigator.language]));

const { failure, maxTexture } = probeEngine();
const limits = limitsFor({
  coarsePointer: coarsePointer(),
  memory: (navigator as { deviceMemory?: number }).deviceMemory,
  maxTexture,
});
const store = new SizeStore(limits);
const engine = new EngineHost(document.createElement('canvas'), limits);
const fileInput = Object.assign(document.createElement('input'), {
  type: 'file',
  accept: 'image/*,.heic,.heif,.avif',
  hidden: true,
});
const pickFile = () => {
  fileInput.value = '';
  fileInput.click();
};

const viewer = new Viewer(engine, store, {
  pickFile,
  close: () => closeViewer(),
  drop: (f) => void openFile(f, f.name),
});

const facade = new Facade(store, {
  pickFile,
  upscale: () => {
    if (viewer.hasPicture) {
      if (viewer.reopen()) pushViewerState();
    } else pickFile();
  },
  sample: (sample) => void openSample(sample),
  toggleLang: () => applyLang(getLang() === 'zh' ? 'en' : 'zh'),
});

document.body.append(facade.el, viewer.el, fileInput);

function applyLang(lang: Lang): void {
  setLang(lang);
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = t('pageTitle');
  facade.relabel();
  viewer.relabel();
}

/** Tell the user, wherever they are looking; `plain` when it is not a problem. */
function say(text: string | null, plain = false): void {
  (viewer.isOpen ? viewer : facade).say(text, plain);
}

let opening = 0;

/** Open a file, or one on its way: null if it does not come. */
async function openFile(
  file: Blob | Promise<Blob | null>,
  name: string,
  spot?: Picture['spot'],
): Promise<void> {
  // (The demo box says why; files can be dropped and pasted anywhere on the page.)
  if (failure) return facade.showMessage();
  const ticket = ++opening;
  say(null);
  // A large picture takes a few seconds, and so does a slow connection.
  const slow = setTimeout(() => say(t('opening'), true), 250);
  const blob = await file;
  const loaded = blob && (await openPicture(blob, name, limits));
  clearTimeout(slow);
  if (ticket !== opening) return;
  say(null);
  if (!loaded?.ok) {
    say(loaded ? problemText(loaded.problem) : t('sampleFailed'));
    return;
  }
  if (!viewer.isOpen) pushViewerState();
  await viewer.open({ name, source: loaded.source, notes: loaded.notes, spot });
}

function openSample({ url, name, spot }: Sample): Promise<void> {
  const file = fetchFile(url).catch(() => null);
  return openFile(file, name, spot);
}

// The viewer is a history entry, so the back button closes it.
function pushViewerState(): void {
  if (history.state?.viewer) return;
  history.pushState({ viewer: true }, '');
}

function closeViewer(): void {
  if (history.state?.viewer) history.back();
  else viewer.hide();
}

window.addEventListener('popstate', () => {
  if (!history.state?.viewer && viewer.isOpen) viewer.hide();
});

fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) void openFile(f, f.name);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && viewer.isOpen && !e.defaultPrevented) closeViewer();
});

document.addEventListener('paste', (e) => {
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const items = e.clipboardData?.items ?? [];
  for (const item of items) {
    const f = item.kind === 'file' ? item.getAsFile() : null;
    if (f) {
      e.preventDefault();
      void openFile(f, f.name || 'pasted.png');
      return;
    }
  }
});

// Files dropped anywhere on the page open; the demo box shows that it will take them.
let depth = 0;
const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e) || viewer.isOpen) return;
  depth++;
  facade.setDragging(true);
});
window.addEventListener('dragleave', () => {
  depth = Math.max(0, depth - 1);
  if (!depth) facade.setDragging(false);
});
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  if (viewer.isOpen) return;
  e.preventDefault();
  depth = 0;
  facade.setDragging(false);
  const f = e.dataTransfer?.files[0];
  if (f) void openFile(f, f.name);
});

applyLang(getLang());

if (import.meta.env.DEV) Object.assign(window, { adlibsr: { engine, viewer, store } });

prepareToOpen();
void sweepDisk();

if (failure) facade.disable(failure === 'no-webgl2' ? 'noWebgl2' : 'noFloat');
else void facade.renderTeaser(engine, () => viewer.isWorking);
