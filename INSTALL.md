# Ayush's private block-note side panel

This extension is a local companion for the GEE recall sheets. Its directory is
under `outputs/`, which is already ignored by the repository `.gitignore`; do not
force-add or share it.

## Load it in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `ayush_note_assistant` folder.
4. On the extension's card, enable **Allow access to file URLs**.
5. Open one of your enabled `sheet.html` files in Chrome and set reviewer to `ayush`.
6. Open the extension from the toolbar to show its docked side panel.
7. Paste your NVIDIA API key in the panel and click **Save encrypted**.
8. Click **Capture before/after panels with pins** to attach the current rendered
   panels automatically, or select image files from the sheet folder. Check which
   images to send, then click **Generate 3 notes**. Review the suggestions and
   click **Save selected note to sheet**. The sheet draft updates; use its normal
   Export JSON button afterward.

The enabled blocks are Ayush's 20 primary assignments after B07-15 plus the three
Ayush cross-QA blocks: B01-07, B01-12, and B02-11. Bharath's primary-only sheets are
not enabled.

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
- The extension sends the selected images, block ID, pin locations/cells, areas,
  classes, street notes, and nearby-frame count to NVIDIA NIM at
  `https://integrate.api.nvidia.com/v1/chat/completions`.
- It writes only the chosen text into the active sheet's `block_note` field. It does
  not alter pins, areas, classes, or candidate-catch values.

Model: `nvidia/nemotron-3.5-super-vl-120b-a12b`, with `reasoning_effort: high`.
