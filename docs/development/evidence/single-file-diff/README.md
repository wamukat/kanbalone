# Show a single changed file without a selector

When a patch contains one file, its escaped filename appears directly above the diff. A selector remains available for patches with multiple files. Both comment attachments and the Implementation records tab use the same rendering.

Baseline: `a75b445b49f78c7566e8ff54f2427da1b67ef939`, using original captures from the preceding action-layout change. Candidate controller SHA-256: `043c54f5cdc0e7ebc6c3b505ab03895bc1cbe4d3f7d3a84d64238c5179cd47d8`. Captured December 4, 2026 with the same synthetic ticket and saved patch, Chromium at 1440 × 1000, light theme. The English header includes the existing previous-visit tab; Current ticket is selected. Each capture is explicitly scrolled to the same open comment.

| State | Capture |
| --- | --- |
| Before, Japanese | ![Before, Japanese](../record-action-icons/after-inline-ja.png) |
| After, Japanese | ![After, Japanese](after-inline-ja.png) |
| Before, English | ![Before, English](../record-action-icons/after-inline-en.png) |
| After, English | ![After, English](after-inline-en.png) |

Open a one-file record in Comments and then in Implementation records: the filename and patch are visible with no combobox. Open a multi-file record: selecting another file still changes the diff. The focused browser tests verify both single-file surfaces and preserve their existing multi-file selection, raw-download and clipboard checks. This changes presentation only; stored records and patch bytes are unchanged.
