# Phase 11: learning credits in the app

## Before and after the launch

The app asks the server for `GET /credits`. Before the launch this endpoint doesn't exist,
so the answer is `404`: the app shows no credits and no prices, and everything works as
before. After the launch the same app shows credits, without an update.

If the request fails for another reason (no connection, server error), the app also shows
nothing until the server has confirmed the launch once.

## Endpoints

Both need a signed-in student, are read-only and only show your own credits.

| Endpoint | Answer |
| --- | --- |
| `GET /credits` | `available`, `held`, `pricePerHour` |
| `GET /credits/transactions?page=1&pageSize=20` | Your history, newest first: `type`, `availableChange`, `heldChange`, `createdAt`, `session` (`id`, `skillName`) |

Learning requests, sessions and proposed new times have a new field, `creditCost`. It is
`0` for free sessions: all of them before the launch, and those whose request is older than it.

## What the app shows

| Screen | Content |
| --- | --- |
| My profile | Available and held credits, link to the history |
| Credit history (`/credits`) | Every change with its type, amount, date and session |
| Request to learn | Price for the chosen duration, available credits, warning if they aren't enough |
| Learning request | Price; the learner is warned if they can't pay. Accepting repeats the price |
| Session | Price, and how a proposed new time changes it. Afterwards, who got the credits |
| Propose a new time | Price at the new time |

- Sending a request takes nothing. The server reserves the credits when the teacher accepts.
- A warning never blocks a button. The server decides, and the app shows its answer.
- Only the learner is warned: a teacher can't see the learner's balance.
- The app calculates a price only while a duration is being picked (`pricePerHour` × hours).
  All other prices come from the server.

In the history, `Paid to the teacher` shows for example "−1 held": those credits already
left the available credits when they were reserved.

## Tests

See [SESSION_RULES.md](SESSION_RULES.md#tests-phase-11-4-december-2026-temporary-databases-only).
