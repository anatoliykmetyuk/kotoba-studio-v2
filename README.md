# Kotoba Studio

A local Japanese reading application with an OML ontology and a Neo4j knowledge graph. Import a lesson, tap words to see their base forms and meanings, select phrases by dragging, and practice the content of that lesson. One Learning Status is shared across a word's forms.

Ichiran supplies tokenization and dictionary meanings without custom segmentation rules. Imports use the local language model only to generate a short title when none is supplied. Sentence translation and pronunciation are generated on demand; a local language model supplies a saved word meaning only when the dictionary has no entry. The reader supports adjustable type and spacing, mobile touch controls, and installation as a PWA. Writing journals, daily targets, and points are absent.

## System requirements

- **Apple Silicon Mac running macOS.** The speech worker uses MLX/Metal; Windows, Linux, and Intel Mac speech execution are not implemented or validated.
- **Memory:** 24 GB or more recommended for the default language model, speech worker, Docker services, and macOS together. This is a planning recommendation, not a measured minimum. Allow Docker roughly 6 GB of memory.
- **Storage:** allow at least 25 GB free for model downloads, dictionary data, Docker images, and database growth. Backups need additional space.
- **Python 3.11**, [uv](https://docs.astral.sh/uv/), **Node.js 24** and npm, Git, and a running **Docker Desktop** with Docker Compose supporting `!override` (2.24.4 or newer).
- [Ollama](https://ollama.com/) running locally with [`gemma4:e2b-mlx`](https://ollama.com/library/gemma4:e2b-mlx).
- [Tailscale](https://tailscale.com/) on the Mac and mobile devices for trusted HTTPS/PWA access. Java 21 is needed only when rebuilding the ontology.

Initial setup needs internet access for dependencies, images, and model/dictionary downloads. Inference and application data remain local at runtime.

## Set up from scratch

Clone this repository and run the following in its root:

```sh
git clone https://github.com/anatoliykmetyuk/kotoba-studio-v2.git
cd kotoba-studio-v2
uv sync --python 3.11 --all-groups
npm ci
uv run python scripts/prepare_models.py
```

The model preparation script downloads a pinned [Kokoro speech model](https://huggingface.co/mlx-community/Kokoro-82M-bf16) and the upstream [UniDic speech dictionary](https://github.com/polm/unidic-py). Assets and download caches stay inside the project under `data/` and `.venv/`. UniDic is used only by Japanese speech synthesis; the reader's tokenizer is Ichiran. To reuse downloaded assets without modifying their originals:

```sh
uv run python scripts/prepare_models.py \
  --kokoro-source /path/to/Kokoro-82M-bf16 \
  --unidic-source /path/to/unidic/dicdir
```

If you already run Ollama locally, keep that service and install the required model with `ollama pull gemma4:e2b-mlx`. For a new Ollama installation, keep its model files inside this project by starting it in a separate terminal:

```sh
mkdir -p data/models/ollama
OLLAMA_MODELS="$PWD/data/models/ollama" ollama serve
```

Then, in the project terminal:

```sh
ollama pull gemma4:e2b-mlx
./kotoba start
./kotoba status
```

`start` builds the web and API images, starts Neo4j, the API and web server, and registers a small macOS wake service in the current login session. In production the worker starts on demand. Dictionary jobs start the shared Ichiran service if needed. Its first start downloads and verifies a dictionary snapshot and restores several gigabytes of PostgreSQL data; allow several minutes. Later starts reuse those files. Details and pinned versions are in [services/ichiran](services/ichiran/README.md).

`status` prints health data plus a `urls` list containing the selected HTTP endpoint, any configured public URL, and trusted HTTPS URLs from active Tailscale Serve routes targeting that endpoint. Tailscale discovery is optional; health reporting still works when Tailscale is unavailable.

Open **http://127.0.0.1:3010** on the Mac. A fresh installation has an empty library. Use **Import text** to add Japanese content you supply. Clicking a New word promotes it to Learning. Completing a lesson previews the number of remaining New word families and marks them Known after confirmation. Practice is available within each lesson for Learning and Familiar words.

The Library and **Statistics** show the same reading calendar. Select a year to
see its total, or hover, focus, or tap a day for its exact word count. The
calendar also shows your current and longest runs of consecutive reading days.

Open **Statistics** for reading volume by day, week, month, or year. Hover,
focus, or tap a reading bar for the exact count. In Vocabulary progress,
inspect a bar to see words that moved up to Learning, Familiar, or Known.
The cumulative view counts each word family once per level since promotion
tracking began. All days use Tokyo time.

## Mobile access and PWA installation

Enable MagicDNS and HTTPS certificates in your Tailscale network, then configure trusted HTTPS on custom port **3010**:

```sh
tailscale serve --bg --https=3010 http://127.0.0.1:3010
```

Open the HTTPS URL printed by Tailscale on your phone while connected to the same tailnet. On iPhone, use Safari's **Share > Add to Home Screen**; on Android, use the browser's install action. The app has a web manifest, icons, a service worker, cached reading, queued reading-progress recovery, and manual update controls. In **Settings > App updates**, select **Check for updates**. The result shows **Up to date**, an error you can retry, or **Update available** with a separate **Reload to update** button. Checking never reloads the app automatically. New imports, uncached translations, and uncached pronunciation require the Mac to be running.

Use the Tailscale hostname with its trusted certificate. No self-signed certificate or certificate-warning bypass is needed. The app uses custom HTTPS port 3010 and binds upstream HTTP to loopback; it does not occupy HTTPS port 443. This is a single-user application with powerful graph-mutation APIs for trusted agents. Keep it on localhost or a tailnet restricted to authorized devices, not the public internet.

## Storage and operations

All project-owned persistent Docker storage is in git-ignored project directories:

| Data | Location |
| --- | --- |
| Production Neo4j graph and logs | `data/docker/production/neo4j`, `data/docker/production/neo4j-logs` |
| Production cached speech | `data/docker/production/media` |
| Isolated acceptance graph, logs, and media | `data/docker/acceptance/` |
| Disposable development database and logs | `data/docker/development/` |
| Ichiran PostgreSQL dictionary | `data/docker/ichiran/postgresql/` |
| Speech models and download caches | `data/models/`, `data/cache/` |
| Runtime credentials and native-worker logs | `.runtime/<environment>/` |
| Backups | `data/backups/` |

There are no Docker-managed named or anonymous persistent volumes. Credentials are generated on first start in `.runtime/production/environment.json` with mode 0600. Do not commit that file or any contents of `data/` or `.runtime/`.

```sh
./kotoba status
./kotoba sleep
./kotoba wake
./kotoba audit
./kotoba backup data/backups/before-change
./kotoba worker-restart
./kotoba stop
```

### Sleep and wake

After ten minutes without activity, Kotoba stops the API, Neo4j and native worker. Production also stops Ichiran and its PostgreSQL database unless a test stack is using them. The web shell and wake service stay available. The sleeping target is under 100 MB for these two processes together, excluding the shared Docker Desktop VM, the browser and unrelated services. It is not an active memory limit.

- `./kotoba sleep` skips the timer, **not** the safety checks. It refuses to interrupt a request, pending or running job, or maintenance. Retry once work finishes. `./kotoba status` checks without waking; `sleeping: true` is distinct from an outage. An idle on-demand worker may show `workerReady: false`.
- Open the website or bring the updated installed app to the foreground while online. The shell loads while the database starts. Writes, live graph queries and operator CLI requests wake Kotoba and restart the ten-minute timer. `./kotoba wake` explicitly waits for the API. Offline, previously cached lessons remain available; the Mac must be awake and reachable to sync. Use **Settings → Check for updates → Reload to update** for an older installed app.
- Background reads neither wake services nor renew the timer. `/api/v1/statistics`, `/api/v1/statistics/history` (Scriptable) and `/api/v1/statistics/reading-history` (Wishbook) still return the same counts, including via the CLI. At sleep the gateway saves only aggregate totals and daily counts in `.runtime/<environment>/sleep-statistics.json`. It updates the Tokyo date and rolling window on each request. If the file is missing or corrupt, run `./kotoba wake` then `./kotoba sleep` to regenerate it. For other direct API reads requiring live data, explicitly call `GET /api/v1/wake` first; otherwise they return 503 while asleep.
- `./kotoba stop` removes the wake service and stops the selected app and worker. Unlike sleep it disables auto-wake. The shared dictionary is independent; use `sleep` before `stop` to release it. Run `./kotoba start` after login/reboot, after a code update, or to recover a missing listener. Check Docker Desktop and `.runtime/production/gateway.log` if wake fails. Tailscale Serve keeps its existing configuration.

The wake service owns loopback port 3010 (3011 for acceptance). Docker nginx is internal on loopback 13010 (13011 for acceptance). Use only the public app port for requests; direct access to the internal port or Neo4j Browser does not hold the app awake. Do not expose these ports through Tailscale. The local sleep command uses a user-only Unix socket, not a web endpoint.

To enable the Wishbook site’s browser connection, set `KOTOBA_WISHBOOK_ORIGIN`
in `.runtime/production/environment.json` to the site’s exact HTTPS origin
without a trailing slash, then run `./kotoba start` to reload the API and gateway. The allowlist applies
to `/api/v1/statistics/reading-history`, and the viewing device needs access to
Kotoba over Tailscale.

To restore an application backup, use `./kotoba restore data/backups/before-change`; it replaces that environment's graph and restores its media. Stop database writers before copying raw database files. See [graph operations](docs/graph-operations.md) for guarded migrations, backups, and schema changes.

## Agent access

Agent access is a supported project feature. These files are included in version control:

- [AGENTS.md](AGENTS.md): permanent project constraints and required workflow.
- [Development skill](.agents/skills/kotoba-development/SKILL.md): implementation, independent agent reviews, parallel worktrees, device verification, and delivery procedures.
- [Implementation contract](docs/implementation.md): accepted product behavior and architectural details.
- [Database-management skill](.agents/skills/kotoba-graph/SKILL.md): imports, progress inspection, graph queries and changes, learning statuses, lazy language actions, backups, and migrations.
- [Graph operations](docs/graph-operations.md) and [OpenAPI contract](docs/openapi.json).
- [OML ontology](ontology/src/) and its [database mapping](ontology/README.md).

Use predefined API actions instead of bypassing validation with direct database writes. Live API documentation is at `/api/v1/docs`; the machine-readable contract is `/api/v1/openapi.json`.

```sh
./kotoba schema
./kotoba request POST /imports --file lesson.json
./kotoba request GET /jobs/JOB_ID
./kotoba query 'MATCH (t:Text) RETURN t.id, t.title LIMIT 20'
```

`lesson.json` contains `body` and optionally `title` and `sourceUrl`. A blank or omitted title is generated as a short Japanese title by the local model. New imports appear unfiled in All texts. Agents attach a lesson to a folder afterward through a separate graph transaction. Imports expose stage, processed/total sentence counts, percentage, elapsed time, estimated remaining time, and errors. The skill documents the rule: use an existing API for an action when available; otherwise execute graph queries through the validated transaction interface.

## Development and verification

```sh
KOTOBA_TEST_DATABASE=disposable .venv/bin/python scripts/with_test_stack.py dev uv run pytest -q
npm run build

tailscale serve --bg --https=8443 http://127.0.0.1:3011
export KOTOBA_TEST_BASE_URL=https://YOUR-MACHINE.YOUR-TAILNET.ts.net:8443
export KOTOBA_ACCEPTANCE_ORIGIN="$KOTOBA_TEST_BASE_URL"
npx playwright install chromium webkit
.venv/bin/python scripts/with_test_stack.py acceptance npx playwright test
```

The wrapper starts the selected stack, runs the foreground command, and removes the test containers on success, failure, or interruption. It keeps the bind-mounted test data for the next run. For acceptance, it also stops the native worker and leaves the shared Ichiran service running. For a manually started acceptance session, run `./kotoba --environment acceptance stop` when finished.

Python integration tests reset only the explicitly enabled development database on loopback port 17687. Browser tests use isolated acceptance data. Some older end-to-end scenarios expect an imported legacy corpus; the lesson-practice, reader-selection, word-overlay, settings-gesture, safe-area, and reading-position suites create their own lesson fixtures. Live-model checks require `KOTOBA_LIVE_MODELS=1`. Service-worker update tests require `KOTOBA_PWA_UPDATE=1` and exclusive access to the acceptance web container. Settings outage/retry checks require `KOTOBA_SETTINGS_OUTAGE=1`, `KOTOBA_ACCEPTANCE_ORIGIN` and exclusive access to the acceptance API. Word/search outage checks use `KOTOBA_UI_OUTAGE=1` with the same isolation. Import lifecycle and pending-practice checks require `KOTOBA_IMPORT_LIFECYCLE=1`, `KOTOBA_ACCEPTANCE_ORIGIN` and exclusive access to the acceptance API and worker. These checks temporarily pause or restart only the verified acceptance services and restore them in cleanup. Run the bounded job-wait and speech-queue tests with `node --test tests/preparation.test.mjs`.

The browser matrix covers phone Chromium, phone WebKit, iPad WebKit, and desktop overlays. Mobile configurations cover portrait and landscape. These are browser emulations, not physical-device tests. WebKit offline emulation has a documented service-worker limitation; it is not reported as passing when skipped. Set `KOTOBA_SLEEP_TEST=1` for the exclusive `sleep.spec.ts` cold-wake checks. See [acceptance evidence](docs/acceptance.md).

To rebuild the ontology, install Java 21 and run `uv run python scripts/compile_ontology.py`. OML is authoritative; graph writes are transactionally checked against its generated contract.
The API includes [Neo4j’s official Rust driver extension](https://neo4j.com/docs/python-manual/current/performance/) to accelerate snapshot decoding. The lockfile keeps it compatible with the Python driver; prebuilt wheels cover the supported Apple Silicon and Linux container runtimes.

## Optional legacy migration

A fresh installation does not need the previous application. To migrate its database, supply explicit source paths:

```sh
uv run python -m cli.migrate \
  --source /path/to/old-app/data/studio.sqlite3 \
  --legacy-python /path/to/old-app/.venv/bin/python \
  --output data/migration \
  --apply-url http://127.0.0.1:3010
```

The source is read-only. Migration validates the graph and requires an empty destination. Writing journals, goals, points, and daily targets are excluded. Rebuilding stored tokenization later uses a reviewable plan, backup, fingerprint guard, and atomic apply as documented in the agent skill.

## Dictionary sources

Japanese-English dictionary data is provided by James William Breen and the
Electronic Dictionary Research and Development Group (EDRDG) through JMdict,
under CC BY-SA 4.0. [Attribution, documentation and licence copies](public/licenses/)
are included in the application and dictionary image. Settings links to these
sources. See the [Ichiran service guide](services/ichiran/README.md) for pinned
versions and the supported dictionary-update procedure.
