"use strict";

const SAMPLE_TEXT = `Bienvenue dans ce lecteur RSVP pensé pour progresser à ton rythme, sans pression !

La lettre en couleur reste toujours alignée au même endroit : cela évite les saccades inutiles des yeux. Quand tu rencontres une virgule, un point ou un mot particulièrement long comme « compréhension » ou « entraînement », une légère pause t’aide à assimiler le sens.

N’hésite pas à utiliser la flèche gauche pour relire la phrase en cours, puis à ajuster progressivement la vitesse vers le haut quand la lecture devient fluide.`;

const MIN_WPM = 60;
const MAX_WPM = 800;
const SENTENCE_END_RE = /[.!?…][\s\u00A0\u202F»”’)"'\]]*$/;
const CLAUSE_END_RE = /[,;:—–][\s\u00A0\u202F»”’)"'\]]*$/;
const ATTACH_PREV_RE = /^[.,;:!?»”’)\]]+$/;
const ATTACH_NEXT_RE = /^[«“‘(\[—–-]+$/;
const ALNUM_CHAR_RE = /[\p{L}\p{N}]/u;
const THEME_STORAGE_KEY = "rsvp-theme";
const VALID_THEMES = ["clair", "sepia", "sombre", "nuit"];
const PDF_WORKER_URL =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
function getPreferredTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (VALID_THEMES.includes(saved)) return saved;
  } catch (_) {}
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "sombre"
    : "clair";
}

function applyTheme(theme, persist = false) {
  const safeTheme = VALID_THEMES.includes(theme) ? theme : "clair";
  document.documentElement.setAttribute("data-theme", safeTheme);
  document.querySelectorAll(".theme-btn").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.theme === safeTheme));
  });
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, safeTheme);
    } catch (_) {}
  }
}

const state = {
    tokens: [],
    cumulativeWeights: [0],
    currentIndex: 0,
    wpm: 100,
    dynamicPauses: true,
    isPlaying: false,
    timerId: null,
    pdfDoc: null,
    pdfName: "",
    loadJobId: 0,

};

const els = {
    wordBefore: document.getElementById("word-before"),
    wordPivot: document.getElementById("word-pivot"),
    wordAfter: document.getElementById("word-after"),
    progressSlider: document.getElementById("progress-slider"),
    progressLabel: document.getElementById("progress-label"),
    timeRemaining: document.getElementById("time-remaining"),
    btnRestart: document.getElementById("btn-restart"),
    btnPrev: document.getElementById("btn-prev"),
    btnPlay: document.getElementById("btn-play"),
    btnNext: document.getElementById("btn-next"),
    wpmMinus: document.getElementById("wpm-minus"),
    wpmSlider: document.getElementById("wpm-slider"),
    wpmPlus: document.getElementById("wpm-plus"),
    wpmValue: document.getElementById("wpm-value"),
    togglePauses: document.getElementById("toggle-pauses"),
    textInput: document.getElementById("text-input"),
    fileInput: document.getElementById("file-input"),
    btnLoad: document.getElementById("btn-load"),
    fileStatus: document.getElementById("file-status"),
    pdfPagesBar: document.getElementById("pdf-pages-bar"),
    pdfInfo: document.getElementById("pdf-info"),
    pdfStart: document.getElementById("pdf-start"),
    pdfEnd: document.getElementById("pdf-end"),
    btnPdfApply: document.getElementById("btn-pdf-apply"),

};

/**
 * Calcule le multiplicateur de pause pour un mot donné.
 */
function computeWordWeight(text, isParagraphEnd) {
  const letters = text.match(/[\p{L}\p{N}]/gu) || [];
  const coreLen = letters.length;

  let factor = 1;
  if (isParagraphEnd) {
    factor = 2.5;
  } else if (SENTENCE_END_RE.test(text)) {
    factor = 2.2;
  } else if (CLAUSE_END_RE.test(text)) {
    factor = 1.5;
  }

  if (coreLen >= 12) {
    factor += 0.4;
  } else if (coreLen >= 9) {
    factor += 0.25;
  }

  return Math.min(factor, 3);
}

/**
 * Découpe le texte en mots en regroupant la ponctuation française isolée.
 */
function tokenizeText(rawText) {
  const paragraphs = rawText
    .replace(/\r\n?/g, "\n")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const tokens = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const parts = paragraphs[pIdx].split(/[\s\u00A0\u202F]+/).filter(Boolean);
    const paraWords = [];

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (ATTACH_PREV_RE.test(part) && paraWords.length > 0) {
        const sep = /^[;:!?»]/.test(part) ? "\u202F" : "";
        paraWords[paraWords.length - 1] += sep + part;
      } else if (ATTACH_NEXT_RE.test(part) && i + 1 < parts.length) {
        let sep = "";
        if (part === "«") sep = "\u202F";
        else if (part === "—" || part === "–") sep = "\u00A0";
        parts[i + 1] = part + sep + parts[i + 1];
      } else {
        paraWords.push(part);
      }
    }

    for (let i = 0; i < paraWords.length; i++) {
      const text = paraWords[i];
      const isParagraphEnd = i === paraWords.length - 1 && pIdx < paragraphs.length - 1;
      const isSentenceEnd = SENTENCE_END_RE.test(text);
      tokens.push({
        text,
        isParagraphEnd,
        isSentenceEnd,
        weight: computeWordWeight(text, isParagraphEnd),
      });
    }
  }

  return tokens;
}

/**
 * Découpe un mot autour de son point de focalisation (ORP) sans compter la ponctuation.
 */
function splitWordForOrp(word) {
  let start = -1;
  let end = -1;

  for (let i = 0; i < word.length; i++) {
    if (ALNUM_CHAR_RE.test(word[i])) {
      if (start === -1) start = i;
      end = i;
    }
  }

  if (start === -1) {
    const mid = Math.floor(word.length / 2);
    return {
      before: word.slice(0, mid),
      pivot: word[mid] || "",
      after: word.slice(mid + 1),
    };
  }

  const coreLength = end - start + 1;
  let offset = 0;
  if (coreLength <= 1) offset = 0;
  else if (coreLength <= 5) offset = 1;
  else if (coreLength <= 9) offset = 2;
  else if (coreLength <= 13) offset = 3;
  else offset = 4;

  const pivotIndex = start + offset;
  return {
    before: word.slice(0, pivotIndex),
    pivot: word[pivotIndex] || "",
    after: word.slice(pivotIndex + 1),
  };
}

function getWpmStep(currentWpm, direction) {
  if (direction > 0) {
    if (currentWpm < 150) return 5;
    if (currentWpm < 250) return 10;
    return 25;
  }
  if (currentWpm <= 150) return 5;
  if (currentWpm <= 250) return 10;
  return 25;
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function getSentenceStart(index) {
  let i = Math.max(0, Math.min(index, state.tokens.length - 1));
  while (i > 0) {
    const prev = state.tokens[i - 1];
    if (prev.isSentenceEnd || prev.isParagraphEnd) {
      return i;
    }
    i--;
  }
  return 0;
}

function findPrevSentenceStart(index) {
  if (index <= 0 || state.tokens.length === 0) return 0;
  const currentStart = getSentenceStart(index);
  if (index > currentStart) return currentStart;
  return getSentenceStart(currentStart - 1);
}

function findNextSentenceStart(index) {
  const last = state.tokens.length - 1;
  if (last <= 0) return 0;
  let i = Math.max(0, index);
  while (i < last) {
    const cur = state.tokens[i];
    if (cur.isSentenceEnd || cur.isParagraphEnd) {
      return i + 1;
    }
    i++;
  }
  return last;
}

function computeDelayMs(token) {
  const baseMs = 60000 / state.wpm;
  if (!state.dynamicPauses) return baseMs;
  return baseMs * token.weight;
}

function updateStats() {
  const total = state.tokens.length;
  const currentDisplay = total === 0 ? 0 : state.currentIndex + 1;

  els.progressSlider.max = Math.max(0, total - 1);
  els.progressSlider.value = total === 0 ? 0 : state.currentIndex;
  els.progressSlider.disabled = total === 0;
  els.progressLabel.textContent = `Mot ${currentDisplay} / ${total}`;

  const remainingWords = Math.max(0, total - state.currentIndex);
  const secPerWord = 60 / state.wpm;
  const remainingSec = state.dynamicPauses
    ? (state.cumulativeWeights[total] - state.cumulativeWeights[state.currentIndex]) * secPerWord
    : remainingWords * secPerWord;

  els.timeRemaining.textContent = `~${formatDuration(remainingSec)} restantes`;
}

function renderCurrentWord() {
  if (state.tokens.length === 0) {
    els.wordBefore.textContent = "";
    els.wordPivot.textContent = "—";
    els.wordAfter.textContent = "";
    updateStats();
    return;
  }

  const token = state.tokens[state.currentIndex];
  const { before, pivot, after } = splitWordForOrp(token.text);
  els.wordBefore.textContent = before;
  els.wordPivot.textContent = pivot;
  els.wordAfter.textContent = after;
  updateStats();
}

function updatePlayButton() {
  els.btnPlay.textContent = state.isPlaying ? "⏸ Pause" : "▶ Lecture";
}

function clearTimer() {
  if (state.timerId !== null) {
    clearTimeout(state.timerId);
    state.timerId = null;
  }
}

function pause() {
  state.isPlaying = false;
  document.body.classList.remove("is-reading");
  clearTimer();
  updatePlayButton();
}


function scheduleNextWord() {
  clearTimer();
  if (!state.isPlaying || state.tokens.length === 0) return;

  const token = state.tokens[state.currentIndex];
  const delay = computeDelayMs(token);

  state.timerId = setTimeout(() => {
    if (!state.isPlaying) return;
    if (state.currentIndex + 1 < state.tokens.length) {
      state.currentIndex++;
      renderCurrentWord();
      scheduleNextWord();
    } else {
      pause();
    }
  }, delay);
}

function play() {
  if (state.tokens.length === 0) return;
  if (state.currentIndex >= state.tokens.length - 1) {
    state.currentIndex = 0;
  }
  state.isPlaying = true;
  document.body.classList.add("is-reading");
  updatePlayButton();
  renderCurrentWord();
  scheduleNextWord();
}

function togglePlay() {
  if (state.isPlaying) pause();
  else play();
}

function setIndex(newIndex) {
  if (state.tokens.length === 0) return;
  const max = state.tokens.length - 1;
  state.currentIndex = Math.max(0, Math.min(newIndex, max));
  renderCurrentWord();
  if (state.isPlaying) {
    scheduleNextWord();
  }
}

function setWpm(newWpm) {
  const clamped = Math.max(MIN_WPM, Math.min(MAX_WPM, Math.round(newWpm)));
  state.wpm = clamped;
  els.wpmSlider.value = clamped;
  els.wpmValue.textContent = clamped;
  updateStats();
}

function stepWpm(direction) {
  const step = getWpmStep(state.wpm, direction);
  setWpm(state.wpm + direction * step);
}

function loadText(rawText, label = "Texte chargé") {
  pause();
  state.tokens = tokenizeText(rawText);
  state.cumulativeWeights = [0];
  for (let i = 0; i < state.tokens.length; i++) {
    state.cumulativeWeights.push(state.cumulativeWeights[i] + state.tokens[i].weight);
  }
  state.currentIndex = 0;
  els.fileStatus.textContent =
    state.tokens.length > 0 ? `${label} (${state.tokens.length} mots)` : "Aucun mot à lire";
  renderCurrentWord();
}

/*fonctions d'extraction pdf */
function getPdfJs() {
  const lib = window.pdfjsLib || window["pdfjs-dist/build/pdf"];
  if (!lib) return null;
  if (!lib.GlobalWorkerOptions.workerSrc) {
    lib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
  }
  return lib;   
}

function clearPdfState() {
  state.loadJobId++;
  if (state.pdfDoc) {
    state.pdfDoc.destroy().catch(() => {});
    state.pdfDoc = null;
  }
  state.pdfName = "";
  els.pdfPagesBar.hidden = true;
  els.btnPdfApply.disabled = false;
}

/**
 * Reconstruit les lignes et paragraphes d'une page à partir des coordonnées PDF.js.
 */
function pageItemsToText(items) {
  const lines = [];
  let currentLine = "";
  let lastY = null;
  let lastXEnd = null;
  let lastFontH = 12;

  for (const item of items) {
    if (typeof item.str !== "string") continue;

    const text = item.str;
    const tr = item.transform || [12, 0, 0, 12, 0, 0];
    const fontH = Math.max(1, Math.abs(tr[3]) || Math.abs(tr[0]) || lastFontH);
    const x = tr[4];
    const y = tr[5];
    const width = typeof item.width === "number" ? item.width : 0;

    if (text.trim() === "") {
      if (item.hasEOL) {
        lines.push({ text: currentLine.trim(), y: lastY, fontH: lastFontH });
        currentLine = "";
        lastY = null;
        lastXEnd = null;
      } else if (currentLine && !currentLine.endsWith(" ")) {
        currentLine += " ";
      }
      continue;
    }

    if (lastY !== null && Math.abs(y - lastY) > Math.max(fontH, lastFontH) * 0.5) {
      lines.push({ text: currentLine.trim(), y: lastY, fontH: lastFontH });
      currentLine = "";
      lastXEnd = null;
    }

    if (currentLine.length > 0 && lastXEnd !== null) {
      const xGap = x - lastXEnd;
      const needsSpace =
        xGap > Math.max(fontH, lastFontH) * 0.16 &&
        !currentLine.endsWith(" ") &&
        !currentLine.endsWith("’") &&
        !currentLine.endsWith("'") &&
        !currentLine.endsWith("-") &&
        !text.startsWith(" ");
      if (needsSpace) currentLine += " ";
    }

    currentLine += text;
    lastY = y;
    lastFontH = fontH;
    lastXEnd = width > 0 ? x + width : null;

    if (item.hasEOL) {
      lines.push({ text: currentLine.trim(), y: lastY, fontH: lastFontH });
      currentLine = "";
      lastY = null;
      lastXEnd = null;
    }
  }

  if (currentLine.trim()) {
    lines.push({ text: currentLine.trim(), y: lastY, fontH: lastFontH });
  }

  const nonEmpty = lines.filter((l) => l.text.length > 0);
  if (nonEmpty.length === 0) return "";

  // Médiane des interlignes pour détecter les vrais sauts de paragraphe
  const lineGaps = [];
  for (let i = 1; i < nonEmpty.length; i++) {
    const prev = nonEmpty[i - 1];
    const cur = nonEmpty[i];
    if (prev.y !== null && cur.y !== null) {
      const dy = Math.abs(prev.y - cur.y);
      const refH = Math.max(prev.fontH, cur.fontH);
      if (dy > refH * 0.4 && dy < refH * 3) lineGaps.push(dy);
    }
  }
  lineGaps.sort((a, b) => a - b);
  const typicalGap =
    lineGaps.length > 0 ? lineGaps[Math.floor(lineGaps.length / 2)] : 14;

  let out = nonEmpty[0].text;
  for (let i = 1; i < nonEmpty.length; i++) {
    const prev = nonEmpty[i - 1];
    const cur = nonEmpty[i];
    const refH = Math.max(prev.fontH, cur.fontH);
    const dy =
      prev.y !== null && cur.y !== null ? Math.abs(prev.y - cur.y) : typicalGap;
    const isBreak =
      dy > Math.max(typicalGap * 1.35, refH * 1.15) ||
      prev.fontH > cur.fontH * 1.25 ||
      cur.fontH > prev.fontH * 1.25 ||
      (dy > typicalGap * 1.05 && /[.!?…»”)]$/.test(prev.text) && prev.text.length < 70);

    out += isBreak ? "\n\n" + cur.text : "\n" + cur.text;
  }

  return out;
}

/**
 * Nettoie les ligatures, césures et retours à la ligne internes aux paragraphes.
 */
function cleanPdfText(raw) {
  const normalized = raw
    .replace(/\uFB00/g, "ff")
    .replace(/\uFB01/g, "fi")
    .replace(/\uFB02/g, "fl")
    .replace(/\uFB03/g, "ffi")
    .replace(/\uFB04/g, "ffl")
    .replace(/\u00AD[ \t]*\n?[ \t]*/g, "")
    .replace(/([\p{L}])-[ \t]*\n[ \t]*([\p{Ll}])/gu, "$1$2");

  return normalized
    .split(/\n{2,}/)
    .map((p) =>
      p
        .replace(/\n+/g, " ")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/[ \t]+([.,)])/g, "$1")
        .trim()
    )
    .filter(Boolean)
    .join("\n\n");
}

async function extractAndLoadPdfPages(startPage, endPage) {
  const pdf = state.pdfDoc;
  if (!pdf) return;

  const total = pdf.numPages;
  const from = Math.max(1, Math.min(total, Math.floor(startPage) || 1));
  const to = Math.max(from, Math.min(total, Math.floor(endPage) || total));

  els.pdfStart.value = from;
  els.pdfEnd.value = to;

  const jobId = ++state.loadJobId;
  pause();
  els.btnPdfApply.disabled = true;

  try {
    const pageTexts = [];
    for (let pageNum = from; pageNum <= to; pageNum++) {
      if (jobId !== state.loadJobId) return;
      els.fileStatus.textContent = `Extraction PDF : page ${pageNum} / ${to}...`;
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const pageText = pageItemsToText(content.items);
      if (pageText) pageTexts.push(pageText);
      if (typeof page.cleanup === "function") page.cleanup();
    }

    if (jobId !== state.loadJobId) return;

    const cleaned = cleanPdfText(pageTexts.join("\n\n"));
    if (!cleaned) {
      els.fileStatus.textContent =
        "Aucun texte détecté (PDF probablement scanné / image — OCR nécessaire).";
      return;
    }

    els.textInput.value = cleaned;
    const label =
      from === 1 && to === total
        ? `${state.pdfName} (${total} p.)`
        : `${state.pdfName} (p. ${from}–${to})`;
    loadText(cleaned, label);
  } catch (err) {
    if (jobId !== state.loadJobId) return;
    console.error(err);
    els.fileStatus.textContent = "Erreur lors de l’extraction du texte PDF.";
  } finally {
    if (jobId === state.loadJobId) {
      els.btnPdfApply.disabled = false;
    }
  }
}

async function handlePdfFile(file) {
  const pdfjsLib = getPdfJs();
  if (!pdfjsLib) {
    els.fileStatus.textContent =
      "PDF.js n’est pas chargé (vérifie ta connexion Internet).";
    return;
  }

  clearPdfState();
  const jobId = ++state.loadJobId;
  els.fileStatus.textContent = `Ouverture de ${file.name}...`;

  try {
    const buffer = await file.arrayBuffer();
    if (jobId !== state.loadJobId) return;

    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
    });
    const pdf = await loadingTask.promise;

    if (jobId !== state.loadJobId) {
      pdf.destroy().catch(() => {});
      return;
    }

    state.pdfDoc = pdf;
    state.pdfName = file.name;
    els.pdfInfo.textContent = `PDF chargé : ${pdf.numPages} page${pdf.numPages > 1 ? "s" : ""}`;
    els.pdfStart.max = pdf.numPages;
    els.pdfEnd.max = pdf.numPages;
    els.pdfStart.value = 1;
    els.pdfEnd.value = pdf.numPages;
    els.pdfPagesBar.hidden = false;

    await extractAndLoadPdfPages(1, pdf.numPages);
  } catch (err) {
    if (jobId !== state.loadJobId) return;
    console.error(err);
    clearPdfState();
    if (err?.name === "PasswordException") {
      els.fileStatus.textContent = "Ce PDF est protégé par un mot de passe.";
    } else {
      els.fileStatus.textContent =
        "Impossible de lire ce PDF (fichier invalide ou non supporté).";
    }
  }
}


/* Événements */
els.btnPlay.addEventListener("click", () => {
  togglePlay();
  els.btnPlay.blur();
});

els.btnRestart.addEventListener("click", () => {
  setIndex(0);
  els.btnRestart.blur();
});

els.btnPrev.addEventListener("click", () => {
  setIndex(findPrevSentenceStart(state.currentIndex));
  els.btnPrev.blur();
});

els.btnNext.addEventListener("click", () => {
  setIndex(findNextSentenceStart(state.currentIndex));
  els.btnNext.blur();
});

els.progressSlider.addEventListener("input", (e) => {
  setIndex(Number(e.target.value));
});

els.wpmSlider.addEventListener("input", (e) => {
  setWpm(Number(e.target.value));
});

els.wpmMinus.addEventListener("click", () => stepWpm(-1));
els.wpmPlus.addEventListener("click", () => stepWpm(1));

els.togglePauses.addEventListener("change", (e) => {
  state.dynamicPauses = e.target.checked;
  updateStats();
});

els.btnLoad.addEventListener("click", () => {
  clearPdfState();
  loadText(els.textInput.value, "Texte personnalisé");
});
els.btnPdfApply.addEventListener("click", () => {
  extractAndLoadPdfPages(Number(els.pdfStart.value), Number(els.pdfEnd.value));
});

els.fileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  e.target.value = "";

  const isPdf =
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  if (isPdf) {
    handlePdfFile(file);
    return;
  }

  clearPdfState();
  const jobId = state.loadJobId;
  const reader = new FileReader();
  reader.onload = () => {
    if (jobId !== state.loadJobId) return;
    const content = typeof reader.result === "string" ? reader.result : "";
    els.textInput.value = content;
    loadText(content, file.name);
  };
  reader.onerror = () => {
    if (jobId !== state.loadJobId) return;
    els.fileStatus.textContent = "Erreur lors de la lecture du fichier";
  };
  reader.readAsText(file, "UTF-8");
});

document.addEventListener("keydown", (e) => {
  const tag = e.target.tagName;
    if (
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    (tag === "INPUT" && (e.target.type === "text" || e.target.type === "number"))
  ) {
    return;
  }

  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.code === "Space") {
    e.preventDefault();
    togglePlay();
  } else if (e.code === "ArrowLeft") {
    if (e.target === els.progressSlider) return;
    e.preventDefault();
    setIndex(findPrevSentenceStart(state.currentIndex));
  } else if (e.code === "ArrowRight") {
    if (e.target === els.progressSlider) return;
    e.preventDefault();
    setIndex(findNextSentenceStart(state.currentIndex));
  } else if (e.code === "ArrowUp") {
    e.preventDefault();
    stepWpm(1);
  } else if (e.code === "ArrowDown") {
    e.preventDefault();
    stepWpm(-1);
  }
});
document.querySelectorAll(".theme-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    applyTheme(btn.dataset.theme, true);
    btn.blur();
  });
});
/* Initialisation */
els.textInput.value = SAMPLE_TEXT;
setWpm(100);
loadText(SAMPLE_TEXT, "Texte d’exemple chargé");
applyTheme(getPreferredTheme(), false);