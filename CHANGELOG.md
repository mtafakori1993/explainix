# Changelog

All notable changes to Explainix are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.2.4] — Results open independently of the running process

### Changed

- **Completed results no longer wait for the running process** — clicking **Open** on a finished request now takes the panel immediately, even while another generation is streaming: the live stream is buffered and resumes automatically as soon as the review is closed. The "opens automatically when the current process finishes" deferral (and its notice) is gone — every ready result is readable on demand.
- The review picker lost its deferral bookkeeping (`pendingJobId`); auto-review stays bounded by the presented-set loop guard.


## [1.2.3] — Reopen result after closing the panel

### Fixed

- **“Open” did nothing after the result panel was closed** — `finish()` only posted into an existing panel (`this.panel?.`), so once the user closed the Code Explanation tab, clicking Open in the Process Manager (or auto-review) silently posted into the void and `waitAction()` resolved as cancelled. The panel is now recreated and revealed on demand (`ensurePanel` + fresh render when needed), so any completed result can be reopened at any time — even after closing the tab, a window reload of the panel, or several processes later.


## [1.2.2] — Process review hotfix (panel freeze / dead buttons)

### Fixed

- **A dismissed review could never be dismissed** — cancelling or closing a result instantly re-opened the same review (auto-review re-picked the job it had just shown), wedging the panel and making every button appear dead. Presented results are now tracked for the session and never auto-reopened; **Open** in the Process Manager still reopens any result on demand.
- **Panel stuck in “streaming” after completion** — the result view (Insert Comments / Regenerate / Cancel) now appears automatically as soon as a process finishes and the panel is free; an ignored completion notification no longer leaves the panel spinning with the Insert button hidden.
- **Stop button did nothing** — the in-panel Stop action is now wired to the running request's cancellation token and actually kills the in-flight generation (fetch abort / Codex child-process kill).
- **Silent “Open” while a process runs** — clicking Open/View during an active generation now confirms with a notice that the result opens automatically when the current process finishes, instead of doing nothing.


## [1.2.1] — Queue reliability refinements

### Added

- **Queued-job ETA propagation** — estimated remaining time for queued requests is recalculated and pushed to the Process Manager (`setQueuedEta` / `setQueuedEtas`), so the queue view stays accurate while earlier jobs drain.

### Changed

- **Permanent process history** — completed, failed and cancelled requests are no longer trimmed or bulk-cleared; history is kept until explicit per-process deletion. `Clear Completed` is now a compatibility no-op.
- **Retry-safe submissions** — duplicate-signature rejection was removed: every submission owns an independent workspace, making retry and regenerate safe even when the input matches an active request.

### Fixed

- **Codex CLI availability probe could hang** — the `--version` probe now always settles via a bounded timeout (clamped to 1–10 s) that kills the child process and reports the CLI as unavailable instead of leaving availability checks pending.

## [1.2.0] — OpenRouter, Codex model discovery, Process Queue



### Added

- **OpenRouter provider** — a fully supported AI provider alongside OpenAI-compatible APIs, the Z.AI GLM Coding Plan and the Codex CLI:
  - Official endpoints (`https://openrouter.ai/api/v1`): live model discovery via `GET /models`, chat via `POST /chat/completions`, bearer authentication (`Authorization: Bearer <key>`).
  - The API key is stored only in VS Code SecretStorage and never appears in logs, errors or frontend messages.
  - Dynamic model catalog with names, per-token pricing and context limits; free (`:free`) and paid models are labeled (e.g. `free · 64k ctx`, `$3/M in · $15/M out · 200k ctx`); model IDs are passed through verbatim.
  - Searchable model selector (QuickPick filtering), manual model-list refresh, streaming and non-streaming responses with the same-model streaming fallback, configurable temperature/max output tokens, request timeouts, connection testing, and standard error classes (auth, rate limit, timeout, model unavailable).
- **Codex CLI dynamic model discovery** — the hardcoded Codex model list (`gpt-5`, `gpt-5-codex`) is gone:
  - Available models are read from the Codex CLI's own cache at `$CODEX_HOME/models_cache.json` (default `~/.codex/models_cache.json`), honoring the `CODEX_HOME` environment variable.
  - Discovery uses `jq -r '.models[].slug'` when installed and falls back to native JSON parsing otherwise; slugs populate the model selector verbatim.
  - Missing cache files, invalid JSON, missing `jq`, empty model lists and permission errors degrade to a clear notice — Explainix then lets the Codex CLI use its own default model instead of forcing an unsupported one.
  - The model list refreshes automatically when the provider settings view opens, and a manual refresh action remains available in the model picker.
  - Compatible with ChatGPT-account (`codex login`) authentication.
- **Process Queue and Task Manager** — multiple requests can be submitted without waiting for the current one:
  - Every explain request (selection / file / project) lands in a real, persistent processing queue; the previous "already working on another request" block is replaced by
    «درخواست شما به صف پردازش اضافه شد. می‌توانید وضعیت آن را در بخش مدیریت پردازش‌ها مشاهده کنید.» with a «مشاهده صف پردازش» action.
  - Requests execute one at a time in the background; the next queued request starts automatically when the current one finishes.
  - The sidebar Process Manager shows each request's title/description, status (Queued / Processing / Completed / Failed / Cancelled), real-time progress percentage where available, submission time, estimated remaining time and queue position — with full RTL support for Persian.
  - Per-request cancel, retry, remove and reorder (up/down), plus Cancel All and Clear Completed; a status-bar badge shows the number of active + pending requests (`Explainix: Show Process Queue` opens it).
  - The queue survives webview reloads and full window reloads (queued requests resume; a request interrupted by a reload becomes failed with a retry action). Duplicate submissions are detected and rejected while a matching request is queued or processing.
  - Completion and failure notifications with View / Retry actions; review of results (accept → insert, regenerate, cancel) stays interactive, and streaming is buffered while a review owns the preview panel.

### Fixed

- **HTML-escaped model output** — models that HTML-escape their answers (e.g. `"-"` arriving as `&quot;-&quot;`) are now decoded once at parse time, so explanations, code snippets, inserted comments and the fallback renderer show real text; escaped `<think>` tags are stripped as well, and a double-escape of backticked overview tokens was removed.

## [1.1.0] — Code Explanation redesign

### Added

- **Structured explanations**: AI output is parsed into a validated model (entity, overview,
  concepts, numbered steps with code snippets and expandable technical details, inputs/outputs,
  insights, edge cases, error handling, execution flow, performance, concurrency, best
  practices, trade-offs, usage example). Sections without content are never rendered; malformed
  responses fall back to a safe Markdown/plain renderer.
- **Redesigned Code Explanation panel**: compact header (logo, copy explanation, close),
  configuration toolbar (comment-language and depth selectors), sticky footer with generation
  status, token count, Insert Comments / Regenerate / Cancel, and a Stop action while streaming.
- **Comment Preview tab**: exact diff-style preview of the comment block that will be inserted,
  before anything touches the file.
- **Two-column responsive layout** for wide panels (overview + timeline in the main column;
  inputs/outputs, insights and edge cases in the sidebar) driven by container width, with a
  single-column layout in narrow docks; snippets scroll horizontally, the panel never does.
- **Syntax-highlighted snippets** with a dependency-free highlighter (JS/TS, Python, Go, Rust,
  C-family, SQL, shell) using theme token colors.
- **Stop generation** from inside the panel, wired to request cancellation; regeneration keeps
  the previous successful result until new content streams, and errors preserve it behind a
  warning banner with in-panel retry.
- **Individual snippet copying** and full-explanation copying with clipboard fallback.
- **New logo**: yellow code-tile emblem with a lightbulb — marketplace/Details icon, activity bar mark, panel header, editor-tab icon and README hero.

### Changed

- **Structured prompts**: the explanation output format now uses labeled sections
  (EN/FA) mapped 1:1 to the panel; depth rules, honesty rules and teaching checklist unchanged.
- **Inserted comments** mirror the structured explanation (overview, concepts, numbered steps,
  inputs/outputs, notes) and continue to flow through the existing cleanup, formatting,
  duplicate-detection and WorkspaceEdit insertion pipeline.
- **Panel webview** is a separate bundled, type-checked module (`dist/webview/explanation.js`)
  sharing the parser/serializer with the extension host.
- **Design tokens** resolve to the host IDE theme first, with a restrained dark fallback
  palette; 140 ms transitions honoring `prefers-reduced-motion`; WCAG-minded labels, roles,
  keyboard navigation (tabs, Escape, focus states) and RTL support for Persian.
- **Packaging**: the versioned VSIX filename follows `package.json` automatically
  (`npm run package` → `explainix-<version>.vsix`).

## [1.0.0] — Initial release

### Added

- **Explain Selected Code** (`Ctrl+Enter` / `Cmd+Enter`): analyzes the selection, streams an
  educational explanation into a preview panel, and inserts language-aware comments directly
  above the selection via the WorkspaceEdit API — one undoable step, selection preserved,
  original code untouched.
- **Explain Entire File**: inserts a file-overview comment at the top of the document,
  below shebang/encoding lines.
- **Explain Project**: scans the workspace tree, manifests (`package.json`, `go.mod`,
  `Cargo.toml`, `pyproject.toml`, `requirements.txt`, `pom.xml`) and entry points, then
  generates a full architecture Markdown document.
- **Comment languages**: Persian (`fa`, default) and English (`en`); switchable at runtime
  from the status bar, sidebar, preview panel, or Command Palette. Identifiers are never
  translated; Persian uses natural technical prose and renders correctly in the editor.
- **Explanation depths**: Beginner, Intermediate, Advanced, Comprehensive (default) —
  each mapped to dedicated prompt rules in both languages.
- **AI providers** (pluggable `AIProvider` abstraction):
  - *OpenAI-compatible API* — configurable base URL, model, timeout; bearer auth.
  - *Z.AI GLM Coding Plan* — official coding-plan endpoint
    (`https://api.z.ai/api/coding/paas/v4`), `glm-4.6` default model, configurable key,
    base URL, model and timeout.
  - *ChatGPT via Codex CLI* — the supported way to use a ChatGPT subscription; no private
    API reverse-engineering, cookies, or subscription bypass.
- **Staged workspace context**: unresolved identifiers in the selection → workspace symbol
  lookup → budget-capped definition previews (12 000 chars default). Whole project is never sent.
- **Language-aware comment formatting** for Go, Python, JavaScript, TypeScript (JSX/TSX),
  Java, C, C++, Rust, C#, PHP, Ruby, Kotlin, Swift, SQL, Bash, PowerShell (plus Scala, Dart),
  with automatic doc-comment selection (`auto`/`line`/`doc`) and a configurable fallback prefix
  for other languages.
- **Preview panel**: streaming display, inline editing, regenerate, language/depth switch,
  accept/cancel; nothing is written until accepted.
- **Selection affordance**: ghost-text decoration (⚡ Explainix · Ctrl+Enter) and a trusted
  hover with clickable command links over the active selection — built only on supported APIs.
- **Security**: API keys exclusively in VS Code SecretStorage (with caching); sensitive globs
  (`.env`, keys, credentials, certificates) excluded from AI requests by default; content-based
  secret detection as defense in depth; redacting logger.
- **Reliability**: cancellation, timeouts, exponential backoff with `Retry-After`, rate-limit
  handling, malformed-response detection and markdown cleanup (fences, `<think>` tags, inline
  markdown, conversational pre/postamble), duplicate-comment detection with replace prompt,
  and document-version revalidation before every insertion.
- **Status bar item** showing the active comment language; **sidebar webview** with quick
  actions and provider status.
- **Tests**: 64 unit tests (analyzer, formatter, prompts, markdown cleanup, retry, provider
  HTTP behavior against a fake server) and integration tests running the real VS Code workflow
  (commands, keybinding, insertion, undo, duplicates, document-change revalidation, context
  retrieval).
- **Documentation**: English `README.md` and Persian `README.fa.md`.
- **Network diagnostics**: connection failures now surface the real underlying cause (DNS, unreachable IPv6 route, refused, timeout, TLS interception) with actionable hints instead of a bare "fetch failed".
- **IPv4 resilience**: DNS result order is set to IPv4-first at activation, and when fetch still fails at the network level for HTTPS endpoints the request is retried once over IPv4-only direct TLS — recovering the common broken-IPv6 `fetch failed` case.
- **Login to ChatGPT (Codex) command**: `Explainix: Login to ChatGPT (Codex)` starts the official browser-based `codex login` flow from the editor; choosing the Codex provider during onboarding offers it directly.
- **Model selection system**: `Explainix: Select AI Model` with dynamic model discovery (`GET /models`) for OpenAI-compatible endpoints, curated officially-supported lists for the GLM Coding Plan (`glm-4.6`, `glm-4.5-air`, `glm-4.5`) and Codex CLI, manual model-ID entry with validation, and per-provider model memory (`explainix.openai.model` / `explainix.zai.model` / `explainix.codexCli.model`) mirrored to `explainix.model` — switching providers restores the previous model of each.
- **Dedicated configuration view**: the sidebar now offers provider and model dropdowns, language and depth dropdowns, a Refresh Models button, a Test Connection button, and explicit status states (credential missing, authentication failed, model discovery unsupported).
- **Test Connection command**: verifies authentication, connectivity and model availability with a tiny real completion using the exact selected model.
- **Model-aware context budgeting**: code context is capped by the selected model's context window (conservative 32k-token budget for unknown models).
- **Streaming fallback**: models/endpoints that reject streaming are retried once without streaming on the same model, with a one-time notice — never a silent model switch.
- **Explicit model-unavailable errors**: 404 / "model does not exist" responses raise `model_unavailable` with a "Select another model" action; Explainix never silently swaps models.
