# sheet_labelling_assistant

A local Chromium side-panel extension for GeoVeritas recall-labeling sheets. It reads the active sheet's pins, captures the rendered before/after panels with pin overlays, and asks NVIDIA NIM for three candidate `block_note` texts. The reviewer selects a suggestion before it is written into the sheet draft.

## Install

See [INSTALL.md](INSTALL.md) for the local Brave/Chrome setup steps.

## Data and key handling

- The extension works with any supported sheet under `outputs/gee_recall_sheets_120/` whose block ID follows the `B00-00` format. Save a reviewer name in the side panel; it is stored in that browser profile and filled into each supported sheet you open. Teammates save their own name in their browser profile.
- Automatic panel capture requests temporary access to the current tab when you click Capture. If the browser asks, allow it and click Capture again.
- The NVIDIA API key is encrypted locally with AES-GCM. Ciphertext is in extension local storage and a non-exportable encryption key is kept in the same browser profile's IndexedDB. This is encryption at rest, not protection from anyone who can use the same browser profile.
- Captured/selected images stay in side-panel memory until it closes. They are sent with the pin summary only after **Generate 3 notes** is clicked.
- The extension writes only the selected note into the active sheet's `block_note` field; pins, areas, classes, and candidate-catch values are not modified.
- Model: `nvidia/nemotron-3.5-super-vl-120b-a12b`, with high reasoning effort.

This repository contains the extension source. It does not contain the user's NIM API key, label exports, or satellite imagery.
