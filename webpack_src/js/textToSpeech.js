import * as utils from "./utils";

// Svaras (pitch accents) emitted by the suvaak engine, in Hz.
var ekashrutiSvarah = 106.67, udaattaSvarah = 150;
var svaritAnudaattah = ekashrutiSvarah;
var svaritOdaattah = udaattaSvarah;
var sannataraSvarah = 100;
var aadiSvarah = ekashrutiSvarah;
// When true, a svarita immediately after an udatta is rendered as a svarita.
var udaattaadAnudaattasyaSvaritah = true;

const DEFAULT_TTS_ENGINE = "suvaak";
const TTS_ENGINE_STORAGE_KEY = "sd_tts_engine";
const ORT_CDN_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/";
const ORT_CDN_MJS = ORT_CDN_BASE + "ort.min.mjs";
const NINADA_HF_BASE = "https://huggingface.co/gnumanth/ninada/resolve/main/";
const VEDIC_SVARA_STRIP_RE = /[\u0951-\u0954\u1CD0-\u1CFF\uA8E0-\uA8FF᳓᳙᳜]/g;

// Bump when the suvakworker.js message protocol changes: the version shows up
// in the AudioWorklet URL, so browsers fetch the matching worker past caches.
const SUVAK_WORKER_VERSION = "2";

var audioContext;
var audioWorkletNode;
var masterGain;
let voices = [];

// Ninada lazy-loaded state (only populated if user selects ninada-mobile / ninada-studio).
const ninadaVoices = new Map();
let ninadaAudioCtx = null;
let ninadaGain = null;
let ninadaAbort = null;
let ninadaActiveSources = new Set();
let ninadaNextStartAt = 0;

// Playback state.
let ttsOn = false;
let ttsPaused = false;
let activeEngine = DEFAULT_TTS_ENGINE;

function setTtsStatus(msg, isError = false) {
  const el = document.getElementById("ttsStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.classList.toggle("text-danger", Boolean(isError));
  el.classList.toggle("text-muted", !isError);
}

function getSelectedTtsEngine() {
  const sel = document.getElementById("ttsEngineSelect");
  if (sel && sel.value) return sel.value;
  try {
    const saved = localStorage.getItem(TTS_ENGINE_STORAGE_KEY);
    if (saved) return saved;
  } catch {}
  return DEFAULT_TTS_ENGINE;
}

function syncEngineSelectFromStorage() {
  const sel = document.getElementById("ttsEngineSelect");
  if (!sel) return;
  try {
    const saved = localStorage.getItem(TTS_ENGINE_STORAGE_KEY);
    if (saved && [...sel.options].some(o => o.value === saved)) {
      sel.value = saved;
    }
  } catch {}
}

// User controls (the Vol/Rate/Pitch sliders in the 🎧 dropdown).
let volume = 1.0;
let rate = 1.0;
let pitch = 1.0;

// Pause (ms, before scaling by `rate`) inserted after the punctuation that
// ends a speech segment. The engine ignores punctuation, so pauses are made
// by splitting the text at these marks and speaking each part separately.
const PUNCTUATION_PAUSE_MS = {
  ",": 150, ";": 200, ":": 200,
  "-": 200, "–": 200, "—": 200,
  "।": 300, "॥": 450,
  ".": 300, "?": 350, "!": 350,
  "\n": 300,
};

// Speech of suvaak utterances split at the punctuation above: each entry is
// spoken once the previous utterance reports "smaptih", after `pauseMs`.
let suvaakQueue = [];
let suvaakTimer = null;
let suvaakPendingPauseMs = 0;
let suvaakPausedInGap = false;

async function setupSuvaak() {
  if (audioContext) return;
  var audioWorkletUrl = new URL(baseURL + "non_webpack_js/suvakworker.js?v=" + SUVAK_WORKER_VERSION);
  console.log("Loading suvak AudioWorklet from " + audioWorkletUrl.href);
  audioContext = new AudioContext({sampleRate: 48000, latencyHint: "playback"});
  try {
    // The worker is a few megabytes (compiled engine + voice data), so this
    // can take a while on a slow connection.
    await audioContext.audioWorklet.addModule(audioWorkletUrl);
    audioWorkletNode = new AudioWorkletNode(audioContext, "suvak-processor");
    masterGain = audioContext.createGain();
    masterGain.gain.value = volume;
    audioWorkletNode.connect(masterGain).connect(audioContext.destination);
    audioWorkletNode.port.onmessage = handleSuvakMessage;
  } catch (error) {
    // Leave no half-initialised state behind, so a retry can start over.
    await audioContext.close().catch(() => {});
    audioContext = undefined;
    audioWorkletNode = undefined;
    masterGain = undefined;
    throw error;
  }
}

// Drop the queue and the pending inter-segment pause timer (starting anew,
// stopping or a worklet abort).
function clearSuvakQueue() {
  suvaakQueue = [];
  suvaakPendingPauseMs = 0;
  suvaakPausedInGap = false;
  if (suvaakTimer !== null) {
    clearTimeout(suvaakTimer);
    suvaakTimer = null;
  }
}

// Speak the next queued segment. When nothing is left, playback is over.
async function speakNextSuvakSegment() {
  if (!ttsOn || !suvaakQueue.length) {
    if (ttsOn) setSpeakerState(false);
    return;
  }
  let segment = suvaakQueue.shift();
  suvaakPendingPauseMs = segment.pauseMs;
  await speakSuvaak(segment.text);
}

// Wait out the pause demanded by the punctuation ending the segment just
// spoken before starting the next one.
function scheduleNextSuvakSegment() {
  // Silence happens naturally while the worklet is idle; `rate` should speed
  // pauses up along with the speech.
  let waitMs = Math.min(Math.max(suvaakPendingPauseMs / rate, 50), 2000);
  console.log("suvak: pausing " + Math.round(waitMs) + " ms between segments");
  suvaakTimer = setTimeout(function () {
    suvaakTimer = null;
    if (!ttsOn || ttsPaused) return;
    speakNextSuvakSegment();
  }, waitMs);
}

function handleSuvakMessage(event) {
  let message = event.data;
  if (Array.isArray(message) && message[0] === "arbdh") {
    // Synthesis started: the first samples are about to play.
    setSpeakerLoading(false);
    console.log("suvak: synthesising " + message[1] + " samples");
  } else if (message === "smaptih") {
    // The utterance was rendered completely.
    setSpeakerLoading(false);
    if (ttsOn && suvaakQueue.length) {
      scheduleNextSuvakSegment();
    } else {
      setSpeakerState(false);
    }
  } else if (message === "reload") {
    console.error("suvak: the speech engine aborted. Reloading the page may help.");
    clearSuvakQueue();
    setSpeakerLoading(false);
    setSpeakerState(false);
  } else {
    console.debug("suvak:", message);
  }
}

export async function setupWebSynth() {
  if (!voices.length) {
    voices = window.speechSynthesis.getVoices();
    console.info(voices);
    console.debug(window.speechSynthesis.getVoices());
  }
}

const SCRIPT_TO_NINADA = {
  kannada: {lang: "kn", target: "kannada"},
  tamil: {lang: "ta", target: "tamil"},
  tamil_superscripted: {lang: "ta", target: "tamil"},
  telugu: {lang: "te", target: "telugu"},
  malayalam: {lang: "ml", target: "malayalam"},
  gujarati: {lang: "gu", target: "gujarati"},
  bengali: {lang: "bn", target: "bengali"},
  assamese: {lang: "bn", target: "bengali"},
  oriya: {lang: "or", target: "oriya"},
  gurmukhi: {lang: "pa", target: "gurmukhi"},
};

function resolveNinadaTarget() {
  const explicit = (pageVars.pageParams && pageVars.pageParams.tts_lang) || "";
  if (explicit && typeof explicit === "string") {
    const lc = explicit.trim().toLowerCase();
    const hit = Object.values(SCRIPT_TO_NINADA).find(x => x.lang === lc);
    if (hit) return hit;
    return {lang: lc, target: "devanagari"};
  }
  const src = (pageVars.unicodeScript || "devanagari").toLowerCase();
  return SCRIPT_TO_NINADA[src] || {lang: "sa", target: "devanagari"};
}

async function setupNinada(engineId, lang = "sa") {
  const tierDir = engineId === "ninada-studio" ? "onnx" : "onnx_mobile";
  const cacheKey = `${tierDir}:${lang}`;
  if (!ninadaAudioCtx) {
    ninadaAudioCtx = new AudioContext({sampleRate: 24000, latencyHint: "playback"});
    ninadaGain = ninadaAudioCtx.createGain();
    ninadaGain.gain.value = volume;
    ninadaGain.connect(ninadaAudioCtx.destination);
  }
  if (ninadaVoices.has(cacheKey)) {
    return ninadaVoices.get(cacheKey);
  }
  setTtsStatus(`Loading ${engineId} (${lang})...`);
  const [{default: ninada}, ortMod] = await Promise.all([
    import(/* webpackChunkName: "ninada" */ "ninada"),
    import(/* webpackIgnore: true */ ORT_CDN_MJS),
  ]);
  const ort = ortMod.default && ortMod.default.InferenceSession ? ortMod.default : ortMod;
  if (ort && ort.env && ort.env.wasm) {
    ort.env.wasm.wasmPaths = ORT_CDN_BASE;
  }
  const modelUrl = `${NINADA_HF_BASE}${tierDir}/${lang}.onnx`;
  const voice = await ninada("gnumanth/ninada", {
    lang,
    ort,
    providers: ["wasm"],
    models: {[lang]: modelUrl},
    cache: true,
  });
  ninadaVoices.set(cacheKey, voice);
  return voice;
}

export async function setup(ttsEngine) {
  console.log("setup", ttsEngine);
  switch (ttsEngine) {
    case "WebSynth":
      await setupWebSynth();
      break;
    case "suvaak":
      await setupSuvaak();
      break;
    case "ninada-mobile":
    case "ninada-studio":
      await setupNinada(ttsEngine, resolveNinadaTarget().lang);
      break;
  }
}

// Reflect playback state on the ⏯ button.
function setSpeakerState(on) {
  ttsOn = on;
  if (!on) ttsPaused = false;
  let speakerButton = document.getElementById("speakerButton");
  if (speakerButton) speakerButton.classList.toggle("red", on);
}

// Show a spinner in place of the ⏯ glyph while the worklet is loading (the
// worker download can take a while) and the first samples are synthesised.
function setSpeakerLoading(loading) {
  let speakerButton = document.getElementById("speakerButton");
  if (!speakerButton) return;
  let label = speakerButton.dataset.speakerLabel;
  if (loading) {
    if (label !== undefined) return;
    speakerButton.dataset.speakerLabel = speakerButton.innerHTML;
    speakerButton.setAttribute("aria-busy", "true");
    speakerButton.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>';
  } else if (label !== undefined) {
    speakerButton.innerHTML = label;
    delete speakerButton.dataset.speakerLabel;
    speakerButton.removeAttribute("aria-busy");
  }
}

export async function handleSpeakToggle() {
  if (!ttsOn) {
    activeEngine = getSelectedTtsEngine();
    setTtsStatus("");
    try {
      await startSpeech(activeEngine);
    } catch (error) {
      console.error("Text-to-speech failed", error);
      setTtsStatus(`TTS failed: ${error && error.message ? error.message : error}`, true);
      setSpeakerLoading(false);
      setSpeakerState(false);
    }
  } else {
    setSpeakerLoading(false);
    setSpeakerState(false);
    stopSpeech(activeEngine);
  }
}

export function handlePauseToggle() {
  if (!ttsOn) return;
  ttsPaused = !ttsPaused;
  if (ttsPaused) {
    pauseSpeech(activeEngine);
  } else {
    resumeSpeech(activeEngine);
  }
}

export async function speakSuvaak(text) {
  await audioContext.resume();
  // `pitch` scales every svara frequency; `rate` is the speaking speed.
  let svaraLogFrequencies = [
    ekashrutiSvarah, udaattaSvarah, svaritAnudaattah, svaritOdaattah, sannataraSvarah, aadiSvarah,
  ].map(frequency => Math.log(frequency * Math.max(pitch, 0.1)));
  audioWorkletNode.port.postMessage([
    text,
    ...svaraLogFrequencies,
    udaattaadAnudaattasyaSvaritah,
    rate,
  ]);
}

export function speakWebSynth(text) {
  let speech = new SpeechSynthesisUtterance();
  speech.lang = "en";
  speech.voice = voices[7];
  // The English synthesiser does not pause at dandas.
  speech.text = text.replace(/[।॥]/g, ".");
  window.speechSynthesis.speak(speech);
}

// Dashes pause only when they stand alone between spaces (as in "पदम् - पदम्");
// inside a word ("विश्वास-प्रस्तुतिः", "e-mail") they do not.
const DASH_PAUSE_CHARS = "-–—";

// Split `text` into segments ending at pause punctuation (see
// PUNCTUATION_PAUSE_MS); `pauseMs` is the pause to take after each segment.
// Letterless buffers (verse numbers like "२४.१", punctuation runs) carry no
// speech of their own and are dropped, along with their pauses.
function splitIntoSpeechSegments(text) {
  let segments = [];
  let buffer = "";
  for (let i = 0; i < text.length; i++) {
    let char = text[i];
    let pauseMs = PUNCTUATION_PAUSE_MS[char];
    if (DASH_PAUSE_CHARS.includes(char) &&
        !(/\s/.test(text[i - 1] || "") && /\s/.test(text[i + 1] || ""))) {
      pauseMs = undefined;
    }
    if (pauseMs === undefined) {
      buffer += char;
    } else if (/\p{L}/u.test(buffer)) {
      segments.push({text: buffer.trim(), pauseMs: pauseMs});
      buffer = "";
    } else {
      // Only digits/punctuation so far: nothing to speak, so no pause either.
      buffer = "";
    }
  }
  if (/\p{L}/u.test(buffer)) {
    segments.push({text: buffer.trim(), pauseMs: 0});
  }
  return segments;
}

// Text is read aloud unless hidden: content inside a closed <details> and
// summary labels (titles of the details below them) are skipped. Closed
// outer details hide everything nested inside them.
function isReadableTextNode(textNode) {
  let node = textNode.parentElement;
  if (node && node.closest("summary")) return false;
  while (node) {
    if (node.tagName === "DETAILS" && !node.open) return false;
    node = node.parentElement;
  }
  return true;
}

async function speakNinadaStream(engineId, text, lang = "sa") {
  const voice = await setupNinada(engineId, lang);
  if (!ttsOn) return;
  const cleanText = text.replace(VEDIC_SVARA_STRIP_RE, "").trim();
  if (!cleanText) {
    setSpeakerLoading(false);
    setSpeakerState(false);
    return;
  }
  await ninadaAudioCtx.resume();
  ninadaAbort = new AbortController();
  ninadaNextStartAt = ninadaAudioCtx.currentTime;
  const srDefault = 24000;
  let lastSource = null;

  for await (const chunk of voice.stream(cleanText, {
    lang,
    rate: rate,
    signal: ninadaAbort.signal,
  })) {
    if (!ttsOn || ninadaAbort.signal.aborted) break;
    setSpeakerLoading(false);
    setTtsStatus(chunk.tier === "neural_onnx" ? `${engineId} (${lang}, neural)` : `${engineId} (${lang}, klatt)`);
    const pcm = chunk.pcm;
    if (!pcm || !pcm.length) continue;
    const sr = chunk.sampleRate || srDefault;
    const buf = ninadaAudioCtx.createBuffer(1, pcm.length, sr);
    buf.copyToChannel(pcm, 0);
    const src = ninadaAudioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(ninadaGain);
    const startAt = Math.max(ninadaNextStartAt, ninadaAudioCtx.currentTime + 0.02);
    src.start(startAt);
    ninadaNextStartAt = startAt + buf.duration;
    ninadaActiveSources.add(src);
    lastSource = src;
    src.onended = () => {
      ninadaActiveSources.delete(src);
      if (src === lastSource && ninadaActiveSources.size === 0 && ttsOn && !ninadaAbort?.signal.aborted) {
        setSpeakerState(false);
        setTtsStatus("");
      }
    };
  }
  if (ninadaActiveSources.size === 0 && ttsOn) {
    setSpeakerLoading(false);
    setSpeakerState(false);
  }
}

export async function startSpeech(ttsEngine) {
  setSpeakerState(true);
  setSpeakerLoading(true);
  const isNinada = ttsEngine === "ninada-mobile" || ttsEngine === "ninada-studio";
  const ninadaTarget = isNinada ? resolveNinadaTarget() : {lang: "sa", target: "devanagari"};
  const [, sanscriptMod] = await Promise.all([
    setup(ttsEngine),
    import(/* webpackChunkName: "sanscript" */ "@indic-transliteration/sanscript"),
  ]);
  const Sanscript = sanscriptMod.default || sanscriptMod;
  if (!ttsOn) {
    // Playback was cancelled while the engine was still loading.
    setSpeakerLoading(false);
    return;
  }
  let transliterationSource = pageVars.unicodeScript || "devanagari";
  let transliterationTarget = ninadaTarget.target;
  var textNodes = utils.textNodesUnder(document.getElementsByTagName("main")[0]);
  let transliteratedText = "";
  textNodes.forEach(function (textNode) {
    if (textNode.parentNode.nodeName.toLowerCase() == "option") return;
    if (!isReadableTextNode(textNode)) return;
    let text = textNode.textContent.trim();
    if (text != "") {
      let chunk = transliterationSource === transliterationTarget
        ? text
        : Sanscript.t(text, transliterationSource, transliterationTarget);
      transliteratedText += " " + chunk;
    }
  });
  console.log("startSpeech", ttsEngine, ninadaTarget.lang, transliteratedText.length + " chars");
  switch (ttsEngine) {
    case "WebSynth":
      setSpeakerLoading(false);
      speakWebSynth(transliteratedText);
      break;
    case "suvaak":
      // The spinner stays until the worker reports that synthesis has started
      // (the "arbdh" message), which can lag the click on long pages.
      clearSuvakQueue();
      suvaakQueue = splitIntoSpeechSegments(transliteratedText);
      if (!suvaakQueue.length) {
        setSpeakerLoading(false);
        setSpeakerState(false);
        return;
      }
      await speakNextSuvakSegment();
      break;
    case "ninada-mobile":
    case "ninada-studio":
      await speakNinadaStream(ttsEngine, transliteratedText, ninadaTarget.lang);
      break;
  }
}

export function stopSpeech(ttsEngine) {
  console.log("stopSpeech", ttsEngine);
  setTtsStatus("");
  switch (ttsEngine) {
    case "WebSynth":
      window.speechSynthesis.cancel();
      break;
    case "suvaak":
      clearSuvakQueue();
      if (audioWorkletNode) audioWorkletNode.port.postMessage("stop");
      break;
    case "ninada-mobile":
    case "ninada-studio":
      if (ninadaAbort) {
        ninadaAbort.abort();
        ninadaAbort = null;
      }
      ninadaActiveSources.forEach(src => {
        try { src.stop(); } catch {}
      });
      ninadaActiveSources.clear();
      if (ninadaAudioCtx && ninadaAudioCtx.state === "suspended") {
        ninadaAudioCtx.resume().catch(() => {});
      }
      break;
  }
}

export function pauseSpeech(ttsEngine) {
  console.log("pausing", ttsEngine);
  switch (ttsEngine) {
    case "WebSynth":
      window.speechSynthesis.pause();
      break;
    case "suvaak":
      if (suvaakTimer !== null) {
        // Paused during the pause between two segments.
        clearTimeout(suvaakTimer);
        suvaakTimer = null;
        suvaakPausedInGap = true;
      } else if (audioWorkletNode) {
        audioWorkletNode.port.postMessage("pause");
      }
      break;
    case "ninada-mobile":
    case "ninada-studio":
      if (ninadaAudioCtx) ninadaAudioCtx.suspend().catch(() => {});
      break;
  }
}

export function resumeSpeech(ttsEngine) {
  console.log("resuming", ttsEngine);
  switch (ttsEngine) {
    case "WebSynth":
      window.speechSynthesis.resume();
      break;
    case "suvaak":
      if (suvaakPausedInGap) {
        suvaakPausedInGap = false;
        scheduleNextSuvakSegment();
      } else if (audioWorkletNode) {
        audioWorkletNode.port.postMessage("resume");
      }
      break;
    case "ninada-mobile":
    case "ninada-studio":
      if (ninadaAudioCtx) ninadaAudioCtx.resume().catch(() => {});
      break;
  }
}

// Wire the Vol/Rate/Pitch sliders and engine selector in the 🎧 dropdown. Uses
// event delegation on `document` because the page body is re-rendered (via
// innerHTML) while includes are being processed, which drops direct listeners.
let audioControlsReady = false;

export function setupAudioControls() {
  if (audioControlsReady) return;
  audioControlsReady = true;
  syncEngineSelectFromStorage();
  document.addEventListener("sdThemeDone", syncEngineSelectFromStorage);
  document.addEventListener("change", function (event) {
    if (event.target && event.target.id === "ttsEngineSelect") {
      try {
        localStorage.setItem(TTS_ENGINE_STORAGE_KEY, event.target.value);
      } catch {}
    }
  });
  document.addEventListener("input", function (event) {
    let slider = event.target;
    let value = Number(slider.value);
    switch (slider.id) {
      case "volume":
        volume = value;
        if (masterGain) masterGain.gain.value = value;
        if (ninadaGain) ninadaGain.gain.value = value;
        break;
      case "rate":
        rate = value;
        break;
      case "pitch":
        pitch = value;
        break;
      default:
        return;
    }
    let label = document.getElementById(slider.id + "-label");
    if (label) label.textContent = value;
  });
}