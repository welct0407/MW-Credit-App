# Change notes — R217 collection stuck after a torn walk, 8 December 2026

## Purpose
The owner's PROD troubleshooting file of 8 December 2026, 12:14 Bangkok, showed the header "Collection not updated" continuously on the owner's iPhone (R216 build) while every other domain was fine: the collection domain failed each cycle at the apply stage with a stored partial walk, after the source data changed during a multi-chunk walk. R217 stops a locally unapplicable walk chunk from being retried forever.

Authority: owner instruction of 8 December 2026 (Asia/Bangkok), "fix it and push to prod / engage the team to work on it", scoped PROD approval for this fix (expected PWA Hosting only, DEV first, then PROD).

## Changes
To be filled from Archie's design and Byte's change.

## Checks
| Command | Result |
| --- | --- |
| To be filled by Byte and Chase | |

## Not run
To be filled.

## Recovery
To be filled (Git baseline R216 `28fed9d6` closure; prior Hosting release).

## Open questions
None so far.

## Remaining work
Design (Archie), change and tests (Byte), verification (Chase), DEV deploy and PROD promotion with its record (Forge), owner acceptance.

## PROD promotion record
To be filled by Forge.
