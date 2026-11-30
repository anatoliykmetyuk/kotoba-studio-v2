# Release acceptance

## Reading and language workflow measurements, 2026-11-30

Opening a lesson was timed from the Library card click to a painted reader token
in mobile Chromium with an active service worker. Each pair used a new browser
context, the same built app and the same disposable acceptance database. A TCP
proxy limited download speed for both variants. Seven runs per cell alternated
which variant went first. Both proxies returned the same decoded JSON.

| Downlink | Lesson tokens | Uncompressed | Gzip | Speedup |
| --- | ---: | ---: | ---: | ---: |
| 4 Mbps | 332 | 463 ms | 131 ms | 3.53× |
| 4 Mbps | 586 | 831 ms | 181 ms | 4.58× |
| 10 Mbps | 332 | 230 ms | 96 ms | 2.40× |
| 10 Mbps | 586 | 400 ms | 132 ms | 3.03× |
| Unrestricted local link | 332 | 63 ms | 64 ms | 0.99× |
| Unrestricted local link | 586 | 97 ms | 82 ms | 1.18× |

The two responses shrank from 192,625 to 33,974 bytes and from 359,148 to
41,419 bytes on the wire. A separate reader query prototype gave click-to-paint
gains of 1.29× and 1.75× on the unrestricted link over 11 runs per arm with
compression enabled. It fell below the 2× retention threshold and was discarded.

Practice pronunciation was timed from a pointer event to native audio playback
in Chromium on a disposable 53,831-node graph. Each trial started with uncached
speech for the same five words. A tap on an idle queue used to send two
concurrent requests for the same token. The client now waits for playback to
start before sending the cache-fill request. Each ordinary speech completion
previously performed a full graph snapshot while updating scalar properties on
two existing nodes.

| First practice token | Median time to playback |
| --- | ---: |
| Baseline | 5.08 s |
| Defer cache preparation until playback starts | 3.75 s |
| Validate speech completion as a scalar update only | 3.26 s |
| Both changes | 1.85 s (2.74×) |

The median includes a slower first sample (5.44 s baseline, 6.91 s candidate).
The other four paired improvements ranged from 2.74× to 2.92×. All five WAVs
played to completion with browser output muted. Queued tokens
retain their preparation and play in the order clicked. Speech completion still
checks the worker attempt under the writer lock and validates the updated
properties. Structural writes retain full-graph validation.

A reader tap requests pronunciation and, for a new word, a learning transition.
With graph-cold meanings and speech assets for six words with JMdict entries,
the reader's optional direct dictionary lookup published the normal family job
and its meanings in one validated transaction. The ordinary asynchronous API
remains available. The benchmark restored the same 53k-node synthetic corpus
for each arm, used the same dictionary service and warmed the native models.

| Tap to visible dictionary meaning | Baseline median | Candidate median | Speedup |
| --- | ---: | ---: | ---: |
| Baseline measured first | 11.39 s | 3.33 s | 3.42× |
| Candidate measured first, bounded lookup | 7.35 s | 3.33 s | 2.21× |

Both arms produced identical stored senses, source keys and visible glosses.
The reverse-order Chromium run verified cached meanings after an offline reload.
In that round the isolated dictionary-hit request took 2.99 s versus 1.52 s,
true dictionary misses using the local model took 5.94 s versus 5.77 s, and
word audio started in 4.91 s versus 5.12 s. The qualifying gain was on the
ordinary word tap through visible meanings.

Standalone generation was measured separately. Five uncached sentence
translations reached their English result in a 6.79 s baseline median, with
2.09 s in the model. Five uncached sentence pronunciations returned a complete
WAV in 4.23 s, with 0.59 s in Kokoro. Neither standalone workflow established a
2× gain in the broader prototype. Model selection and inference settings were
preserved.

For imports, each arm used a fresh worker, matching disposable graph state
(about 57,000 nodes) and the actual API from submit through readable lesson
detail. The worker ran the pinned Ichiran analysis on supplied-title lessons.
Comparison covered every placement, source offset, token, canonical family,
meaning and learning status.

| Import fixture | Matched pairs | Baseline median | Pooled PostgreSQL connections | Speedup |
| --- | ---: | ---: | ---: | ---: |
| 566-token prose | 5 | 30.28 s | 13.32 s | 2.27× |
| 306-token grammar drill | 3 | 20.70 s | 8.91 s | 2.32× |
| 283-token prose, 63.6% prior token vocabulary | 5 | 16.28 s | 8.40 s | 1.94× |
| 283-token prose, entirely new vocabulary | 2 | 17.84 s | 13.34 s | 1.34× |

The short mixed fixture matched observed vocabulary overlap in the existing
library. On 24 distinct sentences, the baseline opened 612 new PostgreSQL
sessions. The candidate reused two existing sessions and opened zero additional
sessions. The decoded dictionary JSON matched exactly. The first request recovered
after the idle connections were killed. During a database outage the service
returned a failure and recovered once the database was available again.

One additional candidate attempt returned HTTP 404 on the first reader GET
after a ready import. The same URL subsequently returned all 566 tokens. The
cause was undetermined. That failed attempt is recorded separately from the
five completed pairs, as is an interrupted untimed attempt. All ten reader GETs
in the completed long-prose pairs succeeded on their first request and their
normalized lesson and vocabulary results matched.

The combined changes passed 241 Python tests in 24.7 seconds, all 90 JavaScript
tests and the production frontend build. A 5.5-minute browser run on the
trusted Tailscale acceptance origin passed 53 checks. Six emulated phone and
iPad configurations covered reader playback and ordering, generated-title
imports, compressed JSON, updates, safe areas, and queued progress during a
real upstream outage. The standalone Chromium app-window check ran once.
Five redundant standalone configurations were skipped by design. Four WebKit
offline-emulation cases were skipped for the documented Playwright limitation.

Six additional browser checks (33.4 seconds) each tapped a different word with
missing meanings. Across portrait and landscape phone Chromium, phone WebKit
and iPad WebKit, the visible glosses matched the stored JMdict entries and the
service worker cached the populated word. Screenshots of dictionary results,
standalone reading, imports, safe areas and outage recovery were inspected.
Raw samples, logs and screenshots are in the ignored
`.runtime/measured-workflows/`, `.runtime/measured-media/` and
`.runtime/measured-dictionary/` directories.

## Shared Library calendar and tooltip dismissal, 2026-11-30

The Library and Statistics calendars displayed the same year, daily counts,
annual total and streaks against the real history endpoint. All eight desktop,
phone and iPad browser configurations passed in 2.9 minutes. Tests checked
mouse exit into a calendar gutter or empty space above a bar after a click.
Touch checks verified the exact count after finger release, focus loss and
compatibility mouse events, followed by a second tap and outside dismissal.
The calendar and Reading Volume screenshots were inspected.

The frontend build and 90 JavaScript tests passed. The PWA update test passed
in 4.5 seconds and Chromium recovered a queued checkpoint after reloading the
Library offline in 12.8 seconds. Standalone Chromium verified both calendars
and the tooltip interactions on acceptance and production at five viewport sizes
with emulated safe areas. Production served the verified frontend and service
worker over trusted HTTPS on port 3010. Logs and screenshots are in the ignored
`.runtime/tooltip-input/` directory.

## Library weekly totals and reading tooltips, 2026-11-30

All eight phone, iPad and desktop browser configurations passed over trusted
Tailscale HTTPS in 1.4 minutes. The Library matched the stored weekly reading
volume, New to Learning transitions and current streak before and after reading.
Resetting a word to New and learning it again incremented the weekly count.
A direct move to Known left the count unchanged. The calendar and volume chart
displayed their own hover, focus and tap tooltips. Library and chart screenshots
were inspected across the emulated browser layouts.

The frontend build and 91 JavaScript checks passed, including Tokyo week and
year boundaries. The Python suite passed 233 checks in 28.4 seconds with the
optional live-model test skipped. The desktop PWA update check passed in
4.9 seconds. Standalone Chromium verified the Library counters and chart
interactions at five viewport sizes on acceptance and production.

Four Chromium offline checkpoint and Library reload cases passed in 32.0
seconds. Real upstream outages on phone and iPad WebKit verified cached
reading and queued recovery in 33.1 seconds. WebKit offline emulation retains
the documented service-worker limitation.

Production on trusted HTTPS port 3010 served the verified build and service
worker. Reading and transition totals matched stored activity. The graph audit
passed, the schema digest matched, and comparison with the pre-deployment
backup found zero changed domain records. Protected files matched their
pre-deployment state. Evidence is in the ignored `.runtime/weekly-library/`
directory.

## Reading and vocabulary statistics, 2026-11-30

Verified the contribution calendar's square geometry, selected dates, reading
totals for four intervals, daily word lists, cumulative counts and navigation
over trusted acceptance HTTPS in all six phone and iPad browser configurations.
The final matrix completed in 1.4 minutes with six Statistics and four Chromium
offline recovery cases passing. Eight WebKit offline-emulation cases retain the
documented service-worker skip. Separate real upstream-outage checks passed on
phone and iPad WebKit in 30.6 seconds. The desktop Chromium PWA update check
passed in 4.6 seconds. Inspected calendar and vocabulary chart screenshots.

The Python suite passed 232 checks in 25.8 seconds, including atomic promotion
accounting, graph validation and cross-day replay. The optional live-model
test was skipped. All 86 JavaScript checks and the frontend build passed.
An offline browser checkpoint synchronized on the following Tokyo day retained
its original reading date. Independent follow-up review found no further defects.

Production on trusted HTTPS port 3010 serves the verified shell, assets and
service worker. The graph audit passed, the historical reading totals agreed
with stored activity, and comparison with the pre-deployment backup found no
changes to domain records. Chromium standalone navigation and layout passed
at five viewport sizes with simulated safe areas. The 29 available protected
files match the baseline; the same 933 historical paths remain unavailable.
Evidence is in the ignored `.runtime/statistics/` directory.

## Reader popup paint stability, 2026-11-01

Popup scroll locking now keeps the body in document flow and leaves its overflow
unchanged. Root overflow locking and touch boundary guards retain background
scroll protection without resetting the viewport or moving the sticky toolbar.
The old iPad WebKit build reset scrollY from 1400 to zero when a word opened.
The regression samples scroll offset, document height and toolbar position every
frame through three open/close cycles, with nonzero simulated safe-area insets,
and also checks token geometry, bookmarks, progress and background pan prevention.

All eight regression configurations passed in 41.5 seconds across phone
Chromium, phone WebKit and iPad WebKit in both orientations, plus desktop
Chromium and WebKit. The broader matrix passed 32 cases in 6.2 minutes; six
settings cases still asserted the previous fixed-body implementation. After
updating those assertions, all 20 affected settings, import and popup input
checks passed in 1.9 minutes. Together these establish 46 distinct passing
browser cases over trusted acceptance HTTPS without application route mocks.
Four WebKit offline-emulation cases remain skipped for the documented
service-worker issue; ten duplicate standalone-project cases are intentionally
covered by the Chromium app-window checks. No skipped case is reported as passing.

A real Chromium standalone app window also passed frame-sampled popup checks at
390x844, 844x390, 820x1180 and 1180x820 in 2.2 seconds, with an active service
worker and nonzero simulated safe areas. Screenshots were inspected and native
media output remained muted. These checks do not establish physical installed
iPad rendering or capture its reported millisecond white flash directly.
All 81 JavaScript tests and the frontend build passed. Independent review found
no remaining notable recommendations. Evidence is retained in ignored
`.runtime/reader-flash/` storage.

Production serves the verified assets and service worker over trusted HTTPS on
port 3010, with loopback-only upstream HTTP. Read-only Chromium phone and WebKit
iPad settings smoke checks passed in 1.7 seconds. Graph and media snapshots are
unchanged across the frontend-only deployment. All 29 available files in the
existing protected-file baseline still match; 933 baseline paths remain
unavailable, as previously recorded. The baseline was not replaced.

## Phrase panel typography, 2026-10-22

Selected Japanese phrase text now uses the current reader font size rather than
inheriting the enlarged word-card heading. Individual token cards keep their
existing typography. The frontend build and all 60 JavaScript tests passed.
All eight selection-mode browser cases passed in 1.8 minutes across phone
Chromium, phone WebKit, iPad WebKit (both orientations) and desktop Chromium and
WebKit over trusted acceptance HTTPS. Both phrase-selection gestures assert
computed font-size equality, with 20px and 26px reader settings. Screenshots were
inspected; audio remained muted and application routes used real services.
These are browser emulations, not physical-device tests. Independent review
found no notable recommendations. Read-only production checks confirmed the
served asset matches the verified build on trusted HTTPS port 3010.

## Optional lesson titles, 2026-10-22

New lesson imports accept an omitted, empty, or whitespace-only title. The
existing local model generates a short Japanese title, capped at 30 characters;
text analysis remains dictionary-only. Supplied and duplicate lesson titles stay
unchanged. Generation failures remain retryable and do not save partial lessons.

Verification: 153 Python tests passed, one live-model opt-in test skipped, in
22.23 seconds; all 60 JavaScript tests and the frontend build passed. After
shortening the generation limit, all 18 import tests passed in 0.53 seconds.
Real local-model imports and omitted-title duplicate requests passed across
phone Chromium, phone WebKit and iPad WebKit in both orientations in 38.6 seconds,
over trusted acceptance HTTPS port 8443, without route mocks. Nonzero simulated
safe-area offsets were applied; screenshots were inspected. The actual Chromium
standalone form check passed at phone and tablet widths in 5.7 seconds. These
are browser emulations, not physical-device tests; output stayed muted.
Independent review found no remaining notable recommendations.

Production readiness, optional-title OpenAPI, served frontend assets, and service
worker availability passed read-only HTTPS checks on port 3010. The existing
protected-file baseline has 933 unavailable paths; all 29 existing baseline
files still match their checksums. No baseline was replaced.

## Import dialog scrolling, 2026-10-02

The swipe-dismiss handler now proxies only the popup's main scroll surface.
A focused, scrolled textarea no longer captures gestures on form labels or
gaps. Textarea scrolling and selection retain native ownership, while word
popup header scrolling and settings dismissal retain their existing behavior.

The regression reproduced against the previous acceptance build. The final
import and settings checks passed all 12 cases across phone Chromium, phone
WebKit and iPad WebKit in portrait and landscape in 1.1 minutes over trusted
Tailscale HTTPS. Import checks include nonzero simulated safe-area offsets and
short viewports. A real Chromium standalone app window passed independent form
scrolling at phone and tablet widths in 4.0 seconds with an active service
worker. Browser output remained muted and screenshots were inspected.

Chromium checks use trusted touch input; WebKit checks prove handler ownership
using DOM touch events, without claiming native Safari panning or physical-device
verification. Independent review found no remaining notable recommendations.
Frontend type/build checks and all 962 protected-file checksums passed.
Production on trusted HTTPS port 3010 serves the same verified assets as
acceptance, reports ready, and passed Chromium/WebKit phone import smoke checks
in 5.6 seconds without submitting imports.
Evidence remains in ignored `.runtime/import-scroll/` storage.

## Obsidian task fixes, 2026-10-01

Furigana covers kanji only, using conservative kana alignment without altering
source text or token offsets. Import and revision dialogs select existing
folders, including empty folders. Accepted imports file independently and retain
retry state across dialog dismissal, reload, unavailable storage and concurrent
PWA tabs. Completion records prevent stale requests from resurfacing.

The Ichiran adapter retains upstream segmentation and uses explicit conjugation
metadata to distinguish 速く→速い from 早く→早い. Production repair preserved the
original 速く UUID, source placements, meanings, encounters and reading progress.
Its newly created 速い family inherited the previous status; 早い remains separate.
The repeated repair plan contained no changes.

The compiled OML contract now assigns one Learning Status to each canonical
family. Production migrated 1,495 families to the lower legacy status and
preserved 14,759 domain entities and all non-status relationships. Installed
clients retain compatible aliases, and legacy cached readings normalize to the
lower state. Practice defaults to Learning and Familiar, without the Include
all statuses control; eligible sentence exercises retain every source token.

The integrated backend run passed 134 tests with one opt-in local-model skip in
21.90 seconds. All 60 pure TypeScript tests passed. Official OML compilation,
TypeScript checks, frontend builds, preservation checks and graph audits passed.
Independent implementation and integration reviewers found no remaining notable
recommendations.

All browser contexts mute output before native playback, including additional
tabs and standalone PWA windows. Audio assertions still require native playback
progression and completion, with non-silent generated WAV bytes. These checks do
not establish physical iOS speaker output or unmuted gesture autoplay.

Disposable acceptance data was backed up and reset through the validated restore
API before final device checks. Accumulated fixtures had delayed structural
writes beyond test assertions. Subsequent trace inspection also corrected exact
label selectors for populated textareas and armed frame-based grading feedback
observation before tapping; product timing and assertions were retained.

The affected 86-case device matrix took 11.0 minutes: 78 passed initially and
eight failed. Six failures asserted an obsolete long-press behavior; the approved
contract retains a cancellable anchor. Two exposed PWA update problems. Initial
installation now distinguishes its worker from a replacement of an active worker,
and explicit activation retains the asynchronous service-worker operation. The
cross-tab test observes the actual requested worker and records its state on
failure; the original activation failure's precise cause was not established.
All eight update configurations and all six native playback/anchor checks passed
in the corrected 20-case run (19 passed, one folder layout failure, 3.2 minutes).
The folder failure revealed native select text extending the WebKit dialog's
scrollable width. Scoped grid/control constraints fixed this; all six import/edit
checks passed in 2.2 minutes, and independent review inspected all 12 screenshots.

The broader practice run passed 45 cases, with one transient feedback assertion
failure and eight Chromium-only transport-latency skips, in 12.6 minutes. All six
corrected primary-meaning checks passed in the device matrix. The final cache and
HTTPS run passed 14 cases in 1.8 minutes, with four WebKit offline-emulation skips
for the documented Playwright service-worker limitation. Real HTTP failures and
queued-progress recovery passed on all six mobile configurations. No application
routes were mocked. Simulated phone Chromium, phone WebKit and iPad WebKit covered
portrait and landscape; the update checks also covered desktop Chromium/WebKit.
Independent review inspected 54 affected-feature screenshots as well as the
final folder screenshots. Physical iPhone/iPad execution remains unverified.

The final Chromium standalone app-window check passed in 6.5 seconds at phone and
tablet sizes in both orientations, with actual standalone display mode, trusted
HTTPS, active service-worker control and muted browser output. Production PWA
smoke checks passed all six mobile configurations in 6.6 seconds. The final
production container matches the built image; index HTML, service worker and
referenced JavaScript/CSS bytes match the files served over trusted Tailscale
HTTPS port 3010. API and worker readiness passed. Protected-file verification
confirmed all 962 previous-application files unchanged. Final generated-schema
audits validated production (18,779 nodes, 21,783 edges) and disposable acceptance
(8,623 nodes, 10,897 edges). All nine running project containers use project-local
bind mounts, and every published Docker port is bound to loopback.

## Import and folder separation, 2026-09-29

Ingestion saves unfiled lessons and source provenance. Folder renaming and filing
use the existing validated graph transaction interface, independently of import.
The real acceptance stack verified unfiled library visibility, in-place rename,
failed filing preserving the completed import, subsequent successful filing,
content deduplication and provenance preservation in 94.1 seconds. The 27 focused
API/import/migration tests passed in 9.49 seconds. No UI or ontology changes were
included. Library ordering uses creation time rather than modification time.
The production first item and folder membership were verified after deployment.
Agent workflow and graph-query examples are in the skill.

Release checks and production verification completed on 2026-09-28. The implementation contract is in
[implementation.md](implementation.md); setup and test commands are in
[the README](../README.md).

## Scope and evidence

Use isolated acceptance and development data, real service boundaries, and
synthetic fixtures wherever possible. Production is never a mutable test fixture.
Final browser acceptance must not use mocked application routes. Retain local
logs, traces and screenshots, inspect screenshots as well as assertions, and
record elapsed time and every skip reason. The warmed matrix targets 20 minutes.

| Area | Required checks |
| --- | --- |
| Corpus and ontology | Exact-spelling identity, canonical families, separate meanings, deduplication, source offsets, generated OML constraints, invalid-write rollback and guarded agent mutations. |
| Imports and Ichiran | Real job progress and recovery; unchanged upstream segmentation and conjugation analysis; dictionary-only text analysis; optional lesson titles generated by the local model; Latin text preserved without standalone vocabulary. |
| Reader and language actions | Continuous text, base-form details and pronunciation, atomic New-to-Learning for the shared family status, retained Familiar/Known statuses, lazy cached sentence actions, and temporary phrase translation/audio without persistent corpus or media records. |
| Overlays and selection | Shared word/phrase overlay, mouse and touch selection, copy controls, focus retention, background scroll lock, conditional touch dismissal, unchanged desktop reader geometry and nonzero safe-area insets. |
| Persistence and practice | Stable settings saves, viewport bookmarks independent of furthest progress, no progress from open/restore/close, acknowledged offline progress recovery, completion preview/confirmation, and finite lesson-specific practice, immediate sentence controls, lazy queued audio, reordering and optional answer hints. |
| Operations and PWA | Trusted HTTPS, service-worker registration/update, cached reading, real outage recovery, backup/restore, retokenization preservation and idempotence, and isolated project-local storage. |

Browser coverage uses simulated mobile Chromium, phone WebKit and iPad WebKit in
portrait and landscape over the actual trusted Tailscale HTTPS origin. Wide
desktop checks cover overlays and keyboard interaction. Acceptance uses loopback
HTTP port 3011 with Tailscale HTTPS port 8443; production uses loopback HTTP and
custom Tailscale HTTPS port 3010. Certificate-warning bypasses are not acceptable.

## Verified results


Five-question session limit (2026-09-28, expedited at the user's request): both
exercise types sample at most five eligible questions, and sentence candidates
deduplicate by Sentence identity. Full-lesson distractors remain available.
The production build and fresh independent source review passed. An attempted
broader browser run hit cold language-job/grading waits and was stopped when the
user requested fast tracking; that run is not reported as passing. No backend,
query or ontology changes were needed for this limit.


Current UI and practice follow-up (2026-09-28): a fresh full-UI reviewer identified
unowned import completion, mutable answers during grading, and hidden query errors.
The fixes use one cancellable import observer, challenge/session identity guards,
and shared retryable error UI. Independent input and update-lifecycle reviews
also checked the global activation boundary and cross-tab service-worker updates.
The final bounded practice source review found no remaining concrete defects.

The shared activation/settings/update/selection/overlay matrix passed all 48 cases
in 8.9 minutes across phone Chromium, phone WebKit, iPad WebKit in both orientations,
and desktop Chromium/WebKit. Coverage includes native form/file actions, labels,
checkboxes, popup controls/backdrops, both phrase-selection gestures, update
failures/retries, and explicit reload after an update becomes ready.

The focused backend practice tests passed all 8 cases. Practice now uses the same
stored dictionary ranking as word details; the query starts from the selected Text
index. The isolated profile read 4 tokens and 7 meanings with 234 database hits,
avoiding the previous global 524-token scan. The 14 preparation/queue tests passed,
including ordered playback, cancellation, shared preparation consumers, bounded
waits and visibility recovery.

A read-only production diagnosis found successful jobs queued behind eager audio
preparation: 18 distinct requests (15 speech, 3 translation), with creation-to-ready
times of 20.2–46.3 seconds. Polling paused for 44.1 seconds while seven jobs finished,
consistent with the reported background/foreground transition. This was not a
stuck worker; the precise trigger of multiple preparations was not established.
The new flow renders the challenge immediately, generates only its translation on
entry, and requests speech only on actual clicks.


The focused practice/import/error run initially passed 18 cases, with five failures
and one deliberate skip. Corrected metadata assertions, frame-timed feedback
checks and spatial keyboard-target assertions resolved those failures. Six
corrected/new cases passed in 2.3 minutes (with two Chromium-only transport-latency
checks deliberately skipped in WebKit), followed by both keyboard checks in
19.2 seconds. This includes the hidden answer disclosure, stale-grading reset
protection, detached import completion, and real stopped-API error recovery.
A paused acceptance worker proved that tokens, grading and advancement remain
usable while translation and speech are pending, with no speech requested before
clicking and no playback continuing after completion.

The remaining device practice matrix passed 22 of 24 cases in 3.9 minutes.
The two phone-WebKit landscape failures were test issues: assertion backoff missed
850ms feedback, and a drag started at the viewport edge triggered normal
49px auto-scroll, invalidating fixed target coordinates. Frame-based observation
and centering the drag fixture retained the actual feedback, ordering and scroll
assertions; both reruns passed in 21.7 seconds. No app workarounds were added for
these failures. Final coverage spans all six mobile configurations and desktop
Chromium/WebKit, including sequential real audio, immediate token placement,
finite progress/completion, optional hints, wrapped-row drag, keyboard sort/cancel
and tap removal. Phone, iPad and desktop screenshots were inspected.

Popup and selection correction (2026-09-28): reproduced a suppressed pen click
after a short touch pull, then added pen activation and a body-level
overlay. The follow-up release below replaces local pen handling with one shared activation boundary. All eight expanded dismissal cases passed across the matrix and focused
landscape rerun, covering close/speech controls, clipboard writes in Chromium,
the complete outside gutter, late compatibility clicks, and drag rejection.
Eight existing overlay/settings cases also passed (3.0 minutes).

The final selection run passed all 16 cases in 3.1 minutes over trusted Tailscale
HTTPS: phone/iPad orientations and desktop, hold-release then endpoint tap,
hold-drag, mouse drag, cancellation and keyboard activation. It also verifies
that selection does not learn or pronounce individual words. A landscape failure
exposed unrelated mouse hover canceling a touch hold; input ownership now prevents
that. A fresh reviewer identified stale click suppression after cancellation,
which was fixed and covered by a regression. Follow-up review found no remaining
concrete defects. Phone, iPad and desktop screenshots were inspected.

Chromium used native pen dispatch; WebKit used DOM pen events without synthetic
clicks because Playwright has no native WebKit pen input API. This is not physical
Apple Pencil verification. Test audio output is muted while real media still
loads and plays. No backend, ontology or database queries changed in this patch.
Final iPad landscape and desktop Chromium integration checks passed in 56.3
seconds, including clipboard copying, reader geometry and reading progress.
The deployed port-3010 build passed all six mobile PWA smoke checks in 7.9
seconds; served HTML, service worker and assets match the container build.

| Check | Result |
| --- | --- |
| Backend suite | 85 passed, 1 opt-in live-model test skipped in the normal run (18.34 seconds). The live dictionary/model round trip passed separately (5.17 seconds); the final progress regression passed in a focused 5-test run. |
| Core browser scenarios | All 59 executable scenarios passed across the initial matrix and corrective reruns. Nine deliberate skips: four WebKit offline-emulation cases and five duplicate executions of a shared status assertion tested in phone Chromium. |
| Service-worker update | All 6 mobile configurations passed after waiting for full activation before reload (12.1 seconds). |
| Settings outage recovery | Phone Chromium and phone WebKit passed against a stopped/restarted acceptance API (24.8 seconds). Failed changes and newer slider values survived retry and reload. |
| Production PWA smoke | All 6 mobile configurations passed trusted HTTPS, manifest, service-worker control and read-cache checks (7.3 seconds). No certificate bypass. |
| Retokenization | Production and acceptance plans applied with backups. Original source text, identities, learning statuses, meanings, completion and reading progress passed preservation checks. Repeat plans reported no changes; graph audits passed. |
| Persistent storage | Production, acceptance, development and Ichiran use only project-local bind mounts. Stopped-writer copies passed content/hash verification before obsolete project volumes were removed. Unrelated Docker storage was untouched. |
| Protected original application | All 962 recorded file checksums remain unchanged. |

The initial 68-case matrix took 24.1 minutes, exceeding the warmed 20-minute
objective while exposing failures. Corrective runs verified WebKit focus
retention, multiline clipboard copying, modal backdrop versus mouse drag,
service-worker activation and settings outage recovery. Reading-position checks
allow one pixel of browser rounding while still requiring unchanged progress.
Desktop setup waits for its deliberate scroll write to finish before measuring
popup behavior. Failed cases are retained as evidence, not counted as passes.

Phrase audio completed in all six final mobile configurations; the remaining
phone landscape practice playback rerun also passed. Earlier playback stalls did
not reproduce after disconnecting an automatically reconnected Bluetooth headset.
That sequence alone does not prove their cause or establish physical speaker
output. The final assertions check actual media progression and completion.

Final production read timings over Tailscale, five requests per endpoint:
library median 22.58 ms, reader 54.88 ms, and word details 33.67 ms. The maximum
word-details sample was 267.95 ms. These describe one local corpus, not a load
limit. The settings scalar-write path avoids a graph-wide scan; earlier focused
measurements gave a 4.41 ms median. Cached pronunciation uses indexed read paths
and an in-memory cache for pronunciations requested by the user.

Raw logs, traces, screenshots and migration receipts stay in git-ignored
`.runtime/`, `test-results/` and `playwright-report/`. Backups remain in
`data/backups/`. Public source includes AGENTS.md, the database-management skill,
OpenAPI, OML and setup documentation. Publication uses a clean initial history;
private development history remains only in ignored local backups. Audit all
reachable Git objects before pushing, including checks for runtime credentials,
private corpus text, database/audio files and backup paths.

## Verification limits

- No physical iPhone or iPad testing has been performed. Browser emulation does
  not establish hardware speaker output, silent-switch behavior or airplane-mode
  recovery.
- Audio acceptance requires advancing playback time, completion and a non-silent
  payload. Successful synthesis or download alone is insufficient.
- Four WebKit offline tests are skipped because of the known Playwright
  service-worker offline-emulation limitation. They must remain reported as
  skipped. Real upstream-outage checks provide separate recovery evidence and
  do not remove that limitation.
- WebKit mobile gesture checks use DOM touch events where Playwright lacks native
  touch dispatch. Nonzero safe-area checks require explicit inset emulation;
  device presets alone do not establish safe-area correctness.
- Local timings describe the tested machine and fixture only. They are not
  load-test guarantees or measurements on physical mobile hardware.

## Deployment and publication

The current UI and practice build is deployed on custom trusted HTTPS port 3010.
Its six production PWA smoke checks passed in 7.6 seconds, and served HTML,
service worker, JavaScript and CSS were byte-verified against the running
container. API and worker readiness both passed.
Desktop Chromium and WebKit passed at widths 1024, 1440 and 1920, including
unchanged reader geometry, real clipboard copying, keyboard focus, mouse drags
and progress preservation. The final affected-browser run passed 11 cases in
3.9 minutes, with one deliberate WebKit offline-emulation skip. Phone, tablet
and desktop screenshots were inspected.

Production API/worker health, served container assets, graph validity, stored
migration progress and persistent bind mounts were verified. The old application
remains unchanged. Test environments and their temporary HTTPS endpoint can be
stopped independently of production and the shared dictionary.

## Reading checkpoints, 2026-10-29

The reader now uses independent, sentence-aligned section checkboxes. Only an
explicit check or undo changes completion; scrolling saves a local bookmark.
The default section size is 100 word occurrences, configurable from 10 to 500.
Checking promotes only New families in that section to Known. Undo preserves
vocabulary and encounter evidence. Shared sentence flags preserve completion
when section size changes. Checkmarks and the progress bar animate, with reduced
motion respected.

| Check | Result |
| --- | --- |
| Backend | 161 distinct tests passed across the full run and focused migration-fixture rerun; one opt-in live-model test skipped. Full run took 20.19 seconds, focused rerun 9.00 seconds. |
| JavaScript | All 66 pure checks passed, including section boundaries, out-of-order completion, shared families, undo, regrouping and durable queue ordering. Frontend type/build checks passed. |
| Core device matrix | 22 passed in 4.7 minutes across phone Chromium, phone WebKit and iPad WebKit, each portrait and landscape. Eight WebKit offline-emulation cases remain skipped for the documented service-worker limitation. |
| PWA and recovery | 29 passed in 3.1 minutes. Actual Tailscale upstream-outage recovery, trusted HTTPS caching and settings gestures passed in all six mobile configurations; update lifecycle passed on those six and desktop Chromium/WebKit. Four additional WebKit offline-emulation cases and five duplicate standalone configurations were skipped. |
| Closed-lesson persistence | Chromium portrait/landscape verified that an acknowledged checkpoint synced from Library remains available after offline Library reload and reopening the cached lesson. Check then undo retains its word promotion after recovery. |
| Standalone | A real Chromium app window checked and unchecked sections at phone and tablet sizes in portrait and landscape. |
| Speech and activation | Five checks passed in 33.9 seconds across phone Chromium and WebKit, including real muted media playback and pen activation. One duplicate shared-status assertion was skipped. |
| Schema and production | Official OML compilation, backed-up schema migration, graph audit, and preservation comparisons passed. Both repeat migration plans initialize zero sentences. Six read-only production device checks passed over trusted HTTPS port 3010. |

The first backend runs exposed assertions that treated the checkpoint setting as
a goal-system field, assumed an encounter fixture was unused, and loaded a saved
migration fixture without the new schema step. The corrected assertions retain
their original domain checks. An acceptance repeat plan deliberately rejected a
concurrent fixture change; it passed after the browser writers finished.

Fresh-context review found two concrete client issues: reduced-motion flash
cleanup and an acknowledged closed lesson missing its durable cache update.
Both were fixed, the latter received an actual offline recovery regression, and
independent follow-up found no remaining notable recommendations. Device
screenshots, nonzero safe-area behavior, and standalone screenshots were inspected.
WebKit gesture and safe-area emulation does not establish physical Apple Pencil
or device behavior. Real upstream outages passed separately from the skipped
WebKit offline emulation.

Production comparison against the migration backup preserves every existing Text
property, completed status, LearningStatus, Word, Meaning, Sentence,
WordOccurrence and Encounter. Completed texts initialize all sentence flags as
checked; vocabulary is never promoted by deployment. Served HTML, service worker,
JavaScript and CSS match both the running container and local verified build.
All project containers still use project-local bind storage. The existing
protected-file baseline has 29 present matching files and 933 historical paths
already absent before this work; neither result changed during this task.

Detailed logs, traces, screenshots, preservation receipts and privacy audits
remain under ignored `.runtime/checkpoint-*`; migration backups remain under
ignored `data/backups/`. Installed clients retain explicit Reload to update.

## Word responsiveness, 2026-10-29

Word status clicks now update the whole cached canonical family immediately,
including inflected forms, with ordered saves and rollback on failure. Server
revisions reconcile delayed reads and other-device changes. Status saves no
longer reload the lesson, library or word details. Meanings/status/forms load in
one core query; examples and their count are absent until Show examples is
selected. Requested examples have a separate cached query.

Idle workers use bounded queue notifications with periodic read-only recovery.
Scalar writes reuse transaction-local reads and return fresh properties directly.
Full snapshots use two aggregate records and Neo4j's official Rust extension;
all existing OML conformance checks remain. The shared schema writer lock stays
because generic structural validation depends on it. Encounter creation and
contiguous queued checkpoints are batched while retaining ordered check/undo,
once-only reading credit, individual retry receipts and single-route replay
compatibility. Fully acknowledged batches replay without another write.
Checkpoint and word receipts share the service worker's durable write queue.

| Verification | Result |
| --- | --- |
| Backend and live language boundary | 217 passed in 24.88 seconds with live models enabled, including actual dictionary lookup, saved model fallback, schema rollback, concurrent revisions, batch retries and agent operations. |
| JavaScript and build | All 81 checks passed; frontend type/build checks passed. Coverage includes delayed reads, rapid clicks, failures, family-wide status projection, ordered durable batches and service-worker write races. |
| Final core device matrix | 34 passed in 3.7 minutes across phone Chromium, phone WebKit and iPad WebKit, portrait and landscape. Eight WebKit offline-emulation cases retain their documented skip. |
| Final PWA matrix | 21 passed in 2.0 minutes: trusted HTTPS caching and real Tailscale upstream-outage recovery in all six mobile configurations, update lifecycle in those six plus desktop Chromium/WebKit, and an actual Chromium standalone window at four phone/tablet sizes. Five duplicate standalone configurations skipped intentionally. |
| Real HTTP fallback | Two disposable upstream-boundary checks passed in 34.9 seconds, on Chromium and WebKit. No application-route mocks were used for final acceptance. |
| Overlays, speech and spelling | All 16 overlay cases and six spelling-card cases passed in the earlier matrix, including real muted media progression, mouse/touch/pen/keyboard behavior and stable reader geometry. |

Initial runs exposed first-load cache setup assumptions and a reload assertion that
mistook the new optimistic pressed state for server acknowledgment. Tests now
prime the actual service worker and wait for Saving status to finish before
checking persisted reloads. Broader tests exposed repeated encounter writes and
full validation for each queued checkpoint. Those bottlenecks were fixed rather
than increasing test timeouts; the previously failing phone checkpoint scenario
passed in 10.6 seconds, and all six final configurations passed.
Fresh-context reviews found and resolved stale durable checkpoint overwrites,
status/checkpoint projection ordering, disconnected-worker claims and unnecessary
batch-replay validation. Independent follow-ups found no remaining actionable
recommendations. Mobile/iPad and standalone screenshots were inspected, including
nonzero safe-area insets. These are browser emulations, not physical-device tests.
Actual WebKit upstream-outage recovery passed separately from skipped offline
emulation.

The same synthetic lesson over trusted Tailscale HTTPS gave these local results:

| Measure | Before | After |
| --- | ---: | ---: |
| Word detail HTTP median, 12 requests | 11.26 ms | 2.52 ms |
| Word detail payload | 19,194 bytes | 4,184 bytes |
| Status save HTTP median, 12 requests | 5.23 ms | 3.44 ms |
| Status feedback median, eight Chromium clicks | 79.5 ms | 13.2 ms |
| Application requests for those eight status changes | 32 | 8 |

Browser feedback is measured from a programmatic click to the first observed
pressed state in the same 390-by-844 Chromium viewport. It isolates the update
path and does not establish physical phone tap-to-paint latency or a load limit.
Read-only profiling on 28,841 nodes identified snapshot decoding as the dominant
structural-write cost; the accelerated aggregate snapshot probe took 1.31 seconds
plus 1.39 seconds of unchanged validation.

Production was backed up and deployed on trusted Tailscale HTTPS port 3010 with
loopback-only upstream HTTP. Served HTML, JavaScript and service worker match the
verified build; core word and explicit example reads and graph audit passed.
Pre/post-deployment comparisons preserve existing identities, source content,
reading progress and existing media. Two ordinary New-to-Learning actions and a
speech request/claim occurred concurrently and were retained; the graph was not
incorrectly reported as byte-identical. The schema digest is unchanged.
The protected-file baseline still has 29 matching present files and 933 historical
paths already absent, with no changed existing protected files.

Logs, traces, screenshots, profiles, publication audits and preservation receipts
remain in ignored `.runtime/word-performance/` and browser result directories.
The production backup is in ignored `data/backups/before-word-performance-20261029/`.
Installed clients retain explicit Check for updates and Reload to update controls.
