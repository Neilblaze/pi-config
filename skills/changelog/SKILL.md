---
name: changelog
description: Update a project's CHANGELOG from the commits and merged pull requests since the last release, written for users and in the file's existing format (Keep a Changelog or the project's own style). Use when the user asks to update the changelog, add release notes, or prepare a release entry.
---

# Changelog

Add accurate, user-facing entries for what changed since the last release, without breaking the file's existing conventions.

## 1. Find the file and learn its format

- Look for `CHANGELOG.md`, `CHANGES.md`, `HISTORY.md`, `NEWS.md`, or a `CHANGELOG` in the root and in package directories. Monorepos often keep one per package; update the one for the code that changed.
- If none exists, ask before creating one. Offer the Keep a Changelog layout: `## [Unreleased]` with `### Added`, `### Changed`, `### Deprecated`, `### Removed`, `### Fixed`, and `### Security`.
- Read the top few releases and copy what you see:
  - the heading format (`## [1.4.0] - 2026-03-01`, `## v1.4.0`, and so on);
  - the category names and their order;
  - the bullet style, tense, and capitalization;
  - how issues and pull requests are linked (`(#123)` or full links);
  - whether authors are credited;
  - any comparison links at the bottom of the file.

## 2. Work out the range

Find where the last release ended:

```bash
git describe --tags --abbrev=0                    # most recent tag reachable from HEAD
git tag --sort=-creatordate | head -n 10          # recent tags, if the naming is unusual
```

Match the newest version heading in the file to its tag. Then list the changes since that tag:

```bash
git log --no-merges --format='%h %s' <tag>..HEAD -- <package dir if monorepo>
git log --merges --format='%h %s' <tag>..HEAD     # merged PR titles, if the project merges PRs
```

- If there is no tag, use the date of the newest release heading with `git log --since=<date>`, and say that you did.
- If `gh` is available and the project works through pull requests, `gh pr list --state merged --search "merged:>=<date>" --limit 200` gives better titles and numbers than commit subjects.

## 3. Decide what goes in

- **Skip what is already listed.** Read the existing Unreleased section first and match by PR or issue number and by meaning.
- **Include changes users notice**: features, behavior changes, fixes, deprecations, removals, security fixes, performance changes they would feel, and dependency updates that change behavior or requirements.
- **Leave out internal changes**: refactors, test-only and CI changes, formatting, and internal docs. Include them only if the existing changelog does.
- **One entry per change.** Merge the commits of one change into a single entry.
- **Read the diff when a subject is vague** ("fix stuff", "wip") before deciding.

## 4. Write the entries

- Describe the effect for users, not the implementation: "Fixed a crash when the config file is empty", not "Handle null in parseConfig".
- Lead with breaking changes and say what users need to do. Use the file's convention for marking them (for example `**Breaking:**`).
- Keep PR and issue references in the file's style. Never invent numbers.
- Put entries under Unreleased unless the user asked to cut a release.

**Cutting a release**, only when asked:

1. Rename Unreleased to the version and today's date (`date +%F`).
2. Add a fresh empty Unreleased section.
3. Update the comparison links at the bottom if the file has them.
4. Do not bump version numbers in other files unless asked.

## 5. Report

Show the diff of the changelog. List any commits you left out on purpose, with a one-line reason each, so the user can disagree.

Do not commit unless the user asks.
