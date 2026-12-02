# sheet_labelling_assistant

A local Chromium side-panel extension for GeoVeritas recall-labeling sheets. It reads the active sheet's pins, captures the rendered before/after panels with pin overlays, and asks NVIDIA NIM for three candidate `block_note` texts. The reviewer selects a suggestion before it is written into the sheet draft.

## Quick start

1. Download or clone this repository, then open `brave://extensions` in Brave
   (or `chrome://extensions` in Chrome).
2. Turn on **Developer mode**, choose **Load unpacked**, and select this folder
   (`ayush_note_assistant`).
3. On the extension card, enable **Allow access to file URLs**. Reload the
   extension after updating its files; refresh any sheet tab that was already open.
4. Open a `sheet.html` file from `outputs/gee_recall_sheets_120/` and open the
   extension side panel from its toolbar icon.
5. In **Reviewer**, enter your name and click **Save**. It is saved for this
   browser profile and auto-fills supported sheets you open. Each teammate should
   save their own name in their own browser profile.
6. Paste your NVIDIA NIM API key into **NVIDIA NIM key** and click **Save
   encrypted**. The key is stored locally in that browser profile; each teammate
   needs to configure their own key.
7. Add imagery by clicking **Capture before/after panels with pins** or choosing
   image files. If prompted, allow temporary access to the current tab. Confirm
   the images you want sent are checked.
8. Click **Generate 3 notes**. Review all suggestions, select the one you want,
   then click **Save selected note to sheet**. The note is written to the sheet's
   draft; use the sheet's **Export JSON** control to save the updated labeling.

For expanded setup and data-flow details, see [INSTALL.md](INSTALL.md).

## Data and key handling

- The extension works with any supported sheet under `outputs/gee_recall_sheets_120/` whose block ID follows the `B00-00` format. Save a reviewer name in the side panel; it is stored in that browser profile and filled into each supported sheet you open. Teammates save their own name in their browser profile.
- Automatic panel capture uses temporary `activeTab` access when you open the side panel by clicking the extension's toolbar icon while the sheet is active. No all-sites permission or popup is needed.
- The NVIDIA API key is encrypted locally with AES-GCM. Ciphertext is in extension local storage and a non-exportable encryption key is kept in the same browser profile's IndexedDB. This is encryption at rest, not protection from anyone who can use the same browser profile.
- Captured/selected images stay in side-panel memory until it closes. They are sent with the pin summary only after **Generate 3 notes** is clicked.
- The extension writes only the selected note into the active sheet's `block_note` field; pins, areas, classes, and candidate-catch values are not modified.
- Model: `nvidia/nemotron-3.5-super-vl-120b-a12b`, with high reasoning effort.

This repository contains the extension source. It does not contain the user's NIM API key, label exports, or satellite imagery.
