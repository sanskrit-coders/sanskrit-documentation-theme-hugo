import * as utils from "./utils";
import * as query from "./query";

let transliterationTarget = "devanagari";
let transliterationTargetAlt = "??";
/* ---- Cookies ---- */
let LIPI_DEFAULT = "??";
let LIPI_COOKIE = "transliterationTarget";
let LIPI_COOKIE_ALT = "transliterationTargetAlt";
let LIPI_EXPIRY = 7 * 24 * 3600 * 1000;  // 7 days

let sanscriptPromise = null;
async function getSanscript() {
  if (!sanscriptPromise) {
    sanscriptPromise = import(/* webpackChunkName: "sanscript" */ "@indic-transliteration/sanscript").then(m => m.default || m);
  }
  return sanscriptPromise;
}

export function loadLipi() {
  transliterationTarget = query.getParam("transliterationTarget");
  if (!transliterationTarget) {
    transliterationTarget = utils.getCookie(LIPI_COOKIE) || LIPI_DEFAULT;
  }
  var translitrationTargetDropdown = document.getElementById("transliterationDropdown");
  if (translitrationTargetDropdown) {
    translitrationTargetDropdown.value = transliterationTarget;
  }

  transliterationTargetAlt = query.getParam("transliterationTargetAlt");
  if (!transliterationTargetAlt) {
    transliterationTargetAlt = utils.getCookie(LIPI_COOKIE_ALT) || LIPI_DEFAULT;
  }
  var translitrationTargetDropdownAlt = document.getElementById("transliterationDropdownAlt");
  if (translitrationTargetDropdownAlt) {
    translitrationTargetDropdownAlt.value = transliterationTargetAlt;
  }
}

export function saveLipi(lipi, lipiAlt) {
  transliterationTarget = lipi || LIPI_DEFAULT;
  transliterationTargetAlt = lipiAlt || LIPI_DEFAULT;
  var date = new Date();
  date.setTime(date.getTime() + LIPI_EXPIRY);
  // Each cookie must be set with its own assignment - multiple name=value
  // pairs in one string are not valid cookie syntax.
  document.cookie = `${LIPI_COOKIE}=${transliterationTarget}; expires=${date.toGMTString()}; path=/`;
  document.cookie = `${LIPI_COOKIE_ALT}=${transliterationTargetAlt}; expires=${date.toGMTString()}; path=/`;
}

function wordPairsToText(wordPairs) {
  return wordPairs.map(function (pair) {
    if (pair[0] != pair[1])
      return `${pair[0]} {${pair[1]}}`;
    else
      return pair[0];
  }).join(" ");
}

const TRANSLITERATABLE_META_NAMES = new Set([
  "description",
  "keywords",
  "author",
  "title",
  "twitter:title",
  "twitter:description",
]);
const TRANSLITERATABLE_META_PROPERTIES = new Set([
  "og:title",
  "og:description",
  "og:site_name",
  "article:section",
  "article:tag",
]);
const TRANSLITERATABLE_META_ITEMPROPS = new Set([
  "name",
  "description",
]);

function transliterateString(Sanscript, text, transliterationSource) {
  if (!text) return text;
  if (transliterationTarget in Sanscript.schemes) {
    if (transliterationTargetAlt == LIPI_DEFAULT) {
      return Sanscript.t(text, transliterationSource, transliterationTarget);
    }
    if (transliterationTargetAlt in Sanscript.schemes) {
      let wordPairs = Sanscript.transliterateWordwise(text, transliterationSource, transliterationTargetAlt).map(function (pair) {
        return [Sanscript.t(pair[0], transliterationSource, transliterationTarget), pair[1]];
      });
      return wordPairsToText(wordPairs);
    }
  } else if (transliterationTarget == LIPI_DEFAULT && transliterationTargetAlt in Sanscript.schemes) {
    let wordPairs = Sanscript.transliterateWordwise(text, transliterationSource, transliterationTargetAlt);
    return wordPairsToText(wordPairs);
  }
  return text;
}

function transliterateHead(Sanscript, transliterationSource) {
  if (typeof document === "undefined" || !document.head) return;
  if (document.documentElement && document.documentElement.hasAttribute("data-sd-head-transliterated")) {
    return;
  }
  if (document.documentElement) {
    document.documentElement.setAttribute("data-sd-head-transliterated", "1");
  }
  if (document.title) {
    document.title = transliterateString(Sanscript, document.title, transliterationSource);
  }
  document.head.querySelectorAll("meta[content]").forEach(function (meta) {
    const name = (meta.getAttribute("name") || "").toLowerCase();
    const prop = (meta.getAttribute("property") || "").toLowerCase();
    const itemprop = (meta.getAttribute("itemprop") || "").toLowerCase();
    if (
      TRANSLITERATABLE_META_NAMES.has(name) ||
      TRANSLITERATABLE_META_PROPERTIES.has(prop) ||
      TRANSLITERATABLE_META_ITEMPROPS.has(itemprop)
    ) {
      const content = meta.getAttribute("content");
      if (content) {
        meta.setAttribute("content", transliterateString(Sanscript, content, transliterationSource));
      }
    }
  });
}

export async function transliterate(node) {
  loadLipi();

  if ((!transliterationTarget || transliterationTarget == LIPI_DEFAULT) && (!transliterationTargetAlt || transliterationTargetAlt == LIPI_DEFAULT)) {
    return;
  }

  const Sanscript = await getSanscript();
  let transliterationSource = pageVars.unicodeScript || "devanagari";
  
  if (!(transliterationSource in Sanscript.schemes)) {
    console.error("Some unsupported scheme! Not transliterating! Check!", transliterationSource);
    return;
  }
  if (transliterationTarget && transliterationTarget != LIPI_DEFAULT && !(transliterationTarget in Sanscript.schemes)) {
    console.error("Some unsupported scheme! Not transliterating! Check!", transliterationTarget);
    return;
  }
  if (transliterationTargetAlt && transliterationTargetAlt != LIPI_DEFAULT && !(transliterationTargetAlt in Sanscript.schemes)) {
    console.error("Some unsupported scheme! Not transliterating! Check!", transliterationTargetAlt);
    return;
  }

  if (typeof document !== "undefined" && node === document.body) {
    transliterateHead(Sanscript, transliterationSource);
  }
  
  var textNodes = utils.textNodesUnder(node);
  textNodes.forEach(function (textNode) {
    if (textNode.parentNode && textNode.parentNode.nodeName.toLowerCase() != "option") {
      textNode.textContent = transliterateString(Sanscript, textNode.textContent, transliterationSource);
    }
  });
}

export function updateTransliteration() {
  var translitrationTargetDropdown = document.getElementById("transliterationDropdown");
  var translitrationTarget = translitrationTargetDropdown.options[translitrationTargetDropdown.selectedIndex].value;
  var translitrationTargetDropdownAlt = document.getElementById("transliterationDropdownAlt");
  var translitrationTargetAlt = translitrationTargetDropdownAlt.options[translitrationTargetDropdownAlt.selectedIndex].value;
  saveLipi(translitrationTarget, translitrationTargetAlt);
  query.setParamsAndGo({"transliterationTarget": translitrationTarget, "transliterationTargetAlt": translitrationTargetAlt});
}