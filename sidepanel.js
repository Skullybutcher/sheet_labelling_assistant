"use strict";

const MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
const API_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const CIPHER_STORAGE_KEY = "nimApiKeyCiphertextV1";
const KEY_DB = "gv-note-assistant-crypto-v1";
const KEY_STORE = "keys";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const el = id => document.getElementById(id);
let activeSnapshot = null;
let selectedImages = [];
let generatedNotes = [];
let selectedSuggestion = -1;
let lastBlockId = null;
let lastPinSignature = null;
let pollTimer = null;

function setStatus(id, message, kind = "") {
  const node = el(id);
  node.textContent = message;
  node.classList.toggle("error", kind === "error");
  node.classList.toggle("good", kind === "good");
}

function openKeyDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(KEY_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(KEY_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readCryptoKey() {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, "readonly");
    const req = tx.objectStore(KEY_STORE).get("aes-gcm-key");
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function writeCryptoKey(key) {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, "readwrite");
    tx.objectStore(KEY_STORE).put(key, "aes-gcm-key");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function removeCryptoKey() {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, "readwrite");
    tx.objectStore(KEY_STORE).delete("aes-gcm-key");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function getOrCreateCryptoKey() {
  let key = await readCryptoKey();
  if (!key) {
    key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await writeCryptoKey(key);
  }
  return key;
}

async function saveEncryptedApiKey() {
  const apiKey = el("apiKey").value.trim();
  if (!apiKey) return setStatus("keyStatus", "Paste your NIM key first.", "error");
  if (!apiKey.startsWith("nvapi-")) return setStatus("keyStatus", "This does not look like an NVIDIA API key (expected nvapi-…).", "error");
  try {
    const key = await getOrCreateCryptoKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(apiKey));
    await chrome.storage.local.set({
      [CIPHER_STORAGE_KEY]: { version: 1, iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(encrypted)) }
    });
    el("apiKey").value = "";
    setStatus("keyStatus", "Encrypted key saved in this Chrome profile.", "good");
  } catch (error) {
    setStatus("keyStatus", `Could not encrypt/save the key: ${error.message}`, "error");
  }
}

async function decryptApiKey() {
  const stored = await chrome.storage.local.get(CIPHER_STORAGE_KEY);
  const payload = stored[CIPHER_STORAGE_KEY];
  if (!payload?.ciphertext || !payload?.iv) throw new Error("Paste and save your NVIDIA key first.");
  const key = await readCryptoKey();
  if (!key) throw new Error("The local encryption key is missing. Remove the saved key and save it again.");
  try {
    const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(payload.iv) }, key, fromBase64(payload.ciphertext));
    return decoder.decode(clear);
  } catch {
    throw new Error("Could not decrypt the saved key. Remove it and save it again.");
  }
}

async function clearSavedKey() {
  await chrome.storage.local.remove(CIPHER_STORAGE_KEY);
  await removeCryptoKey();
  el("apiKey").value = "";
  setStatus("keyStatus", "Saved key removed.");
}

async function updateKeyStatus() {
  const stored = await chrome.storage.local.get(CIPHER_STORAGE_KEY);
  setStatus("keyStatus", stored[CIPHER_STORAGE_KEY]?.ciphertext ? "Encrypted key saved" : "No key saved");
}

async function loadReviewerName() {
  const stored = await chrome.storage.local.get("reviewerName");
  el("reviewerName").value = stored.reviewerName || "";
  el("reviewerStatus").textContent = stored.reviewerName ? "Saved in this profile" : "Not saved";
}

async function saveReviewerName() {
  const reviewerName = el("reviewerName").value.trim();
  if (!reviewerName) return setStatus("reviewerStatus", "Enter a name first.", "error");
  try {
    await chrome.storage.local.set({ reviewerName });
    el("reviewerStatus").textContent = "Saved in this profile";
    el("reviewerStatus").classList.remove("error");
    el("reviewerStatus").classList.add("good");
    const tab = await activeTab();
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "GV_NOTE_APPLY_REVIEWER", reviewerName });
    } catch { /* Saved name will fill the next supported sheet opened. */ }
    await refreshSheet();
  } catch (error) {
    setStatus("reviewerStatus", `Could not save: ${error.message}`, "error");
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active browser tab found.");
  return tab;
}

async function readSheetSnapshot() {
  const tab = await activeTab();
  try {
    return await chrome.tabs.sendMessage(tab.id, { type: "GV_NOTE_GET_SNAPSHOT" });
  } catch {
    throw new Error("The sheet helper is not connected. In Chrome, enable 'Allow access to file URLs' for this extension, then refresh the sheet.");
  }
}

function renderSnapshot(snapshot) {
  activeSnapshot = snapshot?.ok ? snapshot : null;
  const summary = el("sheetSummary");
  summary.classList.toggle("hidden", !activeSnapshot);
  if (!activeSnapshot) {
    setStatus("sheetStatus", snapshot?.reason || "Open a GEE recall sheet in this tab.", "error");
    el("generate").disabled = true;
    return;
  }
  const pinSignature = JSON.stringify(snapshot.pins);
  const blockChanged = lastBlockId && lastBlockId !== snapshot.blockId;
  const pinsChanged = lastPinSignature && lastPinSignature !== pinSignature;
  if (blockChanged) {
    selectedImages = [];
    el("images").value = "";
    el("pinContext").value = "";
    renderImages();
  }
  if (blockChanged || pinsChanged) {
    generatedNotes = [];
    selectedSuggestion = -1;
    renderSuggestions();
    if (pinsChanged) setStatus("generationStatus", "Pins or areas changed. Generate fresh note drafts for this version.");
    else if (blockChanged && !snapshot.pins.length) setStatus("generationStatus", "No pins recorded. Select imagery and add optional reviewer context to draft a block note.");
  }
  lastBlockId = snapshot.blockId;
  lastPinSignature = pinSignature;
  summary.replaceChildren();
  const title = document.createElement("strong");
  title.textContent = `${snapshot.blockId} · ${snapshot.pins.length} pin(s)`;
  summary.appendChild(title);
  if (snapshot.pins.length) {
    for (const pin of snapshot.pins) {
      const line = document.createElement("div");
      line.textContent = `#${pin.pin} ${pin.cell || "cell?"} · ${pin.area_m2 == null ? "area missing" : `${pin.area_m2} m²`} · ${pin.class || "class missing"}`;
      summary.appendChild(line);
    }
  } else {
    const noPins = document.createElement("div");
    noPins.textContent = "No pins in the current draft yet.";
    summary.appendChild(noPins);
  }
  const meta = document.createElement("div");
  meta.className = "muted";
  meta.textContent = `${snapshot.framesWithin300m ?? "?"} street frames within 300 m in sheet metadata${snapshot.incompletePins.length ? ` · missing area/class on pin(s) ${snapshot.incompletePins.join(", ")}` : ""}`;
  summary.appendChild(meta);
  setStatus("sheetStatus", `Connected to ${snapshot.blockId} · reviewer ${snapshot.reviewer}`, "good");
  updateGenerateButton();
}

function updateGenerateButton() {
  el("generate").disabled = !activeSnapshot || !selectedImages.some(image => image.checked);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

async function refreshSheet() {
  try {
    renderSnapshot(await readSheetSnapshot());
  } catch (error) {
    activeSnapshot = null;
    el("sheetSummary").classList.add("hidden");
    setStatus("sheetStatus", error.message, "error");
    el("generate").disabled = true;
  }
}

function guessedLabel(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.includes("before")) return "Before (Feb 2023)";
  if (lower.includes("after")) return "After (Feb 2026)";
  if (lower.includes("magnitude") || lower.includes("cva")) return "CVA magnitude";
  if (lower.includes("ndvi")) return "NDVI change";
  return "Selected screenshot";
}

async function fileToDataUrl(file) {
  if (!file.type.startsWith("image/")) throw new Error(`${file.name} is not an image.`);
  if (file.size > 8 * 1024 * 1024) throw new Error(`${file.name} is over 8 MB. Choose a smaller screenshot.`);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

async function loadImageFiles(fileList) {
  const files = [...fileList];
  if (files.length > 6) {
    setStatus("generationStatus", "Choose up to 6 images for one request.", "error");
    return;
  }
  try {
    selectedImages = await Promise.all(files.map(async (file, index) => ({
      id: `${Date.now()}-${index}`,
      name: file.name,
      label: guessedLabel(file.name),
      dataUrl: await fileToDataUrl(file),
      checked: false
    })));
    generatedNotes = [];
    selectedSuggestion = -1;
    renderImages();
    renderSuggestions();
    setStatus("generationStatus", "Select the images to include, then generate three drafts.");
    updateGenerateButton();
  } catch (error) {
    selectedImages = [];
    renderImages();
    setStatus("generationStatus", error.message, "error");
  }
}

function decodeDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read the captured sheet image."));
    image.src = dataUrl;
  });
}

async function cropPanelFromCapture(screenshotUrl, rect, viewportWidth, name, blockId) {
  const screenshot = await decodeDataUrl(screenshotUrl);
  const scale = screenshot.naturalWidth / viewportWidth;
  const sx = Math.round(rect.x * scale);
  const sy = Math.round(rect.y * scale);
  const sw = Math.round(rect.width * scale);
  const sh = Math.round(rect.height * scale);
  if (sx < 0 || sy < 0 || sx + sw > screenshot.naturalWidth || sy + sh > screenshot.naturalHeight) {
    throw new Error("The browser screenshot could not fully contain both panels. Maximize the window and try again.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const context = canvas.getContext("2d", { alpha: false });
  context.drawImage(screenshot, sx, sy, sw, sh, 0, 0, sw, sh);
  return {
    id: `capture-${blockId}-${name}-${Date.now()}`,
    name: `${blockId}_${name}_with_pins.png`,
    label: `${name === "before" ? "Before (Feb 2023)" : "After (Feb 2026)"} · captured with pins`,
    dataUrl: canvas.toDataURL("image/png"),
    checked: true,
    autoCaptured: true
  };
}

async function captureCurrentPanels() {
  if (!activeSnapshot) {
    setStatus("generationStatus", "Open a supported GEE recall sheet and refresh first.", "error");
    return;
  }
  const button = el("capturePanels");
  button.disabled = true;
  setStatus("generationStatus", `Preparing ${activeSnapshot.blockId}'s before/after panels…`);
  let scroll = null;
  let targetTabId = null;
  let targetBlockId = activeSnapshot.blockId;
  try {
    const tab = await activeTab();
    targetTabId = tab.id;
    const prepared = await chrome.tabs.sendMessage(tab.id, {
      type: "GV_NOTE_PREPARE_CAPTURE", blockId: targetBlockId
    });
    if (!prepared?.ok) throw new Error(prepared?.reason || "Could not prepare the sheet panels.");
    scroll = prepared.scroll;
    await new Promise(resolve => setTimeout(resolve, 120));
    const currentTab = await activeTab();
    if (currentTab.id !== targetTabId) throw new Error("The active tab changed while preparing the capture. Switch back to the sheet and try again.");
    const screenshotUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const captured = await Promise.all([
      cropPanelFromCapture(screenshotUrl, prepared.rects.before, prepared.viewportWidth, "before", prepared.blockId),
      cropPanelFromCapture(screenshotUrl, prepared.rects.after, prepared.viewportWidth, "after", prepared.blockId)
    ]);
    selectedImages = selectedImages.filter(image => !image.autoCaptured).concat(captured);
    renderImages();
    generatedNotes = [];
    selectedSuggestion = -1;
    renderSuggestions();
    setStatus("generationStatus", `Captured both satellite panels for ${prepared.blockId} with the current pin overlays. They are checked for the next request; uncheck either if you don't want to send it.`, "good");
    updateGenerateButton();
  } catch (error) {
    const message = error.message || "Could not capture the sheet panels.";
    setStatus("generationStatus", message.includes("Either the '<all_urls>' or 'activeTab' permission is required.")
      ? "Brave did not grant temporary tab access. Close the side panel, click this extension's toolbar icon while the sheet is active to reopen it, then capture again. No permission popup is expected."
      : message, "error");
  } finally {
    if (scroll && targetTabId != null) {
      try {
        await chrome.tabs.sendMessage(targetTabId, { type: "GV_NOTE_RESTORE_SCROLL", blockId: targetBlockId, scroll });
      } catch { /* keep the capture error/status; sheet can still be scrolled normally */ }
    }
    button.disabled = false;
  }
}

function renderImages() {
  const list = el("imageList");
  list.replaceChildren();
  for (const image of selectedImages) {
    const item = document.createElement("div");
    item.className = "image-item";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = image.checked;
    checkbox.setAttribute("aria-label", `Send ${image.name}`);
    checkbox.addEventListener("change", () => {
      image.checked = checkbox.checked;
      updateImageCount();
      updateGenerateButton();
    });
    const preview = document.createElement("img");
    preview.src = image.dataUrl;
    preview.alt = "Selected image preview";
    const label = document.createElement("label");
    label.textContent = image.name;
    const small = document.createElement("small");
    small.textContent = image.label;
    label.appendChild(small);
    item.append(checkbox, preview, label);
    list.appendChild(item);
  }
  updateImageCount();
}

function updateImageCount() {
  const n = selectedImages.filter(image => image.checked).length;
  el("imageCount").textContent = `${n} selected`;
}

function promptFor(snapshot, reviewerContext = "") {
  const pins = snapshot.pins.map(pin => ({
    pin: pin.pin, cell: pin.cell, area_m2: pin.area_m2, class: pin.class,
    street_note: pin.street_note
  }));
  const hasPins = pins.length > 0;
  return [
    "Draft a block-level note in the first-person voice of the reviewer who inspected the imagery.",
    `Block: ${snapshot.blockId}. Imagery is Sentinel-2 at 10 m, before Feb 2023 and after Feb 2026.`,
    `Nearby street-frame count in sheet metadata: ${snapshot.framesWithin300m}.${hasPins ? " This count does not prove that any pin is visible from the street." : " Treat this count as context only; it does not prove block coverage or change."}`,
    "The attached images are the screenshots selected for this review; use their labels and order.",
    ...(hasPins ? [
      "Treat the supplied pins as your own markings from this review. Do not change, relabel, add, or remove pins.",
      "Pins (pixel positions are within the sheet chip; cells are approximate 4x4 grid locations):"
    ] : [
      "No pins are recorded for this block. Do not refer to pin locations or claim that you placed pins. Review the visible block and optional reviewer context instead. Zero pins alone do not prove that no changes exist. Say that you did not identify a distinct persistent change only if the imagery supports that observation; otherwise describe the coverage limits and uncertainty."
    ]),
    JSON.stringify(pins),
    ...(reviewerContext.trim() ? [
      "Optional context supplied by the reviewer about these pins. Pin numbers refer to the numbered pin list above. Reflect this context where useful, preserve its uncertainty, and do not turn it into a stronger claim than the reviewer made:",
      reviewerContext.trim()
    ] : []),
    `Write exactly 3 distinct candidate block_note texts. Each should be 1-3 short sentences suitable for a dataset field. Write as the reviewer in first person. ${hasPins ? "Refer to supplied pins naturally as markings you placed; do not say someone else placed them." : "Do not mention pins; discuss the whole block, visible coverage, the reviewer's stated findings, and uncertainty."} Never say 'human-reviewed pins' or 'reviewer decisions'. Distinguish observation from inference. Do not invent street evidence, exact causes, or changes not supported by the selected images. If images are blurry or insufficient, say so. ${hasPins ? "Do not claim an event is confirmed solely because it is pinned." : "Do not mistake a lack of pin records for proof that no change exists."}`,
    "Make the three options meaningfully different: option 1 is direct and factual; option 2 is more cautious about ambiguity; option 3 emphasizes coverage and limits. All must stay grounded in the same evidence.",
    "Style examples only (do not reuse their factual claims unless the selected images independently support them):",
    ...(hasPins ? [
      "Example A: I marked two localized areas in D2. The 10 m imagery shows differences there, but does not let me identify their exact nature confidently.",
      "Example B: I could interpret most of the block, though edge detail is less clear. I placed pins on the visible locations, but this image pair does not establish their cause."
    ] : [
      "Example A: I did not identify a distinct persistent change across the visible block, though the 10 m imagery limits confidence for smaller features.",
      "Example B: I could review most of the block, but image detail is too coarse to rule out subtle localized changes."
    ]),
    "Return one JSON object with exactly one key named notes and exactly three concise strings. Follow this shape, replacing the sample text with fresh evidence-based notes: {\"notes\":[\"Candidate 1 sentence(s).\",\"Candidate 2 sentence(s).\",\"Candidate 3 sentence(s).\"]}. Do not add markdown, code fences, labels, or text before or after the JSON."
  ].join("\n\n");
}

function parseNotes(content) {
  const cleaned = String(content || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end < start) {
      throw new Error("NIM did not follow the required JSON response format. Try Generate again.");
    }
    try { parsed = JSON.parse(cleaned.slice(start, end + 1)); }
    catch { throw new Error("NIM returned malformed JSON. Try Generate again."); }
  }
  if (!Array.isArray(parsed.notes) || parsed.notes.length !== 3 || parsed.notes.some(note => typeof note !== "string" || !note.trim())) {
    throw new Error("The model did not return exactly three usable notes. Try again.");
  }
  return parsed.notes.map(note => note.trim());
}

async function generate() {
  await refreshSheet();
  if (!activeSnapshot) return setStatus("generationStatus", "Open a supported GEE recall sheet first.", "error");
  const chosen = selectedImages.filter(image => image.checked);
  if (!chosen.length) return setStatus("generationStatus", "Select at least one image to send.", "error");
  setStatus("generationStatus", `Sending ${chosen.length} selected image(s), ${activeSnapshot.pins.length} pin record(s), and optional reviewer context to NVIDIA NIM…`);
  el("generate").disabled = true;
  let apiKey = "";
  try {
    apiKey = await decryptApiKey();
    const content = [{ type: "text", text: promptFor(activeSnapshot, el("pinContext").value) }];
    for (const image of chosen) {
      content.push({ type: "text", text: `Image: ${image.label} (${image.name})` });
      content.push({ type: "image_url", image_url: { url: image.dataUrl } });
    }
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "block_note_suggestions",
            strict: true,
            schema: {
              type: "object",
              properties: {
                notes: {
                  type: "array",
                  items: { type: "string" }
                }
              },
              required: ["notes"],
              additionalProperties: false
            }
          }
        },
        messages: [
          { role: "system", content: "You are the reviewer writing concise first-person audit notes for geospatial labels. Treat the supplied pins as markings you placed during your image review. Never describe the pins as another person's decisions or claim a pin proves a change. Follow the requested JSON schema exactly. Never output hidden reasoning." },
          { role: "user", content }
        ],
        temperature: 0.6,
        top_p: 0.95,
        max_tokens: 1800,
        stream: false,
        reasoning_effort: "high"
      })
    });
    if (!response.ok) {
      const message = (await response.text()).slice(0, 700);
      throw new Error(`NIM returned HTTP ${response.status}: ${message}`);
    }
    const result = await response.json();
    const choice = result?.choices?.[0];
    const rawContent = choice?.message?.content;
    const responseText = typeof rawContent === "string" ? rawContent
      : Array.isArray(rawContent) ? rawContent.map(part => part?.text || "").join("\n").trim()
      : "";
    if (choice?.finish_reason === "length") throw new Error("NIM cut off its response before finishing. Click Generate again.");
    if (typeof responseText !== "string" || !responseText.trim()) {
      throw new Error("NIM returned no final note text. Try Generate again.");
    }
    generatedNotes = parseNotes(responseText);
    selectedSuggestion = -1;
    renderSuggestions();
    setStatus("generationStatus", "Three drafts ready. Review them, select one, then save it to the sheet.", "good");
    el("saveNote").disabled = false;
  } catch (error) {
    setStatus("generationStatus", error.message || "Request failed.", "error");
  } finally {
    apiKey = "";
    updateGenerateButton();
  }
}

function renderSuggestions() {
  const container = el("suggestions");
  container.replaceChildren();
  generatedNotes.forEach((note, index) => {
    const card = document.createElement("div");
    card.className = `suggestion${selectedSuggestion === index ? " selected" : ""}`;
    const head = document.createElement("div");
    head.className = "suggestion-head";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "suggestion";
    radio.checked = selectedSuggestion === index;
    radio.addEventListener("change", () => {
      selectedSuggestion = index;
      renderSuggestions();
      el("saveNote").disabled = false;
    });
    const title = document.createElement("span");
    title.textContent = `Option ${index + 1} `;
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = ["Direct", "Cautious", "Coverage-focused"][index];
    head.append(radio, title, tag);
    const body = document.createElement("p");
    body.textContent = note;
    card.append(head, body);
    card.addEventListener("click", event => {
      if (event.target === radio) return;
      selectedSuggestion = index;
      renderSuggestions();
      el("saveNote").disabled = false;
    });
    container.appendChild(card);
  });
  el("saveNote").classList.toggle("hidden", generatedNotes.length === 0);
  el("saveNote").disabled = generatedNotes.length === 0 || selectedSuggestion < 0;
}

async function saveSelectedNote() {
  if (!activeSnapshot || selectedSuggestion < 0) return;
  const tab = await activeTab();
  try {
    const result = await chrome.tabs.sendMessage(tab.id, {
      type: "GV_NOTE_SAVE",
      blockId: activeSnapshot.blockId,
      note: generatedNotes[selectedSuggestion]
    });
    if (!result?.ok) throw new Error(result?.reason || "Could not save the note to the sheet.");
    activeSnapshot.blockNote = result.savedNote;
    setStatus("generationStatus", `Option ${selectedSuggestion + 1} saved to ${result.blockId}'s block_note draft. Export the sheet JSON when you're finished.`, "good");
  } catch (error) {
    setStatus("generationStatus", error.message, "error");
  }
}

el("saveKey").addEventListener("click", saveEncryptedApiKey);
el("saveReviewer").addEventListener("click", saveReviewerName);
el("deleteKey").addEventListener("click", clearSavedKey);
el("refresh").addEventListener("click", refreshSheet);
el("capturePanels").addEventListener("click", captureCurrentPanels);
el("images").addEventListener("change", event => loadImageFiles(event.target.files));
el("pinContext").addEventListener("input", () => {
  if (!generatedNotes.length) return;
  generatedNotes = [];
  selectedSuggestion = -1;
  renderSuggestions();
  setStatus("generationStatus", "Reviewer context changed. Generate fresh suggestions before saving.");
});
el("generate").addEventListener("click", generate);
el("saveNote").addEventListener("click", saveSelectedNote);
chrome.tabs.onActivated.addListener(refreshSheet);
chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.status === "complete") refreshSheet();
});

updateKeyStatus();
loadReviewerName();
refreshSheet();
pollTimer = setInterval(refreshSheet, 1500);
window.addEventListener("unload", () => clearInterval(pollTimer));
