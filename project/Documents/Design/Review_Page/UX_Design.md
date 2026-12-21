# Review page — UX design

Part of the [Review page design](README.md), approved by the owner on 3 December 2026. Implemented and released in R202 (PROD switched on 3 Dec 2026). The mockups use the PROD pink theme, English text and invented borrowers and slips.

Codes such as `RV-OPT-01` are Echo's review recommendations. **Must** items are part of this design. **Should** items are expected unless implementation finds a reason not to.

Echo's implementation review (RV-IMPL-01 to 11) is done and its fixes are in the [change note](https://github.com/welct0407/MW-Credit-App/blob/6f6bea99/Change%20Logs/CHANGE_NOTES_R202_REVIEW_PAGE_2026-12-03.md). Still deferred: custom pinch zoom in the image viewer, per-type labels in the Notifications history, and per-line check icons apart from the warning line. Polling continues while a closed item is still approved or posting.

## Principles

1. **Same request, second channel.** Every item is a request or hold alert the agent also sent to Instagram. The app never invents a request and never changes what Instagram sends.
2. **First answer wins.** An answer in the app or on Instagram settles the request for both.
3. **See the slip before deciding.** The slip image sits beside what the app read from it.
4. **Say what will be recorded.** Every action states its money effect before the confirm step and again on it.
5. **Reuse the app.** Existing header and back behaviour, list tiles, `OperationConfirm`, borrower search, status colours and wording.

## Who sees the page

| Rule | Detail |
| --- | --- |
| Reviewer | A Partner with `AI Reviewer` on, the same set that receives the Instagram requests. |
| Phone bottom bar | Reviewer: Dashboard, Collection, Borrowers, Chat, **Review**. Everyone else: the four buttons, unchanged. |
| R225 note | From R225 batch B3 (Released 18 December 2026) the phone tab bar is Dashboard, Collection, Borrowers and More plus Chat or Review (at most five). Owner change of 17 December 2026: a reviewer who also has Chat gets Review as the fourth bottom tab with the count on that tab, Chat is the first row in More ("Back to More"), and a record opened from a chat card shows "Back to Chat"; non-reviewers keep the Chat tab; the sidebar is unchanged. From R228 B3 (in development) the desktop and iPad sidebar follows the iPhone order, with Payments below Chat and Review and Accounts to Confirm after Upcoming Charges ([change note](https://github.com/welct0407/MW-Credit-App/blob/e470362b/Change%20Logs/CHANGE_NOTES_R228_B3_SIDEBAR_ORDER_2026-12-20.md)). From R228 B1 the home screen icon badge is also set while the app is closed, from the Review count carried by each push ([change note](https://github.com/welct0407/MW-Credit-App/blob/e470362b/Change%20Logs/CHANGE_NOTES_R228_B1_CLOSED_APP_BADGE_2026-12-20.md)). |
| Label | **Review / ตรวจสลิป** (RV-NAV-01). No existing label needs shortening (RV-NAV-02). |
| Count | A number on the corner of the Review icon: requests waiting plus held slips. Shows up to 9, then "9+". Hidden at zero. The button's accessible name is "Review, 4 to do / ตรวจสลิป 4 รายการรอ" (RV-NAV-03). |
| Tablet and desktop | The page appears in the side navigation for the reviewer. Not drawn; follow the existing list and detail layout. |

The app already shrinks bottom bar labels to 12 px at 430 px wide and 11 px at 360 px, without wrapping. With five buttons each is 72 px wide at 360 px. Echo estimates "Collection" and "งานติดตาม" fit; check on a real 360 px WebKit screen.

![Bottom bar for the reviewer and for others](screens/nav.png)

## Screen 1: Review list

![Review list](screens/main.png)

- Two tabs: **To do** (with the count) and **Done**.
- **Needs your answer** is sorted by time left, soonest first. Under 6 hours the time is red and bold with a clock icon (RV-LIST-01).
- **Held: cannot be approved** is a separate group. Its title is "Borrower not known / ไม่ทราบผู้กู้" or the borrower name when known; the second line is the short hold reason; the right side shows "Since 09:12 / ตั้งแต่ 09:12" (RV-LIST-02).
- Each row: slip thumbnail, borrower, transfer time and receiving account, a status pill, the amount, and the time left of the 24 hours.
- Status pills, fixed text, matching the Instagram titles (RV-LIST-03):

| Kind | English | Thai |
| --- | --- | --- |
| Plain approval | Approve | รออนุมัติ |
| Options request | Choose | รอเลือกวิธี |
| Loan close | Close loan | รออนุมัติปิดสัญญา |
| Held slip | Held | พักไว้ |

- Your own answer (R215, owner request of 7 December 2026, [change note](https://github.com/welct0407/MW-Credit-App/blob/d83530b8/Change%20Logs/CHANGE_NOTES_R215_REVIEW_COLLECTION_LINK_AND_MY_ANSWER_2026-12-07.md)): while the agent is still applying it, the row's pill is solid green with a tick and says what you did ("You approved", "You rejected", "You chose", "You cleared", "You named the borrower", "You asked for a recheck"; Thai "คุณอนุมัติแล้ว", "คุณปฏิเสธแล้ว", "คุณเลือกวิธีแล้ว", "คุณล้างแล้ว", "คุณระบุผู้กู้แล้ว", "คุณขอตรวจใหม่แล้ว"), and the row moves to a last group, **Answered by you · being applied**. Its text is only "Answered 14:00" and no time left is shown on it. The row leaves the To do count and the bottom-bar number, because nothing is left for you to do; the count and the group change with the answer itself, not after the next list read. Another reviewer's answer that the agent has not applied yet shows a grey pill with their name ("Kai answered / กายตอบแล้ว") and stays in the To do group. While a row you answered less than 2 minutes ago is on the list, it is read again every 5 seconds, counting the two minutes on the device's own clock from when the row was first seen waiting, so the row leaves the group soon after the agent finishes.
- Pull to refresh and the header refresh button reload the list. While the page is open it refreshes on its own.
- Empty: "Nothing to review. / ไม่มีสลิปรอตรวจ" (RV-ST-06).

## Screen 2: Approve or reject

![Approve or reject](screens/approve.png)

- Header with the existing back control (RV-DET-01).
- Status line: the pill, time left, "also on Instagram".
- Receipt panel: slip image on the left (tap to enlarge), and on the right the amount, transfer time, receiving account and bank reference as the agent read them.
- Checks, each with an icon and words, never colour alone: borrower matched, receiving account is ours, not recorded before, and any difference such as "฿500 more than what is due".
- Loan facts the reviewer saw on Instagram: the loan, due today, unpaid up to today.
- Green box: what approval records, in the Instagram wording ("record this payment", "record the full ฿1,100 as Lump Sum", "close the loan now").
- Sticky bar: "Nothing is recorded yet", **Reject** and **Approve ฿1,100**. Leave at least 16 px between this bar's buttons and the bottom bar, or hide the bottom bar on detail pages if other detail pages do (RV-APP-01, check in code).
- **Collection details (R215).** Under the borrower name a text action "Collection details" (blue link style) opens that borrower in Collection. It is hidden when the item has no known borrower, on the confirm step and while an answer is being sent. In Collection the top-left control reads "Back to review"; Back, or the app's own swipe back, returns to the same review item with its scroll position and chosen option kept. The visit adds no history entry; any other navigation (bottom bar, menu, search) ends it. Known limits: a shell overlay opened during the visit remounts the Review page (the chosen option is lost), and a search during the visit shows the Collection board.
- A "manual" request (the reviewer records it in the app) has no Approve. It shows "Record it in Receive payment" and Reject.

## Screen 3: Choose an option

![Options, nothing chosen](screens/options.png) ![Options, one chosen](screens/options-picked.png)

- Same receipt panel, smaller, with the loans listed.
- One sentence: "Due today ฿600 is paid first. Choose how to use the remaining ฿4,400."
- One card per code the Instagram request offered. The app sends the code, the reviewer never types it.

| Instagram code | Card |
| --- | --- |
| `1` | Pay forward, with the dates covered |
| `2`, or `2 1`, `2 2` | Reduce principal on a named loan, with the new principal and daily interest |
| `4`, or the close codes offered | Close the named loan or loans, with the payoff |
| `3` | **Recheck / ตรวจใหม่**, below a divider, with "Use after you edited the charges in the app" (RV-OPT-03) |
| Reject | **Reject** in the sticky bar |

- **Nothing is chosen at the start.** Confirm is disabled and reads "Choose an option / เลือกวิธีก่อน" (RV-OPT-01).
- After a choice the button reads "Confirm ฿4,400: pay forward / ยืนยัน ฿4,400: ชำระล่วงหน้า". The chosen card has a filled radio as well as the green border (RV-OPT-02).
- Notes the Instagram text carries (same-terms notes, referral rebate notes, "remainder settles a loan: record in the app", "beyond the next 93 days") are shown under the cards as plain lines.

## Screen 4: Held slip

![Held slip](screens/held.png)

- Facts are labelled "Read from the slip, not verified".
- "Why it is held" uses the hold reason text the Instagram alert uses, and says it cannot be approved here.
- **Whose payment is this?** Shown only while naming a borrower can still settle the hold. Uses the existing borrower search and shows the chosen borrower's name and Thai name before the confirm step (RV-HELD-01). Hidden when the slip image is unavailable, because the agent refuses a name without an image.
- **Record it myself in Receive payment** opens the existing Receive payment flow. A line reminds the reviewer to enter the slip's bank reference, so the duplicate check matches later. Coming back, the item is still listed until cleared.
- **Clear from the list (Reject)**, with "Clear it after you recorded it yourself, or when it is not a real payment."

## Screen 5: Receipt full screen

![Receipt full screen](screens/viewer.png)

- Dark background, close, rotate, zoom button; pinch, double tap and drag.
- Bottom sheet: what the app read (borrower, amount, time, account).
- For a plain approval or loan close the sheet offers Reject and Approve. For an options request or a held slip it offers only "Back to choices / กลับไปเลือก" (RV-VIEW-01).
- Every action from here goes through the same confirm step.

## Screen 6: Confirm step

![Confirm step](screens/confirm.png)

Reuse `OperationConfirm` with its confirm label. The answer is **online only**: it is sent directly and never stored in the offline queue (RV-ST-04). Each confirm shows the borrower, slip amount, transfer time, account and what will be recorded, then **Back / กลับ** and the action.

| Action | Heading | Button | Code |
| --- | --- | --- | --- |
| Ordinary payment | Record ฿600 for Somchai K.? / บันทึกการชำระ ฿600 ของ Somchai K.? | Approve ฿600 / อนุมัติ ฿600 | RV-CONF-01 |
| Overpayment | Same, plus "฿500 more than due; the full ฿1,100 is recorded as Lump Sum / เกินยอด ฿500 บันทึกยอดเต็ม ฿1,100 เป็น Lump Sum" | Approve ฿1,100 / อนุมัติ ฿1,100 | RV-CONF-02 |
| Close loan | Close loan ฿4,000 (20 Nov, 10%) now? It cannot be reopened here. / ปิดสัญญา ฿4,000 (20 Nov, 10%) ทันที? | Close loan / ปิดสัญญา | RV-CONF-03 |
| Option | The chosen card's text, word for word | Confirm ฿4,400: pay forward / ยืนยัน ฿4,400: ชำระล่วงหน้า | RV-CONF-04 |
| Reject | Record nothing for this slip? / ไม่บันทึกสลิปนี้? | Reject / ปฏิเสธ (red outline) | RV-CONF-05 |
| Clear a hold | Clear this slip? Nothing is recorded. Record it yourself first if it is a real payment. / ล้างสลิปนี้? จะไม่บันทึกรายการ หากเป็นการชำระจริงให้บันทึกเองก่อน | Clear (Reject) / ล้าง (ปฏิเสธ) | RV-CONF-06 |
| Name a borrower | Check this slip again for Nok S.? / ตรวจสลิปนี้ใหม่สำหรับ Nok S.? | Use this borrower / ใช้ผู้กู้นี้ | RV-CONF-07 |

Recheck has no money effect and needs no confirm step.

## After the answer

The agent applies the answer on its next cycle, typically 5 to 40 seconds later.

| Moment | What the reviewer sees |
| --- | --- |
| Right after Confirm | The item is locked: "Approved by you 14:05. Recording now; the result appears here and on Instagram." The page checks every 2 seconds. From R215 your own answer is green: a solid green pill ("You approved") and a green waiting banner, "You approved · 14:05" (Thai "คุณอนุมัติแล้ว"), and no time left on the status line while your answer waits; the list row moves to **Answered by you · being applied**. |
| Result arrives | The item moves to Done with its result. The Instagram result notice is sent as today. |
| After 2 minutes without a result | "Still waiting; nothing recorded yet." No second submit is offered. Your own answer keeps its head: "You approved · 14:05. Still waiting; nothing recorded yet." |
| Your answer was not used (another answer counted, or the request changed) | "Your answer was not used." without green; the item shows the answer that counted. |
| Naming a borrower | The held item closes. An ordinary payment is recorded straight away and appears in Done; anything else returns as a new request in To do. |
| Recheck | The old request closes and a new one appears, marked "Updated request". |

## Screen 7: Done

![Done list](screens/done.png)

- Last 7 days, grouped by day, newest first.
- Each row has an icon and a word for the result: Recorded, Loan closed, Rejected, Expired, Not confirmed, Record it yourself.
- The second line always names the person and the channel: "You (in the app) approved · 13:20", "Kai (in the app) rejected · 09:30" (RV-DONE-01).
- "Not confirmed" keeps the warning icon and the line "do not record it again / อย่าบันทึกซ้ำ" (RV-DONE-02).
- Green and "Yours" appear only when the agent names the app and the same reviewer (a hold you cleared counts: for holds the agent names only the app channel) and the result is one of POSTED, APPROVED, POSTING, REJECTED, CLEARED, DESIGNATED or RESOLVED. SUPERSEDED, an empty or missing result and any other or future status get no green, and the existing banners stay (UNKNOWN, STALE, MANUAL_REQUIRED, EXPIRED), for example the amber "Not confirmed".
- An item you answered in the app and the agent applied has a green bar on its row and the word "Yours" (R215); the detail says once "You answered: approved · 14:05". Answers given on Instagram are not marked "Yours" (the service does not say who answered there; a possible follow-up).
- A row opens the same detail, read-only, with the slip image.

## Other states

![Other states](screens/states.png)

| State | Shows | Code |
| --- | --- | --- |
| Answered on Instagram while the detail is open | Buttons frozen; banner "Already answered on Instagram by Kai: approved 14:10 / ตอบแล้วทาง Instagram โดย Kai: อนุมัติ 14:10"; "Back to list / กลับไปรายการ". A tap that arrives late gets this banner, never an error. | RV-ST-02 |
| Expired | "Time ran out; nothing recorded. Record it in Receive payment if needed. / หมดเวลา ยังไม่ได้บันทึกรายการ หากจำเป็นให้บันทึกในรับชำระ". No actions. | RV-ST-03 |
| Offline | Cached list is readable; actions disabled with the existing line "Needs the network. Connect and confirm again." | RV-ST-04 |
| Slip image unavailable | Grey box "Slip image unavailable / ไม่มีภาพสลิป" and "Retry / ลองอีกครั้ง". Answering stays possible, except naming a borrower. | RV-ST-01 |
| Result unknown | The existing "The result is not known yet. Check again before doing anything else" with "Check again". Never a second submit. | RV-ST-05 |
| Reviewer flag removed | The button and page disappear on the next load. An answer already sent is refused by the agent. | — |

## App notification

![App notification](screens/notify.png)

- Sent to current reviewers who have notifications on, through the existing web push. It follows the existing preference, so it is not a forced notification.
- One per new request or held slip. Results keep today's notifications.
- Titles follow the Instagram titles (RV-NOT-01):

| Kind | English | Thai |
| --- | --- | --- |
| Plain approval | Slip ฿1,100 from Somchai K.: approval needed | สลิป ฿1,100 จาก Somchai K.: รออนุมัติ |
| Options | Slip ฿5,000 from Nok S.: needs a choice | สลิป ฿5,000 จาก Nok S.: รอเลือกวิธี |
| Loan close | Slip ฿12,400 from Ploy T.: loan close approval | สลิป ฿12,400 จาก Ploy T.: รออนุมัติปิดสัญญา |
| Held | Held slip ฿800: borrower not known | สลิปถูกพักไว้ ฿800: ไม่ทราบผู้กู้ |

- Body: "Answer in the app or on Instagram; the first answer counts. / ตอบในแอปหรือ Instagram คำตอบแรกจะถูกใช้".
- A tap opens that item's detail. If it is already answered it opens with the "already answered" banner (RV-NOT-02).
- The row also appears in the Notifications page history and opens the same detail.
- No home screen icon badge in the first version (RV-NOT-03, accepted by the owner); the badge arrived in R225 B10a (open app) and R228 B1 (closed app).

## Sizes and accessibility

- Text is at least 14 px; status pills at least 13 px (RV-SIZE-01). Buttons and tap areas are at least 44 px, action buttons 48 px.
- The slip thumbnail is a button with an accessible name ("Open the receipt full screen").
- Status is never shown by colour alone: every state has an icon or a word.
- All text has an English and a Thai form, following the reviewer's app language.

## Not reviewed

- The mockups were reviewed as static drawings. No device check was made at 360 px, on iOS, or on tablet and desktop layouts.
- The borrower picker is the existing one and was not redrawn.
