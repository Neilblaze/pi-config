# pi-config

Personal [pi](https://github.com/earendil-works/pi) configuration — extensions, skills, and themes.

Requires pi 0.74 or newer. Extensions import from `@earendil-works/*`, which pi 0.73 and older don't provide: there those extensions either fail to load or pick up a mismatched copy from `node_modules`. The default model in `settings.json` (`openai-codex/gpt-6.2-sol`) needs pi 1.6 or newer.

## Quick start

1. Clone this repo to `~/.pi/agent` (fresh setup) **or** copy individual pieces into your existing config.
2. Install root dependencies:
   ```bash
   cd ~/.pi/agent
   pnpm install
   ```
3. Install deps for directory extensions that have their own `package.json`:
   ```bash
   cd ~/.pi/agent/extensions/bash-guard   && npm install
   cd ~/.pi/agent/extensions/filechanges  && npm install
   cd ~/.pi/agent/extensions/pi-hashline  && npm install
   cd ~/.pi/agent/extensions/todo         && npm install
   cd ~/.pi/agent/extensions/web-fetch    && npm install
   ```
4. (Optional) Copy `.env.example` to `.env` and fill in API keys:
   ```bash
   cp .env.example .env
   ```
5. (Optional) Install system tools used by some extensions and skills:
   ```bash
   brew install yt-dlp ffmpeg      # youtube-search/, video-extract/
   brew install tmux poppler gh    # tmux/ skill, summarize/ PDFs, /review pr
   ```
6. (Optional) Set up the PDF reader skill:
   ```bash
   python3 -m venv ~/.pi/agent/skills/pdf-reader/.venv
   ~/.pi/agent/skills/pdf-reader/.venv/bin/pip install -r ~/.pi/agent/skills/pdf-reader/requirements.txt
   ```
7. Restart pi or run `/reload`.

## Copy individual pieces

Single-file extension:
```bash
cp extensions/copy-all.ts ~/.pi/agent/extensions/
```

Directory extension:
```bash
cp -r extensions/web-fetch ~/.pi/agent/extensions/
cd ~/.pi/agent/extensions/web-fetch && npm install
```

Skill:
```bash
cp -r skills/reddit ~/.pi/agent/skills/
```

## Do not clone over your config

Avoid cloning this repo directly into `~/.pi/agent` unless it is a fresh setup. If you already use pi, copy individual files/folders instead so you do not replace your own config.

## API keys & auth

- **Firecrawl** — `FIRECRAWL_API_KEY` in the environment or in `~/.pi/agent/.env` (used by `firecrawl-search.ts`)
- **Google Search** — `GOOGLE_SEARCH_API_KEY` (or `GOOGLE_API_KEY`) and `GOOGLE_CSE_ID` (or `GOOGLE_CUSTOM_SEARCH_ENGINE_ID`) env vars, or an `auth.json` in the extension's folder copied from its `auth.example.json` (used by `web-search/` and `google-image-search/`)
- **Gemini** — pi's Google provider key, set with `/login` or `GEMINI_API_KEY` (used by `video-extract/`)

## Environment variables

All optional:

| Variable | Default | Used by |
|----------|---------|---------|
| `PI_NOTIFY` | on | `notify.ts`: set to `off` to start with notifications disabled |
| `PI_NOTIFY_MIN_SECONDS` | `15` | `notify.ts`: only notify for work that took at least this long |
| `PI_KEEP_AWAKE` | on | `keep-awake.ts`: set to `off` to start disabled |
| `PI_GOAL_MAX_CONTINUES` | `10` | `goal.ts`: automatic continuations in a row before the goal pauses (1-100) |
| `PI_SOURCE_CACHE` | `$XDG_CACHE_HOME/pi-sources`, else `~/.cache/pi-sources` | `library-source/` skill: where repository checkouts are cached |
| `PI_RTK_DISABLE` | off | `rtk-wrap/`: set to `1` to turn the extension off |
| `PI_RTK_NO_REWRITE` | off | `rtk-wrap/`: set to `1` to stop rewriting bash commands with `rtk rewrite` |
| `PI_RTK_NO_COMPACT` | off | `rtk-wrap/`: set to `1` to stop compacting `bash`, `read`, `grep`, `find`, and `ls` output |
| `PI_RTK_NO_ANSI` | off | `rtk-wrap/`: set to `1` to keep ANSI color codes in tool output |
| `PI_RTK_NO_GREP_GROUP` | off | `rtk-wrap/`: set to `1` to stop grouping `grep` matches by file |
| `PI_RTK_MAX_CHARS` | `12000` | `rtk-wrap/`: characters of tool output to keep (1000-200000) |
| `PI_RTK_MAX_LINES` | `0` (no limit) | `rtk-wrap/`: lines of tool output to keep |
| `RTK_BIN` | `rtk` | `rtk-wrap/`: path to the `rtk` binary |
| `PI_USER_BASH_SHELL` | `$SHELL` if it is zsh, else `/bin/zsh` | `zsh-user-bash.ts`: shell that runs your `!` commands |

> [!NOTE]
> On macOS, `notify.ts` sends notifications through `osascript`. If none appear, allow notifications for "Script Editor" in System Settings > Notifications, then run `/notify test`.

## Contents

### Extensions

| Extension | Type | Description |
|-----------|------|-------------|
| `ask-user-question.ts` | Tool | Interactive question UI with single/multi-select and free-text |
| `bash-guard/` | Hook | Safety guardrails for bash commands |
| `budget-guard/` | Hook | Counter that hard-caps subagent tool calls (max 100) to prevent runaway processes |
| `context.ts` | Command | Visualize context window usage as a colored grid (`/context`) |
| `copy-all.ts` | Command | Copy all messages to clipboard (`/copy-all`) |
| `custom-header.ts` | UI | Static ASCII art session header (`/builtin-header` restores pi's own) |
| `diff.ts` | Command | Show files changed by last agent run, open in Zed (`/diff`) |
| `filechanges/` | Hook | Track file changes across agent runs (`/filechanges`, `/filechanges-accept`, `/filechanges-decline`) |
| `firecrawl-search.ts` | Tool | Web search & scrape via Firecrawl API |
| `flow-title.ts` | UI | Animated blue gradient session header, alternative to `custom-header.ts` (`/flow-title`, `/flow-title-builtin`) |
| `goal.ts` | Command | Standing goal pi keeps working toward until it is achieved, blocked, or paused (`/goal`) |
| `google-image-search/` | Tool | Google image search |
| `keep-awake.ts` | Hook | Keeps macOS from idle-sleeping while pi works (`/keep-awake`) |
| `md-link.ts` | Command | Link a markdown file for collaborative editing (`/link-md`, `/unlink-md`, `/send-diff` or `/sd`) |
| `memory.ts` | Command | Persistent project memory via `MEMORY.md` (`/memory`) |
| `notify.ts` | Hook | Desktop notification when pi finishes a long run (`/notify`) |
| `opencode-zen-login.ts` | Provider | OpenCode Zen API key provider registration |
| `pi-hashline/` | Tool/Hook | Collision-free edits/reads verification using xxHash32 anchored lines |
| `review.ts` | Command | Code review of uncommitted changes, a branch, a commit, or a GitHub PR (`/review`) |
| `rtk-wrap/` | Hook | Command optimizer wrapping terminal calls via `rtk` binary and truncating outputs |
| `safety/` | Hook | Regex pattern blocker to stop dangerous bash execution calls |
| `subagents/` | Tool | Spawn sub-agents (auditor, researcher, scout, worker) |
| `todo/` | Tool/Command | Persistent tasks tracking and subagents dispatch checklist (`/todos` / `todo`) |
| `tps-tracker.ts` | UI | Live tokens-per-second display during generation |
| `usage.ts` | Command | Usage & cost report for last 1/7/30/90 days (`/usage`) |
| `video-extract/` | Tool | Extract content from videos |
| `web-fetch/` | Tool | Fetch web pages as cleaned markdown |
| `web-search/` | Tool | Google Custom Search integration |
| `yeet.ts` | Command | Add, commit, push in one command (`/yeet`) |
| `youtube-search/` | Tool | YouTube video search |
| `zsh-user-bash.ts` | Hook | Run your `!` / `!!` shell commands through zsh instead of bash |
| `zz-read-only-mode.ts` | Command | Hard-enforced read-only mode (`/read-only`) |

<br/>

> [!NOTE] 
> `custom-header.ts` and `flow-title.ts` both set the session header. Use one or the other — `custom-header.ts` loads first alphabetically, and `flow-title.ts` replaces it on `session_start`. To use only one, delete or rename the other.

### Agents

Role definitions for specialized subagents stored in the `agents/` folder:

| Agent | Description |
|-------|-------------|
| `architect.md` | Formulates design plans and structural definitions |
| `backend-developer.md` | Handles server, database, API, and backend integrations |
| `code-researcher.md` | Audits, searches, and details files inside the codebase |
| `frontend-developer.md` | Handles UI/UX, markup, stylesheet designs, and client-side logic |
| `infrastructure-developer.md` | Handles Docker, Kubernetes, CI/CD, and cloud infrastructure tasks |
| `internal-documentation.md` | Documents developer instructions, code structure, and schemas |
| `orchestrator.md` | Decomposes complex tasks and delegates them to specialized child agents |
| `planner.md` | Reviews specifications and brainstorms requirements prior to coding |
| `refactor.md` | Handles codebase refactoring, optimization, and code cleanliness |
| `reviewer.md` | Audits pull requests and code changes for style consistency and bugs |
| `security.md` | Analyzes vulnerability issues, secrets exposure, and dependency bugs |
| `tester.md` | Creates unit, integration, and end-to-end automated test suites |
| `user-documentation.md` | Generates user guides, feature documentation, and APIs reference guides |
| `web-researcher.md` | Crawls documentation, searches online resources, and harvests package guides |

### Skills

| Skill | Description |
|-------|-------------|
| `changelog/` | Update a CHANGELOG from commits and merged PRs since the last release, in the file's own format |
| `commit/` | Write a commit message that follows the repo's style and create the commit |
| `improve/` | Retrospective audit — scans config, presents findings interactively, applies approved changes |
| `library-source/` | Read a dependency's real source: the installed copy, or a cached shallow checkout of its repo |
| `orchestrator/` | Multi-step task orchestration patterns |
| `paper-reading/` | Deep, structured analysis and critique of academic papers |
| `pdf-reader/` | PDF text extraction, search, and rendering (requires Python venv) |
| `poke-humanizer/` | Chat/texting voice — mirrors the user's tone, strips assistant-speak |
| `productivity/grilling/` | Stress-tests plans and decisions through relentless, interactive questioning |
| `reddit/` | Reddit content fetching |
| `stop-slop/` | Reduce verbose/filler language in responses |
| `summarize/` | Faithful summaries of web pages, PDFs, Word/RTF/ODT, EPUB, and text, including long documents |
| `tmux/` | Drive REPLs, debuggers, TUIs, and dev servers through a private tmux session |
| `ts-rules/` | TypeScript best practices — 63 rules across 19 categories (any safety, narrowing, type design, generics, async, config, TS 7 migration) |

### Prompt templates

Markdown prompts stored in the `prompts/` folder, available as slash commands:

| Template | Description |
|----------|-------------|
| `discuss.md` | `/discuss <topic>`: talk an idea or problem through before any code changes |

### Themes

- `github-dark-default` — GitHub's dark theme ported for pi

### Other

- `settings.json` — Default provider/model/theme configuration
- `AGENTS.md` — Coding conventions for the agent
- `.env.example` — Template for API keys

## Dependencies

Root `package.json` provides shared dependencies used by single-file extensions. Directory extensions manage their own deps via local `package.json` files.

The pi packages (`@earendil-works/pi-coding-agent`, `pi-ai`, `pi-tui`) are there for editor types and type-checking only. At runtime pi supplies its own copies, so their versions don't need to match your installed pi.

`pnpm check` type-checks every extension with `tsc --noEmit` (TypeScript 7, settings in `tsconfig.json`). Install the directory extensions' deps first (Quick start step 3), or their imports are reported as missing.

Extensions with local npm deps:
- `bash-guard/`
- `filechanges/`
- `pi-hashline/`
- `todo/`
- `web-fetch/`

Optional system tools:
```bash
brew install yt-dlp ffmpeg
```
Used by `youtube-search/` and `video-extract/`.

```bash
brew install tmux poppler gh
```
Used by the `tmux/` skill, by the `summarize/` skill for PDFs (`pdftotext`), and by `/review pr` (`gh`). When installed, `pandoc` lets `summarize/` read EPUB (and DOCX/RTF/ODT on Linux, where `textutil` is not available), and `markitdown` adds PowerPoint, Excel, and other formats.
