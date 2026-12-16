# Cross Review

A plugin that lets one coding agent ask a different one for a code review of an exact Git scope, keeping one persistent reviewer conversation per repository and branch session so a re-review remembers earlier findings and your decisions about them.

| Host | Reviewers | Invoke |
| --- | --- | --- |
| Claude Code | Codex, Antigravity CLI | ask naturally, or `/cross-review codex branch main` |
| Codex | Claude Code, Antigravity CLI | ask naturally, or `$cross-review claude branch main` |
| Antigravity CLI (`agy`) | Codex, Claude Code | ask naturally |

Every reviewer shares the same session model: explicit scopes (`working`, `branch [base]`, `commit [ref]`, `range <from>..<to>`, `repo`), `again` to re-review in the same conversation, `--resume-session` for exact resumes across branch identity changes, detached background jobs with `status`, `result`, and `cancel`, secret-filtered Git context on stdin, and a JSON-schema-enforced result. How this came to be one plugin is in [docs/unification-plan.md](docs/unification-plan.md).

A second skill in the same plugin, [Cross Research](#cross-research), puts one question to several agents at once and checks every quote they cite against its source.

## Install

Requirements: Node.js 18.18 or newer, Git, your host, and the CLI of each reviewer you will use, installed and logged in: Codex CLI 0.136 or newer, Claude Code 2.1.205 or newer, Antigravity CLI 1.5.1 or newer. Tested with Codex CLI 0.166.0, Claude Code 2.1.318, and Antigravity CLI 1.5.1.

```sh
# Claude Code
claude plugin marketplace add raghubetina/cross-review
claude plugin install cross-review@cross-review

# Codex
codex plugin marketplace add raghubetina/cross-review
codex plugin add cross-review@cross-review

# Antigravity CLI
agy plugin install https://github.com/raghubetina/cross-review/tree/main/plugins/cross-review
```

During development: `claude --plugin-dir /absolute/path/to/cross-review/plugins/cross-review`, or `codex plugin marketplace add /absolute/path/to/cross-review` then the same `codex plugin add`, or `agy plugin install /absolute/path/to/cross-review/plugins/cross-review`.

After installing in Codex, start a new Codex process; in the ChatGPT desktop app, fully quit and reopen it so it rescans marketplaces. In Codex CLI, invoke the skill with `$cross-review`; `/cross-review` is not a slash command.

In Antigravity CLI, `agy -p` runs only the commands an allow rule permits, and one it refuses ends the turn with an empty result, so allow `node` when you script it. Do not host reviews under `agy --sandbox`, because the reviewer needs the network and its own state.

Inside a Codex sandbox with no network, the runtime refuses to start a review and says why, because the reviewer could not reach its API. A sandbox with network access can also fail to write to `.git/info/exclude`, where the runtime records its artifact directory.

## Use

The reviewer comes first on the command line. If you name none, a review runs every reviewer your nearest `.cross-review.json` lists (see [Choosing agents](#choosing-agents)), and without one the runtime uses the only reviewer other than the agent it runs inside, leaving out `agy`, which runs only when named; on `agy`, which has two, it asks you to choose. A review by the agent it runs inside is refused, since that agent's own review command does the job, unless you pass `--allow-self`. A reviewer cannot start another review; the one way around that is a Codex reviewer whose `shell_environment_policy.include_only` leaves out the runtime's `CROSS_REVIEW_DEPTH` marker.

Reviews run as detached background jobs because a max-effort review often outlasts a host's per-call time limit; `result --wait` blocks for up to `--wait-minutes` (default 5) and can be called again. Every result prints a plugin session ID and the reviewer's conversation ID, which `codex resume <thread-id>`, `claude --resume <session-id>`, or `agy --conversation <conversation-id>` opens interactively. Artifacts live in the reviewed repository's ignored `tmp/codex_reviews/`, `tmp/claude_reviews/`, and `tmp/agy_reviews/` directories, and each reviewer keeps its own sessions and ledger.

Details: [SKILL.md](plugins/cross-review/skills/cross-review/SKILL.md) and [interface.md](plugins/cross-review/skills/cross-review/references/interface.md).

## Choosing agents

So that you need not name your reviewers and researchers on every request, list them in a `.cross-review.json`:

```json
{
  "review": [
    { "agent": "codex", "model": "gpt-6.2-astra", "effort": "xhigh", "speed": "ultrafast" },
    { "agent": "codex", "model": "gpt-6.2-sol", "effort": "max", "speed": "regular" },
    { "agent": "claude", "model": "claude-fable-5-2", "effort": "xhigh" },
    { "agent": "agy", "model": "gemini-4-neon-xhigh" }
  ],
  "research": [
    { "agent": "codex", "model": "gpt-6.2-sol", "effort": "max" },
    { "agent": "agy", "model": "gemini-4-neon-xhigh" }
  ]
}
```

The runtime looks for the file the way an agent looks for `AGENTS.md`: in the current directory, then every directory above it, then your home directory. For each list the nearest file wins, so `~/.cross-review.json` can hold your default while a repository's file overrides its reviews and keeps your research default, and an empty list turns a default off. Ask your agent in plain words, such as "from now on, review this repository with Astra and Neon", and it writes the file and runs `config`, which shows what applies and where it came from.

A review that names no reviewer then starts every listed reviewer at once, each as its own background job. Each model keeps its own sessions, so Codex at Astra and Codex at Sol hold separate threads that remember their own findings. Research without `--with` seats the listed researchers, or the listed reviewers when no file sets `research`, so a single list can serve both. The agent running the plugin passes its own model with `--host-model`, and a list then skips the entry on that model, since that agent already brings its view: from Claude Code running Fable 5.2, the list above runs without its Fable entry. Naming a reviewer, or researchers with `--with`, still overrides the file for that request. `speed` picks Codex's service tier: `regular`, `fast`, or `ultrafast`.

Whether to commit the file is up to each person. Committed, everyone who clones the repository uses it; to keep yours to yourself in every repository, add `.cross-review.json` to your global gitignore. The file cannot set a capability, so a repository's file cannot widen what a reviewer may do, and `agy` still needs your opt-in. Every run names the file that chose its agents.

## Antigravity and Google's terms

The `agy` reviewer runs only after you opt in by setting `CROSS_REVIEW_AGY_AUTH=login` in your environment, because Google's own texts conflict on using a consumer login this way. The [FAQ](https://antigravity.google/docs/faq) says "Wrapping `agy` inside third-party coding agents or applications, or automating account rotation, is not supported under consumer plans" and recommends a Gemini Enterprise or Google AI Studio API key for third-party coding agents. Item 6 of the [terms](https://antigravity.google/terms) names suspension or termination for using third-party software to access the service. A [forum moderator](https://discuss.ai.google.dev/t/is-invoking-the-official-agy-cli-from-a-local-ai-coding-assistant-allowed-on-an-individual-google-ai-account/185992) has called spawning the unmodified binary locally for your own use "a supported use of the CLI", but a follow-up asking whether that is Google's official reading has no answer.

This plugin running inside `agy` and calling Codex or Claude does not wrap `agy`, but item 6 also covers using the service "in connection with products not provided by us", so read the terms yourself. Item 5 says Google staff may review what you submit unless you change a setting, so check that before working on private code.

The reviewer runs only when you name it, never on a schedule, and spends your own allowance: in tests on AI Pro, a review of up to 256 KB at the default medium effort took a little over 1% of Gemini 4 Argon's weekly allowance. It is always read-only, because a repository's hooks and MCP commands run with no trust prompt wherever `agy` starts, even under `--sandbox`. So it starts in an empty directory outside the repository, one per review session and emptied before every round, because a resumed `agy` conversation runs its commands where it first started. That directory sits under `TMPDIR` in a parent only you can open, and the runtime refuses to start if `TMPDIR` is inside any Git repository. From there it can read files and run read-only `git` but cannot run your tests. Every review stays in your `agy` conversation history.

## Moving from codex-review and claude-review

The two earlier plugins became this one in 0.9.0. Review sessions carry over, because artifacts stay where they were. On each machine:

```sh
# Claude Code: the marketplace's rename rewrites your settings, but the plugin still needs installing
claude plugin marketplace update cross-review
claude plugin list
claude plugin install cross-review@cross-review

# Codex: there is no rename, so let running reviews finish first
codex plugin marketplace upgrade cross-review
codex plugin add cross-review@cross-review
codex plugin remove claude-review@cross-review
```

Restart Claude Code and start a new Codex session afterward. In a project that enables the plugin, commit the `.claude/settings.json` that Claude Code rewrites, and change the key in `.codex/config.toml` by hand, because Codex ignores a stale key without saying so.

## Update

Hosts install a copy of the plugin, and decide whether to fetch a new one by the version in the plugin manifest, so a change pushed without a version bump never reaches an installed copy. For example, 707adc0 removed the 30-minute default deadline without a bump, and copies of 0.7.2 installed before it kept that deadline.

A release therefore sets one new version in the three manifests under `plugins/cross-review/` and in `metadata.version` of `.claude-plugin/marketplace.json`, then runs `npm run build`. The build records a digest of the plugin's shipped files for the new version in `scripts/plugin-digests.json`; each manifest's own version is left out of its digest. `npm test` fails when the manifests disagree on the version, or when the shipped files differ from the digests recorded for that version. The build never records digests for a version that the record on `origin/main` lists with other digests, since a version listed there may already be installed; until the first push, it records a version's digests again after each fix.

Then, on each machine:

```sh
# Claude Code
claude plugin marketplace update cross-review
claude plugin update cross-review@cross-review

# Codex
codex plugin marketplace upgrade cross-review
codex plugin add cross-review@cross-review

# Antigravity CLI, which has no update command: installing again replaces the copy
agy plugin install https://github.com/raghubetina/cross-review/tree/main/plugins/cross-review
```

Restart Claude Code and start a new Codex session afterward; each loads plugins at startup.

## Session semantics

`again` repeats the previous scope in the current branch session. `--resume-session <session-id>` is the explicit exact-scope path for resuming an active session when branch identity changes. It requires a clean, committed scope; the stored tip must remain an ancestor of the current HEAD, the requested scope tip must equal that HEAD, and no other active session may own the destination checkout identity. Only this explicit-resume path samples the checkout's named-or-detached identity, HEAD, and cleanliness before invoking the reviewer and before applying the result. Leave that checkout untouched while the review runs; a transient change restored between samples cannot be detected.

A review has no deadline unless `--timeout-minutes` sets one. Once a reviewer process starts, any error, timeout, cancellation, worker death, checkout mismatch, malformed result, or persistence failure that prevents its result from being applied retires the plugin session at its last accepted scope and HEAD. Cancellation therefore ends continuity. `again` explains why a retired session cannot resume; an ordinary review starts a new isolated session and reports that transition. `new` starts a fresh session, and `reset` forgets the active session without deleting its artifacts. `prune` removes finished jobs and inactive sessions last active more than 30 days ago, or `--older-than <days>`, and anything an older version of the plugin wrote; it never touches an active session, a session that a running `new` replaced, a running job, state it cannot read or that a newer version wrote, or anything reached through a link. `status`, `result`, `cite`, `cancel`, `reset`, and `prune` create nothing in a repository that has never had a review. A mistyped command or reviewer name, such as `stauts` or `codx`, fails instead of becoming review focus, and `--help` anywhere before `--` prints the usage. A request that fails before the reviewer starts, such as `new working` on a clean tree, a ref that does not resolve, or a decision on an unknown id, leaves every session as it was. `again` on rewritten history refuses before ending the session, so the next ordinary review still inherits its findings and your decisions. If necessary, the runtime adds a reviewer's artifact directory to Git's local `info/exclude`; it never modifies the tracked `.gitignore`.

The reviewer runs in its own process group. `status`, `result`, `cite`, and `cancel` settle a job whose worker has died, as the next review would, and stop the reviewer and anything it started; the runtime knows a worker by its PID and start time, so it never signals a process that reused the PID. `cancel` returns once the worker has stopped the reviewer, retired the session, and written the cancelled artifact, so a review started right after it never finds the old round holding the session; a worker that has not finished after about 20 seconds is stopped by force. Cancel waits until nothing the reviewer started is still running, and says so when a process survives even SIGKILL, and a cancel recorded before a worker claims its job stops it there. A job written before 0.11.0 has no recorded start time, so `cancel` signals nothing and says how to stop its PID. A reset made while a round runs survives that round failing, and `new` whose first round fails before the reviewer starts gives the branch back the sessions it replaced. A round's findings appear in `result` and `cite` only once the session has applied it, whichever version wrote the job. A review run with `--wait` that fails prints the job, its artifact, and any warning before the error.

## Result format

Every review returns a verdict, a terse summary, findings, next steps, and residual risk, enforced by a JSON schema. The runtime checks the result against that schema too: one that misses a field or breaks a type is shown as the reviewer wrote it, with a `Warning:` line, and records no findings, and a reviewer that returns nothing fails the round. Each finding carries an id (`F-` plus six hex characters, assigned by the runtime and shown back to the reviewer in every later round), an observation (`new`, `persisting`, `fixed`, or `reopen_proposed`), a severity (`critical`, `high`, `medium`, `low`, defined in the prompt with Codex's P0 to P3 meanings), a location, whether it is pre-existing, the trigger, quoted evidence, a confidence, and a recommendation. The runtime sorts findings by severity then confidence, flags a repeated id or a missing location, and records every finding in the session's ledger. The prompt embeds a rubric adapted from Codex's own review rubric (see NOTICE) plus false-positive rules adapted from Anthropic's code-review plugin: nothing a linter or compiler would catch, nothing in a change scope that already existed before the change, no nits a senior engineer would not raise. A problem the change causes on lines it did not touch counts as introduced, for example a caller it breaks, a test it invalidates, or a present-tense claim in documentation that it makes false; such a finding cites the untouched location. When the change extends a problem that already existed, the extension also counts as introduced, for example new inputs it sends into an old defect, or a further respect in which it makes an already partly stale claim false. A rubric file replaces this built-in rubric for one round; see [Audit](#audit).

## Focus

A review request can combine your instructions with a summary from your coding agent. The reviewer follows the
requested focus and checks the evidence for claims about what you decided. A deliberate limit that breaks a
documented requirement can still be a finding. If the evidence only supports a material uncertainty, look for
it under residual risk. Only findings get ids. A recorded decision applies to the finding and carries no release
approval.

Text after `--` is the review focus: what to look at, feedback on the last round, and decisions. `--focus-file <path>` adds a file's text to the focus, for standing instructions kept in a file, such as a repository's review checklist. A relative path resolves against the current directory, not `--dir`, and the file may live outside the reviewed repository. The runtime reads the file on the host when it prepares the review, and fails before recording anything if it cannot. The reviewer sees the file's text first, labeled with its path, then the `--` text. The session ledger records the file's path and SHA-256 rather than its text. Pass `--focus-file` again on each round that should include it.

## Audit

Two more options turn a review into a line-by-line audit, for example of machine-generated code, where the usual question is whether each line is worth keeping. They are independent, and each applies to one round only, so pass them again on every round that should use them. A round with either option also reviews generated files in the resolved scope, which an ordinary review skips, since the line under audit or the claim under verification may be in one. Every other checkout rule stays: the artifact directories, `.git`, dependency and vendor trees, and credential files remain off limits, and the reviewer still writes only to scratch and never commits or pushes. As runtime arguments after the reviewer:

```text
new repo --background --rubric-file audit/rubric.md --checklist-file audit/checklist.txt
again --background --rubric-file audit/rubric.md --checklist-file audit/checklist.txt -- Look again at the controllers
```

`--rubric-file <path>` puts the file's text in place of the built-in rules for what counts as a finding and how severe it is. With those rules go the built-in exclusions: linter nits, design preferences without a concrete defect, and the rule that a change scope reports only what the change introduced, so a rubric restates any of these it still wants. It must define the schema's severities, `critical`, `high`, `medium`, and `low`.

`--checklist-file <path>` lists the items the reviewer must answer, one per line as `<id> <description>`. The id is the first word; blank lines and lines starting with `#` are skipped; a duplicate id, a line without a description, or a file without items fails before anything is recorded. Items can be normalized line shapes to audit, or another reviewer's findings to verify. The result then carries exactly one verdict per item, each with a one-line note: `keep` (the code earns its place), `finding` (the reviewer reported findings about it), `confirm` or `refute` (the code supports or contradicts the claim the item states), or `not_applicable`. Each finding names the items it answers, and the runtime derives a verdict's finding ids from those links. Without a rubric, a checklist runs under the built-in rubric, for example to have one reviewer confirm or refute the other's findings.

The runtime checks the verdicts against the checklist but never invents one. The prompt shows each id in backticks and asks for bare ids. A verdict or link that copies an item's listed line instead, such as `` `id` `` or `id: description`, counts for that id, and the `Coverage:` line says how many labels were normalized. A label that fits two ids, such as `a—b: x` when both `a` and `a—b` are listed, counts for the longer and is reported in the warning. Items without a verdict, verdicts or links naming items not on the list, an item answered twice, a `finding` verdict that no finding links to, and a finding linked to an item marked `keep` or `not_applicable` are reported in one `Warning:` line and in the artifact's warning section. `result` and `status` print a `Coverage:` line with the count of each verdict, and the rendered result ends with a checklist coverage section listing each item's verdict. Each completed round writes `<task>/<seq>-<scope>.verdicts.json` next to its artifact, with the checklist, the coverage, and the verdicts in checklist order; a failed or cancelled round leaves none and prints no `Coverage:` line. `cite` prints the `Coverage:` and `Verdicts:` lines before the findings, and under each finding the checklist items it links. The session ledger records each file's path and SHA-256, like a focus file. Verdicts never change a finding's disposition.

A verdict for every item does not prove that the reviewer inspected every item; the notes, and a confirm or refute round by the other reviewer, are the check. Split a very large checklist across rounds, and rerun with a checklist of only the missing ids. Have the rubric ask for titles that name the specific line: a finding reported without its known id resembles any earlier one with the same file and title within 25 lines, and folds into it before the next round. Start each audit with `new`, which keeps it separate from earlier reviews. A later ordinary review would resume the audit's conversation and inherit its findings, so start that one with `new` too.

## Decisions

Your verdict on a finding is a decision, written at the start of a sentence or line in the `--` focus text, after an optional list marker such as `-` or `1.`: `reject F-1a2b3c: reason`, `accept F-...`, `defer F-...`, or `reopen F-...`. An id may be in backticks, one verb may take several ids, as in `reject F-1a2b3c and F-4d5e6f: reason`, and the reason may follow a colon, comma, dash, or nothing; without a separator it ends before a period that starts another decision. A reason runs to the next semicolon or line end, so put each decision on its own line or separate them with semicolons. A phrase shaped like a decision that the runtime did not record, such as `accept F-...` inside a reason or `F-1a2b3c: reject`, gets a `Warning:` line naming it, and so does a known finding the focus mentions without deciding on. Decisions are never read from a focus file, so a committed file cannot record one. The runtime records it before the reviewer starts, so it survives a failed review or a retired session, and it shows every prior finding with its observation, disposition, and decision to the reviewer in each later round. Reviewer output never changes a disposition: a rejected finding can only come back as a reopen proposal with new evidence. When a retired session is replaced, or the branch history is rewritten under an active session, the new session inherits the ledger and says so; `new` starts without it. An id printed with a `resembles` flag folds into the earlier finding before the next round and stays usable as an alias, unless you have already decided on the earlier finding; then both stay separate for you to decide.

## What the reviewer receives

Every review starts from a filtered view of the change. A file is left out when its own name, not its directory, matches one of these rules:

- it starts with `.env`, as `.env.local` and `.envrc` do;
- it is `.netrc`, `.npmrc`, `.pypirc`, `.htpasswd`, `.pgpass`, or `.git-credentials`;
- it is `credentials`, `credential`, `secrets`, or `secret`, bare or with data extensions such as `.json`, `.yml`, `.toml`, `.txt`, or `.enc`, so `credentials.yml.enc` is left out and `credentials.rb` is not;
- it is `token`, `tokens`, `.token`, or ends in `_token` or `-token`, bare or with `.txt`, or is `token.json`, so `design/tokens.css` and `app/models/token.rb` still reach the reviewer;
- it starts with `id_rsa`, `id_dsa`, `id_ecdsa`, or `id_ed25519`;
- it ends in `.pem`, `.key`, `.p12`, `.pfx`, `.ppk`, `.tfvars`, `.tfstate`, `.tfstate.backup`, `.jks`, `.keystore`, or `.kdbx`.

In a changed file that holds a private key on either side of the change, every line of the key is replaced with `[redacted]`, found by its position in the blob Git compared on that side, since a hunk that starts inside a key shows its body without the BEGIN line. A BEGIN line followed by its END line takes every line between them; a marker without its partner, as when test code writes a key on one line, takes only the neighboring lines that can be part of a body. The file is left out whole only when its patch cannot be matched line for line against both sides, as in a merge conflict's combined diff, or when the runtime cannot reproduce that blob, as for a working file a clean filter changes or a side over 64 MB. This keeps keys out of what the runtime sends; the reviewer can still open any file in the repository, as the host agent can. An untracked file whose content holds a private key or a provider's access key is left out whole: AWS, GitHub, GitLab, Anthropic, OpenAI, Google, Stripe, npm, or Slack. Elsewhere those values, JSON web tokens, and the password in a URL such as `postgres://app:secret@db` are replaced with `[redacted]`, so the surrounding code, test fixtures included, stays reviewable. An untracked symbolic link is named but never followed. The prompt lists what was omitted and what was redacted, before the change, and the rule not to fetch or quote them is stated outside the data block. Committed scopes always include the commit log, the diff stat, and the base, merge-base, and head SHAs.

A change of at most 256 KB and 40 files is inlined, untracked files included up to 512 KB each and 2 MB in total. A larger change is summarized instead, and the patch goes over as per-file patch files and the whole diff, taken from the tree the runtime checked and written under the session's task directory, for the reviewer to read with its file tools. The reviewer is never told to fetch a patch with `git` itself, since Git asked for one path can pair renames or select files differently from the diff the runtime checked. Both routes carry the same filtered patches, so an omitted file is omitted everywhere. A rename into or out of a credential file name leaves out both sides. Only the diff counts toward the inline threshold; untracked files have their own caps. A diff too large for Git's 64 MB buffer is collected and scanned file by file, and a file whose own diff exceeds it is left out as too large to scan.

The patch is the one Git shows for the scope: a commit is compared with its first parent, so a clean merge carries what it brought in; a rename arrives as a rename; and file names reach Git as literal paths, whatever characters they contain. `branch` without a base uses `origin/HEAD`'s branch, or the remote branch when there is no local one. A working review fails before the reviewer starts if the tree changes between preparing the review and collecting its context.

`status`, `result`, and the artifact say what the reviewer received: a `Context:` line with the number of files, the bytes of patch, and the route, then `Omitted for safety:` and `Redacted:` lines naming any files the filter acted on. A `Warning:` line says when Git lists changed files that the reviewer received no patch for.

## The host double-checks before relaying

The skill tells the host agent to run `cite` on a finished job before relaying results. It prints every finding with the lines it cites, read from the reviewed revision for committed scopes and from the working tree for working scope, and marks anything it cannot resolve. The host classifies each finding as agree, disagree with evidence, nuance, false positive, or unverifiable, and relays that alongside the findings with their ids, so you can decide with `reject F-...` and friends. The host may have written the code. It checks the cited source before disputing a finding and avoids relying on remembered intent. It also checks material residual risks and carries unresolved concerns into the handoff.

## Reviewer capabilities

The reviewer is the same agent you already trust to write code, so by default it can do whatever that agent can: run tests, write scratch code, install tools, download libraries, drive browsers, and call any MCP servers, hooks, and settings from your own Codex or Claude Code configuration. `--capability` selects the mode per review:

| Mode | Codex backend | Claude backend |
| --- | --- | --- |
| `full` (default) | no sandbox, approvals never | `--permission-mode bypassPermissions`, all tools |
| `workspace` | `workspace-write` sandbox with network: the checkout, `/tmp`, and scratch are writable, `.git` is protected, so no commits, stashes, or ref changes | same as `full` (Claude Code has no OS sandbox in headless mode) |
| `read-only` | `read-only` sandbox, approvals never | `--tools Read,Glob,Grep --permission-mode dontAsk --setting-sources user` |

Each session has a scratch directory at `<artifact directory>/<task>/scratch/`, already ignored by Git, which the prompt names as the only place inside the repository the reviewer may create files; it persists across review rounds so a test harness from round one is reusable. The prompt also tells the reviewer to leave the checkout as found: no edits to tracked files, no new files outside scratch, no git commands that change refs, the index, the stash, or the working tree, and never a commit or push. After the review the runtime compares HEAD, refs, the dirty set by content, the staged blobs, newly ignored paths, and the Git config and hooks with what it saw before, reading config and hooks where Git does, so a linked worktree's shared ones count, and reports any difference as a warning naming the paths, on the job, in the artifact, and in the rendered result, on success and failure alike. Ignored paths that already existed are not compared. If HEAD moved, the session keeps the pre-review HEAD as its last reviewed commit, so a stray commit can be undone without losing continuity. An explicit `--resume-session` review fails instead when the checkout's branch identity, HEAD, or cleanliness changed, or another active session took the destination; any other change, such as a new tag, is a warning as in an ordinary review. In `full` and `workspace` the Claude backend behaves like a normal session in the reviewed repository, its `.claude/settings.json` hooks included; `read-only` loads only your user settings so a repository you do not trust cannot run hooks, and the reviewer runs with your own privileges and network in every mode.

## Cross Research

The plugin carries a second skill, `cross-research`, for questions that no diff answers. It puts one question to several agents at once, each with its own search tools and its own persistent conversation, keeps their reports side by side, and tests every quote they cite against its source. Its second mode, brainstorm, collects ideas that differ in kind before anything is chosen.

Researchers distinguish your decisions from assumptions in the brief. When handing off a result for
implementation, keep material objections and what would settle them, even if only one researcher raised them.

| Host | Researchers by default | Invoke |
| --- | --- | --- |
| Claude Code | Codex | ask naturally, or `/cross-research research -- <question>` |
| Codex | Claude Code | ask naturally, or `$cross-research research -- <question>` |
| Antigravity CLI (`agy`) | Codex, Claude Code | ask naturally |

Name the researchers with `--with codex,claude,agy`, or list them with their models, efforts, and speeds under `research` in a `.cross-review.json`, which otherwise seats its `review` list (see [Choosing agents](#choosing-agents)). A name may repeat for more seats of one kind, and `agy` takes part only when named, after the same opt-in as for reviews.

```text
research -- <question>          every seat researches the question
brainstorm -- <problem>         every seat lists ideas
again [id] -- <follow-up>       the next round, in each seat's own conversation
result [id] --wait              every seat's report, side by side
check [id]                      test each cited quote against its source
status, cancel, list, prune     manage rounds and threads
```

A research round goes like this:

- **Independent seats.** Every seat gets the same question in a conversation of its own and is never shown another's work unless a later round shares it. Each is told where the others' work is and to leave it alone, since a researcher that can read the repository could read that too. The host agent is told to do its own research before it reads any report, since it is the one researcher the others cannot have influenced.
- **Claims with sources.** A researcher returns a summary, claims, gaps, and the artifacts it left behind. Each claim is one checkable statement with a basis (`source`, `experiment`, or `inference`), a confidence, and sources: a web address or a file, plus one passage quoted exactly from it. Every claim gets an id such as `C-1a2b3c`.
- **A mechanical check.** `check` reads each source once and reports each quote as `found`, `partial`, `missing`, `unreachable`, or `unreadable`. It reads web pages, GitHub files, files in the repository, and PDFs when `pdftotext` is installed, and names the file that holds the text of each page it fetched. `found` means the passage is there as whole words, raised digits included, so `106` is not `10⁶`. It does not mean the passage supports the claim, so the host is told to read the claims that matter, to weigh sources and not seats, and to say which claims are verified, overstated, unverified, inferred, or contradicted.
- **What each seat added.** `result` ends with the web pages each seat cited, how many of them no other seat cited, and the pages more than one seat cited, which are one source and not two.
- **Follow-ups.** `again` continues every seat's conversation. `again --share` shows each seat the others' claims and has it confirm or contradict them with sources of its own.

A brainstorm round asks each seat for ideas that differ in mechanism, each with the assumption it rests on and the cheapest test of that assumption, and forbids ranking and recommending. So that seats diverge, each also gets a lens that at least half its ideas must come from: `precedent`, `subtraction`, `inversion`, `first-principles`, `failure`, or `extremes`. `--lens` supplies your own and `--no-lens` runs without. Every idea gets an id such as `I-1a2b3c`. You decide with `pursue I-...`, `drop I-...: reason`, and `park I-...` after `again --`, which asks for more ideas unlike any in the pool, or after `again --mode research --`, which has every seat test the pursued ideas against evidence.

Researchers run with `--capability full` by default, as reviewers do: your privileges, the network, and your own MCP servers, so they can clone a library to read its source or download a paper. They are told to keep all of that under the thread's scratch directory and to leave the checkout alone. Research reads arbitrary web pages, and a page can carry instructions aimed at an agent. `--capability workspace` confines a Codex researcher to the checkout and temporary directories, where it can still clone and download, and `--capability read-only` narrows a researcher to searching and reading. `agy` is always read-only: it searches and reads pages, and cannot clone or download.

Research has been run against Codex CLI 0.172.0 and Claude Code 2.1.332, in `full` and in `read-only`. As a researcher, `agy` has so far run only against the test suite's fake CLI.

The runtime keeps its records under the Git directory, in `cross-research/`: the threads, each round's prompts, raw event streams, and results, a `round-<n>.md` report, and the text of every page `check` fetched. Those records decide what later commands run with your privileges, such as a seat's capability and the processes to stop, so they are kept where a researcher confined to the workspace cannot write, and a record that does not hold what the runtime wrote is ignored. The only state in the checkout is each seat's scratch directory, `tmp/cross_research/<thread>/<seat>/`, ignored through `.git/info/exclude` unless something already ignores it. The skill's [interface reference](plugins/cross-review/skills/cross-research/references/interface.md) describes every option.

## Develop

```sh
npm test
npm run validate
npm run smoke
npm run smoke:research
```

`npm test` runs one suite, parametrized over all three reviewers, against disposable Git repositories with fake `claude`, `codex`, and `agy` executables, and `tests/research.test.mjs` for cross-research against the same fakes. CI runs it on Linux and macOS with Node.js 18.18, 22, and 24.

`npm run validate` checks the plugin against each host: `claude plugin validate --strict`, `agy plugin validate --strict`, and an install into a throwaway `CODEX_HOME`, since Codex has no validator. It needs all three CLIs, and it can start failing with no change here, because Antigravity's validator gains warnings between releases.

`npm run smoke` is opt-in and spends reviewer usage: it runs a review, a resumed re-review, `cite`, and an audit round with a rubric and a two-item checklist against the real `claude` and `codex` CLIs on a disposable repository at low effort. The audit round is the only check that each CLI accepts the schema a checklist extends. `npm run smoke -- codex` or `npm run smoke -- claude` runs one half. Its Codex half leaves a trust entry for the disposable repository in `~/.codex/config.toml`, which is safe to delete.

`npm run smoke:research` is the same for cross-research, and also reads the web: a research round, `check`, a shared follow-up, and a brainstorm, with `codex` and `claude` as seats at low effort. It is the only check that each CLI accepts the research and brainstorm schemas and can search from where it runs. `npm run smoke:research -- codex` names the seats.

The runtime lives in `plugins/cross-review/skills/cross-review/scripts/runtime.mjs` with one backend module per reviewer in `scripts/backends/`, listed in the `cross-review.mjs` entry. Cross-research has its own runtime in `plugins/cross-review/skills/cross-research/scripts/research.mjs`; it runs the same backends through `adapters.mjs`, and `support.mjs` holds its copies of the file, lock, and process helpers that `runtime.mjs` does not export, so a fix to one belongs in both. Its source check parses HTML with parse5, whose files are copied into `scripts/vendor/` beside it as published; `npm run vendor` copies them again from the release that `scripts/vendor-parse5.mjs` names. All of it stays inside the plugin directory because hosts copy an installed plugin out of the repository. Any change under `plugins/` needs a version bump before it ships; see [Update](#update). Keep each `SKILL.md` under 8,000 bytes, which `npm test` enforces: Codex's source cuts an injected skill off there. Where `.git/info/exclude` lists `.claude-*`, as this repository's author's Git template does, `git add` silently skips a new `.claude-plugin/` file, so add one with `git add -f`.

Verify an installed development build without starting a review:

```sh
claude -p --plugin-dir /absolute/path/to/cross-review/plugins/cross-review \
  'Use the cross-review skill to run only the bundled runtime help. Do not run a review. Report the absolute script path it ran.'

codex exec --ephemeral --sandbox read-only --cd /path/to/a/git/repository \
  'Use $cross-review to run only the bundled runtime help. Do not run a review. Report the absolute installed script path.'
```

The first should report a path inside the plugin directory and the second a path under Codex's plugin cache, both with output beginning with `Cross Review`.

## License

MIT, see [LICENSE](LICENSE). The review rubric text adapted from OpenAI Codex is under the Apache License 2.0, and the copies of parse5 and entities are under the MIT and BSD 2-Clause licenses; see [NOTICE](NOTICE).
