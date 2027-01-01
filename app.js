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

const state = {
  tokens: [],
  cumulativeWeights: [0],
  currentIndex: 0,
  wpm: 100,
  dynamicPauses: true,
  isPlaying: false,
  timerId: null,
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
  loadText(els.textInput.value, "Texte personnalisé");
});

els.fileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    const content = typeof reader.result === "string" ? reader.result : "";
    els.textInput.value = content;
    loadText(content, file.name);
  };
  reader.onerror = () => {
    els.fileStatus.textContent = "Erreur lors de la lecture du fichier";
  };
  reader.readAsText(file, "UTF-8");
  e.target.value = "";
});

document.addEventListener("keydown", (e) => {
  const tag = e.target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && e.target.type === "text")) {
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

/* Initialisation */
els.textInput.value = SAMPLE_TEXT;
setWpm(100);
loadText(SAMPLE_TEXT, "Texte d’exemple chargé");