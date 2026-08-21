# RetroScope frontend spec

Offline exam-hall video review tool. This document is the source of truth for the frontend. Re-read it before starting any step.

---

## What this product is

Examination authorities record hours of CCTV in exam halls. Reviewing it manually is impossible. Our backend pipeline analyses recorded footage and flags short segments worth a human's attention.

The product thesis is: **watch 5 minutes instead of 40.**

The system never accuses anyone. It compiles candidates; a human decides. Never use the words "cheating", "suspect", "guilty", or "culprit" anywhere in the interface, in copy, or in code comments. Use "flagged activity", "elevated motion", "review", "confirmed / dismissed".

---

## Data

`web/src/mockSession.json` is the fixture everything reads from. Generate it with:

```
python gen_mock.py && cp contracts/mock_session.json web/src/mockSession.json
```

Run that script rather than hand-writing the file. It produces realistic clustering, adjacent seats that spike together, and a deliberately near-empty room. Hand-written fixtures tend to omit the fields nothing renders yet, which breaks later steps.

Schema:

```
session { session_id, label, date, status, rooms[], stats }

room {
  room_id, label,
  cameras[], seats[], events[], interactions[],
  seat_scores: number[seatIndex][timeBin],   // z-score per seat per 1s bin
  timeline: { bin_s, scores: number[] },      // max z across seats per bin
  heatmap: string,
  stats { duration_s, events_total, events_red, events_yellow,
          seats_flagged, seats_total, processed_s }
}

camera {
  camera_id, label, video_path, fps, duration_s, reference_frame,
  time_offset_s,      // subtract to convert this camera's time -> room time
  is_primary, sync_confidence
}

seat { id, row, col, bbox: [x,y,w,h], centroid: [x,y] }   // video-native pixels

event {
  event_id, room_id, seat_id,
  start_s, end_s,                    // room time, not camera time
  severity: "red" | "yellow",
  peak_z,
  objects: [{ label, conf, bbox, quality_flag }],
  partner_seats: string[],
  visible_in: string[],              // camera_ids
  best_camera: string,
  clip_path, keyframes: string[],
  summary, reviewed
}

interaction { pair: [seatA, seatB], count, p_value }
```

**Two structural rules that must never be special-cased.**

A room has 1..N cameras. A session has 1..N rooms. All four combinations — one room one camera, one room many cameras, many rooms one camera, many rooms many cameras — go through the same code path. No branching on counts anywhere.

Events belong to the **room**, not the camera. One incident seen from two angles is ONE event with two entries in `visible_in`. Never render it twice.

---

## Architecture

```
App                            owns: session, routing
├── UploadView      "/upload"   entry point
├── ProcessingView  "/processing/:jobId"
├── Shell                       left icon rail + top bar, renders <Outlet/>
├── SessionOverview "/"         room cards + cross-room comparison
└── RoomView        "/room/:id" owns: currentTime, selectedEventId,
    │                                 activeCameraId, reelQueue, verdicts
    ├── VideoPane
    ├── LaneTimeline
    ├── SeverityPanel
    └── ReviewReel
```

**RoomView owns all playback state. Every child is controlled.**

Children receive `currentTime` and `selectedEventId` as props and call `onSeek(seconds)` / `onSelectEvent(id)`. No child keeps its own copy of playback position or selection. This is what makes clicking a row in SeverityPanel move the playhead in LaneTimeline with zero wiring between siblings. Adding local playback state to a child breaks the design.

**All data access goes through one file.**

```js
// src/lib/api.js
import mock from "../mockSession.json";

export async function getSession(id) { return mock; }
export async function getJobStatus(id) { /* mocked, see step 3 */ }
export async function startJob(files, assignments, label) { /* mocked */ }
```

No component fetches anything directly. Tomorrow these become real HTTP calls and nothing else in the codebase changes.

---

## Step 1 — Setup

Vite + React + react-router-dom + Tailwind. JetBrains Mono and Inter from Google Fonts. Tailwind configured with the palette below.

*(This step may already be done. Verify `mockSession.json` loads through `api.js` before continuing.)*

---

## Step 2 — UploadView at `/upload`

The entry point of the whole product. A drop zone accepting multiple video files at once.

After files are dropped, show a staging list where the user assigns each file to a room and a camera:

```
building_a_hall301_front.mp4   ->  [Hall 301 ▾]  [Camera: Front ▾]
building_a_hall301_side.mp4    ->  [Hall 301 ▾]  [Camera: Side  ▾]
building_a_hall302.mp4         ->  [Hall 302 ▾]  [Camera: Main  ▾]
```

Room names are free text with autocomplete from names already used in this batch. Two files assigned to the same room become two cameras of that room. This single staging step covers every case: one video, several angles of one room, several rooms, and several angles across several rooms. There are no separate upload modes.

Auto-suggest a room name by parsing the filename, but always let the user override it.

A session label field at the top, e.g. "June 12 Morning, Physics Paper I", and a "Start analysis" button disabled until every file has a room assigned.

Empty state before any file is dropped: "Drop examination recordings to begin." Not "No files yet."

---

## Step 3 — ProcessingView at `/processing/:jobId`

Shown immediately after Start analysis. Polls `getJobStatus(id)` every 500ms.

Shows the current stage name, a progress bar, elapsed seconds, and a large live speed multiplier computed as total footage duration divided by elapsed. Watching "43x realtime" climb is the moment that sells the product, so give that number the most visual weight on the screen.

List each room with its own status line, so a multi-room job shows progress across all of them rather than one opaque bar.

On completion, auto-navigate to the session overview. The user should never have to click "view results".

No backend exists yet. Mock `getJobStatus` with a timer walking these stages:

```
Reading video, Stabilizing, Filtering noise, Detecting seats,
Measuring motion, Scoring activity, Segmenting events,
Detecting objects, Extracting clips, Building analytics
```

Keep it behind `lib/api.js` so swapping in the real endpoint tomorrow changes one function.

---

## Step 4 — Shell

Persistent left icon rail (Overview, Rooms, Analytics) and a top bar showing session label, date, room count, total footage duration. Content swaps via router outlet. Never a full page reload between views — it should feel like one product, not four separate demos.

---

## Step 5 — LaneTimeline

**The signature view.** One horizontal lane per seat, time on the x-axis, coloured blocks where events occur. Like a video editor's track view.

Why lanes rather than one merged strip: lanes show that seat C4 has a cluster of activity while everyone else is clean, and they reveal *vertical alignment* when two adjacent seats spike at the same moment. A merged strip hides both.

Render with **canvas**, not DOM nodes. A 40-minute timeline across 30 lanes is thousands of rectangles and DOM will stutter while scrubbing.

Three implementation requirements:

```js
// 1. devicePixelRatio, or it renders blurry on every retina screen
const dpr = window.devicePixelRatio || 1;
canvas.width = cssWidth * dpr;
canvas.height = cssHeight * dpr;
canvas.style.width = cssWidth + "px";
ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

// 2. ONE coordinate mapping used by both draw and hit-test. They must stay
//    exact inverses or clicks land in the wrong place.
const xOf = (t) => LABEL_W + (t / duration) * plotW;
const tOf = (px) => ((px - LABEL_W) / plotW) * duration;

// 3. minimum block width, or 2-second events vanish on a long timeline
const w = Math.max(3, xOf(e.end_s) - xOf(e.start_s));
```

Draw order: lane backgrounds, then event blocks, then time ticks, then the playhead last so it sits on top. Use `ResizeObserver` for responsive width. Redraw only the playhead on time updates, not the whole canvas.

Rows sorted by event count descending by default, with a toggle for physical seating order. Activity order makes the view read instantly; seating order is what an investigator who knows the hall will want. Ship both.

Interactions: click a block to select it and seek to its start; click empty lane space to seek to that time; hover shows a tooltip with seat, timecode range, peak z, and object label. The selected block gets a light outline.

Empty lanes still render as visible grey tracks. Seeing 26 empty lanes and 4 with blocks *is* the information.

---

## Step 6 — SeverityPanel

Sits right of the lanes. The lanes answer "when and who"; this answers "what do I watch first".

Two collapsible sections, red then yellow. Each header shows count and **total watch time** (sum of durations plus 4s padding each), formatted `4 events · 1m 20s`. That number is the product thesis rendered on screen, so make it prominent.

Each section gets its own "Play reel" button, so a reviewer can watch just the reds and stop there if that settles it.

Rows show seat ID, timecode range, duration, peak z, and object chips. Every number and timecode in the mono face so they align into columns.

Clicking a row selects and seeks. The selected row and its LaneTimeline block highlight together.

Cap the yellow section at 15 rows sorted by peak z, with a "Show all N" toggle, so the reel button is never pushed off screen on a busy room.

---

## Step 7 — ReviewReel

The feature that demonstrates the thesis directly. Takes an ordered list of event IDs and plays their clips back to back, advancing on `ended`. Forty minutes of footage becomes four minutes of watching.

Overlay shows `3 of 11 · seat C4 · 06:42` plus three verdict buttons: Confirmed, Dismissed, Unclear. Verdicts live in RoomView state; render a running tally. Header shows total reel duration.

Keyboard: `Space` pause, `N` next, `P` previous.

Clips don't exist yet, so auto-advance on a 4s timer when the video fails to load. The flow must be fully demonstrable today.

---

## Step 8 — VideoPane

A `<video>` element with the player controls.

If the room has more than one camera, a compact tab strip sits **on the player itself**, not in global nav. Switching angle should feel like changing your view of the same moment, not navigating elsewhere.

**Switching camera must preserve playback position**, converting through `time_offset_s`. The common bug is jumping back to zero on switch. Show `sync_confidence` as a small label on non-primary cameras.

ROI overlay: an absolutely positioned div over the video, scaled from `event.objects[].bbox` (video-native pixels) to displayed size. It must survive the player not being at native resolution. Visible only while `currentTime` is inside the selected event's window.

Keyboard: `J` back 5s, `K` play/pause, `L` forward 5s, `←`/`→` step between events. Anyone who reviews footage professionally expects these.

Clips don't exist yet. Render a placeholder panel showing the selected event's seat and timecode where the video would be, and keep the real `<video>` path behind a check on whether `clip_path` resolves.

---

## Step 9 — SessionOverview at `/`

One card per room: label, camera count, duration, a small canvas sparkline drawn from `room.timeline.scores`, and counts as coloured pills (red events, yellow events, seats flagged of total).

Sort rooms by red event count descending.

Below the cards, a horizontal bar chart of events per room. If Hall 301 produced 34 events and Hall 302 produced 4 under the same invigilation, that contrast is itself a finding, so make it visible.

Card click navigates to `/room/:id`.

---

## Design direction

A forensic review tool. The nearest relatives are video editing timelines and air-traffic displays, not SaaS analytics dashboards. Dark, dense, instrument-like. Do **not** produce the default dark-slate-with-blue-accent dashboard.

```
bg     #141210    warm near-black page
panel  #1E1B18    cards, panels
lane   #262220    empty timeline tracks
line   #312C27    borders, dividers
text   #EDE8E1
dim    #8B8179    secondary, labels
calm   #5C8A6B    green, clean
warn   #C9A227    amber, yellow severity
alert  #B4534A    desaturated red
accent #6E8FA8    interactive elements
```

Keep the alert colours **desaturated**. A screaming pure red on dark makes the tool look like it's shouting accusations, which is the wrong tone for a system that reports observations rather than verdicts.

Typography: JetBrains Mono for every timecode, seat ID, z-score, duration, and count, so they read like instrument data and align in columns. Inter for prose and labels. Two weights only, 400 and 500.

8px spacing scale throughout. Inconsistent padding is the main thing that makes a UI feel unfinished.

Copy: buttons say exactly what they do — "Play reel", "Export report", never "Submit". An action keeps the same name through the whole flow. Empty states are invitations, not apologies: "No events match these filters. Clear one to widen the search", not "No results found."

No em dashes in any user-facing string.

---

## Constraints

- **No localStorage or sessionStorage.** React state only.
- Round every displayed number: `toFixed(1)` for z-scores, integers for counts, `mm:ss` for timecodes.
- Visible keyboard focus on every interactive element.
- Respect `prefers-reduced-motion`.
- Colour transitions around 200ms, not instant. Instant flipping reads as a bug; a short ease reads as data.
- Verify against all three rooms. **Hall 305, with one event and nineteen empty lanes, must look deliberate rather than broken.**

---

## Working agreement

Build all steps in one pass, in order, without stopping for approval.
Do not ask clarifying questions. Where the spec is ambiguous, pick the
option that best serves the product thesis and note the choice in a
comment. Report only at the end, listing what was built and any
assumptions made.
