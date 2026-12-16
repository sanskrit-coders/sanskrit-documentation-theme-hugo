export function copyablePres() {
    document.querySelectorAll("pre")
        .forEach(copyableDiv => {
            // Ignore line number pre tags.
            const parentTd = copyableDiv.closest('td');
            const isFirstTd = parentTd && parentTd === parentTd.parentElement.querySelector('td');
            if (isFirstTd) {return;}

            const content = copyableDiv.textContent || ''; // Get the text content, handle null/undefined
            const lineCount = content.split('\n').length;
            const charCount = content.length;
            if (lineCount > 1 || charCount > 50) {
                createCopyButton(copyableDiv);
            }
        });
}


function createCopyButton(copyableDiv) {
    const button = document.createElement("button");
    button.className = "copy-code-button";
    button.type = "button";
    button.textContent = "Copy";
    button.addEventListener("click", () =>
        copyCodeToClipboard(button, copyableDiv)
    );
    addCopyButtonToDom(button, copyableDiv);
}

function addCopyButtonToDom(button, copyableDiv) {
    const wrapper = document.createElement("div");
    wrapper.className = "copyable-wrapper";
    const parentTable = copyableDiv.closest('table');
    // Sometimes, there is a table, with first column being line numbers.
    if (parentTable) {
        parentTable.parentNode.insertBefore(wrapper, parentTable);
    } else {
        copyableDiv.parentNode.insertBefore(wrapper, copyableDiv);
    }
    wrapper.appendChild(button);
    addWrapButton(copyableDiv, wrapper);
}

function addWrapButton(copyableDiv, wrapper) {
    const buttonWrap = document.createElement("button");
    buttonWrap.textContent = "Wrap";
    buttonWrap.addEventListener("click", () => {
        if (copyableDiv.style.whiteSpace != 'pre') {
            copyableDiv.style.whiteSpace = 'pre';
        } else {
            copyableDiv.style.whiteSpace = 'break-spaces';
        }
    });
    wrapper.appendChild(buttonWrap);
}

async function copyCodeToClipboard(button, copyableDiv) {
    const codeToCopy = copyableDiv.textContent;
    let copied = false;
    try {
        if (navigator.permissions && typeof navigator.permissions.query === "function") {
            const result = await navigator.permissions.query({ name: "clipboard-write" });
            if (result.state == "granted" || result.state == "prompt") {
                console.debug("Copying using Clipboard API");
                await navigator.clipboard.writeText(codeToCopy);
                copied = true;
                console.debug("Copied using Clipboard API");
            } else {
                console.debug("Clipboard API permission not granted, falling back to execCommand");
                copied = copyCodeBlockExecCommand(codeToCopy, copyableDiv);
            }
        } else if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(codeToCopy);
            copied = true;
        } else {
            copied = copyCodeBlockExecCommand(codeToCopy, copyableDiv);
        }
    } catch (err) {
        console.error("Error using Clipboard API:", err);
        console.debug("Falling back to execCommand due to error in Clipboard API");
        copied = copyCodeBlockExecCommand(codeToCopy, copyableDiv);
    }
    if (copied) {
        codeWasCopied(button);
    } else {
        codeCopyFailed(button);
    }
}

function copyCodeBlockExecCommand(codeToCopy, copyableDiv) {
    console.debug("Attempting to copy using execCommand");
    let textArea = copyableDiv.querySelector('textarea.copyable-text-area');

    if (!textArea) {
        textArea = document.createElement("textArea");
        textArea.className = "copyable-text-area";
        // Make it read-only so the user can't edit, but script can select
        textArea.readOnly = true;
        // Hide it visually but keep it in the DOM for selection
        textArea.style.position = 'absolute';
        textArea.style.left = '-9999px';
        textArea.style.top = '0px';
        copyableDiv.insertBefore(textArea, copyableDiv.firstChild);
    }

    textArea.value = codeToCopy;

    // Select the text within the textarea
    textArea.select();
    if (textArea.setSelectionRange) {
        textArea.setSelectionRange(0, 999999); // For mobile Safari
    } else {
        // Fallback for older browsers
        const range = document.createRange();
        range.selectNodeContents(textArea);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    }

    let success = false;
    try {
        success = document.execCommand("copy");
        console.debug("execCommand copy successful:", success);
    } catch (err) {
        console.error("execCommand copy failed:", err);
    } finally {
        // Always remove the temporary textarea
        if (textArea.parentNode === copyableDiv) {
            copyableDiv.removeChild(textArea);
        }
    }
    return success;
}

function codeWasCopied(button) {
    button.blur();
    button.textContent = "Copied!";
    setTimeout(function () {
        button.textContent = "Copy";
    }, 2000);
}

function codeCopyFailed(button) {
    button.blur();
    button.textContent = "Copy failed";
    setTimeout(function () {
        button.textContent = "Copy";
    }, 2500);
}