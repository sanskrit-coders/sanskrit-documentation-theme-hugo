export const FILTER_PARAM = "layer";
export const FILTER_LIST_PARAM = "layers";
export const HIDE_PARAM = "hideLayer";
export const HIDE_LIST_PARAM = "hideLayers";
export const EXPAND_PARAM = "expand";

const ALL_FILTER_PARAMS = [
  FILTER_PARAM,
  FILTER_LIST_PARAM,
  HIDE_PARAM,
  HIDE_LIST_PARAM,
  EXPAND_PARAM,
];
const NAV_LINK_IDS = ["nextPage", "nextPageFoot", "previousPage", "previousPageFoot"];

const EXPAND_ORIG_ATTR = "data-sd-orig-open";
const RAW_SUMMARY_KEY = "sdRawSummary";
const RAW_TITLE_KEY = "sdRawTitle";

let listenersBound = false;
let initialized = false;
let wasExpandApplied = false;
let currentState = null;

export function cleanSummaryText(text) {
  return (text || "")
    .replace(/\.\.\.\{Loading\}\.\.\./g, "")
    .replace(/\s*-\s*\d+\/\d+\s*व्यत्यस्त-स्वराः/g, "")
    .replace(/\s*\(\s*\d+\/\d+\s*व्यत्यस्त-स्वराः\s*\)/g, "")
    .replace(/\s*\(\s*यन्त्र-स्वरः\s*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeFoldSearch(text) {
  return (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function getDirectSummary(detailsEl) {
  for (const child of detailsEl.children) {
    if (child.tagName === "SUMMARY") {
      return child;
    }
  }
  return null;
}

function getSummaryCleanText(summaryEl) {
  if (!summaryEl) return "";
  if (!summaryEl.querySelector(".section-nav")) {
    return cleanSummaryText(summaryEl.textContent);
  }
  const clone = summaryEl.cloneNode(true);
  clone.querySelectorAll(".section-nav").forEach(el => el.remove());
  return cleanSummaryText(clone.textContent);
}

function getIncludeDisplayTitle(incEl) {
  const firstChild = incEl.firstElementChild;
  if (firstChild && firstChild.tagName === "SPAN") {
    const heading = firstChild.querySelector("h1,h2,h3,h4,h5,h6,span");
    if (heading && cleanSummaryText(heading.textContent)) {
      return cleanSummaryText(heading.textContent);
    }
  }
  return cleanSummaryText(incEl.getAttribute("title") || "");
}

export function snapshotRawLabels(node) {
  if (!node || typeof node.querySelectorAll !== "function") return;
  node.querySelectorAll("details > summary").forEach(summary => {
    if (!summary.dataset[RAW_SUMMARY_KEY]) {
      const cleaned = getSummaryCleanText(summary);
      if (cleaned && !cleaned.startsWith("🦅🦍…🐒🐍")) {
        summary.dataset[RAW_SUMMARY_KEY] = cleaned;
      }
    }
  });
  node.querySelectorAll(".js_include[title]").forEach(inc => {
    if (!inc.dataset[RAW_TITLE_KEY]) {
      const cleaned = cleanSummaryText(inc.getAttribute("title"));
      if (cleaned) {
        inc.dataset[RAW_TITLE_KEY] = cleaned;
      }
    }
  });
}

function isIgnoredElement(el) {
  if (!el || el.nodeType !== 1) return true;
  if (el.id === "toc_card" || el.id === "details_filter_card") return true;
  const tag = el.tagName;
  return tag === "ASIDE" || tag === "HEADER" || tag === "FOOTER" || tag === "SCRIPT" || tag === "STYLE";
}

function hasMatchingChildDetailsTitle(incEl, cleanedTitle) {
  for (const child of incEl.children) {
    if (child.tagName === "DETAILS") {
      const sum = getDirectSummary(child);
      const sumText = sum ? (sum.dataset[RAW_SUMMARY_KEY] || getSummaryCleanText(sum)) : "";
      if (sumText === cleanedTitle) {
        return true;
      }
    }
  }
  return false;
}

export function collectFilterItems(rootEl) {
  const allItems = [];
  const rootItems = [];

  function walk(container, parentItem) {
    for (const child of container.children) {
      if (isIgnoredElement(child)) continue;

      if (child.tagName === "DETAILS") {
        if (child.classList.contains("headingDetail")) {
          walk(child, parentItem);
          continue;
        }
        if (child.classList.contains("AutoCollection")) {
          continue;
        }
        const summaryEl = getDirectSummary(child);
        const rawTitle = summaryEl
          ? (summaryEl.dataset[RAW_SUMMARY_KEY] || getSummaryCleanText(summaryEl))
          : "";
        const displayTitle = getSummaryCleanText(summaryEl);
        if (!rawTitle || rawTitle === "Footnotes" || rawTitle.startsWith("🦅🦍…🐒🐍")) {
          continue;
        }
        const item = {
          el: child,
          rawTitle,
          displayTitle: displayTitle || rawTitle,
          parent: parentItem,
          children: [],
        };
        allItems.push(item);
        if (parentItem) {
          parentItem.children.push(item);
        } else {
          rootItems.push(item);
        }
        for (const grandChild of child.children) {
          if (grandChild !== summaryEl) {
            if (grandChild.tagName === "DETAILS" || grandChild.classList.contains("js_include")) {
              walkSingleElement(grandChild, item);
            } else {
              walk(grandChild, item);
            }
          }
        }
        continue;
      }

      if (child.classList && child.classList.contains("js_include")) {
        const incTitleAttr = child.getAttribute("includeTitle");
        const rawTitle = cleanSummaryText(
          child.dataset[RAW_TITLE_KEY] || child.getAttribute("title") || ""
        );
        const isCollapsed = child.classList.contains("collapsed");
        if (
          !isCollapsed &&
          rawTitle &&
          (!incTitleAttr || incTitleAttr.trim().toLowerCase() !== "false") &&
          !hasMatchingChildDetailsTitle(child, rawTitle)
        ) {
          const displayTitle = getIncludeDisplayTitle(child) || rawTitle;
          const item = {
            el: child,
            rawTitle,
            displayTitle,
            parent: parentItem,
            children: [],
          };
          allItems.push(item);
          if (parentItem) {
            parentItem.children.push(item);
          } else {
            rootItems.push(item);
          }
          walk(child, item);
          continue;
        }
      }

      walk(child, parentItem);
    }
  }

  function walkSingleElement(el, parentItem) {
    // Wrap in a temporary walker pass by checking el directly via a 1-element array
    walk({ children: [el] }, parentItem);
  }

  if (rootEl) {
    walk(rootEl, null);
  }
  return { allItems, rootItems };
}

export function computePrefixCollapseSet(rawTitles) {
  const rawCounts = new Map();
  for (const t of rawTitles) {
    rawCounts.set(t, (rawCounts.get(t) || 0) + 1);
  }

  const suffixesByPrefix = new Map();
  for (const t of rawCounts.keys()) {
    const idx = t.indexOf(" - ");
    if (idx <= 0) continue;
    const prefix = t.slice(0, idx).trim();
    const suffix = t.slice(idx + 3).trim();
    if (!suffixesByPrefix.has(prefix)) {
      suffixesByPrefix.set(prefix, []);
    }
    suffixesByPrefix.get(prefix).push({ title: t, suffix, count: rawCounts.get(t) });
  }

  const collapsedPrefixes = new Set();
  for (const [prefix, entries] of suffixesByPrefix.entries()) {
    if (/^विश्वास-+प्रस्तुतिः$/.test(prefix)) {
      collapsedPrefixes.add(prefix);
      continue;
    }
    if (prefix === "मूलम्" && entries.every(e => /^[0-9०-९.]+$/.test(e.suffix))) {
      collapsedPrefixes.add(prefix);
      continue;
    }
    let singletons = 0;
    let repeated = 0;
    for (const e of entries) {
      if (e.count === 1) {
        singletons++;
      } else {
        repeated++;
      }
    }
    if (singletons >= 2 && singletons > repeated) {
      collapsedPrefixes.add(prefix);
    }
  }
  return collapsedPrefixes;
}

export function assignCanonicalKeys(allItems) {
  const collapsedPrefixes = computePrefixCollapseSet(allItems.map(i => i.rawTitle));

  for (const item of allItems) {
    let rawKey = item.rawTitle;
    let displayKey = item.displayTitle;

    if (/^विश्वास-+प्रस्तुतिः$/.test(rawKey)) {
      rawKey = "विश्वास-प्रस्तुतिः";
      displayKey = displayKey.replace(/--+/g, "-");
    } else {
      const idx = rawKey.indexOf(" - ");
      if (idx > 0) {
        const prefix = rawKey.slice(0, idx).trim();
        if (collapsedPrefixes.has(prefix)) {
          rawKey = /^विश्वास-+प्रस्तुतिः$/.test(prefix) ? "विश्वास-प्रस्तुतिः" : prefix;
          const dIdx = displayKey.indexOf(" - ");
          if (dIdx > 0) {
            displayKey = displayKey.slice(0, dIdx).trim().replace(/--+/g, "-");
          }
        }
      }
    }
    item.key = rawKey;
    item.displayKey = displayKey || rawKey;
  }
}

export function buildFilterTree(rootItems) {
  const rootNodes = [];
  const leafMap = new Map();
  const nodeCount = { value: 0 };

  function mergeItemsIntoNodes(items, targetList, depth) {
    const byKey = new Map();
    for (const node of targetList) {
      byKey.set(node.key, node);
    }

    for (const item of items) {
      let node = byKey.get(item.key);
      if (!node) {
        node = {
          key: item.key,
          displayKey: item.displayKey,
          count: 0,
          depth,
          hasLeafInstances: false,
          children: [],
          descendantLeaves: [],
        };
        byKey.set(item.key, node);
        targetList.push(node);
        nodeCount.value++;
      }
      node.count++;
      if (item.children.length > 0) {
        mergeItemsIntoNodes(item.children, node.children, depth + 1);
      } else {
        node.hasLeafInstances = true;
      }
    }
  }

  mergeItemsIntoNodes(rootItems, rootNodes, 0);

  function computeLeaves(node) {
    if (node.children.length === 0) {
      node.descendantLeaves = [node.key];
      if (!leafMap.has(node.key)) {
        leafMap.set(node.key, node.displayKey);
      }
      return node.descendantLeaves;
    }
    const set = new Set();
    if (node.hasLeafInstances) {
      set.add(node.key);
      if (!leafMap.has(node.key)) {
        leafMap.set(node.key, node.displayKey);
      }
    }
    for (const child of node.children) {
      for (const k of computeLeaves(child)) {
        set.add(k);
      }
    }
    node.descendantLeaves = Array.from(set);
    return node.descendantLeaves;
  }

  for (const r of rootNodes) {
    computeLeaves(r);
  }

  return {
    rootNodes,
    leafKeys: Array.from(leafMap.keys()),
    leafDisplayMap: leafMap,
    totalNodes: nodeCount.value,
  };
}

export function parseUrlFilterSpec(searchStr) {
  const params = new URLSearchParams(searchStr || "");
  const expand = params.get(EXPAND_PARAM) === "1" || params.get(EXPAND_PARAM) === "true";

  const hasLayer = params.has(FILTER_PARAM) || params.has(FILTER_LIST_PARAM);
  const hasHide = params.has(HIDE_PARAM) || params.has(HIDE_LIST_PARAM);

  if (hasLayer) {
    const keys = new Set();
    for (const v of params.getAll(FILTER_PARAM)) {
      if (v) keys.add(v);
    }
    for (const v of params.getAll(FILTER_LIST_PARAM)) {
      v.split(",").map(s => s.trim()).filter(Boolean).forEach(k => keys.add(k));
    }
    return { mode: "include", keys, expand, hasUrlFilter: true };
  }

  if (hasHide) {
    const keys = new Set();
    for (const v of params.getAll(HIDE_PARAM)) {
      if (v) keys.add(v);
    }
    for (const v of params.getAll(HIDE_LIST_PARAM)) {
      v.split(",").map(s => s.trim()).filter(Boolean).forEach(k => keys.add(k));
    }
    return { mode: "exclude", keys, expand, hasUrlFilter: true };
  }

  return { mode: "all", keys: new Set(), expand, hasUrlFilter: expand };
}

function matchesSpecKey(leafKey, leafDisplay, specKeys, leafKeySet) {
  if (specKeys.has(leafKey) || (leafDisplay && specKeys.has(leafDisplay))) {
    return true;
  }
  for (const sk of specKeys) {
    if (!leafKeySet.has(sk) && (leafKey.startsWith(sk + " - ") || (leafDisplay && leafDisplay.startsWith(sk + " - ")))) {
      return true;
    }
    if (sk.startsWith(leafKey + " - ") || (leafDisplay && sk.startsWith(leafDisplay + " - "))) {
      return true;
    }
  }
  return false;
}

function buildCheckedSetFromSpec(spec, leafKeys, leafDisplayMap) {
  const leafKeySet = new Set(leafKeys);
  const displayToRaw = new Map();
  for (const [raw, disp] of leafDisplayMap.entries()) {
    if (!displayToRaw.has(disp)) {
      displayToRaw.set(disp, raw);
    }
  }
  const normalizedSpecKeys = new Set();
  for (const k of spec.keys) {
    normalizedSpecKeys.add(k);
    if (displayToRaw.has(k)) {
      normalizedSpecKeys.add(displayToRaw.get(k));
    }
  }

  const checked = new Set();
  if (spec.mode === "include") {
    for (const k of leafKeys) {
      if (matchesSpecKey(k, leafDisplayMap.get(k), normalizedSpecKeys, leafKeySet)) {
        checked.add(k);
      }
    }
  } else if (spec.mode === "exclude") {
    for (const k of leafKeys) {
      if (!matchesSpecKey(k, leafDisplayMap.get(k), normalizedSpecKeys, leafKeySet)) {
        checked.add(k);
      }
    }
  } else {
    for (const k of leafKeys) {
      checked.add(k);
    }
  }
  return checked;
}

function applyFilterToDom(state) {
  const { rootItems, checkedKeys, expandShown } = state;

  function applyItem(item) {
    let visible;
    if (item.children.length === 0) {
      visible = checkedKeys.has(item.key);
    } else {
      visible = false;
      for (const child of item.children) {
        if (applyItem(child)) {
          visible = true;
        }
      }
    }

    item.el.hidden = !visible;

    if (item.el.tagName === "DETAILS") {
      if (!item.el.hasAttribute(EXPAND_ORIG_ATTR)) {
        item.el.setAttribute(EXPAND_ORIG_ATTR, item.el.open ? "1" : "0");
      }
      if (expandShown) {
        item.el.open = visible;
      } else if (wasExpandApplied) {
        item.el.open = item.el.getAttribute(EXPAND_ORIG_ATTR) === "1";
      }
    }
    return visible;
  }

  for (const item of rootItems) {
    applyItem(item);
  }
  wasExpandApplied = expandShown;
}

function syncUrlFromState(state) {
  if (typeof window === "undefined") return;
  const { leafKeys, checkedKeys, expandShown } = state;
  const url = new URL(window.location.href);

  url.searchParams.delete(FILTER_PARAM);
  url.searchParams.delete(FILTER_LIST_PARAM);
  url.searchParams.delete(HIDE_PARAM);
  url.searchParams.delete(HIDE_LIST_PARAM);
  url.searchParams.delete(EXPAND_PARAM);

  const selected = leafKeys.filter(k => checkedKeys.has(k));
  const unselected = leafKeys.filter(k => !checkedKeys.has(k));

  if (unselected.length > 0) {
    if (selected.length === 0) {
      url.searchParams.set(FILTER_PARAM, "");
    } else if (selected.length <= unselected.length) {
      for (const k of selected) {
        url.searchParams.append(FILTER_PARAM, k);
      }
    } else {
      for (const k of unselected) {
        url.searchParams.append(HIDE_PARAM, k);
      }
    }
  }

  if (expandShown) {
    url.searchParams.set(EXPAND_PARAM, "1");
  }

  try {
    window.history.replaceState(null, "", url.href);
    const errEl = document.getElementById("details_filter_error");
    if (errEl) errEl.hidden = true;
  } catch (e) {
    console.warn("Could not update URL query params:", e);
    if (window.location.protocol !== "file:") {
      const errEl = document.getElementById("details_filter_error");
      if (errEl) {
        errEl.textContent = `Could not update URL for sharing: ${e.message || e}`;
        errEl.hidden = false;
      }
    }
  }
  syncNavLinksFilterParams(url.search);
}

export function syncFilterParamsToUrl(targetUrl, searchStr) {
  if (!targetUrl) return targetUrl;
  const srcSearch = searchStr !== undefined
    ? searchStr
    : (typeof window !== "undefined" ? window.location.search : "");
  try {
    const base = typeof window !== "undefined" ? window.location.href : "http://localhost/";
    const url = new URL(targetUrl, base);
    const srcParams = new URLSearchParams(srcSearch || "");
    for (const k of ALL_FILTER_PARAMS) {
      url.searchParams.delete(k);
      for (const v of srcParams.getAll(k)) {
        url.searchParams.append(k, v);
      }
    }
    return url.href;
  } catch (e) {
    return targetUrl;
  }
}

export function syncNavLinksFilterParams(searchStr) {
  if (typeof document === "undefined") return;
  const srcSearch = searchStr !== undefined
    ? searchStr
    : (typeof window !== "undefined" ? window.location.search : "");
  for (const id of NAV_LINK_IDS) {
    const el = document.getElementById(id);
    if (!el) continue;
    const rawHref = el.getAttribute("href");
    if (!rawHref) continue;
    el.setAttribute("href", syncFilterParamsToUrl(rawHref, srcSearch));
  }
}

function updateBadgeAndCheckboxes(state) {
  const { leafKeys, checkedKeys, expandShown } = state;
  const badge = document.getElementById("details_filter_badge");
  if (badge) {
    const selectedCount = leafKeys.filter(k => checkedKeys.has(k)).length;
    const isFiltered = selectedCount < leafKeys.length;
    let label = isFiltered
      ? `${selectedCount}/${leafKeys.length} shown`
      : `all (${leafKeys.length})`;
    if (expandShown) {
      label += " · expanded";
    }
    badge.textContent = label;
    badge.className = (isFiltered || expandShown)
      ? "badge badge-primary ml-1"
      : "badge badge-secondary ml-1";
  }

  const expandCb = document.getElementById("details_filter_expand");
  if (expandCb) {
    expandCb.checked = expandShown;
  }

  const treeEl = document.getElementById("details_filter_tree");
  if (!treeEl) return;

  treeEl.querySelectorAll("input[type='checkbox'][data-filter-leaves]").forEach(cb => {
    const leaves = JSON.parse(cb.getAttribute("data-filter-leaves") || "[]");
    let checkedCount = 0;
    for (const k of leaves) {
      if (checkedKeys.has(k)) checkedCount++;
    }
    if (checkedCount === 0) {
      cb.checked = false;
      cb.indeterminate = false;
    } else if (checkedCount === leaves.length) {
      cb.checked = true;
      cb.indeterminate = false;
    } else {
      cb.checked = false;
      cb.indeterminate = true;
    }
  });
}

function renderTreeNodes(nodes, totalNodes) {
  const ul = document.createElement("ul");
  ul.className = "list pl-0 mb-0 sd-filter-list";

  for (const node of nodes) {
    const li = document.createElement("li");
    li.className = "sd-filter-item";
    li.setAttribute("data-filter-label", normalizeFoldSearch(node.displayKey + " " + node.key));

    const hasChildren = node.children.length > 0;
    const startCollapsed = hasChildren && totalNodes > 16 && node.depth >= 1;
    if (startCollapsed) {
      li.classList.add("sd-filter-collapsed");
    }

    const row = document.createElement("div");
    row.className = "sd-filter-row d-flex align-items-center";

    if (hasChildren) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "btn btn-link btn-sm p-0 mr-1 sd-filter-toggle";
      toggleBtn.setAttribute("aria-expanded", String(!startCollapsed));
      toggleBtn.textContent = startCollapsed ? "▸" : "▾";
      row.appendChild(toggleBtn);
    } else {
      const spacer = document.createElement("span");
      spacer.className = "sd-filter-spacer mr-1";
      row.appendChild(spacer);
    }

    const label = document.createElement("label");
    label.className = "mb-0 d-inline-flex align-items-center sd-filter-label";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "mr-1";
    cb.setAttribute("data-filter-leaves", JSON.stringify(node.descendantLeaves));
    label.appendChild(cb);

    const textSpan = document.createElement("span");
    textSpan.textContent = node.displayKey;
    label.appendChild(textSpan);

    const countSpan = document.createElement("span");
    countSpan.className = "sd-filter-count ml-1";
    countSpan.textContent = `(${node.count})`;
    label.appendChild(countSpan);

    row.appendChild(label);

    const onlyBtn = document.createElement("button");
    onlyBtn.type = "button";
    onlyBtn.className = "btn btn-link btn-sm p-0 ml-2 sd-filter-only";
    onlyBtn.textContent = "only";
    onlyBtn.setAttribute("data-filter-only", JSON.stringify(node.descendantLeaves));
    row.appendChild(onlyBtn);

    li.appendChild(row);

    if (hasChildren) {
      const childUl = renderTreeNodes(node.children, totalNodes);
      childUl.classList.add("pl-3");
      li.appendChild(childUl);
    }
    ul.appendChild(li);
  }
  return ul;
}

function applyListSearch(queryText) {
  const treeEl = document.getElementById("details_filter_tree");
  if (!treeEl) return;
  const q = normalizeFoldSearch((queryText || "").trim());

  function filterLi(li) {
    const labelStr = li.getAttribute("data-filter-label") || "";
    const selfMatches = !q || labelStr.includes(q);
    const childUl = li.querySelector(":scope > ul");
    let anyChildMatches = false;
    if (childUl) {
      for (const childLi of childUl.children) {
        if (filterLi(childLi)) {
          anyChildMatches = true;
        }
      }
      if (q && anyChildMatches) {
        li.classList.remove("sd-filter-collapsed");
        const toggle = li.querySelector(":scope > .sd-filter-row > .sd-filter-toggle");
        if (toggle) {
          toggle.textContent = "▾";
          toggle.setAttribute("aria-expanded", "true");
        }
      }
    }
    const visible = selfMatches || anyChildMatches;
    li.hidden = !visible;
    return visible;
  }

  for (const li of treeEl.children) {
    filterLi(li);
  }
}

function ensureFilterCard(postContent, totalNodes, openByDefault) {
  let card = document.getElementById("details_filter_card");
  if (!card) {
    card = document.createElement("aside");
    card.id = "details_filter_card";
    card.className = "card border noPrint mb-2";
    card.innerHTML = `
      <details id="details_filter_details">
        <summary id="details_filter_summary" class="p-1">
          Filter commentaries &amp; translations
          <span id="details_filter_badge" class="badge badge-secondary ml-1"></span>
        </summary>
        <div id="details_filter_body" class="p-2 border-top">
          <div id="details_filter_controls" class="d-flex flex-wrap align-items-center mb-2">
            <button type="button" id="details_filter_all" class="btn btn-sm btn-outline-secondary mr-1">All</button>
            <button type="button" id="details_filter_none" class="btn btn-sm btn-outline-secondary mr-1">None</button>
            <button type="button" id="details_filter_reset" class="btn btn-sm btn-outline-secondary mr-2">Reset</button>
            <label class="mb-0 mr-2 d-inline-flex align-items-center sd-filter-expand-label">
              <input type="checkbox" id="details_filter_expand" class="mr-1">
              <span>Expand shown</span>
            </label>
            <input type="search" id="details_filter_search" class="form-control form-control-sm ml-auto" placeholder="Filter list...">
          </div>
          <div id="details_filter_error" class="text-danger small mb-1" hidden></div>
          <ul id="details_filter_tree" class="list pl-0 mb-0"></ul>
        </div>
      </details>
    `;
    postContent.parentNode.insertBefore(card, postContent);
  }

  const searchInput = document.getElementById("details_filter_search");
  if (searchInput) {
    searchInput.hidden = totalNodes < 6;
  }

  const detailsEl = document.getElementById("details_filter_details");
  if (detailsEl && openByDefault) {
    detailsEl.open = true;
  }
  return card;
}

function bindDocumentListeners() {
  if (listenersBound || typeof document === "undefined") return;
  listenersBound = true;

  document.addEventListener("change", function (event) {
    if (!currentState) return;
    const target = event.target;
    if (!target || !target.closest || !target.closest("#details_filter_card")) return;

    if (target.id === "details_filter_expand") {
      currentState.expandShown = Boolean(target.checked);
      applyFilterToDom(currentState);
      updateBadgeAndCheckboxes(currentState);
      syncUrlFromState(currentState);
      return;
    }

    if (target.hasAttribute("data-filter-leaves")) {
      const leaves = JSON.parse(target.getAttribute("data-filter-leaves") || "[]");
      for (const k of leaves) {
        if (target.checked) {
          currentState.checkedKeys.add(k);
        } else {
          currentState.checkedKeys.delete(k);
        }
      }
      applyFilterToDom(currentState);
      updateBadgeAndCheckboxes(currentState);
      syncUrlFromState(currentState);
    }
  });

  document.addEventListener("click", function (event) {
    if (!currentState) return;
    const target = event.target;
    if (!target || !target.closest || !target.closest("#details_filter_card")) return;

    const toggleBtn = target.closest(".sd-filter-toggle");
    if (toggleBtn) {
      const li = toggleBtn.closest(".sd-filter-item");
      if (li) {
        const collapsed = li.classList.toggle("sd-filter-collapsed");
        toggleBtn.textContent = collapsed ? "▸" : "▾";
        toggleBtn.setAttribute("aria-expanded", String(!collapsed));
      }
      return;
    }

    const onlyBtn = target.closest("[data-filter-only]");
    if (onlyBtn) {
      const leaves = JSON.parse(onlyBtn.getAttribute("data-filter-only") || "[]");
      currentState.checkedKeys = new Set(leaves);
      applyFilterToDom(currentState);
      updateBadgeAndCheckboxes(currentState);
      syncUrlFromState(currentState);
      return;
    }

    if (target.id === "details_filter_all") {
      currentState.checkedKeys = new Set(currentState.leafKeys);
      applyFilterToDom(currentState);
      updateBadgeAndCheckboxes(currentState);
      syncUrlFromState(currentState);
      return;
    }

    if (target.id === "details_filter_none") {
      currentState.checkedKeys = new Set();
      applyFilterToDom(currentState);
      updateBadgeAndCheckboxes(currentState);
      syncUrlFromState(currentState);
      return;
    }

    if (target.id === "details_filter_reset") {
      currentState.checkedKeys = new Set(currentState.leafKeys);
      currentState.expandShown = false;
      const searchInput = document.getElementById("details_filter_search");
      if (searchInput) {
        searchInput.value = "";
        applyListSearch("");
      }
      applyFilterToDom(currentState);
      updateBadgeAndCheckboxes(currentState);
      syncUrlFromState(currentState);
    }
  });

  document.addEventListener("input", function (event) {
    const target = event.target;
    if (target && target.id === "details_filter_search") {
      applyListSearch(target.value);
    }
  });

  document.addEventListener("jsFill", function () {
    if (initialized) {
      initDetailsFilter();
    }
  });
}

export function initDetailsFilter() {
  if (typeof document === "undefined") return;
  bindDocumentListeners();

  const postContent = document.getElementById("post_content");
  if (!postContent) return;

  const { allItems, rootItems } = collectFilterItems(postContent);
  assignCanonicalKeys(allItems);
  const { rootNodes, leafKeys, leafDisplayMap, totalNodes } = buildFilterTree(rootItems);

  const spec = parseUrlFilterSpec(window.location.search);
  const shouldShow =
    spec.hasUrlFilter ||
    leafKeys.length >= 3 ||
    (leafKeys.length >= 2 && allItems.length >= 4);

  const existingCard = document.getElementById("details_filter_card");
  if (!shouldShow || leafKeys.length === 0) {
    if (existingCard) existingCard.remove();
    currentState = null;
    initialized = true;
    return;
  }

  let checkedKeys;
  let expandShown;
  if (currentState) {
    // Preserve interactive state on lazy jsFill refreshes, applying URL spec for newly discovered leaves
    const prevKnown = new Set(currentState.leafKeys);
    checkedKeys = new Set();
    const specChecked = buildCheckedSetFromSpec(spec, leafKeys, leafDisplayMap);
    for (const k of leafKeys) {
      if (prevKnown.has(k)) {
        if (currentState.checkedKeys.has(k)) checkedKeys.add(k);
      } else if (specChecked.has(k)) {
        checkedKeys.add(k);
      }
    }
    expandShown = currentState.expandShown;
  } else {
    checkedKeys = buildCheckedSetFromSpec(spec, leafKeys, leafDisplayMap);
    expandShown = spec.expand;
  }

  currentState = {
    allItems,
    rootItems,
    rootNodes,
    leafKeys,
    leafDisplayMap,
    totalNodes,
    checkedKeys,
    expandShown,
  };

  ensureFilterCard(postContent, totalNodes, spec.hasUrlFilter);

  const treeContainer = document.getElementById("details_filter_tree");
  if (treeContainer) {
    const renderedUl = renderTreeNodes(rootNodes, totalNodes);
    treeContainer.replaceChildren(...renderedUl.childNodes);
  }

  const searchInput = document.getElementById("details_filter_search");
  if (searchInput && searchInput.value) {
    applyListSearch(searchInput.value);
  }

  applyFilterToDom(currentState);
  updateBadgeAndCheckboxes(currentState);
  syncNavLinksFilterParams();
  initialized = true;
}
