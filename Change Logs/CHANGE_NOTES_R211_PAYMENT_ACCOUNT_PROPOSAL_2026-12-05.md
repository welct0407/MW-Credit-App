# Change notes — R211 daily charge payment account proposal (SCB or TTB), 5 December 2026

## Purpose
Owner request (5 December 2026, Asia/Bangkok), verbatim: "I want to enhance the daily charge generation process. Based on the amount due, and also likelihood of the payment, propose the account to transfer money into. The guideline of allocation is: 1. put more money into SCB than TTB 2. Don't assign same account to the same borrower for consecutive 3 days 3. Give preference of overdue payment to SCB 4. Payment account only limit to SCB and TTB in the proposal. Add the proposed account name into collection details dashboard, after the 5 numbers. Engage the team to work on it. Push all the way to prod"

Scope: the daily charge generation job proposes, per borrower, the account (SCB or TTB only) to which the borrower should transfer, based on the amount due and the likelihood of payment, under the four allocation rules above; the proposed account name is shown on the collection details dashboard after the five numbers. Baseline `main` bf941a4, branch `claude/trusting-cerf-ocuqt4`. The migration is expected to be V162 (a new proposals table).

## Authority
The 5 December 2026 owner instruction above ("Engage the team to work on it. Push all the way to prod") is the promotion authority: DEV first, then PROD, including the in-scope tested migration (expected V162, a new proposals table), backups, standard temporary maintenance permissions and required technical records. It does not extend to forced notifications, unrelated financial corrections or automated sending of the proposal to borrowers.

## Team
Archie (design), Byte (code), Chase (verification), Dewey (records), Echo (UX), Forge (infrastructure and deploy).

## Changes
To be filled.

## Design
To be filled.

## Checks
To be filled.

## Not run
To be filled.

## Recovery
To be filled.

## Open questions
To be filled.

## Remaining work
To be filled.
