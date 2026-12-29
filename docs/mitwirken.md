---
description: >-
  Contribute to Schreibzeug: report bugs, pick up a task, branches, titles and commits, working
  with AI tools, writing issues and review.
---

# Contributing { #mitwirken }

**You don't have to write code.** Reporting bugs, fixing the docs and testing new versions helps just as much. An [issue](#issues-schreiben) is enough.

Before every push, run the same checks as the CI; the commands are in the skill [`checks`](https://github.com/Speicherstadt/schreibzeug/blob/main/.agents/skills/checks/SKILL.md). Whatever was skipped goes into the pull request description.

- One pull request, one topic; it carries only its own commits.
- **Language:** README, CHANGELOG, CONTRIBUTING and the docs are in English (three pages also in German, in `docs/de/`); pull request titles and descriptions, commits and code comments are in German (older comments and commits are in English; what you touch may become German); identifiers are English. Issues are written in German; if you don't speak German, English is fine too.
- **Cleaning up is part of it (boy-scout rule):** Whatever you notice in the files you touch while working, such as a flaky test, a function that is too long or dead code, gets improved in the same pull request and listed in the description under “Aufgeräumt”. Behavior does not change, and the tests show it; a flaky test is fixed at its cause, not weakened. Not beyond the files you touch.
- **Tests for what changes.** A bug fix starts with a test that fails (if the cause is unclear, skill `fehler-eingrenzen`). The expected value comes from a source that is independent of the code, such as an example from the standard or a case worked out by hand; a test that computes it the same way as the code can never fail.
- **The docs in `docs/`** that describe the behavior, in the same pull request, short and for humans; steps for agents belong in a skill, internals of a script in its comments. The README only when an area is added or removed.
- **Changelog:** a change that users or operators see, and every migration, get an entry under `## Unreleased` in `CHANGELOG.md`, in the same pull request; what someone has to do when updating goes under “Upgrading” there.
- **Changes to the look** with screenshots before and after in the description; the “before” images are taken before the first change.
- **Interface texts** in German and English in `apps/web/messages/de.json` and `en.json`, none in the code.
- **Engine:** An update of `engine/` is its own pull request and only passes if the format fidelity screenshots stay the same. Every call into the engine names the source file in `sdkjs` that decides it.
- **License:** Every commit carries `Signed-off-by:` (`git commit -s`); what that means is in [CONTRIBUTING.md](https://github.com/Speicherstadt/schreibzeug/blob/main/CONTRIBUTING.md).

## Taking something on { #etwas-uebernehmen }

If you want to help build, pick a task from the [board](https://github.com/orgs/Speicherstadt/projects/4):

1. **Pick:** a card from “Geplant” (planned), preferably near the top, because the order is the priority. Issues with the label `einstieg` are good for getting started. A proposal without an issue gets an issue first.
2. **Take it on:** comment a line `/übernehmen` in the issue, ideally with a short plan below it. The “Übernehmen” workflow assigns the issue to you, moves the card to “In Arbeit” (in progress) and confirms it in the issue; you don't need write access for that. It declines with a reason if the issue is already taken, has no card yet or is already done.
3. **Follow-up and release:** If for 14 days neither a pull request with `Refs` or `Umgesetzt` nor a comment from you shows up, the workflow asks in the issue; if nothing comes for seven more days, it removes the assignment and the card goes back to “Geplant”. If you want to stop, comment `/freigeben`.
4. **Build:** as described below, with `Umgesetzt #…` in the description and, before “Ready for review”, with the [self-review](#beitraege-annehmen).

## Branches, titles and commits { #branches }

- **Branch:** If you have write access, create the branch in the repository; everyone else in their fork. Nobody pushes directly to `main`, except to repair a red `main` ([Who merges what](#wer-mergt-was)). Before every push, check whether the branch's pull request is still open; if it has been merged, start again from `origin/main`.
- **Draft:** A pull request stays a draft as long as work on it continues. Collect commits and push them together; the whole organization shares the runners.
- **Title:** `Bereich: was sich ändert (#Issue)` (area: what changes), for example “Export: PDF mit Lesezeichen (#104)”; the number only if there is an issue, and every one from `Umgesetzt #…` belongs in it. The area is one to three words, capitalized, with no period at the end. Pull requests are merged by **squash**; the title becomes the commit on `main`.
- **Description:** On squash it becomes the message of the commit on `main` (repository setting: “Default to pull request title and description”). So it matches the current state until the merge: if a push changes what the pull request does or how it was checked, the description changes with it. It describes the result, not the path.
- **Sections of the description**, where they apply: `## Aufgeräumt` (boy-scout rule), `## Neue Abhängigkeiten` (per package: what for, why your own code is not enough, license, how many packages it brings along), `## Für das Release` (what someone needs to know or do when updating).
- **Issues in the description:** `Umgesetzt #…` if the pull request finishes the issue, otherwise `Refs #…`. Several as a list: `Umgesetzt #12, #13`. Never `Closes` or `Fixes`: GitHub would close the issue at the merge, but users only get it with the release.
- **Commits in the pull request:** ideally in the style of [Conventional Commits](https://www.conventionalcommits.org/de/) (a recommendation, not a check).

### From issue to release { #vom-issue-zum-release }

The board moves the card forward, never back: issue assigned or pull request with `Refs`/`Umgesetzt` opened → “In Arbeit”; merged with `Umgesetzt` → “Im nächsten Release” (in the next release); a final version (not a release candidate) closes the issue with a link to the release → “Erledigt” (done). Whatever the automation doesn't see is handled by the skill `board-pflegen`.

## With AI tools { #ki-werkzeuge }

Working with AI agents is explicitly fine, with any tool. For transparency it is marked: in the commit with `Co-Authored-By: <tool or model> <address>`, in the description with a line like “🤖 Generated with <tool>”. Whoever submits the pull request remains responsible for its content.

The rules for agents are in [`AGENTS.md`](https://github.com/Speicherstadt/schreibzeug/blob/main/AGENTS.md), the steps for recurring tasks in the skills under `.agents/skills/`. Most of them come from the [Werkbank](https://github.com/Speicherstadt/werkbank) and are the same in all projects; changes to them belong there.

## Automatic rule checks { #automatische-pruefungen }

The “PR-Regeln” workflow from the Werkbank checks every pull request, drafts included, and writes the result as one comment that changes with every push. It is configured in `.github/werkbank.json`.

| Rule | Effect |
| --- | --- |
| Title `Bereich: was sich ändert`, `(#Issue)` for every issue from `Umgesetzt` | Error |
| Issues with `Umgesetzt #…` or `Refs #…`, not `Closes` or `Fixes` | Error |
| New dependency in a `package.json` | Notice; without a reason under `## Neue Abhängigkeiten`, error |
| Skills: description at most 320 characters, body at most 1,500 words, every file under `references/` mentioned; `AGENTS.md` names every skill | Error |
| Code without a change in `docs/`, `fix` commit without a test | Notice |
| Function over the limit new or grown, old large file grows noticeably, docs page too long | Notice |
| Sensitive paths (`heikel`): merge only after the maintainer's “OK” | Notice |
| Pull request from outside: bring a self-review and an independent review | Notice |
| At most 400 lines per file (except the old ones in `.checks/large-files.txt`), no import cycles, no new `let` outside tests, every interface text in both languages | `bun run lint` and `bun run i18n:check` in the CI: error |

Before the push, `bun <werkbank>/werkzeug/pr-regeln/pruefen.ts --titel "…" --beschreibung <file>` reports the same in under a second (skill `beitrag`).

### When a check fails { #wenn-eine-pruefung-anschlaegt }

Title, issue references and dependencies say in the message itself what to do. A function that is new or has grown over the limit is split before the merge; a reason in the description is not enough there. For the other notices (code without docs, fix without test, large file, long page): fix it, or the reason goes in the description.

## Writing issues { #issues-schreiben }

An issue covers one topic and fits on one or two screens. Questions belong in the Discussions, confirmed bugs and concrete requests in issues; they go on the board. Larger plans and issues from agents are structured into **Anlass** (occasion), **Stand** (status, checked on the current `main`, with links), **Vorschlag** (proposal, with limits), **Akzeptanzkriterien** (acceptance criteria, three to six checkable points as `- [ ]`) and **Bezug** (related issues, sources). Agents only create issues when told to; the steps are in the skill `issue-schreiben`.

Labels: the type (`fehler`, `wunsch`, `frage`, `technik`, `doku`) and `einstieg` for small, self-contained tasks.

## Accepting contributions { #beitraege-annehmen }

Before a pull request goes to [review](#review), no matter who wrote it, someone who didn't write it answers four questions, each with evidence (a place in the diff, a sentence from the source, a rule):

1. **Do we want this?** It fits the project, has an issue (otherwise the maintainer decides first), and the benefit outweighs the lasting burden of every setting, dependency and special case.
2. **Built according to the sources and correct?** Every detail that a source decides (standard, format, reference implementation) is stated in a comment with its source. The reviewer reads the source themselves and works out a typical case and an edge case against the tests.
3. **The simplest and best solution?** Every part of the diff serves an acceptance criterion or is cleanup; no abstraction with a single user, no setting kept in stock. If a rework replaces a path, the old one goes, unless a named reason speaks against it. It only counts as a finding with a concretely named better way.
4. **According to our rules?** This page and the project's conventions.

**Self-review:** Contributors answer the four questions themselves before “Ready for review” (skill `beitrag-pruefen`), in a fresh agent or through someone else, and post the result as a comment. After that they also bring the independent review. For contributors without write access, we only review once both are there. The skill `prs-abarbeiten` works through all open pull requests one after another.

## Review { #review }

Every pull request with code gets an independent **TDD review** (skill `tdd-review`) before the merge, every one with Markdown a **docs review** (skill `doku-pruefen`); with both, the two run side by side.

1. **Independent:** Whoever wrote the code doesn't review it. An agent that helped write it starts a new one without that history.
2. **Only with a red test:** Only a test that fails on the state of the pull request is a finding. Style and names are not.
3. **Red → Green:** Test and fix as separate commits on the pull request's branch. Don't weaken tests, don't rewrite contributors' commits.
4. **Green:** Targeted locally, the full suite in the CI. Restart a job only for a recognized infrastructure failure, at most once.

### Rounds { #runden }

One; a second only if the first brought fixes to the code. At most four, and more only after a serious finding.

### Docs review { #doku-pruefung }

There is no red test for Markdown: a finding needs a quote and the evidence against it (code, source, another place). The review checks whether it is correct, short, and states every rule in only one place.

### Who merges what { #wer-mergt-was }

| Change | Merged |
| --- | --- |
| Everything after review with green CI | by squash, by the maintainer or, with their consent, by a collaborator |
| Sensitive (`heikel` in `.github/werkbank.json`) | only after the maintainer's “OK” on a short summary with a source |
| Without an issue (except a fix for a vulnerability), fundamental decision, rejection | the maintainer decides first |
| Release | only after the maintainer's explicit “OK” (skill `release`) |
| Repair of a red `main` | directly on `main`, by the maintainer or on their instruction: only what makes the check green again, no test weakened |
| Red CI caused by the pull request, code without TDD review, Markdown without docs review | not at all |
