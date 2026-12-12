# Phase 11: reviews

After a completed session, both participants can review each other. The endpoints exist
only after the Phase 11 launch (see [DATABASE_DESIGN.md](DATABASE_DESIGN.md)).

## Rules

| Rule | Where it is enforced |
| --- | --- |
| Only the two participants, about each other | API and database |
| Only when the session is completed, which means its credits are settled | API and database |
| One review per student and session | Database (unique index) |
| 1 to 5 whole stars | API and database |
| Optional comment, at most 1000 characters. Only spaces count as no comment | API and database |
| A review can't be changed or deleted | No endpoint for it, and the database refuses changes |

Cancelled, disputed and planned sessions are never `COMPLETED`, so they can't be reviewed.
The database refuses to save `COMPLETED` when the credits aren't paid out, so checking
the status is enough.

## Endpoints

Both need a signed-in student.

### `POST /sessions/:sessionId/review`

```json
{ "rating": 5, "comment": "Explained everything patiently." }
```

The reviewed student is always the other participant. The app can't choose someone else,
so nobody can review themselves.

| Answer | When |
| --- | --- |
| `201` | Saved |
| `400` | Invalid rating or comment |
| `404 SESSION_NOT_FOUND` | The session doesn't exist, or you didn't take part |
| `409 SESSION_NOT_COMPLETED` | The session isn't completed |
| `409 ALREADY_REVIEWED` | You already reviewed it |

Sessions have a new field, `canReview`: `true` while you can still write your review.

### `GET /profiles/:userId/reviews?page=1&pageSize=20`

The newest reviews first, at most 50 per page. Everyone who can see the profile can see
its reviews. For a hidden profile the answer is `404 PROFILE_NOT_FOUND`.

```json
{
  "averageRating": 4.3,
  "total": 3,
  "items": [{ "id": "…", "rating": 5, "comment": null, "createdAt": "…", "reviewer": { } }],
  "page": 1,
  "pageSize": 20,
  "totalPages": 1
}
```

`reviewer` is the writer's public card, as in sessions. It is `null` when the writer's
profile is hidden or inactive: the review stays, without the name. The answers never
contain the session, credits, disputes or email addresses.

## In the app

- A completed session shows "Review ..." when `canReview` is true. The student chooses 1 to
  5 stars, may write a comment, and confirms before it is published.
- Public profiles show the average, the total and the reviews. A writer with a hidden
  profile appears as "Anonymous student", without a link.
- Reviews are loaded again each time a profile is opened and are never stored on the phone,
  so a name disappears as soon as the writer hides their profile. A profile that is already
  open changes after pulling down to refresh.

## Average and total

Both are calculated from the stored reviews at every request, so they can't become wrong.
The average has one decimal (5, 4 and 4 stars = 4.3) and is `null` without reviews.

## Simultaneous requests

The database stores only one row per session and reviewer. If the same review is sent
several times at once, one request gets `201` and the others `409 ALREADY_REVIEWED`.

## Tests

See [SESSION_RULES.md](SESSION_RULES.md#tests-phase-11-4-december-2026-temporary-databases-only).

## Limitations

- A new review sends no notification. That needs a new notification type.
- Nobody can remove an offensive review yet. That belongs to the admin phase (12).
- Sessions completed before the launch can be reviewed too.
