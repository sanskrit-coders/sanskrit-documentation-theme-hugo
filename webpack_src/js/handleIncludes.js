/*
Code to handle includes. handleIncludes() is the entry point.
 */

import urljoin from 'url-join';
import * as query from "./query";
import * as utils from "./utils";
import * as uiLib from "./uiLib";

let expandAllParam = query.getParam("expandAll") || "false";

function cleanId(x) {
  if (!x) {
    return "";
  }
  return x.replace(/[\p{P}\p{S}\s]+/gu, "_");
}

function isDetailOpen(jsInclude) {
  let details = jsInclude.getElementsByTagName("details");
  if (details.length > 0) {
    return details[0].hasAttribute("open");
  } else {
    return false;
  }
}

/*
Example: absoluteUrl("../subfolder1/divaspari/", "../images/forest-fire.jpg") == "../subfolder1/images/forest-fire.jpg"
WARNING NOTE: won't work with say base = "http://google.com" since it does not end with /. 
 */
function absoluteUrl(baseUrl, relative) {
  let baseUrlStr = baseUrl.toString();
  if (relative.startsWith("http") || relative.startsWith("file") || relative.startsWith("/")) {
    return relative;
  }

  let baseWithoutIntraPageLink = baseUrlStr.split("#")[0];
  var baseDirStack = baseWithoutIntraPageLink.toString().split("/");
  baseDirStack.pop(); // remove current file name (or empty string)
  // (omit if "base" is the current folder without trailing slash)
  if (baseDirStack.length === 0) {
    return relative;
  }
  return urljoin(baseDirStack.join("/"), relative.toString());
}


function parseQuoteLevel(jsInclude) {
  const raw = jsInclude.getAttribute("quote");
  if (raw === null || raw.trim() === "") {
    return 0;
  }
  const n = parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function wrapBlockquoteHtml(html, quoteLevel) {
  let out = html;
  for (let i = 0; i < quoteLevel; i++) {
    out = `<blockquote>\n${out}\n</blockquote>`;
  }
  return out;
}

function getCollapseStyle(jsInclude) {
  var collapseStyle = "open";
  if (isDetailOpen(jsInclude)) {
    return collapseStyle;
  }
  if (expandAllParam == "true") {
    return collapseStyle;
  }
  var isCollapsed = jsInclude.classList.contains("collapsed");
  if (isCollapsed) {
    collapseStyle = "";
  }
  return collapseStyle;
}

function getDetailsSummaryText(detailsEl) {
  for (const child of detailsEl.children) {
    if (child.tagName === "SUMMARY") {
      return child.textContent.trim();
    }
  }
  const summary = detailsEl.querySelector("summary");
  return summary ? summary.textContent.trim() : "";
}

function getDetailsContentText(detailsEl) {
  let summaryEl = null;
  for (const child of detailsEl.children) {
    if (child.tagName === "SUMMARY") {
      summaryEl = child;
      break;
    }
  }
  const parts = [];
  for (const node of detailsEl.childNodes) {
    if (node !== summaryEl) {
      parts.push(node.textContent || "");
    }
  }
  return parts.join("").trim();
}

function compileOptionalPattern(pattern, attrName) {
  if (!pattern || pattern.trim() === ".*") {
    return null;
  }
  try {
    return new RegExp(pattern, "us");
  } catch (e) {
    console.error(`Invalid ${attrName} regex:`, pattern, e);
    throw e;
  }
}

function parseInheritedFilters(jsInclude) {
  const raw = jsInclude.getAttribute("data-inherited-filters");
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error("Invalid data-inherited-filters JSON:", raw, e);
    return [];
  }
}

function appendInheritedFilter(includeEl, filterSpec) {
  const existing = parseInheritedFilters(includeEl);
  existing.push({
    detailsPattern: filterSpec.detailsPattern || ".*",
    detailContentPattern: filterSpec.detailContentPattern || ".*",
    summaryPrefix: filterSpec.summaryPrefix || "",
  });
  includeEl.setAttribute("data-inherited-filters", JSON.stringify(existing));
}

function getExplicitIncludeTitle(includeEl) {
  const incTitleAttr = includeEl.getAttribute("includeTitle");
  if (incTitleAttr !== null && incTitleAttr.trim().toLowerCase() === "false") {
    return "";
  }
  return (includeEl.getAttribute("title") || "").trim();
}

function getHtmlTextContent(html) {
  const tempDoc = document.implementation.createHTMLDocument("virtual");
  tempDoc.body.innerHTML = html;
  return (tempDoc.body.textContent || "").trim();
}

function collectMatchingDetails(parentEl, detailsRe, useSummaryPath, contentRe, summaryPrefix, filterSpec, insideRejectedDetails, out) {
  for (const child of parentEl.children) {
    if (child.tagName === "DETAILS") {
      const summaryText = getDetailsSummaryText(child);
      const summaryPath = summaryPrefix
        ? (summaryText ? `${summaryPrefix}/${summaryText}` : summaryPrefix)
        : summaryText;
      const summaryMatches = !detailsRe || detailsRe.test(summaryText) || (useSummaryPath && detailsRe.test(summaryPath));
      const contentMatches = !contentRe || contentRe.test(getDetailsContentText(child));
      if (summaryMatches && contentMatches) {
        out.push(child.outerHTML);
      } else {
        collectMatchingDetails(child, detailsRe, useSummaryPath, contentRe, summaryPath, filterSpec, true, out);
      }
    } else if (child.classList && child.classList.contains("js_include")) {
      const incTitle = getExplicitIncludeTitle(child);
      if (insideRejectedDetails) {
        if (!detailsRe || !incTitle) {
          continue;
        }
        const incPath = summaryPrefix ? `${summaryPrefix}/${incTitle}` : incTitle;
        if (!detailsRe.test(incTitle) && !(useSummaryPath && detailsRe.test(incPath))) {
          continue;
        }
      }
      const clone = child.cloneNode(false);
      clone.setAttribute("unfilled", "");
      appendInheritedFilter(clone, {
        detailsPattern: filterSpec.detailsPattern,
        detailContentPattern: filterSpec.detailContentPattern,
        summaryPrefix,
      });
      out.push(clone.outerHTML);
    } else if (child.tagName !== "SUMMARY") {
      collectMatchingDetails(child, detailsRe, useSummaryPath, contentRe, summaryPrefix, filterSpec, insideRejectedDetails, out);
    }
  }
}

export function filterDetailsByPattern(html, detailsPattern, detailContentPattern = ".*", summaryPrefix = "") {
  let detailsRe, contentRe;
  try {
    detailsRe = compileOptionalPattern(detailsPattern, "detailsPattern");
    contentRe = compileOptionalPattern(detailContentPattern, "detailContentPattern");
  } catch (e) {
    return html;
  }
  if (!detailsRe && !contentRe) {
    return html;
  }
  const useSummaryPath = Boolean(detailsPattern && detailsPattern.includes("/"));
  const tempDoc = document.implementation.createHTMLDocument("virtual");
  tempDoc.body.innerHTML = html;
  const matched = [];
  const filterSpec = {
    detailsPattern: detailsPattern || ".*",
    detailContentPattern: detailContentPattern || ".*",
  };
  collectMatchingDetails(tempDoc.body, detailsRe, useSummaryPath, contentRe, summaryPrefix || "", filterSpec, false, matched);
  return matched.join("\n\n");
}

function getIntLevelForH1(newLevelForH1) {
  let intLevelForH1 = parseInt(newLevelForH1);
  if (newLevelForH1 === undefined || !isNaN(intLevelForH1)) {
    if (intLevelForH1 < 1 || intLevelForH1 > 6) {
      console.error("Ignoring invalid newLevelForH1: %d, using 6", intLevelForH1);
      intLevelForH1 = 6;
    }
  }
  return intLevelForH1;
}

function relativizeIncludeElements(documentElement, includedPageRelativeUrl, newLevelForH1) {
  let intLevelForH1 = getIntLevelForH1(newLevelForH1);

  [...documentElement.body.getElementsByClassName('js_include')].forEach(function (x) {
    x.setAttribute("url", absoluteUrl(includedPageRelativeUrl, x.getAttribute("url")));
    let includedPageH1LevelInt = getIntLevelForH1(x.getAttribute("newLevelForH1"));
    if (!isNaN(includedPageH1LevelInt)) {
      includedPageH1LevelInt = Math.min(6, ((includedPageH1LevelInt - 1) + intLevelForH1));
      x.setAttribute("newLevelForH1", includedPageH1LevelInt.toString());
    }
  });
}

function relativizeHeaderElements(documentElement, includedPageRelativeUrl, newLevelForH1) {
  /*
  Fix headers in the included html so as to not mess up the table of contents
  of the including page.
  Adjusting the heading levels to retain substructure seems more complicated -
  getting the heading "under" which element falls seems non-trivial.
   */
  var headers = Array.from(documentElement.body.querySelectorAll("h1, h2, h3, h4, h5, h6"));
  let intLevelForH1 = getIntLevelForH1(newLevelForH1);

  var idPrefix = cleanId(includedPageRelativeUrl);
  headers.forEach(function (headerElement) {
    let oldTagName = headerElement.tagName.toLowerCase();
    if (!isNaN(intLevelForH1)) {
      var hLevel = parseInt(headerElement.tagName.substring(1));
      var hLevelNew = Math.min(6, intLevelForH1 - 1 + hLevel);
      var newId = idPrefix + "_" + cleanId(headerElement.getAttribute("id"));
      let newTagName = `h${hLevelNew}`;

      // Placing the below element after outerHTML rewrite was seen not to have any effect.
      headerElement.setAttribute("id", newId);
      headerElement.outerHTML = headerElement.outerHTML.replace(`<${oldTagName}`, `<${newTagName}`).replace(`</${oldTagName}`, `</${newTagName}`);
    } else if (newLevelForH1 == "b[]") {
      headerElement.outerHTML =
          headerElement.outerHTML.replace(new RegExp(`<${oldTagName}([^>]*>)`), `<b$1[`).replace(new RegExp(`</${oldTagName}>`), `]</b><br>`);
    }
  });
}

function relativizeIds(documentElement, includedPageRelativeUrl) {
  var idPrefix = cleanId(includedPageRelativeUrl);
  let idElements = documentElement.body.querySelectorAll("[id]");
  if (idElements.length === 0) {
    return;
  }
  const hrefMap = new Map();
  documentElement.body.querySelectorAll("[href^='#']").forEach(function (anchor) {
    const href = anchor.getAttribute("href");
    let list = hrefMap.get(href);
    if (!list) {
      list = [];
      hrefMap.set(href, list);
    }
    list.push(anchor);
  });
  idElements.forEach(function (idElement) {
    let id = idElement.getAttribute("id");
    if (id.startsWith(idPrefix)) {
      return;
    }
    if (idElement.tagName.toLowerCase().startsWith("h")) {
      // Headers should already be relativized.
      return;
    }
    let newId = `${idPrefix}_${id}`;
    idElement.setAttribute("id", newId);
    const links = hrefMap.get(`#${id}`);
    if (links) {
      links.forEach(function (anchor) {
        anchor.setAttribute("href", `#${newId}`);
      });
    }
  });
}

function removeNeedlessElements(body) {
  body.querySelectorAll("script, footer, #disqus_thread, #toc, #toc_header, .back-to-top").forEach(x => x.remove());
}

/** When you include html from one page within another, you need to fix image urls, anchor urls etc..
 *
 * @param includedPageRelativeUrl
 * @param html
 * @param newLevelForH1
 * @returns {*}
 */
function relativizeHtml(includedPageRelativeUrl, html, newLevelForH1) {

  // parse html, but without loading images. Hence this.
  // Tip from: https://stackoverflow.com/questions/15113910/jquery-parse-html-without-loading-images
  var virtualDocument = document.implementation.createHTMLDocument('virtual');
  virtualDocument.body.innerHTML = html;

  removeNeedlessElements(virtualDocument.body);

  // Fix js_includes
  relativizeIncludeElements(virtualDocument, includedPageRelativeUrl, newLevelForH1);
  relativizeHeaderElements(virtualDocument, includedPageRelativeUrl, newLevelForH1);

  // Fix image, spreadsheet and other urls.
  virtualDocument.body.querySelectorAll("[src]").forEach(function (x) {
    x.setAttribute("src", absoluteUrl(includedPageRelativeUrl, x.getAttribute("src")));
  });
  // The below also fixes footnotes.
  relativizeIds(virtualDocument, includedPageRelativeUrl);

  virtualDocument.querySelectorAll("div.footnotes").forEach(function (divElement) {
    if (divElement.parentElement.nodeName == "details") {
      return;
    }
    let details = utils.createDetailElement(virtualDocument, "Footnotes");
    divElement.parentNode.replaceChild(details, divElement);
    details.appendChild(divElement);
  });
  return virtualDocument.body.innerHTML;
}

/* This function looks at the html of the page to be included, and changes it in the following ways:
- It fixes heading levels and figures out whether a title is needed.
- It fixes urls of images, links and includes to be relative to the includedPageUrl (which is inturn relative to the current page url), so that they work as expected when included in the given page.
*/

// An async function returns results wrapped in Promise objects.
async function processAjaxResponseHtml(responseHtml, jsInclude) {
  let includedPageNewLevelForH1 = jsInclude.getAttribute("newLevelForH1");
  let includedPageRelativeUrl = getRelativeIncludedPageUrl(jsInclude);
  var virtualDocument = document.implementation.createHTMLDocument('virtual');

  // Setup title
  let addTitle = jsInclude.getAttribute("includeTitle") || jsInclude.getAttribute("title");
  let post_id = cleanId(includedPageRelativeUrl);
  virtualDocument.body.innerHTML = responseHtml;
  var h1Element = virtualDocument.querySelector("h1");
  var title = jsInclude.getAttribute("title");
  if (!title && h1Element) {
    title = h1Element.textContent;
  }

  // Setup content
  var contentHtml;
  let content_div_id = `included_content_${post_id}`;
  var contentElement = virtualDocument.querySelector("#post_content");
  let collapseStyle = getCollapseStyle(jsInclude);
  let contentInnerHtml = responseHtml;
  if (!contentElement) {
    contentInnerHtml = responseHtml;
  } else {
    // We don't want multiple post_content divs, hence we replace with an included-post-content div.
    contentInnerHtml = contentElement.innerHTML;
  }
  let detailsPattern = jsInclude.getAttribute("detailsPattern") || ".*";
  let detailContentPattern = jsInclude.getAttribute("detailContentPattern") || ".*";
  contentInnerHtml = filterDetailsByPattern(contentInnerHtml, detailsPattern, detailContentPattern);

  const inheritedFilters = parseInheritedFilters(jsInclude);
  const ownTitle = (addTitle && addTitle != "false") ? (title || "").trim() : "";
  let suppressWrapper = false;
  for (const flt of inheritedFilters) {
    if (!contentInnerHtml.trim()) {
      suppressWrapper = true;
      break;
    }
    const fDp = flt.detailsPattern || ".*";
    const fDcp = flt.detailContentPattern || ".*";
    const fPrefix = flt.summaryPrefix || "";
    let fDetailsRe, fContentRe;
    try {
      fDetailsRe = compileOptionalPattern(fDp, "detailsPattern");
      fContentRe = compileOptionalPattern(fDcp, "detailContentPattern");
    } catch (e) {
      continue;
    }
    if (!fDetailsRe && !fContentRe) {
      continue;
    }
    const fUseSummaryPath = Boolean(fDp && fDp.includes("/"));
    const ownPath = fPrefix ? (ownTitle ? `${fPrefix}/${ownTitle}` : fPrefix) : ownTitle;
    const titleMatches = Boolean(
      !suppressWrapper && ownTitle && (
        !fDetailsRe || fDetailsRe.test(ownTitle) || (fUseSummaryPath && fDetailsRe.test(ownPath))
      )
    );
    const contentMatches = titleMatches && (!fContentRe || fContentRe.test(getHtmlTextContent(contentInnerHtml)));
    if (titleMatches && contentMatches) {
      continue;
    }
    const nextPrefix = (!suppressWrapper && ownTitle) ? ownPath : fPrefix;
    suppressWrapper = true;
    contentInnerHtml = filterDetailsByPattern(contentInnerHtml, fDp, fDcp, nextPrefix);
  }

  if (inheritedFilters.length > 0 && suppressWrapper) {
    if (!contentInnerHtml.trim()) {
      return "";
    }
    contentHtml = contentInnerHtml;
    const quoteLevel = parseQuoteLevel(jsInclude);
    if (quoteLevel > 0) {
      contentHtml = wrapBlockquoteHtml(contentHtml, quoteLevel);
    }
    return relativizeHtml(includedPageRelativeUrl, contentHtml, includedPageNewLevelForH1);
  }

  // Setup edit link
  var editLinkElement = virtualDocument.querySelector("#editLink");
  var editLinkHtml = "";
  if (editLinkElement) {
    editLinkHtml = `<a class="btn btn-secondary" href="${editLinkElement.getAttribute("href")}"><i class="fas fa-edit"></i></a>`;
  }
  // Default value below is for layout sanity.
  var titleHtml = "<span></span>";
  if (addTitle && addTitle != "false") {
    if (addTitle != "plain") {
      titleHtml = `<h1 id='${cleanId(title)}'>${title}</h1>`;
    } else {
      titleHtml = `<span>${title}</span>`;
    }
  }
  let popoutLink = `<a class='btn btn-secondary' href='${includedPageRelativeUrl}'><i class="fas fa-external-link-square-alt"></i></a>`;
  var titleRowHtml = `<span class='d-flex justify-content-between' style="white-space: pre-wrap;"> ${titleHtml}<div class="section-nav row noPrint">${popoutLink}${editLinkHtml}</div></span>`;

  if (collapseStyle == "" || (addTitle && addTitle != "false")) {
    contentHtml = `<details ${collapseStyle} class='included-post-content' id="${content_div_id}"><summary>${titleRowHtml}</summary>\n\n${contentInnerHtml}</details>`;
  } else {
    contentHtml = `${titleRowHtml}\n\n${contentInnerHtml}`;
  }
  const quoteLevel = parseQuoteLevel(jsInclude);
  if (quoteLevel > 0) {
    contentHtml = wrapBlockquoteHtml(contentHtml, quoteLevel);
  }

  return relativizeHtml(includedPageRelativeUrl, contentHtml, includedPageNewLevelForH1);
}

/*
Get included page url relative to the current page url.
* */
function getRelativeIncludedPageUrl(jsInclude) {
  var includedPageUrl = jsInclude.getAttribute("url");
  if (includedPageUrl.endsWith("/")) {
    // In case one loads file://x/y/z/ rather than http://x/y/z/, the following is needed. 
    includedPageUrl = includedPageUrl + "index.html";
  }
  return includedPageUrl;
}

/**
 *
 * @param jsInclude
 * @returns {Promise<string|*>}
 */
async function fillJsInclude(jsInclude) {
  if (!jsInclude.hasAttribute("unfilled")) {
    console.debug("Refusing to refill element", jsInclude);
    return "Already loaded";
  }
  jsInclude.removeAttribute("unfilled");
  
  if (jsInclude.firstChild) {
    jsInclude.firstChild.removeEventListener("toggle", detailsJsIncludeLoader);
  }
  let includedPageUrl = getRelativeIncludedPageUrl(jsInclude);
  if (includedPageUrl == "") {
    console.error("Invalid url!", jsInclude);
    return "Invalid url!";
  }
  console.info("Inserting include for %s given tag:", includedPageUrl, jsInclude);
  let getAjaxResponsePromise = utils.getAjaxResponsePromise(includedPageUrl);

  async function processingFn(response) {
    let responseHtml = response;
    if (includedPageUrl.endsWith(".md")) {
      const { markdownToHtml } = await import(/* webpackChunkName: "mdInclude" */ "./mdInclude");
      responseHtml = markdownToHtml(response, jsInclude, includedPageUrl);
    }
    return processAjaxResponseHtml(responseHtml, jsInclude);
  }

  return getAjaxResponsePromise.then(processingFn).then(async function (contentElement) {
    jsInclude.innerHTML = contentElement;
    if (!contentElement.trim() && jsInclude.hasAttribute("data-inherited-filters")) {
      jsInclude.hidden = true;
    }
    await uiLib.prepareContentWithoutIncludes(jsInclude);
    // Second level includes will be handled by another handleIncludes() call. So, we don't worry about them here, beyond marking them unfilled.
    let secondLevelIncludes = [...jsInclude.getElementsByClassName('js_include')]
      .filter(x => x.parentElement && x.parentElement.closest('.js_include') === jsInclude);
    secondLevelIncludes.forEach(function (x) { x.setAttribute("unfilled", ""); });
    const event = new CustomEvent('jsFill', { detail: "Success", bubbles: true });
    jsInclude.dispatchEvent(event);
    return jsInclude;
  }).catch(async function (error) {
    var title = "Missing page.";
    var titleHtml = "<h1 id='" + cleanId(title) + "'>" + title + "</h1>";
    var elementToInclude = `${titleHtml}<div id="post_content">Could not get: <a href='${includedPageUrl}'> ${includedPageUrl}</a> . See debug messages in console for details.</div>`;
    elementToInclude = await processAjaxResponseHtml(elementToInclude, jsInclude);
    jsInclude.innerHTML = elementToInclude;

    console.warn("An error!", error);
    const event = new CustomEvent('jsFill', { detail: "Failure", bubbles: true });
    jsInclude.dispatchEvent(event);
    return jsInclude;
  });
}

function detailsJsIncludeLoader(event) {
  if (event.type == "toggle") {
    fillJsInclude(event.target.parentNode);
  }
}

function addPlaceholderDetail(jsInclude) {
  jsInclude.setAttribute("unfilled", "");
  if (jsInclude.children.length > 0) {
    return 0;
  }
  let includedPageRelativeUrl = getRelativeIncludedPageUrl(jsInclude);
  let title = jsInclude.getAttribute("title") || "...{Loading}...";
  let addTitle = jsInclude.getAttribute("includeTitle") || jsInclude.getAttribute("title");
  let popoutLink = `<a class='btn btn-secondary' href='${includedPageRelativeUrl}'><i class="fas fa-external-link-square-alt"></i></a>`;
  let titleHtml = "<span></span>";
  if (addTitle && addTitle != "false") {
    titleHtml = addTitle != "plain" ? `<h1 id='${cleanId(title)}'>${title}</h1>` : `<span>${title}</span>`;
  }
  let titleRowHtml = `<span class='d-flex justify-content-between' style="white-space: pre-wrap;"> ${titleHtml}<div class="section-nav row noPrint">${popoutLink}</div></span>`;
  const collapseStyle = getCollapseStyle(jsInclude);
  if (collapseStyle == "" || (addTitle && addTitle != "false")) {
    let content_div_id = `included_content_${cleanId(includedPageRelativeUrl)}`;
    jsInclude.innerHTML = `<details ${collapseStyle} class='included-post-content' id="${content_div_id}"><summary>${titleRowHtml}</summary>\n\n<details class='included-post-content'><summary>🦅🦍…🐒🐍<span>${title}</span></summary>\n\n"...{Loading}..."</details></details>`;
    if (collapseStyle == "") {
      jsInclude.firstChild.addEventListener("toggle", detailsJsIncludeLoader);
    }
  } else {
    jsInclude.innerHTML = `${titleRowHtml}\n\n<details class='included-post-content'><summary>🦅🦍…🐒🐍<span>${title}</span></summary>\n\n"...{Loading}..."</details>`;
  }
  return 1;
}

// Fill includes with a bounded number in flight at a time. (Previously a
// setInterval started one include per second, so a page with N includes took
// at least N seconds before all of them had even started loading.)
const MAX_PARALLEL_INCLUDES = 4;

async function fillIncludesWithLimit(jsIncludes, onProgress) {
  let nextIndex = 0;
  let completedIncludes = 0;
  async function worker() {
    while (nextIndex < jsIncludes.length) {
      let jsInclude = jsIncludes[nextIndex];
      nextIndex++;
      await fillJsInclude(jsInclude).catch(reason => console.error(reason));
      completedIncludes++;
      onProgress(completedIncludes);
    }
  }
  let workerCount = Math.min(MAX_PARALLEL_INCLUDES, jsIncludes.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}

// Process includes of the form:
// <div class="js_include" url="../xyz/"/>.
// can't easily use a worker - workers cannot access DOM (workaround: pass strings back and forth), cannot access jquery library.
export default function handleIncludes(jsIncludesIn) {
  console.log("Entering handleIncludes.");
  let includeStyle = query.getParam("includeStyle") || "on";
  if (includeStyle != "on") {
    console.log("Not filling includes.");
    return;
  }
  let jsIncludes = jsIncludesIn;
  if (!jsIncludes) {
    jsIncludes = Array.from(document.getElementsByClassName("js_include"))
      .filter(x => !x.parentElement || !x.parentElement.closest(".js_include"));
  }
  console.log("Got includes", jsIncludes);
  let progressBar = document.getElementById("progressLoading");
  let progressBarDiv = document.getElementById("progressBarDiv");
  if (jsIncludes.length === 0) {
    if (progressBarDiv) progressBarDiv.hidden = true;
    return;
  }
  if (progressBar) {
    progressBar.setAttribute("max", jsIncludes.length.toString());
    progressBar.setAttribute("value", "0");
  }
  // Every include tag is initially forced to have the attribute "unfilled" irrespective of whether the html has it.
  jsIncludes.forEach(addPlaceholderDetail);

  function postIncludeTasks() {
    if (progressBarDiv) progressBarDiv.hidden = true;
    // Some included pages may have resulted in new jsInclude elements!
    let newJsIncludes = Array.from(document.getElementsByClassName("js_include")).filter(
      x => x.hasAttribute("unfilled") && (!x.parentElement || !x.parentElement.closest(".js_include[unfilled]"))
    );
    console.log("Checking subincludes", newJsIncludes.length);
    if (newJsIncludes.length) {
      console.warn("Got jsIncludes within the included pages!", newJsIncludes);
      handleIncludes(newJsIncludes);
    } else {
      uiLib.finalizePagePostInclusion();
    }
  }

  console.log(`Filling ${jsIncludes.length} includes with up to ${MAX_PARALLEL_INCLUDES} in parallel.`);
  fillIncludesWithLimit(jsIncludes, function (completedIncludes) {
    console.log("Done including %d out of %d.", completedIncludes, jsIncludes.length);
    if (progressBar) progressBar.setAttribute("value", completedIncludes.toString());
  }).then(postIncludeTasks);
  return jsIncludes.length;
}