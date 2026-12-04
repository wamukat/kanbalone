# Review an implementation record from a comment

All captures use the same synthetic ticket, four saved patches, a 1440 × 1000 Chromium viewport, the English interface, and the light theme. The baseline is `957e0a3c3b529f4ea0015bb298809d03cf7d620e`. The candidate images use the records controller with SHA-256 `38b1822662fadbad9dbe0c29aa64dde5c503eaac947e57e5a72dd3e3fea563e7`, captured before the metadata error retry fix. The layout when records load successfully remains the same.

| State | Capture |
| --- | --- |
| Before. The completion comment links to a record in the list below the comments. | ![Comments before the layout change](before-comments-en.png) |
| After. The chevron opens that record's diff within the comment. The screenshot was scrolled to fit the open report. | ![A comment with its diff open](after-inline-en.png) |
| After. The Implementation records tab shows the complete list independently of the comments. | ![The Implementation records tab](after-records-en.png) |

To reproduce, open the same ticket's Comments tab and activate a record's chevron. The Comments tab stays selected. Switch to Implementation records, open the same record, then return to Comments. The inline view keeps its selected file and open state. The chevron has a tooltip and an accessible name that describe its current action. Enter and Space toggle the diff.

The screenshots show placement. The Chromium tests cover draft preservation across tabs, separate diff controls for each view, reopening after reload, exact downloaded patch bytes, record deletion with the comment retained, and isolation of a delayed response when switching tickets. A separate test injects a metadata read failure and verifies that the Retry button in Comments restores the attachment and the complete list.
