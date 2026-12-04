# Compact implementation record actions

The record shows a 12-character commit ID with an adjacent copy icon, including when its diff is closed. Copying uses the complete stored ID. Download is an icon in the record header; deletion is separated at the bottom of the expanded diff. Tabs are ordered Comments, Implementation records, All history with icons. Added feature actions use icons with tooltips and accessible names. Records without a commit ID have no copy control. Both comment attachments and the Implementation records tab use these controls.

The baseline is `f9e97575329b85617c69c1b92edca6d5f8d6b600`. Baseline images are the original captures from the preceding layout change. Candidate captures use the controller with SHA-256 `f11acf9085fea5b04ad99714ab57caec9ef74572d41c1b691e7b24a63eba9372`. Captured on December 4, 2026 with the same synthetic ticket, 1440 × 1000 Chromium viewport and light theme. The English view includes the existing Changes since last view tab; Current ticket is selected. Screenshots are explicitly scrolled to the open record.

| State | Capture |
| --- | --- |
| Before: Japanese comment | ![Before, Japanese](before-inline-ja.png) |
| After: Japanese comment | ![After, Japanese](after-inline-ja.png) |
| Before: English comment | ![Before, English](../record-comment-layout/after-inline-en.png) |
| After: English comment | ![After, English](after-inline-en.png) |
| Before: all records | ![Before, all records](../record-comment-layout/after-records-en.png) |
| After: all records | ![After, all records](after-records-en.png) |
| After: Japanese composer | ![Composer, Japanese](after-composer-ja.png) |
| After: English composer | ![Composer, English](after-composer-en.png) |

To reproduce, open a comment's saved record and compare the ID and actions. Close the diff and use the copy icon beside the abbreviated ID. The full ID goes to the clipboard. Open the Implementation records tab, expand one record, then copy a different record's ID; copying follows the clicked record rather than the open diff. Download a patch and compare its bytes with the saved source. The focused browser test exercises these sequences with two distinct commit IDs, keyboard activation and exact clipboard/download values. When clipboard access is absent or rejected, the existing dialog presents a selected, read-only full ID for manual copying. Normal views keep only abbreviated IDs. Shared confirmation-dialog controls keep their existing presentation. Japanese and English captures verify placement; stored records, comments and patch bytes are unchanged.
