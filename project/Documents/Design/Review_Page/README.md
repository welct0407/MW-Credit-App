# Review page for the reviewer — design

Owner request and approval: **3 December 2026 (Asia/Bangkok)**. Status: **implemented and released in R202 (PROD switched on 3 Dec 2026); R215 (7 Dec 2026, in development) adds the "Collection details" link and the green "answered by you" state**. The migration V158, the command service, the integration agent and the PWA page are deployed; PROD has the switches on, answers on; DEV's review routes stay off (no DEV integration agent). Record: the [change note](https://github.com/welct0407/MW-Credit-App/blob/6f6bea99/Change%20Logs/CHANGE_NOTES_R202_REVIEW_PAGE_2026-12-03.md).

## What the owner asked for

A new PWA page where the reviewer answers the receipt requests that the integration agent sends to the reviewer's Instagram today.

- The Instagram review process stays exactly as it is. The same requests also appear in the app.
- The page is the fifth button of the phone bottom bar, for the reviewer only. Other users keep four buttons.
- The receipt image is shown for every request.
- The page looks and behaves like the rest of the PWA.

## Owner decisions (3 December 2026)

| # | Decision |
| --- | --- |
| 1 | One confirm step before Approve, close loan, an option choice, Reject, clearing a hold and naming a borrower. |
| 2 | Held slips are in the first version, with "name the borrower", "record it myself" and "clear from the list". |
| 3 | The Done list shows the last 7 days. Older results are found under Payments. |
| 4 | An app notification is sent for a new request or held slip, in addition to Instagram. |

## Documents

| Document | Content |
| --- | --- |
| [UX design](UX_Design.md) | Screens, behaviour, wording in English and Thai, states, confirm step, notification. |
| [Technical design](Technical_Design.md) | Data flow, routes, SQL, agent changes, image delivery, switches, edge cases, test plan. |
| [screens/](screens/) | Rendered mockups (PROD pink theme, invented borrowers and slips). |

The mockups also exist as a design canvas, private to the owner's Claude account: <https://claude.ai/artifact/WUgFQnNZPuaJYkTZ1R9nX3>. The images in `screens/` are the copy of record for this repository.

## The design in one paragraph

The integration agent keeps deciding and recording, as today. After each receipt cycle it also sends a copy of every open request and held slip to the command service, which stores it in one new business table. The Review page reads that table, shows the slip image through the existing receipt image reader, and stores the reviewer's answer in the same table. The agent picks the answer up on its next cycle (about every 20 seconds), applies it through the same decision code as an Instagram reply, and reports the result back. The first valid answer on either channel wins. A web push through the existing notification service tells reviewers about a new item. No new infrastructure is needed.

## Owner authorizations (3 December 2026)

The owner accepted the recommendations below on 3 December 2026 ("Accept your recommendations"). They cover this feature only.

| Item | Owner decision |
| --- | --- |
| One new business table (`pwa_review_items`) with its functions and grants, in one migration | Authorized |
| Widening the notification event type check to add `review.requested` (same migration) | Authorized |
| An app sign-in alone can answer a request, without an Instagram reply. The same Partner flags decide who is a reviewer. | Accepted |
| An answer in the app is allowed even when the Instagram message for that request was not delivered | Allowed |
| Thai wording for "close loan" on this page is **ปิดสัญญา**, the Instagram wording (other app pages keep ปิดสินเชื่อ) | Accepted |
| No home screen icon badge in the first version; the bottom bar count only (the badge arrived later: R225 B10a, R228 B1) | Accepted |
| No Instagram note to other reviewers when a hold is cleared in the app, in the first version | Accepted |

Still needed later: the owner's instruction for DEV and PROD deployment, including the integration agent catalogue revision ([AGENTS.md](../../../../AGENTS.md#hard-rules), [Release workflow](../../Rules/Release_Workflow.md)). Any further table, column or scope beyond this design needs its own authorization.

## Open points for the implementation session

- Items marked **unverified** in the [technical design](Technical_Design.md#unverified-facts-to-check-first) must be checked before coding.
- The five-button bottom bar must be checked on a real 360 px screen in English and Thai.

## Who contributed

Orchestrated in one design session. Archie (A) supplied the technical design and test plan, Echo (E) reviewed the mockups and supplied the coded UX recommendations, Forge (F) reported the infrastructure impact. All three worked read-only from the repository. No code was written and no live system was read.
