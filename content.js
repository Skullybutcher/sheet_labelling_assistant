(() => {
  "use strict";

  // Only Ayush's uncompleted primary blocks after B07-15 and his three cross-QA
  // blocks are enabled. Bharath's primary-only sheets are deliberately excluded.
  const ALLOWED_BLOCKS = new Set([
    "B08-03", "B08-05", "B08-06", "B08-07", "B08-12", "B09-13",
    "B10-00", "B10-02", "B10-11", "B11-09", "B11-12", "B11-13",
    "B12-07", "B12-11", "B12-12", "B12-13", "B12-15", "B13-00",
    "B13-09", "B13-13", "B01-07", "B01-12", "B02-11"
  ]);

  function sheetData() {
    if (!location.pathname.includes("/outputs/gee_recall_sheets_120/")) return null;
    if (!location.pathname.endsWith("/sheet.html")) return null;
    const h1 = document.getElementById("h1")?.textContent || "";
    const blockId = h1.replace(/^Recall sheet\s+/, "").trim();
    if (!ALLOWED_BLOCKS.has(blockId)) return null;
    return { blockId };
  }

  function subcellFor(x, y, rect) {
    const col = Math.max(0, Math.min(3, Math.floor((x - rect[0]) / (rect[2] - rect[0]) * 4)));
    const row = Math.max(0, Math.min(3, Math.floor((y - rect[1]) / (rect[3] - rect[1]) * 4)));
    return "ABCD"[col] + String(row + 1);
  }

  function getSnapshot() {
    const info = sheetData();
    if (!info) return { ok: false, reason: "This is not one of Ayush's enabled remaining sheets." };

    const reviewer = (document.getElementById("reviewer")?.value || "").trim().toLowerCase();
    if (reviewer !== "ayush") {
      return { ok: false, reason: "Set the reviewer field on the sheet to ayush first." };
    }

    let data = null;
    for (const script of document.scripts) {
      const match = script.textContent.match(/const DATA = (\{.*\});\s*const W/s);
      if (match) {
        try { data = JSON.parse(match[1]); } catch { /* keep searching */ }
        if (data) break;
      }
    }
    if (!data || data.block_id !== info.blockId) {
      return { ok: false, reason: "Could not read this sheet's block metadata." };
    }

    let draft;
    try {
      draft = JSON.parse(localStorage.getItem("recall_v1_gee_" + info.blockId) || "{}");
    } catch {
      return { ok: false, reason: "The sheet draft could not be read. Refresh the sheet and try again." };
    }

    const changes = Array.isArray(draft.changes) ? draft.changes : [];
    const rect = data.block_rect;
    const pins = changes.map((change, i) => ({
      pin: i + 1,
      cell: rect && Number.isFinite(change.x) && Number.isFinite(change.y)
        ? subcellFor(change.x, change.y, rect) : null,
      x_px: Number.isFinite(change.x) ? Math.round(change.x) : null,
      y_px: Number.isFinite(change.y) ? Math.round(change.y) : null,
      area_m2: change.area === "" || change.area == null ? null : Number(change.area),
      class: change.cls || null,
      street_note: (change.note || "").trim() || null
    }));

    return {
      ok: true,
      blockId: info.blockId,
      reviewer,
      blockNote: document.getElementById("block_note")?.value || "",
      framesWithin300m: data.frames_300m,
      pins,
      incompletePins: pins.filter(p => p.area_m2 == null || !p.class).map(p => p.pin),
      sheetTitle: document.title
    };
  }

  function saveNote(note, expectedBlockId) {
    const info = sheetData();
    if (!info || info.blockId !== expectedBlockId) {
      return { ok: false, reason: "The active sheet changed. Refresh the assistant before saving." };
    }
    const reviewer = (document.getElementById("reviewer")?.value || "").trim().toLowerCase();
    if (reviewer !== "ayush") return { ok: false, reason: "Reviewer must be ayush to save here." };
    const field = document.getElementById("block_note");
    if (!field) return { ok: false, reason: "Could not find the sheet's block_note field." };
    field.value = String(note || "");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, blockId: info.blockId, savedNote: field.value };
  }

  function nextPaint() {
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  async function preparePanelCapture(expectedBlockId) {
    const info = sheetData();
    if (!info || info.blockId !== expectedBlockId) {
      return { ok: false, reason: "The active sheet changed. Refresh the assistant and try again." };
    }
    const reviewer = (document.getElementById("reviewer")?.value || "").trim().toLowerCase();
    if (reviewer !== "ayush") return { ok: false, reason: "Reviewer must be ayush to capture this sheet." };

    const panels = document.querySelector(".panels");
    const before = document.getElementById("panel_before");
    const after = document.getElementById("panel_after");
    if (!panels || !before || !after) return { ok: false, reason: "Could not find both satellite image panels." };
    const scroll = { x: window.scrollX, y: window.scrollY };
    panels.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
    await nextPaint();

    const rectOf = element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    };
    const rects = { before: rectOf(before), after: rectOf(after) };
    const clipped = Object.entries(rects).filter(([, r]) =>
      r.x < 0 || r.y < 0 || r.x + r.width > window.innerWidth || r.y + r.height > window.innerHeight
    ).map(([name]) => name);
    if (clipped.length) {
      window.scrollTo(scroll.x, scroll.y);
      return { ok: false, reason: `The ${clipped.join(" and ")} panel(s) do not fit in the visible tab. Maximize the browser or reduce page zoom, then try again.` };
    }
    return {
      ok: true,
      blockId: info.blockId,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      scroll,
      rects
    };
  }

  function restorePageScroll(position, expectedBlockId) {
    const info = sheetData();
    if (!info || info.blockId !== expectedBlockId) return { ok: false, reason: "Sheet changed; scroll was not restored." };
    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
      window.scrollTo(position.x, position.y);
      return { ok: true };
    }
    return { ok: false };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GV_NOTE_GET_SNAPSHOT") {
      sendResponse(getSnapshot());
      return false;
    }
    if (message?.type === "GV_NOTE_SAVE") {
      sendResponse(saveNote(message.note, message.blockId));
      return false;
    }
    if (message?.type === "GV_NOTE_PREPARE_CAPTURE") {
      preparePanelCapture(message.blockId).then(sendResponse).catch(error =>
        sendResponse({ ok: false, reason: error.message || "Could not prepare the image panels." })
      );
      return true;
    }
    if (message?.type === "GV_NOTE_RESTORE_SCROLL") {
      sendResponse(restorePageScroll(message.scroll, message.blockId));
      return false;
    }
    return false;
  });
})();
