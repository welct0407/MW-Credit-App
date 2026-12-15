# Change notes — R218 consecutive receipts and lump-sum closure rebate, 15 December 2026

## Purpose
R218 merges two items. (A) Two consecutive receipts for the same borrower: the second one fails today (Fay, 50 baht, 13 December 2026). (B) A referral rebate on a lump-sum loan closure should default to a pending payment instead of automatically offsetting the referrer's coming charges (Ton's loan closed 13 December 2026; a 350 baht offset to Ying for 13 to 19 December was reversed manually by Will).

Authority: owner instruction of 15 December 2026 (Asia/Bangkok) opening R218 with these two items; production scope and any design decision are pending the owner. Team: Archie (design and root cause), Byte (implementation), Chase (adversarial review and checks-table audit), Dewey (records), Echo (visual check, if any visible change), Forge (infrastructure, deployment, DEV evidence).

## Changes
- Item A, consecutive receipts: root cause, fix and files to be filled by Archie and Forge. Placeholder.
- Item B, lump-sum closure rebate: design decisions and files to be filled once the owner answers. Placeholder.
- Root cause (A): placeholder.
- Design decisions (B): placeholder; owner questions are listed under Open questions.
- Records: this note; affected existing documents to be listed when the batch closes.

## Checks
| Command | Result |
| --- | --- |
| placeholder | Not yet run |

## Not run
Placeholder until checks are chosen.

## Recovery
Baseline `27d5a2d`; revert the R218 code commit(s). Any SQL or PROD step will add its backup and rollback reference here.

## Open questions
- Item B design questions pending with the owner (default pending payment, treatment of existing offsets, when the referrer is paid).

## Remaining work
- Root cause and fix for item A; design and fix for item B; checks, DEV deployment record and owner acceptance.
