---
name: commit
description: "Write a clear commit message for the current changes and create the commit, following the repository's existing message style (Conventional Commits or otherwise). Use when the user asks to commit, make a commit, or write a commit message."
---

# Commit

Create one well-described commit from the changes the user wants committed. Do only what was asked: no pushing, amending, rebasing, or branch changes unless the user requests them.

## 1. See what would be committed

```bash
git status --short
git diff --cached --stat
```

- **Something is staged**: commit exactly that. Mention any unstaged or untracked changes left out, but do not add them.
- **Nothing is staged**:
  - If the user asked to commit everything, stage with `git add -A` after checking the untracked files.
  - Otherwise stage only the files that belong to the work at hand, and ask if that is unclear.
- **Never stage secrets or junk**: `.env` files, keys and certificates (`*.pem`, `*.key`, `id_*`), credentials or token files, large binaries, build output, or editor and OS files. If one is already staged, unstage it with `git restore --staged <path>` and tell the user.
- **On the default branch**: a protected branch, or a repository whose rules say to work on branches, should not get a direct commit. Ask before committing there.

## 2. Understand the change

Read the staged diff in full: `git diff --cached`. For a large diff, go through `--stat` first and then file by file.

The message has to say what changed and why, so look at enough surrounding code to know the purpose.

If the staged changes are really several unrelated changes, suggest splitting them into separate commits and ask before restaging anything.

## 3. Match the repository's style

```bash
git log -n 20 --format='%s'
```

Look at the recent subjects. Check `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, and any commitlint config for rules.

- **Conventional Commits** (`type(scope): summary`): reuse the types and scopes the history already uses, such as `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`, `build`, and `ci`. A breaking change gets `!` after the type or scope and a `BREAKING CHANGE:` footer that says what users must do.
- **Another style** (ticket prefixes, capitalized sentences, area prefixes like `parser:`): follow it.
- **No clear style**: an imperative summary, such as "Add retry limit to upload client".

## 4. Write the message

- **Subject**: imperative mood ("add", not "added"). Aim for about 50 characters, never over 72. No trailing period. Say what changes for someone reading `git log`, not which files you touched.
- **Body**: optional. Add one when the reason is not obvious, when the change has notable side effects, or when it bundles several related edits. Leave a blank line after the subject and wrap at 72 characters. Explain why and what to watch for; the diff already shows how. Short bullets are fine.
- **Trailers**: no co-author or other trailers unless the user asks or the repository requires them (for example `Signed-off-by:` via `git commit -s` for DCO).
- **Content**: describe the change accurately. Do not claim tests pass unless you ran them.

## 5. Commit

Pass the message on stdin with a quoted heredoc, so nothing in it is expanded by the shell:

```bash
git commit -F - <<'MSG'
fix(upload): stop retrying after a 4xx response

Client errors will not succeed on retry, and the old loop hit the
rate limit on bad requests. Retries now apply only to 5xx and
network errors.
MSG
```

If a pre-commit hook fails, the commit did not happen. Read the hook's output, fix the cause, stage the fix, and run the same `git commit` again. Never use `--no-verify` to skip hooks, and do not use `--amend`; there is no new commit to amend.

## 6. Report

Run `git log -1 --stat` and give the user the short hash and subject. Mention anything left uncommitted.
