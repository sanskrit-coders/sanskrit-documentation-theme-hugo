import Handsontable from "handsontable";
import 'handsontable/dist/handsontable.full.css';
import * as sidebar from "./sidebar";
import * as utils from "./utils";
const json5 = require('json5');
const toml = require('toml');

function splitTsvLine(line, separatorStr) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"') {
                if (line[i + 1] === '"') { cur += '"'; i++; }
                else { inQuotes = false; }
            } else {
                cur += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === separatorStr) {
            out.push(cur);
            cur = "";
        } else {
            cur += ch;
        }
    }
    out.push(cur);
    return out;
}

function fillTableFromJsObject(data, sheetEmbedTag) {
    console.debug(sheetEmbedTag);
    const tableData = [];             // The array to store JSON data.
    let columnWidths = [];
    let headers = [];
    let headerStr = sheetEmbedTag.getAttribute("headers") || "";
    if (headerStr !== "") {
        headers = headerStr.split(",");
    } else if (data.length > 0) {
        for (let key in data[0]) {
            headers.push(key);
        }
    }
    columnWidths = headers.map(() => 20);
    // Because toml parser makes a js object without hasOwnProperty() method as required by handsontable, we do the below.
    data = JSON.parse(JSON.stringify(data));
    // Optional per-column hyperlinks: link-columns="gregorian,julian"
    // with link-template="../year-details/?city=X&system=Y&date={value}".
    const linkCols = new Set(
        (sheetEmbedTag.getAttribute("link-columns") || "").split(",").map((s) => s.trim()).filter(Boolean));
    const linkTemplate = sheetEmbedTag.getAttribute("link-template") || "";
    function linkRenderer(instance, td, row, col, prop, value, cellProperties) {
        td.innerHTML = "";
        const a = document.createElement("a");
        a.href = linkTemplate.split("{value}").join(encodeURIComponent(value == null ? "" : value));
        a.textContent = value == null ? "" : value;
        td.appendChild(a);
        return td;
    }
    const hasObjects = data.length > 0 && !Array.isArray(data[0]);
    const columns = headers.map((h, idx) => {
        const col = { data: hasObjects ? h : idx };
        if (linkTemplate && (linkCols.has(h) || linkCols.has(String(idx)))) {
            col.renderer = linkRenderer;
        }
        return col;
    });
    data.forEach(function (item) {
        tableData.push(item);
        const itemKeys = Object.keys(item);
        for (let key in item) {
            let value = item[key];
            let columnIndex = itemKeys.indexOf(key);
            let valueLength = (value === null || value === undefined) ? 0 : value.toString().length;
            columnWidths[columnIndex] = columnWidths[columnIndex] || 20;
            columnWidths[columnIndex] = Math.max(columnWidths[columnIndex], Math.min(valueLength * 20, 200));
        }
    });
    let height = .8 * screen.availHeight;
    if (sheetEmbedTag.hasAttribute("fullHeightWithRowsPerScreen")) {
        height = height * Math.ceil(data.length / sheetEmbedTag.getAttribute("fullHeightWithRowsPerScreen"));
    }
    let width = columnWidths.reduce((a, b) => a + b, 0);
    console.debug(columnWidths, width);
    console.debug(sheetEmbedTag.hasAttribute("fullHeight"), height);

    let tableElement = document.createElement("div");
    sheetEmbedTag.appendChild(tableElement);
    new Handsontable(tableElement, {
        data: tableData,
        rowHeaders: true,
        colHeaders: headers,
        columns: columns,
        colWidths: columnWidths,
        stretchH: 'all',
        height: height,
        width: width,
        manualColumnResize: true,
        manualRowResize: true,
        contextMenu: true,
        autoWrapRow: false,
        autoWrapCol: false,
        minSpareRows: 1,
        columnSorting: true,
        bindRowsWithHeaders: true,
        manualColumnFreeze: true,
        licenseKey: 'non-commercial-and-evaluation'
    });
    sidebar.setupSidebarToggle();
}

async function fillJsonTable(sheetEmbedTag) {
    let jsonUrl = sheetEmbedTag.getAttribute("src");
    try {
        const data = await utils.fetchJson(jsonUrl);

        if (data.length > 0) {
            fillTableFromJsObject(data, sheetEmbedTag);
        }
    } catch (error) {
        console.error('There was a problem with the fetch operation:', error);
    }
}

async function fillJson5Table(sheetEmbedTag) {
    let tomlUrl = sheetEmbedTag.getAttribute("src");
    try {
        const data = await utils.fetchText(tomlUrl);

        if (data.length > 0) {
            const jsonData = JSON5.parse(data);
            fillTableFromJsObject(jsonData, sheetEmbedTag);
        }
    } catch (error) {
        console.error('There was a problem with the fetch operation:', error);
    }
}

async function fillTomlTable(sheetEmbedTag) {
    let tomlUrl = sheetEmbedTag.getAttribute("src");
    try {
        const data = await utils.fetchText(tomlUrl);

        if (data.length > 0) {
            const jsObj = toml.parse(data);
            fillTableFromJsObject(jsObj.data, sheetEmbedTag);
        }
    } catch (error) {
        console.error('There was a problem with the fetch operation:', error);
    }
}

async function fillTsvTable(sheetEmbedTag) {
    let tsvUrl = sheetEmbedTag.getAttribute("src");
    let separatorStr = sheetEmbedTag.getAttribute("separator") || "\t";

    try {
        const data = await utils.fetchText(tsvUrl);

        if (data.length > 0) {
            const lines = data.split("\n");
            const header = splitTsvLine(lines[0], separatorStr);
            const tableData = []; // The array of parsed-data objects keyed by header.

            for (let i = 1; i < lines.length; i++) {
                if (lines[i].trim() === "") continue;
                const values = splitTsvLine(lines[i], separatorStr);
                const item = {};
                for (let k = 0; k < header.length; k++) {
                    item[header[k]] = k < values.length ? values[k] : "";
                }
                tableData.push(item);
            }

            fillTableFromJsObject(tableData, sheetEmbedTag);
        }
    } catch (error) {
        console.error('There was a problem with the fetch operation:', error);
    }
}

async function fillTable(sheetEmbedTag) {
    let srcUrl = sheetEmbedTag.getAttribute("src");
    const base = srcUrl.endsWith(".gz") ? srcUrl.slice(0, -3) : srcUrl;
    if (base.endsWith("json")) {
        await fillJsonTable(sheetEmbedTag);
    } else if (base.endsWith("tsv") || base.endsWith("csv")) {
        await fillTsvTable(sheetEmbedTag);
    } else if (base.endsWith("json5")) {
        await fillJson5Table(sheetEmbedTag);
    } else if (base.endsWith("toml")) {
        await fillTomlTable(sheetEmbedTag);
    } else {
        console.error("Don't know how to deal with this file type: " + srcUrl);
    }
}

export async function fillSheetsLazy(sheetEmbedTags) {
    await Promise.all(sheetEmbedTags.map(tag => fillTable(tag)));
}