# Implementation contract

Kotoba Studio is a local Japanese corpus reader built with React, TypeScript,
Vite, TanStack Query, FastAPI and Neo4j Community. A native Apple Silicon worker
runs local translation and speech. The shared Ichiran service supplies stock
segmentation, conjugation analysis and dictionary meanings. Production uses
loopback HTTP and trusted Tailscale HTTPS on custom port 3010.

The host gateway keeps the static shell reachable while the API, Neo4j and
native worker sleep. Production releases the shared dictionary when not needed
by another stack. Ten idle minutes or local `./kotoba sleep` trigger the same
guard against active requests, jobs and maintenance. Status and static assets
are passive. Visible launch, foreground return, user activity, operator CLI
requests, writes and live graph queries wake automatically. Concurrent callers
share startup and writes must not be replayed by the gateway. Background reads
cannot start services or renew the idle timer. Before stopping, the gateway
atomically saves aggregate statistics while writes are excluded. Scriptable
history, Wishbook reading history and statistics totals remain available asleep,
even across gateway restarts. Preserve Tokyo day rollover, the 365-day reading
window and the same Wishbook origin and preflight policy as the live API.
No Docker socket is mounted in the web or API container. The native worker
requests no model retention after inference; Ollama configuration is unchanged.

## Corpus and ontology

OML in `ontology/src` is authoritative. Official openCAESAR tooling compiles and
validates it; the generated contract drives database constraints and transactional
validation. Structural and generic agent mutations validate the complete graph.
Bounded scalar changes validate affected entities without scanning the corpus.
Writes retain the shared schema lock so structural validation sees a consistent
graph; scalar helpers reuse transaction-local reads and return updated properties
directly to shorten that lock. Full snapshots transfer all nodes and edges as two
aggregate records through the official accelerated driver; no semantic checks
are removed. Checkpoint encounter nodes and edges are created
in one validated batch, with once-only reading credit unchanged. Contiguous queued
checkpoint actions for one lesson share one transaction, retain individual retry
receipts and execute in their original order, including undo. Durable cache
acknowledgment precedes removing their local queue entries. Idle workers use bounded long polling with queue
notifications and read-only recovery scans; clients poll new language jobs quickly
at first, then back off to one second.

A Word has a stable UUID and unique exact spelling. Meanings are separate nodes
with source provenance, including multiple dictionary alternatives. Every Word
links to a canonical base Word, which links to itself. One Learning Status
belongs to that base and is shared by all its forms. Migrate existing Listening
and Reading statuses by taking the lower of New, Learning, Familiar and Known.
Display the Word's meanings together on click; never create separate Words for
different meanings of the same spelling. Learning Status has one control and no
area filters. Sentence text deduplicates; per-Text placements and token
occurrences retain original offsets.
Identical content and identities deduplicate. Texts independently track New or
Completed and explicit sentence completion, independently of viewport bookmarks.

Folder names are unique and editable in place through graph queries. Lesson
ingestion does not create folders or assign membership. Imports save
unfiled in All texts; agents and the UI folder selector attach them afterward
in a separate graph transaction. Folder selection lists existing folders only,
including empty folders.
Pending filing survives dialog dismissal and reload. Independent browser storage
entries prevent tabs from overwriting accepted requests; terminal records prevent
completed or dismissed requests from resurfacing after stale writes or legacy
queue recovery.
Filing failure must not undo the imported lesson. Duplicate folder names fail
import preflight before any lesson work. The broader ontology refactor is deferred.
Library order is creation time, newest first; reading and organization edits do
not move older lessons ahead of newer imports.

There is no Writing functionality or journal migration. Daily targets, goals,
points, their UI and schema fields, and migrated goal-system records
are excluded. Ordinary reading progress and learning status remain.

## Statistics

Statistics is available from the sidebar and mobile navigation. The Library
and Statistics share a year-selectable reading calendar backed by the activity
history. It uses one small square per Tokyo calendar day, seven rows per
week column from Monday through Sunday, month and weekday labels, and a graduated green intensity scale.
Each calendar square and reading-volume bar has a tooltip with its date or
range and exact word-occurrence count. A mouse shows the tooltip while over the
mark and dismisses it on exit. A completed touch tap keeps the tooltip open
after release. Tapping a second mark shows its count, and tapping elsewhere
dismisses it. Keyboard focus opens the tooltip, and Escape dismisses it.
Each chart controls its own period.
Reading volume uses the stored reading activity and supports daily, weekly,
monthly, and yearly totals.

The tailnet-only `GET /api/v1/statistics/reading-history` endpoint returns reading
word counts for the most recent 365 Tokyo dates, including today. A deployment
may allow one HTTPS Wishbook origin to read this endpoint directly from the
browser.

Below the annual count, display the current reading streak and the longest
reading streak with its inclusive date range. Use consistent trend, flame, and
medal icons. A streak counts consecutive Tokyo dates with positive reading
volume across the full reading history. A run ending yesterday stays current
while today is still open. The earliest run wins a tie for longest.
An offline checkpoint credits reading and promotions to the Tokyo date on which
the reader checked it, even if the device reconnects on a later day.

Record an upward change once per canonical word family, destination level, and
Tokyo day, in the transaction that changes the status. Tapping a word, selecting
a level, and completing a checkpoint or lesson use the same counting rule. A
direct New to Known move contributes only to Known. The daily view lists the
words that moved up to a selected level. The cumulative view counts the first
recorded entry of each family into each level across all days. Existing reading
history remains available. Vocabulary history starts with observed promotions.

Weekly reading-volume periods begin on Monday in Tokyo. Activity history
records each committed New to Learning transition, including a word
returned to New and learned again. Retrying while the word is still Learning
or saving its existing status contributes zero.

## Imports and language actions

Agents import through `POST /api/v1/imports` and inspect
`GET /api/v1/jobs/{id}`. Report actual stage counts, percentage, elapsed time,
ETA when measurable, heartbeat age, and stalled/error information.
The import title is optional. For a new lesson with an omitted, empty or
whitespace-only title, the existing local model generates a short Japanese title
(up to 30 characters) from at most the first 6,000 source characters. Invalid
generation fails the retryable import without saving a partial lesson. Supplied
titles and existing duplicate lesson titles are preserved.
Text analysis uses local Ichiran and dictionary lookup only, without model
inference, sentence translation or speech generation. English/Latin runs remain in source
text and phrase selection but never become standalone vocabulary.

Use unchanged upstream Ichiran boundaries, candidates and conjugation metadata.
Do not add custom splitting, merging or grammar rules. The approved fallback
retains upstream grouping when no suitable configuration exists and displays its
canonical base in the popup. Grouping ても is not a requirement. Preserve whole
inflected forms and exact source offsets, linked to their canonical bases.
Report observed upstream limitations.

Word details read stored Meaning nodes. Missing meanings consult the dictionary
first and use the local model only when no entry exists; save that fallback in
the graph. For a reader lookup, try the dictionary for up to one second before
queuing work. A hit saves the meanings and the completed family job in one
fully validated transaction after rechecking the word. Existing jobs retain
their worker and retry lifecycle. Agent requests queue new lookups by default.
Never use a model to choose among dictionary alternatives. Sentence
translations and ordinary pronunciation are requested lazily and cached. A
selected phrase instead generates fresh temporary local translation and speech,
with no persistent corpus or media entry. Selected phrase text in the translation
panel uses the current reader font size; individual token cards retain their
existing typography.

## Reading and interaction

The reader should feel like an e-book, with continuous paragraphs, modest default
type and compact paragraph spacing. Horizontal dividers with muted checkboxes
split the text into sections. Count stored word occurrences, including repeats,
until the configurable Words per section limit is reached, finish that sentence,
then reset counting for the next section. Default to 100 words, approximately two
phone screens; allow 10 through 500 words. Always include a final checkpoint.
Keep font size, line spacing and section size in shared reader settings.
Put sentence meaning and audio in the selected-word context panel.

Only checking or unchecking a section changes reading progress. Sections can be
completed in any order; a checkpoint covers only the text after the previous
divider through itself. Progress sums completed sentence weights, using each
sentence's word occurrence count with a minimum weight of one for tokenless
sentences. All sentences checked means Completed and 100%; unchecking reopens the
lesson. Animate a newly green check and the progress bar, respecting reduced
motion. Persist completion per sentence so changing section size can regroup it
without erasing completion. A regrouped checkbox is checked only when every
sentence in that section is complete.

Scrolling saves only a device-local viewport bookmark and never reading activity
or completion. Restore that bookmark at its saved viewport line. Popup locks,
layout changes and stale responses must not alter completion. Explicit offline
checkpoint actions persist in order until acknowledged, including check then
undo, and update the durable read cache before their queue entries are removed.

A word tap opens its canonical base, meanings, and family details, automatically
pronounces the base, and atomically promotes New to Learning without downgrading
Familiar or Known. Show the first three dictionary meanings with an explicit
expansion control. Between meanings and Learning Status, list the distinct kanji
in the tapped surface spelling in first-appearance order with their English
KANJIDIC2 meanings. Skip kana and iteration marks. Omit the section for spellings
without kanji and show an explicit fallback for missing glosses. Bundle the
dictionary with the PWA so cached lessons retain the breakdown offline.
Other sentences containing the word load only after selecting
Show examples; opening a word does not query examples or their count. Requested
examples are cached per canonical family. Status changes immediately update all
cached family occurrences while saving, roll back on failure, and reconcile
server revisions without reloading unrelated lesson or library data. Only
acknowledged states enter the durable offline cache.
New, Learning and Familiar have distinct background highlights;
Known and Latin text are unhighlighted. Latin text has no ordinary click action.

Word and selected-phrase popups share the same `ReadingDetails` component,
heading/playback/copy controls, scroll container, and responsive overlay shell.
Word details are overlays at every viewport size. Wide-screen overlays open from
the right without changing reader width, token positions, or reading progress;
never restore a layout column for the panel. Lock background scrolling, retain
modal keyboard focus, and restore the original reading position on close.
Keep the reader in document flow while locking scroll; opening a popup must not
reset the viewport scroll offset or displace the sticky reading toolbar.

Popup dismissal gestures accept touch input only. Hide the drag handle with a
fine mouse pointer. A downward touch swipe anywhere on a popup dismisses it only if the
gesture starts at the topmost scroll position. When it begins in scrolled content,
the entire gesture scrolls without dismissal, even if it reaches the top.
Sliders retain their own drag gestures. Popup scrolling must never scroll the
underlying lesson. Mouse dragging never dismisses a popup.
Text areas retain their own scrolling and selection gestures.
In import forms, swipes inside the text area scroll its contents; swipes on
labels or gaps outside it scroll the dialog, regardless of text-area focus or
scroll position. Only the popup's main scroll surface proxies header gestures.

Every popup button, including close, copy, and pronunciation, accepts mouse,
finger, Apple Pencil, and keyboard input, including after touch scrolling or a
canceled swipe. Clicking or tapping the backdrop dismisses word and phrase
popups on desktop and iPad without activating content behind them; dragging
does not dismiss them. Use one application-wide activation abstraction for
mouse, finger, pen, and keyboard equivalence. Components use semantic controls
and ordinary click/change handlers, without component-specific Pencil workarounds.
The shared adapter covers native actions; scrolling, text input, range dragging,
and token selection retain their native or dedicated gesture ownership.

Sticky reader controls remain below the top device safe area after scrolling.
Reserve side cutouts after rotation and keep popup controls in the safe viewport.
Verify nonzero safe-area insets, because browser presets alone report zero.
Reader settings sliders have 44px targets and stable values while holding and
releasing. Serialized saves must not roll back newer local edits and allow retry.

Mouse drag or finger/Pencil long-press drag selects contiguous tokens across
lines and sentences as a phrase. Holding a single token and releasing also keeps
its anchor selected for a later endpoint tap.
Support both gestures without a Select phrase toolbar button. Disable native OS
selection and callouts only in the reader. Phrase selection must not promote
learning status or pronounce individual tokens. Opening the selected phrase
automatically generates one read-only translation and starts speech in the
selection gesture. The popup contains only the selected text, translation/loading/
error text, close control, and the same speaker icon used for word pronunciation.
Never add editable translation fields, Save phrase, or Translate again controls.
Icon-only copy actions copy the source word/phrase and the word's contextual
sentence, without ruby annotations. Example navigation targets the exact
placement and briefly highlights it yellow, then fades.
Every visible label is strictly factual and functional. No marketing language,
slogans, punchlines, motivational copy, decorative taglines, or congratulatory
flourishes. Use direct labels, factual feedback, and only instructions needed to
operate a feature; let the layout and controls explain themselves.

## Completion and lesson practice

Checking a section atomically marks its New canonical word families Known and
records occurrence evidence once. Shared forms reflect their canonical family's
status everywhere. Other learning statuses remain unchanged. Undo preserves all
word statuses and existing encounters. The explicit full-lesson agent API still
supports completion previews guarded by a graph-state fingerprint.

The one-time reading-checkpoints schema migration initializes all sentences of
already Completed texts as checked, with other texts unchecked. Preserve source
content and every word status; deployment never promotes vocabulary implicitly.
Old partial progress is disposable and has no compatibility layer. The retained
legacy cursor property does not drive progress or seen/unseen exploration.

Practice is entered within a lesson, with questions and distractors from that
Text only, and provides a return to the lesson. Answer APIs validate membership.
Practice includes Learning and Familiar words by default. New and Known words
are excluded from its questions; there is no Include all statuses control.
Sentence reconstruction retains every token in an eligible sentence. Use the
same deterministic stored dictionary ordering as word details for matching
answers, never graph relationship traversal order. Matching freshly shuffles
choices and distractors every challenge. Correct feedback is short and advances
automatically, showing the next sentence challenge immediately. Sentence
reconstruction displays its tokens and controls immediately, with a placeholder
while its English translation generates, then replaces the placeholder in place.
Never show a full preparation screen. Translation preparation reports elapsed
time, supports cancellation and bounded retry, and rechecks pending jobs when
the app returns to the foreground. Never prepare audio before showing the
challenge or block tokens and controls on translation. Audio is lazy on click;
token placement and reordering never wait for it. Generate or reuse cached sentence
and token speech only when clicked. Token pronunciations play sequentially in a
separate queue in click order and stop when advancing. Placed tokens support
drag-to-reorder through a shared component and ordinary tap activation.
Cached speech requests are read-only indexed lookups without a graph-wide audit.
Each run randomly selects at most five word questions and five sentence questions,
without repeating questions within either sample.
It shows the question number and capped total, then offers Practice again to draw
a fresh random sample. Smaller lessons use only their available questions.
Incorrect attempts stay on the current question. After the last correct answer,
show completion and an explicit Practice again action.
Incorrect sentence answers offer an optional Show correct sentence disclosure;
the correct sentence stays hidden until explicitly opened. Reset its visibility
for every attempt and challenge. No global Practice menu or corpus-wide question pool.

Settings provides Check for updates with explicit checking, current, and failure
results. Show a separate Reload to update action only when an update is ready.
The existing banner shares this state, and failed checks remain retryable.
Never reload automatically while the user is reading. Checks and updates preserve
the open session until the user chooses to reload.

## Agents and operations

`AGENTS.md`, the `kotoba-development` and `kotoba-graph` skills, OpenAPI, the JSON
CLI and OML are shipped project features. Agents import, inspect jobs, query the graph, edit
statuses and folders, correct families, and perform validated transactions through
the API. Generic mutations support dry runs and revisions. Schema administration,
backup/restore and maintenance operations are documented in `kotoba-graph`.

Existing-corpus retokenization is a reviewable job followed by a fingerprint-
guarded atomic apply with a backup. Preserve Text IDs, original content, cursors,
completion states, existing Words, meanings and learning statuses. Remap encounter
evidence without increasing counts. Retain and report conflicting saved families
instead of silently changing their mastery.
Explicit family-repair inputs may redirect a stored noncanonical form when all
upstream occurrences agree. Preserve its UUID and source placements. A new base
copies the previous family status; an existing canonical base keeps its status.
Reject canonical-root moves and conflicting analysis or inherited statuses.

All project-owned persistent data lives in git-ignored `data/` or `.runtime/`.
Neo4j authentication is disabled for the local installation. Production Browser
and Bolt use persistent loopback-only ports 17474 and 17688, respectively.
Docker services use project-local bind directories, including image-declared
storage paths. Production, acceptance and development are separate. Move database
files only with stopped writers and verified copies. Keep the old application
and its data read-only. Never publish credentials, corpus, audio, databases,
backups or private development history.

## Verification and delivery

Permanent workflow requirements are in [AGENTS.md](../AGENTS.md). Implementation,
independent review, verification, and delivery procedures are in
[kotoba-development](../.agents/skills/kotoba-development/SKILL.md).
See [acceptance evidence](acceptance.md) for recorded release results and
[README.md](../README.md) for setup and system requirements.
