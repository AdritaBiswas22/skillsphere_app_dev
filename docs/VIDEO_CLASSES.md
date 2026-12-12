# Video classes (Phase 11.5)

The teacher and the learner of a booked session can meet in a video room. The video runs
on LiveKit Cloud. The backend decides who may enter and gives them a short-lived entry
pass (a token), and closes the rooms again. The app has a call screen (see [In the app](#in-the-app));
a real call between two phones hasn't been tried yet.

There are no instant calls, group calls or recordings.

## Joining

`POST /api/v1/sessions/:sessionId/video/join`, as a signed-in student, without a body.

```json
{
  "url": "wss://example.livekit.cloud",
  "token": "<entry pass>",
  "expiresAt": "2026-12-10T10:05:00.000Z"
}
```

Ask again for every new attempt to enter. The same room is used again.

| Answer | When |
| --- | --- |
| `200` | You may enter |
| `400 INVALID_ID` | The session id is not valid |
| `401` | Not signed in |
| `404 SESSION_NOT_FOUND` | The session doesn't exist, or you are not its teacher or learner |
| `409 SESSION_NOT_SCHEDULED` | The session is cancelled or already completed |
| `409 SESSION_DISPUTED` | A problem was reported, and you may not return (see below) |
| `409 VIDEO_NOT_OPEN` | More than 15 minutes before the start |
| `409 VIDEO_CLOSED` | 15 minutes or more after the end |
| `429 RATE_LIMITED` | Too many requests (the general limit of the API) |
| `503 VIDEO_UNAVAILABLE` | LiveKit is not set up, refuses the credentials or can't be reached |

## Rules

- The room is open from exactly 15 minutes before the start until 15 minutes after the end.
- Only the agreed times count. A proposed new time counts once the other student accepts it.
- Both students get a reminder 15 minutes before the start, when the room opens
  (see [NOTIFICATIONS.md](NOTIFICATIONS.md)).

## When a room closes

| What happens | What the backend does |
| --- | --- |
| The session is cancelled | Both students are disconnected, their tokens stop working and the room is closed |
| A new time is accepted, and the room isn't open at that time now | The same. The room opens again at the new time |
| 15 minutes after the agreed end | The same, also for a disputed session |
| A problem is reported | Only students who were in the room keep access. See below |

Closing a room only reads the session. It never changes a dispute, the credits or the session.

### After a reported problem

As soon as the problem is saved, normal joining stops. Then the backend asks LiveKit who is in
the room:

- **Students in the room** stay connected. If they lose the connection or close the app, they
  can join again and get a new 5-minute token.
- **An absent student** never gets a new token, and the old one is revoked. With a working
  LiveKit this takes a few seconds. If they enter in that time, they are removed again.
- If nobody was in the room, it is closed.

A student gets a new token only if **all** of this is true:

- they are the teacher or the learner of the session;
- they are on the saved list of students who were in the room;
- the same room still exists (LiveKit removes it 10 minutes after the last student left);
- it is less than 15 minutes after the agreed end.

If the list is missing or damaged, the answer is no. The room is never created again.

The list is written on the LiveKit room itself, so it survives a restart of the backend and
needs no database table. The reason for the report is never sent to LiveKit. If saving the list
fails, the absent student's token is revoked anyway, and saving is tried again.

### How it works

`VideoRooms` (`apps/backend/src/modules/video/video-rooms.ts`) compares all rooms in LiveKit
with the database and corrects what doesn't fit. It runs:

- right after a cancellation, an accepted new time, a reported problem and every join;
- every minute, and exactly when the next room has to close;
- when the backend starts;
- 10 seconds after a failure, until LiveKit answers again. Cancelling or reporting a problem
  always works, also when LiveKit is down.

Running it again changes nothing, and it doesn't need Redis. It ignores rooms that belong to
another database, for example the demo.

## Room and token

| | |
| --- | --- |
| Room name | Calculated from the session id and the LiveKit secret. It is the same for both students, can't be guessed, and is not stored |
| Who can enter | Only the two students of the session, because only they get a token |
| Room size | Set to 2 people as an extra safeguard. LiveKit didn't always refuse a third person in our tests, so don't rely on it. Not yet tried on real devices (phone test 19, postponed) |
| Student's name in the room | The random user id. No name or email address |
| Token from the backend | Valid for 5 minutes. This limits entering, not the length of the call |
| Token during a call | LiveKit gives connected students a new token, valid for **10 minutes**, and replaces it about every 5 minutes |
| Allowed | Join this one room, send camera and microphone, see and hear the other student |
| Not allowed | Screen sharing, data messages, recording, managing rooms, agents, transcription |

The backend creates the room when someone joins. In the LiveKit project, "Automatically
create rooms on participant join" must stay off, so nobody can open a room without the backend.

## In the app

Code: `apps/mobile/lib/features/video`.

| Part | What it does |
| --- | --- |
| "Join video class" button | On the session screen, from 15 minutes before the agreed start until 15 minutes after the agreed end. Never for cancelled or completed sessions. It stays for a disputed session, because the backend decides who may return |
| Joining | Tapping asks the backend for an entry pass. A refusal shows a short message, never the server's text. A second tap while waiting sends nothing |
| Call screen | The other student large, your own camera small. Microphone, camera, switch camera, and a red button to leave. It shows "Connecting…", "Reconnecting…" or "Connected", and "Waiting for … to join" or "…'s camera is off" |
| Leaving | The leave button or the phone's back button. The app leaves the room and stops the camera and microphone. The booked session stays as it is |
| When the backend closes the room | The screen says why (ended, no longer allowed, joined on another device, connection lost) |

Only the other student of the session is shown, even if LiveKit reported someone else.
The entry pass stays in memory: it is never saved, shown or written to a log. Opening
the call screen by itself never joins.

### Background, reconnecting and the screen

| Situation | What the app does |
| --- | --- |
| Notification shade, app switcher | Nothing changes |
| Phone locked, another app opened | The camera turns off (Android doesn't let apps in the background use it) and comes back on return. The call stays connected while Android keeps the app running |
| Short network loss, Wi-Fi ↔ mobile data | LiveKit reconnects to the same room by itself: "Reconnecting…", then "Connected" |
| LiveKit gives up | The app tries 3 more times, after 2, 5 and 10 seconds ("Reconnecting… (try 1 of 3)"). The first try uses the same entry pass if it is still valid; later tries ask the backend for a new one, so its rules apply (after a reported problem, only students who were in the room). Then "Connection failed" with **Try again** and **Back to session**. At most 3 such rounds in 10 minutes |
| The backend says no while trying again | That message, and no more tries |
| The other student drops out | "… left or lost the connection. Waiting for them to come back…" |
| Leaving, also while trying again | Everything stops at once: no more tries, camera and microphone released |
| The call screen disappears without leaving (for example signing out) | The call ends too, so the camera never runs unseen |
| Screen | Stays on while the call screen is in front. Another screen on top, leaving or the end of the call let it sleep again. Done by the app's own Android and iOS code, no package and no permission |

### Sound

LiveKit chooses where the sound goes: a Bluetooth headset first, then a wired headset, then
the loudspeaker (or the earpiece). A headset connected or removed during the call is used or
dropped automatically; without a headset the sound falls back to the loudspeaker or earpiece.

| | |
| --- | --- |
| Status line | Shows the route the phone really uses: "Bluetooth", "Headset", "Loudspeaker" or "Earpiece" (Android only) |
| Sound button with a headset | Switches between the headset and the loudspeaker |
| Sound button without a headset | Switches between the loudspeaker and the earpiece |
| Permission | **None.** On Android 12+ LiveKit uses Android's call-audio routing (`setCommunicationDevice`), which needs only `MODIFY_AUDIO_SETTINGS`, not the "Nearby devices" (`BLUETOOTH_CONNECT`) permission. Android 11 and older use the install-time `BLUETOOTH` permission that LiveKit declares |

The app's own Android code (`MainActivity.kt`, channel `skillsphere/audio`) only reads the route
and reports changes; its listeners run only during a call. On iOS the route isn't shown, and
the button switches loudspeaker and earpiece as before.

### Camera and microphone

The app asks for them when the student joins a video class, not when the app starts.

| | Android | iOS |
| --- | --- | --- |
| Declared | `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` (loudspeaker, no question) | `NSCameraUsageDescription`, `NSMicrophoneUsageDescription` |
| Refused | The call goes on: the student still sees and hears the other one. A note explains where to allow it, with a "Try again" button | The same |
| Refused for good | The phone doesn't ask again, so "Try again" only checks again | The same |

The app can't tell "refused once" from "refused for good" or open the phone's Settings
itself: that would need a package such as `permission_handler`, which is not installed. It
never asks again by itself, only when the student taps **Try again**.

Because the camera is now declared on Android, "Take a photo" for the profile picture also
asks for the camera once. If it is refused, the app explains where to allow it.

## Settings

`apps/backend/.env` needs `LIVEKIT_URL` (starts with `wss://`), `LIVEKIT_API_KEY` and
`LIVEKIT_API_SECRET`. The app never gets the key or the secret.

| Settings | What happens |
| --- | --- |
| All three empty | The backend runs normally. Only joining a video class answers `503` |
| Wrong or expired credentials, or LiveKit is down | The same. The log shows only the status, for example `HTTP 401` |
| Only one or two set, or an incomplete value | The backend doesn't start and names the setting |

Changing the secret also changes the room names. Do it when no class is running.

## Known limits

Tests on real phones: [VIDEO_DEVICE_TESTS.md](VIDEO_DEVICE_TESTS.md). On 2026-12-10, 18 of the 21 tests passed on
two Android phones (one with Android 15, one with Android 16) with the real LiveKit
Cloud; none failed.

- The LiveKit setting "Automatically create rooms on participant join" must stay **off**. The
  backend relies on it: a closed room can't come back through an old or refreshed token, and a
  student who returns after a reported problem never gets a new room.
- While the backend is off, no room is closed. It happens when the backend starts again.
- **If LiveKit can't be reached when a problem is reported, the room is not protected yet.** An
  absent student could enter with a token they already had, and stay until the backend reaches
  LiveKit and removes them. It tries again 10 seconds after each failure. A student who was in
  the room but had to reconnect in the meantime can lose access.
- "Who was in the room" compares the clocks of the backend and LiveKit, so the computer's
  clock must be right.
- Real calls between two Android phones work (joining, video, sound, mute, camera, earpiece,
  loudspeaker, a wired headset, locking the phone, other apps, Wi-Fi drops of over 2 minutes,
  leaving, cancelling, the room closing, the reminder). **Not tried yet:** the room limit of 2 with
  a third device, disputes during a call (needs the Phase 11 launch) and the iOS app.
- Bluetooth headsets are untested on real hardware; a wired headset worked on a real phone. Some
  headsets only play music (no call profile); Android doesn't offer those for calls, so the app
  shows the loudspeaker.
- In the background, Android may silence the microphone after a while and may stop or close
  the app. A call that should go on with the screen off would need a foreground service.
- Reconnecting, locking the phone, switching apps and the screen staying on also worked on a
  real Android phone. Whether the other student still hears you while your phone is locked
  wasn't checked.
