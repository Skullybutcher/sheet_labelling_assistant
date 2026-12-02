# GeoVeritas block-note side panel

This extension is a local companion for the GEE recall sheets. It is maintained as
its own repository inside `outputs/`; keep source commits scoped to this folder.

## Load it in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `ayush_note_assistant` folder.
4. On the extension's card, enable **Allow access to file URLs**.
5. Open a `sheet.html` file from `outputs/gee_recall_sheets_120/`.
6. Open the extension from the toolbar to show its docked side panel.
7. Enter your reviewer name in the Reviewer box and click **Save**. The name is
   saved in this browser profile and filled into every supported sheet you open.
   Each teammate should save their own name in their browser profile.
8. Paste your NVIDIA API key in the panel and click **Save encrypted**.
9. Click **Capture before/after panels with pins** to attach the current rendered
   panels automatically, or select image files from the sheet folder. Check which
   images to send, then click **Generate 3 notes**. Review the suggestions and
   click **Save selected note to sheet**. The sheet draft updates; use its normal
   Export JSON button afterward.

## Key storage and data flow

- The key is encrypted with AES-GCM using a non-exportable Web Crypto key stored in
  this Chrome profile. Ciphertext and IV are stored in `chrome.storage.local`;
  the key is never written to a file or synced through Chrome Sync.
- The extension decrypts the key only for a NIM request and clears the variable
  after the request. This protects the saved value at rest, not against malware or
  anyone who can operate the same Chrome profile and extension.
- Images are held in side-panel memory only. They are sent only when **Generate 3
  notes** is pressed, and only checked images are included.
- Automatic captures use the browser's temporary `activeTab` access and include
  the rendered pin overlays. The extension crops the before/after panels and
  restores the sheet's previous scroll position.
- Open the side panel by clicking the extension's toolbar icon while the sheet is
  active. This grants temporary `activeTab` access for capture; no all-sites
  permission or popup is needed.
- The extension sends the selected images, block ID, pin locations/cells, areas,
  classes, street notes, and nearby-frame count to NVIDIA NIM at
  `https://integrate.api.nvidia.com/v1/chat/completions`.
- It writes only the chosen text into the active sheet's `block_note` field. It does
  not alter pins, areas, classes, or candidate-catch values.

Model: `nvidia/nemotron-3.5-super-vl-120b-a12b`, with `reasoning_effort: high`.
