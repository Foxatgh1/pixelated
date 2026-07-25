// ─────────────────────────────────────────────────────────────────────────────
// IMAGE PROCESSING  (framework-agnostic — no DOM references here)
// ─────────────────────────────────────────────────────────────────────────────

// Sentinel value for transparent pixels — safe since max palette size is 64
const TRANSPARENT = 255;

/**
 * Returns an array of pixelIndices to paint for a given brush centered at centerIdx.
 * Odd sizes are centered; even sizes start at the cursor (Aseprite convention).
 */
function getBrushPixels(centerIdx, size, gridW, gridH) {
  if (size === 1) return [centerIdx];
  const cx = centerIdx % gridW;
  const cy = Math.floor(centerIdx / gridW);
  const offset = Math.floor((size - 1) / 2);
  const pixels = [];
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const nx = cx - offset + dx;
      const ny = cy - offset + dy;
      if (nx >= 0 && nx < gridW && ny >= 0 && ny < gridH) {
        pixels.push(ny * gridW + nx);
      }
    }
  }
  return pixels;
}

/**
 * Resize an ImageData to targetW × targetH using nearest-neighbor sampling.
 * Returns a new ImageData at the target dimensions.
 */
function resizeNearest(srcData, srcW, srcH, targetW, targetH) {
  const out = new ImageData(targetW, targetH);
  const xRatio = srcW / targetW;
  const yRatio = srcH / targetH;
  for (let y = 0; y < targetH; y++) {
    for (let x = 0; x < targetW; x++) {
      const srcX = Math.floor(x * xRatio);
      const srcY = Math.floor(y * yRatio);
      const srcIdx = (srcY * srcW + srcX) * 4;
      const dstIdx = (y * targetW + x) * 4;
      out.data[dstIdx]     = srcData.data[srcIdx];
      out.data[dstIdx + 1] = srcData.data[srcIdx + 1];
      out.data[dstIdx + 2] = srcData.data[srcIdx + 2];
      out.data[dstIdx + 3] = srcData.data[srcIdx + 3];
    }
  }
  return out;
}

/**
 * Extract all unique [r,g,b] colors from an ImageData (ignores transparent pixels).
 */
function extractColors(imageData) {
  const pixels = [];
  for (let i = 0; i < imageData.data.length; i += 4) {
    if (imageData.data[i + 3] > 127) {
      pixels.push([imageData.data[i], imageData.data[i + 1], imageData.data[i + 2]]);
    }
  }
  return pixels;
}

/**
 * Median-cut color quantization.
 * @param {number[][]} pixels  Array of [r,g,b] triples
 * @param {number}     count   Target palette size
 * @returns {number[][]}       Array of [r,g,b] palette entries
 */
function medianCut(pixels, count) {
  if (pixels.length === 0) return [[0, 0, 0]];

  function bucket(pixels) {
    // Find channel with greatest range
    let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
    for (const [r, g, b] of pixels) {
      if (r < minR) minR = r; if (r > maxR) maxR = r;
      if (g < minG) minG = g; if (g > maxG) maxG = g;
      if (b < minB) minB = b; if (b > maxB) maxB = b;
    }
    const rangeR = maxR - minR, rangeG = maxG - minG, rangeB = maxB - minB;
    let channel = 0;
    if (rangeG > rangeR && rangeG > rangeB) channel = 1;
    else if (rangeB > rangeR && rangeB > rangeG) channel = 2;
    return { pixels, channel };
  }

  function average(pixels) {
    let r = 0, g = 0, b = 0;
    for (const p of pixels) { r += p[0]; g += p[1]; b += p[2]; }
    const n = pixels.length;
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  }

  // Sub-sample if huge
  let sample = pixels;
  if (pixels.length > 10000) {
    const step = Math.floor(pixels.length / 10000);
    sample = pixels.filter((_, i) => i % step === 0);
  }

  let buckets = [sample];

  while (buckets.length < count) {
    // Split the largest bucket
    buckets.sort((a, b) => b.length - a.length);
    const { pixels: px, channel } = bucket(buckets.shift());
    const sorted = [...px].sort((a, b) => a[channel] - b[channel]);
    const mid = Math.floor(sorted.length / 2);
    buckets.push(sorted.slice(0, mid));
    buckets.push(sorted.slice(mid));
    if (buckets.some(b => b.length === 0)) break;
  }

  return buckets.map(average);
}

/**
 * Fixed retro palettes for style presets.
 */
const STYLE_PALETTES = {
  gameboy: [
    [15, 56, 15], [48, 98, 48], [139, 172, 15], [155, 188, 15]
  ],
  nes: [
    [124,124,124],[0,0,252],[0,0,188],[68,40,188],
    [148,0,132],[168,0,32],[168,16,0],[136,20,0],
    [80,48,0],[0,120,0],[0,104,0],[0,88,0],
    [0,64,88],[0,0,0],[0,0,0],[0,0,0],
    [188,188,188],[0,120,248],[0,88,248],[104,68,252],
    [216,0,204],[228,0,88],[248,56,0],[228,92,16],
    [172,124,0],[0,184,0],[0,168,0],[0,168,68],
    [0,136,136],[0,0,0],[0,0,0],[0,0,0],
    [248,248,248],[60,188,252],[104,136,252],[152,120,248],
    [248,120,248],[248,88,152],[248,120,88],[252,160,68],
    [248,184,0],[184,248,24],[88,216,84],[88,248,152],
    [0,232,216],[120,120,120],[0,0,0],[0,0,0],
    [252,252,252],[164,228,252],[184,184,248],[216,184,248],
    [248,184,248],[248,164,192],[240,208,176],[252,224,168],
    [248,216,120],[216,248,120],[184,248,184],[184,248,216],
    [0,252,252],[248,216,248],[0,0,0],[0,0,0]
  ],
  cga: [
    [0,0,0],[85,255,255],[255,85,255],[255,255,255]
  ]
};

/**
 * Map each pixel in an ImageData to the nearest palette color.
 * Returns a flat array of palette indices (one per pixel).
 */
function mapToPalette(imageData, palette) {
  const indices = new Uint8Array(imageData.width * imageData.height);
  for (let i = 0, p = 0; i < imageData.data.length; i += 4, p++) {
    const r = imageData.data[i], g = imageData.data[i + 1], b = imageData.data[i + 2];
    let best = 0, bestDist = Infinity;
    for (let j = 0; j < palette.length; j++) {
      const dr = r - palette[j][0], dg = g - palette[j][1], db = b - palette[j][2];
      const dist = dr*dr + dg*dg + db*db;
      if (dist < bestDist) { bestDist = dist; best = j; }
    }
    indices[p] = best;
  }
  return indices;
}

/**
 * Apply palette indices back to an ImageData (in-place).
 */
function applyPalette(imageData, indices, palette) {
  for (let p = 0; p < indices.length; p++) {
    const i = p * 4;
    if (indices[p] === TRANSPARENT) {
      imageData.data[i] = imageData.data[i+1] = imageData.data[i+2] = imageData.data[i+3] = 0;
    } else {
      const [r, g, b] = palette[indices[p]];
      imageData.data[i]     = r;
      imageData.data[i + 1] = g;
      imageData.data[i + 2] = b;
      imageData.data[i + 3] = 255;
    }
  }
  return imageData;
}

/**
 * Remove palette entries whose RGB distance to an already-kept entry is below
 * `threshold`. Prevents near-duplicate whites/grays from flooding the palette.
 */
function deduplicatePalette(palette, threshold = 18) {
  const kept = [];
  for (const color of palette) {
    const isDup = kept.some(c => {
      const dr = c[0] - color[0], dg = c[1] - color[1], db = c[2] - color[2];
      return (dr*dr + dg*dg + db*db) < threshold * threshold;
    });
    if (!isDup) kept.push(color);
  }
  return kept;
}

/**
 * Convert [r,g,b] to a CSS hex string.
 */
function toHex([r, g, b]) {
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}

/**
 * Parse a CSS hex string to [r,g,b].
 */
function fromHex(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/**
 * Flood-fill on the pixel index array.
 */
function floodFill(indices, w, h, startIdx, targetColor, fillColor) {
  if (targetColor === fillColor) return;
  const stack = [startIdx];
  const visited = new Uint8Array(indices.length);
  while (stack.length) {
    const idx = stack.pop();
    if (idx < 0 || idx >= indices.length || visited[idx] || indices[idx] !== targetColor) continue;
    visited[idx] = 1;
    indices[idx] = fillColor;
    const x = idx % w, y = Math.floor(idx / w);
    if (x > 0)     stack.push(idx - 1);
    if (x < w - 1) stack.push(idx + 1);
    if (y > 0)     stack.push(idx - w);
    if (y < h - 1) stack.push(idx + w);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// UI STATE
// ─────────────────────────────────────────────────────────────────────────────

const state = {
  sourceImage: null,      // HTMLImageElement
  gridSize: 128,
  paletteSize: 16,
  stylePreset: 'none',
  palette: [],            // [[r,g,b], ...]
  frames: [],             // Uint8Array[], one per frame
  currentFrame: 0,        // index into frames
  get pixelIndices() { return this.frames[this.currentFrame]; },
  set pixelIndices(v)  { this.frames[this.currentFrame] = v; },
  selectedColor: 0,       // palette index
  tool: 'pencil',
  brushSize: 1,
  isDrawing: false,
  strokeChanged: false,
  isPanning: false,
  cellSize: 0,
  baseCellSize: 0,
  zoomPct: 100,           // percentage, 50–500
  gridW: 0,               // actual pixel width  (preserves aspect ratio)
  gridH: 0,               // actual pixel height
  projectName: '',        // current project name
  fileHandle: null,       // File System Access API handle for current project
};

// ─────────────────────────────────────────────────────────────────────────────
// DOM REFERENCES
// ─────────────────────────────────────────────────────────────────────────────

const fileInput        = document.getElementById('file-input');
const fileDrop         = document.getElementById('file-drop');
const fileDropText     = document.getElementById('file-drop-text');
const convertBtn              = document.getElementById('convert-btn');
const addFrameFromImageBtn    = document.getElementById('add-frame-from-image-btn');
const startOverBtn            = document.getElementById('start-over-btn');
const sizeGroup        = document.getElementById('size-group');
const paletteSizeGroup = document.getElementById('palette-size-group');
const styleGroup       = document.getElementById('style-group');
const toolGroup        = document.getElementById('tool-group');
const paletteSwatches  = document.getElementById('palette-swatches');
const pixelCanvas      = document.getElementById('pixel-canvas');
const pixelGridWrapper = document.getElementById('pixel-grid-wrapper');
const dropHint         = document.getElementById('drop-hint');
const toolSection      = document.getElementById('tool-section');
const paletteSection   = document.getElementById('palette-display-section');
const exportSection    = document.getElementById('export-section');
const exportNativeBtn    = document.getElementById('export-native-btn');
const exportPreviewBtn   = document.getElementById('export-preview-btn');
const saveProjectBtn     = document.getElementById('save-project-btn');
const loadProjectBtn     = document.getElementById('load-project-btn');
const loadProjectInput   = document.getElementById('load-project-input');
const zoomControl      = document.getElementById('zoom-control');
const zoomSlider       = document.getElementById('zoom-slider');
const zoomLabel        = document.getElementById('zoom-label');
const addColorBtn      = document.getElementById('add-color-btn');
const updateColorBtn        = document.getElementById('update-color-btn');
const replaceColorBtn       = document.getElementById('replace-color-btn');
const deleteColorBtn        = document.getElementById('delete-color-btn');
const replaceModal          = document.getElementById('replace-modal');
const replaceFromSwatch     = document.getElementById('replace-from-swatch');
const replaceTargetSwatches = document.getElementById('replace-target-swatches');
const replaceCancelBtn      = document.getElementById('replace-cancel-btn');
const colorPickerInput = document.getElementById('color-picker-input');
const hexInput         = document.getElementById('hex-input');
const undoBtn          = document.getElementById('undo-btn');
const redoBtn          = document.getElementById('redo-btn');
const gridToggleBtn    = document.getElementById('grid-toggle-btn');
const framesToggleBtn  = document.getElementById('frames-toggle-btn');
const brushSlider      = document.getElementById('brush-slider');
const brushNumber      = document.getElementById('brush-number');
const cursorCanvas     = document.getElementById('cursor-canvas');
const canvasArea       = document.getElementById('canvas-area');

const frameStrip         = document.getElementById('frame-strip');
const frameList          = document.getElementById('frame-list');
const playBtn            = document.getElementById('play-btn');
const fpsInput           = document.getElementById('fps-input');
const loopBtn            = document.getElementById('loop-btn');
const addFrameBtn        = document.getElementById('add-frame-btn');
const duplicateFrameBtn  = document.getElementById('duplicate-frame-btn');
const deleteFrameBtn     = document.getElementById('delete-frame-btn');
const newCanvasBtn    = document.getElementById('new-canvas-btn');
const newCanvasModal  = document.getElementById('new-canvas-modal');
const ncWidth         = document.getElementById('nc-width');
const ncHeight        = document.getElementById('nc-height');
const ncPaletteGroup  = document.getElementById('nc-palette-group');
const ncBgGroup       = document.getElementById('nc-bg-group');
const ncCreateBtn     = document.getElementById('nc-create-btn');
const ncCancelBtn     = document.getElementById('nc-cancel-btn');

// Default tool is pencil — hide system cursor in favour of overlay
pixelCanvas.style.cursor = 'none';

function setProjectActive(active) {
  newCanvasBtn.style.display          = active ? 'none' : '';
  convertBtn.style.display            = active ? 'none' : '';
  addFrameFromImageBtn.style.display  = active ? ''     : 'none';
  startOverBtn.style.display          = active ? ''     : 'none';
}

startOverBtn.addEventListener('click', () => {
  if (!confirm('Start a new project? All unsaved progress will be lost.')) return;

  // Reset state
  state.frames       = [];
  state.currentFrame = 0;
  state.palette      = [];
  state.gridW        = 0;
  state.gridH        = 0;
  state.projectName  = '';
  state.fileHandle   = null;
  state.sourceImage  = null;
  fileDropText.textContent = 'Click or drag an image here';
  convertBtn.disabled = true;
  addFrameFromImageBtn.disabled = true;

  // Reset UI
  setProjectActive(false);
  updateProjectTitle();
  dropHint.style.display         = '';
  pixelGridWrapper.style.display = 'none';
  zoomControl.style.display      = 'none';
  frameStrip.style.display       = 'none';
  toolSection.style.display      = 'none';
  paletteSection.style.display   = 'none';
  exportSection.style.display    = 'none';

  localStorage.removeItem(AUTOSAVE_KEY);
});

// ─────────────────────────────────────────────────────────────────────────────
// AUTO-SAVE / AUTO-LOAD  (localStorage)
// ─────────────────────────────────────────────────────────────────────────────

const AUTOSAVE_KEY = 'pixelsprite_autosave';

function autoSave() {
  if (!state.frames.length) return;
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({
      version: 2,
      gridW: state.gridW,
      gridH: state.gridH,
      palette: state.palette,
      frames: state.frames.map(f => Array.from(f)),
      currentFrame: state.currentFrame,
      projectName: state.projectName,
    }));
  } catch (e) {
    // localStorage full or unavailable — fail silently
  }
}

const projectNameTag = document.getElementById('project-name-tag');

function updateProjectTitle() {
  if (state.projectName) {
    projectNameTag.textContent = state.projectName;
    projectNameTag.style.display = '';
  } else {
    projectNameTag.style.display = 'none';
  }
}

projectNameTag.addEventListener('click', () => {
  const input = document.createElement('input');
  input.id = 'project-name-input';
  input.value = state.projectName;
  input.style.width = Math.max(120, projectNameTag.offsetWidth) + 'px';
  projectNameTag.replaceWith(input);
  input.focus();
  input.select();

  function commit() {
    const name = input.value.trim();
    state.projectName = name || state.projectName;
    input.replaceWith(projectNameTag);
    updateProjectTitle();
    autoSave();
  }

  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input.value = state.projectName; input.blur(); }
  });
});

function restoreProject(project) {
  state.gridW        = project.gridW;
  state.gridH        = project.gridH;
  state.palette      = project.palette;
  // Support both v1 (pixelIndices) and v2 (frames)
  state.frames       = project.frames
    ? project.frames.map(f => new Uint8Array(f))
    : [new Uint8Array(project.pixelIndices)];
  state.currentFrame = Math.min(project.currentFrame || 0, state.frames.length - 1);
  state.selectedColor = 0;
  state.baseCellSize  = 0;
  state.projectName   = project.projectName || '';
  state.fileHandle    = null;

  updateProjectTitle();
  renderCanvas();
  renderPalette();
  renderFrameStrip();
  resetHistory();

  toolSection.style.display      = '';
  paletteSection.style.display   = '';
  exportSection.style.display    = '';
  zoomControl.style.display      = '';
  frameStrip.style.display       = '';
  dropHint.style.display         = 'none';
  pixelGridWrapper.style.display = '';
  setProjectActive(true);
}

function autoLoad() {
  try {
    const saved = localStorage.getItem(AUTOSAVE_KEY);
    if (!saved) return;
    const project = JSON.parse(saved);
    if (!project.gridW || !project.gridH || !project.palette || (!project.pixelIndices && !project.frames)) return;
    restoreProject(project);
  } catch (e) {
    // Corrupt data — fail silently
  }
}

// ── History ──────────────────────────────────────────────────────────────────
const MAX_HISTORY = 50;
let historyStack = [];
let historyIndex = -1;

function snapshotState() {
  return {
    frames: state.frames.map(f => f.slice()),
    currentFrame: state.currentFrame,
    palette: state.palette.map(c => [...c]),
  };
}

function restoreSnapshot(snap) {
  state.frames = snap.frames.map(f => f.slice());
  state.currentFrame = snap.currentFrame;
  state.palette = snap.palette.map(c => [...c]);
  state.selectedColor = Math.min(state.selectedColor, state.palette.length - 1);
  renderCanvas();
  renderGrid();
  renderPalette();
  renderFrameStrip();
}

function pushHistory() {
  historyStack = historyStack.slice(0, historyIndex + 1);
  historyStack.push(snapshotState());
  if (historyStack.length > MAX_HISTORY) historyStack.shift();
  historyIndex = historyStack.length - 1;
  updateHistoryButtons();
  autoSave();
}

function undo() {
  if (historyIndex <= 0) return;
  historyIndex--;
  restoreSnapshot(historyStack[historyIndex]);
  updateHistoryButtons();
}

function redo() {
  if (historyIndex >= historyStack.length - 1) return;
  historyIndex++;
  restoreSnapshot(historyStack[historyIndex]);
  updateHistoryButtons();
}

function updateHistoryButtons() {
  undoBtn.disabled = historyIndex <= 0;
  redoBtn.disabled = historyIndex >= historyStack.length - 1;
}

function resetHistory() {
  historyStack = [snapshotState()];
  historyIndex = 0;
  updateHistoryButtons();
  autoSave();
}

// ─────────────────────────────────────────────────────────────────────────────
// OPTION BUTTON GROUPS
// ─────────────────────────────────────────────────────────────────────────────

function bindOptionGroup(groupEl, onChange) {
  groupEl.addEventListener('click', e => {
    const btn = e.target.closest('.option-btn');
    if (!btn) return;
    groupEl.querySelectorAll('.option-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    onChange(btn.dataset.value);
  });
}

bindOptionGroup(sizeGroup, v => { state.gridSize = parseInt(v); });
bindOptionGroup(paletteSizeGroup, v => { state.paletteSize = parseInt(v); });
bindOptionGroup(styleGroup, v => { state.stylePreset = v; });
bindOptionGroup(toolGroup, v => setTool(v));

function setBrushSize(val) {
  const n = Math.max(1, Math.min(64, parseInt(val) || 1));
  state.brushSize = n;
  brushSlider.value = n;
  brushNumber.value = n;
}

brushSlider.addEventListener('input', () => setBrushSize(brushSlider.value));
brushNumber.addEventListener('input', () => setBrushSize(brushNumber.value));

// ─────────────────────────────────────────────────────────────────────────────
// FILE INPUT
// ─────────────────────────────────────────────────────────────────────────────

fileInput.addEventListener('change', e => {
  const file = e.target.files[0];
  if (file) loadFile(file);
});

fileDrop.addEventListener('dragover', e => {
  e.preventDefault();
  fileDrop.classList.add('drag-over');
});
fileDrop.addEventListener('dragleave', () => fileDrop.classList.remove('drag-over'));
fileDrop.addEventListener('drop', e => {
  e.preventDefault();
  fileDrop.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file && file.type.startsWith('image/')) loadFile(file);
});

function loadFile(file) {
  const reader = new FileReader();
  reader.onload = ev => {
    const img = new Image();
    img.onload = () => {
      state.sourceImage = img;
      fileDropText.textContent = file.name;
      convertBtn.disabled = false;
      addFrameFromImageBtn.disabled = false;
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

// ─────────────────────────────────────────────────────────────────────────────
// CONVERT
// ─────────────────────────────────────────────────────────────────────────────

convertBtn.addEventListener('click', runConvert);

// ── Frame fit helpers ─────────────────────────────────────────────────────────

function fitImageData(srcData, srcW, srcH, targetW, targetH) {
  const scale = Math.min(targetW / srcW, targetH / srcH);
  const fitW = Math.round(srcW * scale);
  const fitH = Math.round(srcH * scale);
  const resized = resizeNearest(srcData, srcW, srcH, fitW, fitH);
  const out = new ImageData(targetW, targetH); // transparent by default
  const dx = Math.floor((targetW - fitW) / 2);
  const dy = Math.floor((targetH - fitH) / 2);
  for (let y = 0; y < fitH; y++) {
    for (let x = 0; x < fitW; x++) {
      const si = (y * fitW + x) * 4;
      const di = ((dy + y) * targetW + (dx + x)) * 4;
      out.data[di]     = resized.data[si];
      out.data[di + 1] = resized.data[si + 1];
      out.data[di + 2] = resized.data[si + 2];
      out.data[di + 3] = resized.data[si + 3];
    }
  }
  return out;
}

function cropImageData(srcData, srcW, srcH, targetW, targetH, anchor) {
  const scale = Math.max(targetW / srcW, targetH / srcH);
  const coverW = Math.round(srcW * scale);
  const coverH = Math.round(srcH * scale);
  const resized = resizeNearest(srcData, srcW, srcH, coverW, coverH);
  const [av, ah] = [anchor[0], anchor[1]];
  const ox = ah === 'l' ? 0 : ah === 'c' ? Math.floor((coverW - targetW) / 2) : coverW - targetW;
  const oy = av === 't' ? 0 : av === 'm' ? Math.floor((coverH - targetH) / 2) : coverH - targetH;
  const out = new ImageData(targetW, targetH);
  for (let y = 0; y < targetH; y++) {
    for (let x = 0; x < targetW; x++) {
      const si = ((y + oy) * coverW + (x + ox)) * 4;
      const di = (y * targetW + x) * 4;
      out.data[di]     = resized.data[si];
      out.data[di + 1] = resized.data[si + 1];
      out.data[di + 2] = resized.data[si + 2];
      out.data[di + 3] = resized.data[si + 3];
    }
  }
  return out;
}

// ── Frame fit modal ───────────────────────────────────────────────────────────

const frameFitModal       = document.getElementById('frame-fit-modal');
const frameFitDesc        = document.getElementById('frame-fit-desc');
const frameFitGroup       = document.getElementById('frame-fit-group');
const frameFitAnchorField = document.getElementById('frame-fit-anchor-field');
const frameFitAnchorGrid  = document.getElementById('frame-fit-anchor-grid');
const frameFitApplyBtn    = document.getElementById('frame-fit-apply-btn');
const frameFitCancelBtn   = document.getElementById('frame-fit-cancel-btn');

let frameFitMode   = 'fit';
let frameFitAnchor = 'mc';
let pendingSrcData = null;
let pendingSrcW    = 0;
let pendingSrcH    = 0;

bindOptionGroup(frameFitGroup, v => {
  frameFitMode = v;
  frameFitAnchorField.style.display = v === 'crop' ? '' : 'none';
});

frameFitAnchorGrid.addEventListener('click', e => {
  const btn = e.target.closest('.anchor-btn');
  if (!btn) return;
  frameFitAnchorGrid.querySelectorAll('.anchor-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  frameFitAnchor = btn.dataset.anchor;
});

frameFitCancelBtn.addEventListener('click', () => { frameFitModal.style.display = 'none'; });
frameFitModal.addEventListener('click', e => {
  if (e.target === frameFitModal) frameFitModal.style.display = 'none';
});

frameFitApplyBtn.addEventListener('click', () => {
  const { gridW, gridH, palette } = state;
  let processed;
  if (frameFitMode === 'stretch') {
    processed = resizeNearest(pendingSrcData, pendingSrcW, pendingSrcH, gridW, gridH);
  } else if (frameFitMode === 'fit') {
    processed = fitImageData(pendingSrcData, pendingSrcW, pendingSrcH, gridW, gridH);
  } else {
    processed = cropImageData(pendingSrcData, pendingSrcW, pendingSrcH, gridW, gridH, frameFitAnchor);
  }
  const indices = mapToPalette(processed, palette);
  state.frames.push(indices);
  pushHistory();
  switchFrame(state.frames.length - 1);
  frameFitModal.style.display = 'none';
});

// ── Add as Frame button ───────────────────────────────────────────────────────

addFrameFromImageBtn.addEventListener('click', () => {
  const { sourceImage, gridW, gridH, palette } = state;
  if (!sourceImage || !state.frames.length) return;

  const offscreen = document.createElement('canvas');
  offscreen.width  = sourceImage.naturalWidth;
  offscreen.height = sourceImage.naturalHeight;
  const ctx = offscreen.getContext('2d');
  ctx.drawImage(sourceImage, 0, 0);
  const srcData = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
  const srcW = offscreen.width, srcH = offscreen.height;

  // Check if aspect ratios differ significantly
  const srcAsp = srcW / srcH;
  const tgtAsp = gridW / gridH;

  if (Math.abs(srcAsp - tgtAsp) < 0.01) {
    // Dimensions match — add directly
    const indices = mapToPalette(resizeNearest(srcData, srcW, srcH, gridW, gridH), palette);
    state.frames.push(indices);
    pushHistory();
    switchFrame(state.frames.length - 1);
  } else {
    // Mismatch — show modal
    pendingSrcData = srcData;
    pendingSrcW    = srcW;
    pendingSrcH    = srcH;
    frameFitDesc.textContent =
      `Image is ${srcW}×${srcH} but canvas is ${gridW}×${gridH}. Choose how to fit it:`;
    // Reset modal state
    frameFitMode = 'fit';
    frameFitAnchor = 'mc';
    frameFitGroup.querySelectorAll('.option-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.value === 'fit'));
    frameFitAnchorGrid.querySelectorAll('.anchor-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.anchor === 'mc'));
    frameFitAnchorField.style.display = 'none';
    frameFitModal.style.display = 'flex';
  }
});

function runConvert() {
  const { sourceImage, gridSize, paletteSize, stylePreset } = state;
  if (!sourceImage) return;

  // 1. Draw source image to an offscreen canvas at native size
  const offscreen = document.createElement('canvas');
  offscreen.width  = sourceImage.naturalWidth;
  offscreen.height = sourceImage.naturalHeight;
  const ctx = offscreen.getContext('2d');
  ctx.drawImage(sourceImage, 0, 0);
  const srcData = ctx.getImageData(0, 0, offscreen.width, offscreen.height);

  // 2. Compute grid dimensions that preserve the source aspect ratio.
  //    gridSize is the max dimension; the other dimension scales proportionally.
  const aspect = sourceImage.naturalWidth / sourceImage.naturalHeight;
  let gridW, gridH;
  if (aspect >= 1) {
    gridW = gridSize;
    gridH = Math.max(1, Math.round(gridSize / aspect));
  } else {
    gridH = gridSize;
    gridW = Math.max(1, Math.round(gridSize * aspect));
  }
  state.gridW = gridW;
  state.gridH = gridH;

  // 3. Nearest-neighbor resize to computed dimensions
  const resized = resizeNearest(srcData, offscreen.width, offscreen.height, gridW, gridH);

  // 3. Build palette
  let palette;
  if (stylePreset !== 'none' && STYLE_PALETTES[stylePreset]) {
    palette = STYLE_PALETTES[stylePreset];
  } else {
    const pixels = extractColors(resized);
    palette = deduplicatePalette(medianCut(pixels, paletteSize));
  }
  // Clamp palette to requested size
  palette = palette.slice(0, paletteSize);

  // 4. Map pixels to palette
  const indices = mapToPalette(resized, palette);

  // Save to state
  state.palette      = palette;
  state.frames       = [indices];
  state.currentFrame = 0;
  state.selectedColor = 0;
  state.baseCellSize = 0;
  state.projectName = fileDropText.textContent !== 'Click or drag an image here'
    ? fileDropText.textContent.replace(/\.[^.]+$/, '')
    : 'New Project';
  state.fileHandle = null;
  updateProjectTitle();

  // 5. Render
  renderCanvas();
  renderGrid();
  renderPalette();
  renderFrameStrip();

  resetHistory();

  // Show secondary UI
  toolSection.style.display = '';
  paletteSection.style.display = '';
  exportSection.style.display = '';
  zoomControl.style.display = '';
  frameStrip.style.display       = '';
  dropHint.style.display         = 'none';
  pixelGridWrapper.style.display = '';
  setProjectActive(true);
}

// ─────────────────────────────────────────────────────────────────────────────
// CANVAS RENDERER
// ─────────────────────────────────────────────────────────────────────────────

function renderCanvas() {
  const { gridW, gridH } = state;
  if (state.baseCellSize === 0) {
    const displaySize = Math.min(512, window.innerWidth - 280);
    state.baseCellSize = Math.max(1, Math.floor(displaySize / Math.max(gridW, gridH)));
    state.zoomPct = 100;
    zoomSlider.value = 100;
  }
  applyZoom();
}

function applyZoom() {
  const { gridW, gridH, baseCellSize, zoomPct } = state;
  state.cellSize = Math.max(1, Math.round(baseCellSize * zoomPct / 100));
  const cs = state.cellSize;

  // Canvas is sized to actual display resolution — no CSS scaling
  pixelCanvas.width  = gridW * cs;
  pixelCanvas.height = gridH * cs;
  cursorCanvas.width  = gridW * cs;
  cursorCanvas.height = gridH * cs;
  pixelGridWrapper.style.width  = gridW * cs + 'px';
  pixelGridWrapper.style.height = gridH * cs + 'px';

  zoomLabel.textContent = zoomPct + '%';
  drawFullCanvas();
}

function drawFullCanvas() {
  if (!state.pixelIndices) return;
  const { gridW, gridH, palette, pixelIndices, cellSize } = state;
  const ctx = pixelCanvas.getContext('2d');

  // Build native-res image and scale it up — fast even at 512×512
  const native = document.createElement('canvas');
  native.width = gridW;
  native.height = gridH;
  const nCtx = native.getContext('2d');
  const imgData = nCtx.createImageData(gridW, gridH);
  applyPalette(imgData, pixelIndices, palette);
  nCtx.putImageData(imgData, 0, 0);

  ctx.clearRect(0, 0, pixelCanvas.width, pixelCanvas.height);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(native, 0, 0, gridW * cellSize, gridH * cellSize);

  if (gridVisible) drawGridLines();

  // Draw floating selection on top (only on the frame it belongs to)
  if (floatingSelection && state.currentFrame === selectionFrame) {
    const { w, h, pixels, posX, posY } = floatingSelection;
    const selNative = document.createElement('canvas');
    selNative.width = w; selNative.height = h;
    const sCtx = selNative.getContext('2d');
    const selImg = sCtx.createImageData(w, h);
    applyPalette(selImg, pixels, palette);
    sCtx.putImageData(selImg, 0, 0);
    ctx.drawImage(selNative, posX * cellSize, posY * cellSize, w * cellSize, h * cellSize);
    drawSelectionBorder();
  }
}

function drawGridLines() {
  const { gridW, gridH, cellSize } = state;
  const ctx = pixelCanvas.getContext('2d');
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let x = 0; x <= gridW; x++) {
    ctx.moveTo(x * cellSize + 0.5, 0);
    ctx.lineTo(x * cellSize + 0.5, gridH * cellSize);
  }
  for (let y = 0; y <= gridH; y++) {
    ctx.moveTo(0, y * cellSize + 0.5);
    ctx.lineTo(gridW * cellSize, y * cellSize + 0.5);
  }
  ctx.stroke();
}

function drawSelectionBorder() {
  if (!floatingSelection || state.currentFrame !== selectionFrame) return;
  const { w, h, posX, posY } = floatingSelection;
  const ctx = cursorCanvas.getContext('2d');
  const cs = state.cellSize;
  ctx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 1;
  ctx.strokeRect(posX * cs + 1.5, posY * cs + 1.5, w * cs - 2, h * cs - 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.strokeRect(posX * cs + 0.5, posY * cs + 0.5, w * cs, h * cs);
  ctx.setLineDash([]);
}

function drawSelectionPreview() {
  if (!isSelectingRect || !selectStart || !selectCurrent) return;
  const cs = state.cellSize;
  const x1 = Math.min(selectStart.x, selectCurrent.x);
  const y1 = Math.min(selectStart.y, selectCurrent.y);
  const x2 = Math.max(selectStart.x, selectCurrent.x);
  const y2 = Math.max(selectStart.y, selectCurrent.y);
  const ctx = cursorCanvas.getContext('2d');
  ctx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x1 * cs + 1.5, y1 * cs + 1.5, (x2 - x1 + 1) * cs - 2, (y2 - y1 + 1) * cs - 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.strokeRect(x1 * cs + 0.5, y1 * cs + 0.5, (x2 - x1 + 1) * cs, (y2 - y1 + 1) * cs);
  ctx.setLineDash([]);
}

// renderGrid kept as alias so existing call sites work unchanged
function renderGrid() { drawFullCanvas(); }

// ─────────────────────────────────────────────────────────────────────────────
// BRUSH CURSOR OVERLAY
// ─────────────────────────────────────────────────────────────────────────────

function drawCursorOverlay(clientX, clientY) {
  const { gridW, gridH, cellSize, brushSize, tool } = state;
  const ctx = cursorCanvas.getContext('2d');
  ctx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);

  if (!state.pixelIndices) return;
  if (tool !== 'pencil' && tool !== 'eraser') return;

  const rect = cursorCanvas.getBoundingClientRect();
  const cx = Math.floor((clientX - rect.left) / cellSize);
  const cy = Math.floor((clientY - rect.top) / cellSize);
  if (cx < 0 || cx >= gridW || cy < 0 || cy >= gridH) return;

  const offset = Math.floor((brushSize - 1) / 2);
  const px = (cx - offset) * cellSize;
  const py = (cy - offset) * cellSize;
  const sz = brushSize * cellSize;

  // White border + dark inner border for visibility on any background
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.strokeRect(px + 1.5, py + 1.5, sz - 2, sz - 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.strokeRect(px + 0.5, py + 0.5, sz, sz);
}

function clearCursorOverlay() {
  const ctx = cursorCanvas.getContext('2d');
  ctx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);
}

pixelCanvas.addEventListener('mousemove', e => drawCursorOverlay(e.clientX, e.clientY));
pixelCanvas.addEventListener('mouseleave', clearCursorOverlay);

// ─────────────────────────────────────────────────────────────────────────────
// PIXEL CANVAS INTERACTION
// ─────────────────────────────────────────────────────────────────────────────

function mergeFloatingSelection() {
  if (!floatingSelection) return;
  const { w, h, pixels, posX, posY } = floatingSelection;
  // Stamp onto whichever frame is currently active
  const target = state.frames[state.currentFrame];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = posX + x, ny = posY + y;
      if (nx < 0 || nx >= state.gridW || ny < 0 || ny >= state.gridH) continue;
      const p = pixels[y * w + x];
      if (p !== TRANSPARENT) target[ny * state.gridW + nx] = p;
    }
  }
  floatingSelection = null;
  selectionFrame    = -1;
  pushHistory();
  updateCurrentFrameThumbnail();
  drawFullCanvas();
  clearCursorOverlay();
}

const selectionMenu      = document.getElementById('selection-menu');
const selectionStampBtn  = document.getElementById('selection-stamp-btn');
const selectionCancelBtn = document.getElementById('selection-cancel-btn');

function showSelectionMenu(clientX, clientY) {
  selectionMenu.style.left    = clientX + 'px';
  selectionMenu.style.top     = clientY + 'px';
  selectionMenu.style.display = 'flex';
}

function hideSelectionMenu() {
  selectionMenu.style.display = 'none';
}

selectionStampBtn.addEventListener('click', () => {
  hideSelectionMenu();
  mergeFloatingSelection();
});

selectionCancelBtn.addEventListener('click', () => {
  hideSelectionMenu();
  cancelFloatingSelection();
});

// Hide menu when clicking anywhere else
document.addEventListener('click', e => {
  if (!selectionMenu.contains(e.target)) hideSelectionMenu();
});

pixelCanvas.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (!floatingSelection) return;
  // Show menu on originating frame (inside selection) or on any other frame
  if (state.currentFrame === selectionFrame) {
    const { x, y } = pixelCoordsFromEvent(e);
    if (insideFloatingSelection(x, y)) showSelectionMenu(e.clientX, e.clientY);
  } else {
    // On a different frame — offer to stamp here
    showSelectionMenu(e.clientX, e.clientY);
  }
});

function cancelFloatingSelection() {
  floatingSelection  = null;
  isSelectingRect    = false;
  selectStart        = null;
  selectCurrent      = null;
  isDraggingFloat    = false;
  drawFullCanvas();
  clearCursorOverlay();
}

function pixelCoordsFromEvent(e) {
  const rect = pixelCanvas.getBoundingClientRect();
  return {
    x: Math.floor((e.clientX - rect.left) / state.cellSize),
    y: Math.floor((e.clientY - rect.top)  / state.cellSize),
  };
}

function insideFloatingSelection(px, py) {
  if (!floatingSelection) return false;
  const { w, h, posX, posY } = floatingSelection;
  return px >= posX && px < posX + w && py >= posY && py < posY + h;
}

pixelCanvas.addEventListener('mousedown', e => {
  if (state.isPanning) return;

  if (state.tool === 'select') {
    const { x, y } = pixelCoordsFromEvent(e);

    hideSelectionMenu();
    if (floatingSelection) {
      if (state.currentFrame === selectionFrame && insideFloatingSelection(x, y)) {
        // Start dragging the floating selection
        isDraggingFloat = true;
        floatDragStart  = { mouseX: x, mouseY: y, posX: floatingSelection.posX, posY: floatingSelection.posY };
      }
      // Click outside while floating → do nothing, selection persists
    } else {
      // Start drawing selection rect
      isSelectingRect = true;
      selectStart  = { x, y };
      selectCurrent = { x, y };
    }
    return;
  }

  state.isDrawing = true;
  state.strokeChanged = false;
  handlePixelEvent(e);
});

pixelCanvas.addEventListener('mousemove', e => {
  if (state.tool === 'select') {
    const { x, y } = pixelCoordsFromEvent(e);

    if (isDraggingFloat && floatingSelection) {
      const dx = x - floatDragStart.mouseX;
      const dy = y - floatDragStart.mouseY;
      floatingSelection.posX = floatDragStart.posX + dx;
      floatingSelection.posY = floatDragStart.posY + dy;
      drawFullCanvas();
    } else if (isSelectingRect) {
      selectCurrent = { x: Math.max(0, Math.min(state.gridW - 1, x)), y: Math.max(0, Math.min(state.gridH - 1, y)) };
      drawSelectionPreview();
    }

    // Update cursor based on context
    if (floatingSelection && insideFloatingSelection(x, y)) {
      pixelCanvas.style.cursor = 'move';
    } else {
      pixelCanvas.style.cursor = 'crosshair';
    }
    return;
  }

  if (!state.isDrawing) return;
  if (state.tool !== 'pencil' && state.tool !== 'eraser') return;
  handlePixelEvent(e);
});

window.addEventListener('mouseup', e => {
  if (state.tool === 'select') {
    if (isDraggingFloat) {
      isDraggingFloat = false;
      floatDragStart  = null;
    } else if (isSelectingRect && selectStart && selectCurrent) {
      const x1 = Math.min(selectStart.x, selectCurrent.x);
      const y1 = Math.min(selectStart.y, selectCurrent.y);
      const x2 = Math.max(selectStart.x, selectCurrent.x);
      const y2 = Math.max(selectStart.y, selectCurrent.y);
      const w  = x2 - x1 + 1;
      const h  = y2 - y1 + 1;

      if (w > 0 && h > 0) {
        // Copy pixels from canvas into floating selection
        const pixels = new Uint8Array(w * h);
        for (let row = 0; row < h; row++) {
          for (let col = 0; col < w; col++) {
            pixels[row * w + col] = state.pixelIndices[(y1 + row) * state.gridW + (x1 + col)];
          }
        }
        floatingSelection = { w, h, pixels, posX: x1, posY: y1 };
        selectionFrame    = state.currentFrame;
      }

      isSelectingRect = false;
      selectStart     = null;
      selectCurrent   = null;
      drawFullCanvas();
    }
    return;
  }

  if (state.isDrawing && state.strokeChanged) {
    pushHistory();
    updateCurrentFrameThumbnail();
  }
  state.isDrawing = false;
  state.strokeChanged = false;
});

function handlePixelEvent(e) {
  const { gridW, gridH, cellSize, tool, selectedColor, pixelIndices, brushSize } = state;
  const rect = pixelCanvas.getBoundingClientRect();
  const x = Math.floor((e.clientX - rect.left) / cellSize);
  const y = Math.floor((e.clientY - rect.top) / cellSize);
  if (x < 0 || x >= gridW || y < 0 || y >= gridH) return;
  const idx = y * gridW + x;

  if (tool === 'pencil' || tool === 'eraser') {
    const fillValue = tool === 'eraser' ? TRANSPARENT : selectedColor;
    const pixels = getBrushPixels(idx, brushSize, gridW, gridH);
    for (const pidx of pixels) {
      if (pixelIndices[pidx] === fillValue) continue;
      pixelIndices[pidx] = fillValue;
      state.strokeChanged = true;
      syncCanvasPixel(pidx);
    }
  } else if (tool === 'fill') {
    floodFill(pixelIndices, gridW, gridH, idx, pixelIndices[idx], selectedColor);
    pushHistory();
    drawFullCanvas();
    updateCurrentFrameThumbnail();
  } else if (tool === 'fill-erase') {
    if (pixelIndices[idx] === TRANSPARENT) return;
    floodFill(pixelIndices, gridW, gridH, idx, pixelIndices[idx], TRANSPARENT);
    pushHistory();
    drawFullCanvas();
    updateCurrentFrameThumbnail();
  } else if (tool === 'eyedropper') {
    if (pixelIndices[idx] !== TRANSPARENT) {
      state.selectedColor = pixelIndices[idx];
      updateSwatchSelection();
    }
  }
}

/**
 * Repaint a single pixel at display resolution without a full redraw.
 */
function syncCanvasPixel(idx) {
  const { gridW, palette, pixelIndices, cellSize } = state;
  const cx = idx % gridW, cy = Math.floor(idx / gridW);
  const ctx = pixelCanvas.getContext('2d');
  const px = cx * cellSize, py = cy * cellSize;

  ctx.clearRect(px, py, cellSize, cellSize);
  if (pixelIndices[idx] !== TRANSPARENT) {
    const [r, g, b] = palette[pixelIndices[idx]];
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(px, py, cellSize, cellSize);
  }
  if (gridVisible) {
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 0.5;
    ctx.strokeRect(px + 0.5, py + 0.5, cellSize - 1, cellSize - 1);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PALETTE SWATCHES
// ─────────────────────────────────────────────────────────────────────────────

function renderPalette() {
  paletteSwatches.innerHTML = '';
  state.palette.forEach(([r, g, b], i) => {
    const swatch = document.createElement('div');
    swatch.className = 'swatch' + (i === state.selectedColor ? ' selected' : '');
    swatch.style.backgroundColor = `rgb(${r},${g},${b})`;
    swatch.title = toHex([r, g, b]);
    swatch.addEventListener('click', () => {
      state.selectedColor = i;
      updateSwatchSelection();
      // Populate color picker with this swatch's color
      const hex = toHex([r, g, b]);
      colorPickerInput.value = hex;
      hexInput.value = hex;
      // Switch to pencil automatically when picking a color
      if (state.tool === 'eyedropper') {
        state.tool = 'pencil';
        toolGroup.querySelectorAll('.option-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.value === 'pencil');
        });
      }
    });
    paletteSwatches.appendChild(swatch);
  });
}

function updateSwatchSelection() {
  paletteSwatches.querySelectorAll('.swatch').forEach((s, i) => {
    s.classList.toggle('selected', i === state.selectedColor);
  });
}

// Color picker updates the hex field on confirm (not on every drag)
colorPickerInput.addEventListener('change', () => {
  hexInput.value = colorPickerInput.value;
});

hexInput.addEventListener('input', () => {
  const val = hexInput.value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(val)) {
    colorPickerInput.value = val;
  }
});

function addCurrentColor() {
  const val = hexInput.value.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(val)) return;
  state.palette.push(fromHex(val));
  state.selectedColor = state.palette.length - 1;
  renderPalette();
  autoSave();
}

addColorBtn.addEventListener('click', addCurrentColor);

// Also allow pressing Enter in the hex field
hexInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') addCurrentColor();
});

updateColorBtn.addEventListener('click', () => {
  const val = hexInput.value.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(val)) return;
  if (!state.pixelIndices) return;
  state.palette[state.selectedColor] = fromHex(val);
  pushHistory();
  renderPalette();
  drawFullCanvas();
});

replaceColorBtn.addEventListener('click', () => {
  if (!state.pixelIndices || state.palette.length < 2) return;
  const fromIdx = state.selectedColor;
  const [r, g, b] = state.palette[fromIdx];

  // Show source swatch
  replaceFromSwatch.style.backgroundColor = `rgb(${r},${g},${b})`;

  // Populate target swatches (all except the source)
  replaceTargetSwatches.innerHTML = '';
  state.palette.forEach(([pr, pg, pb], i) => {
    if (i === fromIdx) return;
    const btn = document.createElement('button');
    btn.className = 'replace-target-btn';
    btn.style.backgroundColor = `rgb(${pr},${pg},${pb})`;
    btn.title = toHex([pr, pg, pb]);
    btn.addEventListener('click', () => {
      doReplaceColor(fromIdx, i);
      replaceModal.style.display = 'none';
    });
    replaceTargetSwatches.appendChild(btn);
  });

  replaceModal.style.display = 'flex';
});

replaceCancelBtn.addEventListener('click', () => { replaceModal.style.display = 'none'; });
replaceModal.addEventListener('click', e => {
  if (e.target === replaceModal) replaceModal.style.display = 'none';
});

function doReplaceColor(fromIdx, toIdx) {
  // Step 1: remap all fromIdx pixels to toIdx
  for (let i = 0; i < state.pixelIndices.length; i++) {
    if (state.pixelIndices[i] === fromIdx) state.pixelIndices[i] = toIdx;
  }
  // Step 2: remove fromIdx from palette
  state.palette.splice(fromIdx, 1);
  // Step 3: shift all indices above fromIdx down by 1
  for (let i = 0; i < state.pixelIndices.length; i++) {
    if (state.pixelIndices[i] !== TRANSPARENT && state.pixelIndices[i] > fromIdx) {
      state.pixelIndices[i]--;
    }
  }
  state.selectedColor = Math.min(toIdx > fromIdx ? toIdx - 1 : toIdx, state.palette.length - 1);
  pushHistory();
  renderPalette();
  drawFullCanvas();
}

deleteColorBtn.addEventListener('click', () => {
  if (!state.pixelIndices || state.palette.length <= 1) return;
  const idx = state.selectedColor;

  // Remap pixel indices: deleted → TRANSPARENT, higher indices shift down by 1
  for (let i = 0; i < state.pixelIndices.length; i++) {
    if (state.pixelIndices[i] === idx) {
      state.pixelIndices[i] = TRANSPARENT;
    } else if (state.pixelIndices[i] !== TRANSPARENT && state.pixelIndices[i] > idx) {
      state.pixelIndices[i]--;
    }
  }

  state.palette.splice(idx, 1);
  state.selectedColor = Math.min(idx, state.palette.length - 1);

  pushHistory();
  renderPalette();
  drawFullCanvas();
});

// ─────────────────────────────────────────────────────────────────────────────
// EXPORT
// ─────────────────────────────────────────────────────────────────────────────

const exportSheetBtn = document.getElementById('export-sheet-btn');
const exportZipBtn   = document.getElementById('export-zip-btn');
const exportGifBtn   = document.getElementById('export-gif-btn');

exportNativeBtn.addEventListener('click', () => exportPNG(1));
exportPreviewBtn.addEventListener('click', () => exportPNG(8));

// ─────────────────────────────────────────────────────────────────────────────
// SAVE / LOAD PROJECT
// ─────────────────────────────────────────────────────────────────────────────

saveProjectBtn.addEventListener('click', async () => {
  const { gridW, gridH, palette, pixelIndices } = state;
  if (!pixelIndices) return;

  // Prompt for name only on first save (or if unnamed)
  if (!state.projectName) {
    const name = prompt('Project name:', `sprite_${gridW}x${gridH}`);
    if (name === null) return;
    state.projectName = name.trim() || `sprite_${gridW}x${gridH}`;
    updateProjectTitle();
  }

  const project = {
    version: 2,
    gridW,
    gridH,
    palette,
    frames: state.frames.map(f => Array.from(f)),
    currentFrame: state.currentFrame,
    projectName: state.projectName,
  };
  const json = JSON.stringify(project);

  // Try File System Access API (Chrome/Edge) — allows true overwrite
  if ('showSaveFilePicker' in window) {
    try {
      // Only show picker on first save; reuse handle on subsequent saves
      if (!state.fileHandle) {
        state.fileHandle = await window.showSaveFilePicker({
          suggestedName: `${state.projectName}.pixelsprite`,
          types: [{ description: 'Pixel Sprite', accept: { 'application/json': ['.pixelsprite'] } }],
        });
      }
      const writable = await state.fileHandle.createWritable();
      await writable.write(json);
      await writable.close();
      autoSave();
      return;
    } catch (err) {
      if (err.name === 'AbortError') return; // user cancelled picker
      // Fall through to legacy download on other errors
    }
  }

  // Fallback: plain download (Firefox, Safari)
  const blob = new Blob([json], { type: 'application/json' });
  const link = document.createElement('a');
  link.download = `${state.projectName}.pixelsprite`;
  link.href = URL.createObjectURL(blob);
  link.click();
  URL.revokeObjectURL(link.href);
  autoSave();
});

loadProjectBtn.addEventListener('click', () => loadProjectInput.click());

loadProjectInput.addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const project = JSON.parse(ev.target.result);
      if (!project.gridW || !project.gridH || !project.palette || (!project.pixelIndices && !project.frames)) {
        alert('Invalid project file.');
        return;
      }
      restoreProject(project);
      autoSave();
    } catch {
      alert('Could not read project file.');
    }
  };
  reader.readAsText(file);
  loadProjectInput.value = ''; // reset so same file can be reloaded
});

// ─────────────────────────────────────────────────────────────────────────────
// ZOOM SLIDER
// ─────────────────────────────────────────────────────────────────────────────

zoomSlider.addEventListener('input', () => {
  state.zoomPct = parseInt(zoomSlider.value);
  applyZoom();
  renderGrid();
});

// Pinch-to-zoom and ctrl+scroll on Mac trackpad
document.getElementById('canvas-area').addEventListener('wheel', e => {
  if (!state.pixelIndices) return;
  if (!e.ctrlKey) return;
  e.preventDefault();

  // deltaY is negative when pinching out (zoom in), positive when pinching in (zoom out)
  const delta = -e.deltaY;
  const sensitivity = 1.5;
  const newPct = Math.min(500, Math.max(50, state.zoomPct + delta * sensitivity));
  state.zoomPct = Math.round(newPct / 10) * 10; // snap to nearest 10%
  zoomSlider.value = state.zoomPct;
  applyZoom();
  renderGrid();
}, { passive: false });

// ─────────────────────────────────────────────────────────────────────────────
// UNDO / REDO BUTTONS
// ─────────────────────────────────────────────────────────────────────────────

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);

// ─────────────────────────────────────────────────────────────────────────────
// GRID TOGGLE
// ─────────────────────────────────────────────────────────────────────────────

let gridVisible = false;

// ── Floating selection state ──────────────────────────────────────────────────
let floatingSelection  = null; // { w, h, pixels: Uint8Array, posX, posY }
let selectionFrame     = -1;   // which frame the floating selection belongs to
let isSelectingRect    = false;
let selectStart        = null; // { x, y } in canvas pixel coords
let selectCurrent      = null;
let isDraggingFloat    = false;
let floatDragStart     = null; // { mouseX, mouseY, posX, posY }

gridToggleBtn.addEventListener('click', () => {
  gridVisible = !gridVisible;
  gridToggleBtn.classList.toggle('active', gridVisible);
  gridToggleBtn.textContent = gridVisible ? 'Grid: On' : 'Grid: Off';
  drawFullCanvas();
});

framesToggleBtn.addEventListener('click', () => {
  const visible = frameStrip.style.display !== 'none';
  frameStrip.style.display = visible ? 'none' : '';
  framesToggleBtn.classList.toggle('active', !visible);
  framesToggleBtn.textContent = visible ? 'Frames: Off' : 'Frames: On';
});

// ─────────────────────────────────────────────────────────────────────────────
// KEYBOARD SHORTCUTS
// ─────────────────────────────────────────────────────────────────────────────

function setTool(tool) {
  if (state.tool === 'select' && tool !== 'select') {
    cancelFloatingSelection();
  }
  state.tool = tool;
  toolGroup.querySelectorAll('.option-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.value === tool);
  });
  const usesOverlay = tool === 'pencil' || tool === 'eraser';
  pixelCanvas.style.cursor = usesOverlay ? 'none' : 'crosshair';
  if (!usesOverlay) clearCursorOverlay();
}

document.addEventListener('keydown', e => {
  const inInput = e.target.matches('input, textarea');

  // Undo / Redo (Cmd+Z / Cmd+Shift+Z)
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
  }

  // Move floating selection to current frame (Ctrl/Cmd+V)
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
    e.preventDefault();
    if (floatingSelection) {
      selectionFrame = state.currentFrame;
      drawFullCanvas();
    }
    return;
  }

  if (inInput) return;

  // Space → start pan mode
  if (e.code === 'Space') {
    e.preventDefault();
    if (!state.isPanning) {
      state.isPanning = true;
      canvasArea.style.cursor = 'grab';
      pixelCanvas.style.cursor = 'grab';
      pixelGridWrapper.classList.add('panning');
      clearCursorOverlay();
    }
    return;
  }

  if (!state.pixelIndices) return;

  if (e.key === 'Enter' && floatingSelection) {
    mergeFloatingSelection();
    return;
  }

  if (e.key === 'Escape' && (floatingSelection || isSelectingRect)) {
    cancelFloatingSelection();
    return;
  }

  switch (e.key.toLowerCase()) {
    case 'p': setTool('pencil');      break;
    case 'x': setTool('eraser');       break;
    case 'f': setTool('fill');         break;
    case 'd': setTool('fill-erase');   break;
    case 'e': setTool('eyedropper');  break;
    case 's': setTool('select');       break;
  }
});

document.addEventListener('keyup', e => {
  if (e.code === 'Space') {
    state.isPanning = false;
    canvasArea.style.cursor = '';
    pixelCanvas.style.cursor = '';
    pixelGridWrapper.classList.remove('panning');
    panStart = null;
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PAN  (Space + drag)
// ─────────────────────────────────────────────────────────────────────────────

let panStart = null;
let panScrollStart = null;

canvasArea.addEventListener('mousedown', e => {
  if (!state.isPanning) return;
  e.preventDefault();
  panStart = { x: e.clientX, y: e.clientY };
  panScrollStart = { left: canvasArea.scrollLeft, top: canvasArea.scrollTop };
  canvasArea.style.cursor = 'grabbing';
});

canvasArea.addEventListener('mousemove', e => {
  if (!state.isPanning || !panStart) return;
  canvasArea.scrollLeft = panScrollStart.left - (e.clientX - panStart.x);
  canvasArea.scrollTop  = panScrollStart.top  - (e.clientY - panStart.y);
});

canvasArea.addEventListener('mouseup', () => {
  if (state.isPanning) {
    panStart = null;
    canvasArea.style.cursor = 'grab';
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// EXPORT
// ─────────────────────────────────────────────────────────────────────────────

function frameToCanvas(framePixels, scale) {
  const { gridW, gridH, palette } = state;
  const c = document.createElement('canvas');
  c.width  = gridW * scale;
  c.height = gridH * scale;
  const ctx = c.getContext('2d');
  for (let i = 0; i < framePixels.length; i++) {
    if (framePixels[i] === TRANSPARENT) continue;
    const [r, g, b] = palette[framePixels[i]];
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect((i % gridW) * scale, Math.floor(i / gridW) * scale, scale, scale);
  }
  return c;
}

function triggerDownload(blob, filename) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = URL.createObjectURL(blob);
  link.click();
  URL.revokeObjectURL(link.href);
}

function exportPNG(scale) {
  const { gridW, gridH } = state;
  const c = frameToCanvas(state.pixelIndices, scale);
  const name = state.projectName || `sprite_${gridW}x${gridH}`;
  c.toBlob(blob => triggerDownload(blob, `${name}${scale > 1 ? '_preview' : ''}.png`));
}

exportSheetBtn.addEventListener('click', () => {
  const { gridW, gridH, frames } = state;
  const name = state.projectName || 'sprite';
  const sheet = document.createElement('canvas');
  sheet.width  = gridW * frames.length;
  sheet.height = gridH;
  const ctx = sheet.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  frames.forEach((fp, i) => {
    const fc = frameToCanvas(fp, 1);
    ctx.drawImage(fc, i * gridW, 0);
  });
  sheet.toBlob(blob => triggerDownload(blob, `${name}_sheet.png`));
});

exportZipBtn.addEventListener('click', async () => {
  const { frames } = state;
  const name = state.projectName || 'sprite';
  const zip = new JSZip();
  const folder = zip.folder(name);

  await Promise.all(frames.map((fp, i) => new Promise(resolve => {
    frameToCanvas(fp, 1).toBlob(blob => {
      folder.file(`frame_${String(i + 1).padStart(3, '0')}.png`, blob);
      resolve();
    });
  })));

  const content = await zip.generateAsync({ type: 'blob' });
  triggerDownload(content, `${name}_frames.zip`);
});

exportGifBtn.addEventListener('click', () => {
  const { gridW, gridH, palette, frames } = state;
  const name = state.projectName || 'sprite';
  const fps  = Math.max(1, Math.min(30, parseInt(fpsInput.value) || 8));
  const delay = Math.round(1000 / fps);

  const { GIFEncoder, applyPalette: gifApply, quantize } = gifenc;
  const encoder = GIFEncoder();

  // Build GIF palette: state palette + one transparent slot
  const gifPalette = [
    ...palette.map(([r, g, b]) => [r, g, b]),
    [0, 0, 0], // transparent placeholder
  ];
  // Pad to next power of 2
  while (gifPalette.length & (gifPalette.length - 1)) gifPalette.push([0, 0, 0]);
  const transparentIndex = palette.length;

  frames.forEach(fp => {
    const indexed = new Uint8Array(fp.length);
    for (let i = 0; i < fp.length; i++) {
      indexed[i] = fp[i] === TRANSPARENT ? transparentIndex : fp[i];
    }
    encoder.writeFrame(indexed, gridW, gridH, {
      palette: gifPalette,
      delay,
      transparent: true,
      transparentIndex,
    });
  });

  encoder.finish();
  const bytes = encoder.bytes();
  triggerDownload(new Blob([bytes], { type: 'image/gif' }), `${name}.gif`);
});

// ─────────────────────────────────────────────────────────────────────────────
// RESIZE CANVAS
// ─────────────────────────────────────────────────────────────────────────────

const resizeCanvasBtn = document.getElementById('resize-canvas-btn');
const resizeModal     = document.getElementById('resize-modal');
const rsWidth         = document.getElementById('rs-width');
const rsHeight        = document.getElementById('rs-height');
const rsApplyBtn      = document.getElementById('rs-apply-btn');
const rsCancelBtn     = document.getElementById('rs-cancel-btn');
const anchorGrid      = document.getElementById('anchor-grid');

let rsAnchor = 'mc';

anchorGrid.addEventListener('click', e => {
  const btn = e.target.closest('.anchor-btn');
  if (!btn) return;
  anchorGrid.querySelectorAll('.anchor-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  rsAnchor = btn.dataset.anchor;
});

resizeCanvasBtn.addEventListener('click', () => {
  rsWidth.value  = state.gridW;
  rsHeight.value = state.gridH;
  resizeModal.style.display = 'flex';
  rsWidth.focus();
  rsWidth.select();
});

rsCancelBtn.addEventListener('click', () => { resizeModal.style.display = 'none'; });
resizeModal.addEventListener('click', e => {
  if (e.target === resizeModal) resizeModal.style.display = 'none';
});

rsApplyBtn.addEventListener('click', () => {
  const newW = Math.max(1, Math.min(1024, parseInt(rsWidth.value) || state.gridW));
  const newH = Math.max(1, Math.min(1024, parseInt(rsHeight.value) || state.gridH));
  const oldW = state.gridW, oldH = state.gridH;

  // Compute offset of old content in new canvas based on anchor
  const [av, ah] = [rsAnchor[0], rsAnchor[1]]; // e.g. 'm','c'
  const offsetX = ah === 'l' ? 0 : ah === 'c' ? Math.round((newW - oldW) / 2) : newW - oldW;
  const offsetY = av === 't' ? 0 : av === 'm' ? Math.round((newH - oldH) / 2) : newH - oldH;

  const newIndices = new Uint8Array(newW * newH).fill(TRANSPARENT);

  for (let y = 0; y < oldH; y++) {
    for (let x = 0; x < oldW; x++) {
      const nx = x + offsetX, ny = y + offsetY;
      if (nx >= 0 && nx < newW && ny >= 0 && ny < newH) {
        newIndices[ny * newW + nx] = state.pixelIndices[y * oldW + x];
      }
    }
  }

  state.gridW        = newW;
  state.gridH        = newH;
  state.pixelIndices = newIndices;
  state.baseCellSize = 0; // recalculate fit

  pushHistory();
  renderCanvas();

  resizeModal.style.display = 'none';
});

// ─────────────────────────────────────────────────────────────────────────────
// NEW BLANK CANVAS
// ─────────────────────────────────────────────────────────────────────────────

// A fixed 64-color default palette spanning a wide useful range.
// Sliced to however many colors the user requests.
const DEFAULT_COLORS = [
  [0,0,0],[255,255,255],[128,128,128],[192,192,192],
  [128,0,0],[255,0,0],[255,128,0],[255,255,0],
  [0,128,0],[0,255,0],[0,128,128],[0,255,255],
  [0,0,128],[0,0,255],[128,0,128],[255,0,255],
  [64,0,0],[128,64,0],[128,128,0],[64,128,0],
  [0,64,0],[0,64,64],[0,0,64],[64,0,64],
  [255,128,128],[255,200,128],[255,255,128],[200,255,128],
  [128,255,128],[128,255,200],[128,255,255],[128,200,255],
  [128,128,255],[200,128,255],[255,128,255],[255,128,200],
  [64,64,64],[96,96,96],[160,160,160],[224,224,224],
  [139,69,19],[160,82,45],[210,105,30],[244,164,96],
  [255,218,185],[255,228,196],[250,235,215],[255,250,240],
  [34,139,34],[107,142,35],[154,205,50],[173,255,47],
  [32,178,170],[64,224,208],[127,255,212],[175,238,238],
  [70,130,180],[100,149,237],[135,206,235],[173,216,230],
  [148,0,211],[138,43,226],[147,112,219],[216,191,216],
];

let ncPaletteSize = 16;
let ncBg = 'transparent';

bindOptionGroup(ncPaletteGroup, v => { ncPaletteSize = parseInt(v); });
bindOptionGroup(ncBgGroup, v => { ncBg = v; });

newCanvasBtn.addEventListener('click', () => {
  newCanvasModal.style.display = 'flex';
  ncWidth.focus();
});

ncCancelBtn.addEventListener('click', () => {
  newCanvasModal.style.display = 'none';
});

newCanvasModal.addEventListener('click', e => {
  if (e.target === newCanvasModal) newCanvasModal.style.display = 'none';
});

ncCreateBtn.addEventListener('click', () => {
  const w = Math.max(1, Math.min(1024, parseInt(ncWidth.value) || 32));
  const h = Math.max(1, Math.min(1024, parseInt(ncHeight.value) || 32));

  const palette = DEFAULT_COLORS.slice(0, ncPaletteSize);

  let fillIndex;
  if (ncBg === 'transparent') {
    fillIndex = TRANSPARENT;
  } else if (ncBg === 'white') {
    // Ensure white is in the palette
    const whiteIdx = palette.findIndex(([r,g,b]) => r === 255 && g === 255 && b === 255);
    fillIndex = whiteIdx >= 0 ? whiteIdx : 1; // index 1 is white in DEFAULT_COLORS
  } else {
    // black is index 0 in DEFAULT_COLORS
    fillIndex = 0;
  }

  state.gridW        = w;
  state.gridH        = h;
  state.palette      = palette;
  state.frames       = [new Uint8Array(w * h).fill(fillIndex)];
  state.currentFrame = 0;
  state.selectedColor = 0;
  state.baseCellSize  = 0;
  state.projectName   = 'New Project';
  state.fileHandle    = null;

  updateProjectTitle();
  renderCanvas();
  renderPalette();
  renderFrameStrip();
  resetHistory();

  toolSection.style.display      = '';
  paletteSection.style.display   = '';
  exportSection.style.display    = '';
  zoomControl.style.display      = '';
  frameStrip.style.display       = '';
  dropHint.style.display         = 'none';
  pixelGridWrapper.style.display = '';
  setProjectActive(true);

  newCanvasModal.style.display = 'none';
});

// ─────────────────────────────────────────────────────────────────────────────
// PLAYBACK
// ─────────────────────────────────────────────────────────────────────────────

let isPlaying    = false;
let playInterval = null;
let loopEnabled  = true;

function startPlayback() {
  if (state.frames.length < 2) return;
  isPlaying = true;
  playBtn.textContent = '❚❚';
  playBtn.classList.add('playing');
  const fps = Math.max(1, Math.min(30, parseInt(fpsInput.value) || 8));
  playInterval = setInterval(() => {
    let next = state.currentFrame + 1;
    if (next >= state.frames.length) {
      if (loopEnabled) {
        next = 0;
      } else {
        stopPlayback();
        return;
      }
    }
    state.currentFrame = next;
    renderCanvas();
    renderGrid();
    renderFrameStrip();
  }, 1000 / fps);
}

function stopPlayback() {
  isPlaying = false;
  clearInterval(playInterval);
  playInterval = null;
  playBtn.textContent = '▶';
  playBtn.classList.remove('playing');
}

playBtn.addEventListener('click', () => {
  isPlaying ? stopPlayback() : startPlayback();
});

loopBtn.addEventListener('click', () => {
  loopEnabled = !loopEnabled;
  loopBtn.classList.toggle('active', loopEnabled);
});

fpsInput.addEventListener('change', () => {
  if (isPlaying) {
    stopPlayback();
    startPlayback();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// FRAME STRIP
// ─────────────────────────────────────────────────────────────────────────────

function updateCurrentFrameThumbnail() {
  const thumb = frameList.querySelector(`.frame-thumb[data-index="${state.currentFrame}"] .frame-thumb-canvas`);
  if (thumb) drawFrameThumbnail(thumb, state.pixelIndices);
}

function renderFrameStrip() {
  frameList.innerHTML = '';
  state.frames.forEach((framePixels, i) => {
    const thumb = document.createElement('div');
    thumb.className = 'frame-thumb' + (i === state.currentFrame ? ' active' : '');
    thumb.dataset.index = i;

    const canvas = document.createElement('canvas');
    canvas.className = 'frame-thumb-canvas';
    canvas.width = 60;
    canvas.height = 60;
    drawFrameThumbnail(canvas, framePixels);

    const label = document.createElement('span');
    label.className = 'frame-label';
    label.textContent = i + 1;

    thumb.appendChild(canvas);
    thumb.appendChild(label);
    thumb.addEventListener('click', () => switchFrame(i));
    frameList.appendChild(thumb);
  });
}

function drawFrameThumbnail(canvas, framePixels) {
  const { gridW, gridH, palette } = state;
  const ctx = canvas.getContext('2d');
  const size = 60;

  const native = document.createElement('canvas');
  native.width = gridW;
  native.height = gridH;
  const nCtx = native.getContext('2d');
  const imgData = nCtx.createImageData(gridW, gridH);
  applyPalette(imgData, framePixels, palette);
  nCtx.putImageData(imgData, 0, 0);

  const scale = Math.min(size / gridW, size / gridH);
  const dw = Math.round(gridW * scale);
  const dh = Math.round(gridH * scale);
  const dx = Math.floor((size - dw) / 2);
  const dy = Math.floor((size - dh) / 2);

  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(native, dx, dy, dw, dh);
}

function switchFrame(index) {
  if (index < 0 || index >= state.frames.length) return;
  stopPlayback();
  state.currentFrame = index;
  renderCanvas();
  renderGrid();
  renderFrameStrip();
}

addFrameBtn.addEventListener('click', () => {
  const blank = new Uint8Array(state.gridW * state.gridH).fill(TRANSPARENT);
  state.frames.push(blank);
  pushHistory();
  switchFrame(state.frames.length - 1);
});

duplicateFrameBtn.addEventListener('click', () => {
  const copy = state.pixelIndices.slice();
  state.frames.splice(state.currentFrame + 1, 0, copy);
  pushHistory();
  switchFrame(state.currentFrame + 1);
});

deleteFrameBtn.addEventListener('click', () => {
  if (state.frames.length <= 1) return;
  state.frames.splice(state.currentFrame, 1);
  state.currentFrame = Math.min(state.currentFrame, state.frames.length - 1);
  pushHistory();
  renderCanvas();
  renderGrid();
  renderFrameStrip();
});

// ─────────────────────────────────────────────────────────────────────────────
// MODE SWITCHER
// ─────────────────────────────────────────────────────────────────────────────

const modeSpriteBtn = document.getElementById('mode-sprite-btn');
const modeMapBtn    = document.getElementById('mode-map-btn');
const spriteEditorEl = document.getElementById('main');
const mapEditorEl    = document.getElementById('map-editor');

// Elements that only make sense in sprite mode
const spriteHeaderEls = [
  document.getElementById('project-name-tag'),
  document.getElementById('header-actions'),
];

let currentMode = 'sprite';

function switchMode(mode) {
  currentMode = mode;
  const isSprite = mode === 'sprite';

  modeSpriteBtn.classList.toggle('active', isSprite);
  modeMapBtn.classList.toggle('active', !isSprite);

  spriteEditorEl.style.display = isSprite ? '' : 'none';
  mapEditorEl.style.display    = isSprite ? 'none' : '';

  // Undo/redo only applies to sprite editor for now
  spriteHeaderEls.forEach(el => { if (el) el.style.display = isSprite ? '' : 'none'; });

  if (!isSprite) renderMapEditor();
}

modeSpriteBtn.addEventListener('click', () => switchMode('sprite'));
modeMapBtn.addEventListener('click',    () => switchMode('map'));

// ─────────────────────────────────────────────────────────────────────────────
// MAP EDITOR — State & Rendering (Stage 1 skeleton)
// ─────────────────────────────────────────────────────────────────────────────

const mapState = {
  layers: [],        // [{ id, name, visible, objects: [] }]
  activeLayer: 0,
  selectedObject: null, // { layerIndex, objectIndex }
};

let mapLayerCounter = 0;

function createLayer(name) {
  return { id: ++mapLayerCounter, name: name || `Layer ${mapLayerCounter}`, visible: true, objects: [] };
}

// Ensure at least one layer exists
function ensureMapLayer() {
  if (mapState.layers.length === 0) {
    mapState.layers.push(createLayer('Background'));
    mapState.activeLayer = 0;
  }
}

function renderLayerList() {
  const list = document.getElementById('layer-list');
  list.innerHTML = '';
  // Render in reverse so top layer appears at top of list
  [...mapState.layers].reverse().forEach((layer, revIdx) => {
    const realIdx = mapState.layers.length - 1 - revIdx;
    const row = document.createElement('div');
    row.className = 'layer-row' + (realIdx === mapState.activeLayer ? ' active' : '');
    row.innerHTML = `
      <button class="layer-vis-btn" title="Toggle visibility">${layer.visible ? '👁' : '🚫'}</button>
      <span class="layer-name">${layer.name}</span>
      <button class="layer-del-btn" title="Delete layer">✕</button>
    `;
    row.addEventListener('click', e => {
      if (e.target.classList.contains('layer-vis-btn')) {
        layer.visible = !layer.visible;
        renderLayerList();
        drawMapCanvas();
        return;
      }
      if (e.target.classList.contains('layer-del-btn')) {
        if (mapState.layers.length <= 1) return;
        mapState.layers.splice(realIdx, 1);
        mapState.activeLayer = Math.min(mapState.activeLayer, mapState.layers.length - 1);
        renderLayerList();
        drawMapCanvas();
        return;
      }
      mapState.activeLayer = realIdx;
      renderLayerList();
    });
    list.appendChild(row);
  });
}

document.getElementById('add-layer-btn').addEventListener('click', () => {
  mapState.layers.push(createLayer());
  mapState.activeLayer = mapState.layers.length - 1;
  renderLayerList();
  drawMapCanvas();
});

function drawMapCanvas() {
  // Placeholder — will be filled in Stage 2
  const canvas = document.getElementById('map-canvas');
  const ctx = canvas.getContext('2d');
  if (canvas.width === 0) { canvas.width = 800; canvas.height = 600; }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // Draw checkerboard background
  const sz = 16;
  for (let y = 0; y < canvas.height; y += sz) {
    for (let x = 0; x < canvas.width; x += sz) {
      ctx.fillStyle = ((x / sz + y / sz) % 2 === 0) ? '#1a1a2e' : '#16213e';
      ctx.fillRect(x, y, sz, sz);
    }
  }
}

function renderMapEditor() {
  ensureMapLayer();
  renderLayerList();
  drawMapCanvas();
}

// ─────────────────────────────────────────────────────────────────────────────
// INIT — restore last session from localStorage
// ─────────────────────────────────────────────────────────────────────────────
autoLoad();
