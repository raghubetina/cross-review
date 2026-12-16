# Cross Review Runtime Interface

## Reviewers

The reviewer comes first on the command line and is `codex`, `claude`, or `agy`. Each keeps its own sessions and
artifacts, under `tmp/codex_reviews`, `tmp/claude_reviews`, and `tmp/agy_reviews`, so asking one never affects another's
thread.

If the first argument is not a reviewer, a review runs every reviewer that the nearest `.cross-review.json` lists, as
described in [Choosing reviewers in a file](#choosing-reviewers-in-a-file). Without one, the runtime uses the only
reviewer other than the agent it runs inside, and otherwise fails and asks you to name one. It recognizes that agent from the environment, and if it cannot tell, it
treats every reviewer as available. `agy` is never the default: it runs only when named, and only after the user opts
in by setting `CROSS_REVIEW_AGY_AUTH=login`, because Google's FAQ and terms conflict on using a consumer login this way.
Until then the runtime refuses and says so; the choice is the user's, so do not set it for them.

A review by the agent it runs inside is refused, because that agent's own review command already does that job; pass
`--allow-self` to run one anyway, as a fresh conversation. A reviewer cannot start another review: the runtime marks
each reviewer's environment with `CROSS_REVIEW_DEPTH` and refuses, with no override. The mark can only be lost on a
Codex reviewer whose `shell_environment_policy.include_only` leaves it out. A review is also refused when Codex's
sandbox has cut off the network, since a reviewer needs it to reach its API. None of this affects `status`, `result`,
`cite`, `cancel`, or `reset`.

The runtime removes the host agent's session variables and tokens from the reviewer's environment. Your own
configuration, such as `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, and API keys, still reaches it.

## Review scopes

```text
cross-review.mjs <reviewer>                               working tree, current repository
cross-review.mjs <reviewer> working                       staged, unstaged, and untracked work
cross-review.mjs <reviewer> branch [base]                 merge-base-to-HEAD branch change
cross-review.mjs <reviewer> commit [ref]                  one commit, default HEAD
cross-review.mjs <reviewer> range <from>..<to>            explicit two-dot range
cross-review.mjs <reviewer> repo                          whole repository
cross-review.mjs <reviewer> again                         previous scope in the active session
cross-review.mjs <reviewer> new [scope]                   new session, then review
cross-review.mjs <reviewer> reset                         forget active session; retain artifacts
```

Every review result prints its plugin session ID, which is what `--resume-session` takes, and the reviewer's own
conversation ID, which opens that conversation interactively: `codex resume <thread-id>`,
`claude --resume <session-id>`, or `agy --conversation <conversation-id>`.

To resume an exact active session with a new scope after the branch identity changes, including when an exact-commit
review worktree advances to a descendant, pass:

```text
cross-review.mjs <reviewer> --resume-session <session-id> range <prior-head>..<current-head> [-- focus]
```

The selected session must remain active in the same working-tree root and use a clean checkout with a committed
scope (`branch`, `commit`, `range`, or `repo`); working scope and `--include-working` are rejected. It must have a
completed review whose stored scope and HEAD identify the same recorded commit tip, keep that tip as an ancestor of
the current HEAD, and target a new scope whose committed tip equals that HEAD. No other active session may already
own the destination checkout identity. A successful resume follows the current checkout identity. A sibling linked
worktree has separate session storage. Pass the ID again after each
detached HEAD change, and leave that working tree untouched until the resumed review finishes. The runtime samples
its named-or-detached identity, HEAD, and cleanliness before invoking the reviewer and before applying the result;
these samples apply only to explicit `--resume-session` reviews, and cannot detect a transient change restored
between them. Background execution may overlap work in another checkout.

Once a reviewer process starts, any error, timeout, cancellation, worker death, checkout mismatch, malformed result,
or persistence failure that prevents its result from being applied retires the plugin session at its last accepted
scope and HEAD. Cancellation ends continuity. `again` then reports why it cannot resume, while an ordinary review
starts a new isolated session and reports the transition. Review the unapplied delta; optional continuity does not
require a broader replay. `again` normally repeats the selected session's previous scope definition; use an explicit
range for a focused delta. Use `new` when history, review scope, or intended context should not continue. A request
that fails before the reviewer starts, such as `new working` on a clean tree, an unresolvable ref, or a decision on an
unknown id, changes no session. `again` on rewritten history refuses without ending the session, so the next ordinary
review inherits its ledger.

Put custom focus or follow-up feedback after `--`:

```text
cross-review.mjs codex branch main -- Focus on authorization and tenant isolation
cross-review.mjs claude again -- The callback API is intentionally retained for compatibility
```

The runtime also accepts trailing focus text without `--` when unambiguous.

The review request sets priorities within the resolved scope and checkout rules. It can combine a user's words,
a coordinator's summary and an author's assumptions. Keep their sources distinct. A file of review instructions
is trusted as instructions, so put untrusted excerpts in the material under review instead.

A question about credentials alone gives no permission to open a credential file. Clearly identifiable
source such as `app/models/token.rb` stays reviewable. Leave ambiguous files closed and respect omissions
and redactions.

In an ordinary review, a deliberate change that breaks a supported requirement can be a finding. A preference
for a different tradeoff alone does not qualify. Name a material uncertainty and its consequence in residual
risk if the evidence falls short. The host should check it alongside the findings. Residual risk has no finding
id and does not enter the findings ledger.

To add a file's text to the focus, such as a repository's review checklist, pass `--focus-file <path>`:

```text
cross-review.mjs codex range main..HEAD --focus-file docs/review-focus.md -- Also check the importer
```

The runtime reads the file on the host when it prepares the review. A relative path resolves against the current
directory, not `--dir`, and the file may live outside the reviewed repository. A missing or unreadable file fails
before anything is recorded. The reviewer sees the file's text first, labeled with its path, then the `--` text.
The session ledger records the file's path and SHA-256, not its text, and decisions are parsed only from the `--`
text, so a focus file cannot record one. Pass `--focus-file` again on each round that should include it.

## Audits

For a line-by-line audit, such as of generated code, pass a rubric file, a checklist file, or both:

```text
cross-review.mjs codex new repo --background --rubric-file audit/rubric.md --checklist-file audit/checklist.txt
```

`--rubric-file` replaces the built-in rules for what counts as a finding and how severe it is, and with them the
built-in exclusions, such as linter nits and the rule that a change scope reports only what the change introduced;
the rubric restates any it still wants and rates severity as `critical`, `high`, `medium`, and `low`.

`--checklist-file` lists one item per line as `<id> <description>`; blank lines and lines starting with `#` are
skipped. The reviewer returns exactly one verdict per item, with a one-line note: `keep`, `finding`, `confirm`,
`refute`, or `not_applicable`. Each finding names the checklist items it answers, and the runtime derives each
verdict's finding ids from those links. A checklist without a rubric keeps the built-in rubric, for example to
confirm or refute another reviewer's findings listed by id. When a checklist lists another reviewer's findings, prefix
their ids, for example `codex:F-1a2b3c`, so they are not confused with this session's own ids. A prose review
checklist is still focus text for `--focus-file`.

A round with either file also reviews generated files in the resolved scope, which an ordinary review skips. The
artifact directories, `.git`, dependency and vendor trees, and credential files stay off limits, and the reviewer
still writes only to scratch and never commits or pushes.

The runtime reads both files on the host when it prepares the review. A relative path resolves against the current
directory, not `--dir`. A missing or unreadable file, or a checklist with a duplicate id, a line without a
description, or no items, fails before anything is recorded. The session ledger records each file's path and SHA-256,
not its text. Neither file carries over: pass it again on each round that should use it. Start an audit with `new` to
keep it separate from earlier reviews, and start the next ordinary review with `new` too, since a plain round resumes
the audit's conversation and inherits its findings.

The runtime checks the verdicts against the checklist and never fills one in. A verdict or link that copies an item's
listed line instead of its bare id, such as `` `id` `` or `id: description`, counts for that id, and the `Coverage:`
line says how many labels were normalized; a label that fits two ids, such as `a—b: x` when both `a` and `a—b` are
listed, counts for the longer and is reported in the warning. Items without a verdict, verdicts or links naming
unlisted items, an item answered twice, a `finding` verdict no finding links to, and a finding linked to an item
marked `keep` or `not_applicable` become one `Warning:` line and a warning in the artifact. `status` and `result`
print a `Coverage:` line with the count of each verdict and a `Verdicts:` line naming
`<task directory>/<seq>-<scope>.verdicts.json`, which each completed round writes with the checklist, the coverage,
and the verdicts in checklist order; a failed or cancelled round leaves none and prints no `Coverage:` line. The
rendered result ends with a checklist coverage section, and `cite` prints the coverage before the findings. Verdicts
never change a finding's disposition.

## Options

```text
--dir <path>                 target another repository
--focus-file <path>          add a file's text to the review focus; see above
--rubric-file <path>         replace the finding and severity rules for this round; see Audits
--checklist-file <path>      require one verdict per item listed in this file; see Audits
--resume-session <id>        resume this repository's prior active session
--model <model>              select a model; each model keeps its own sessions, see Models
--speed <speed>              codex only: regular, fast, or ultrafast; see Models
--effort <level>             codex: minimal, low, medium, high, xhigh, max, or ultra; claude: low, medium, high,
                             xhigh, or max; default max. agy: low, medium, or high; default medium, and ignored
                             when --model names a model, since its model names carry the level
--capability <mode>          full (default), workspace, or read-only; see below. agy: read-only only
--include-working            add local changes to branch, commit, or range scope
--background                 start a persistent, detached background job
--wait                       run a review in the foreground; with status or result, block until the job ends
--wait-minutes <number>      longest a status or result --wait call blocks; default 5
--timeout-minutes <number>   hard timeout for the reviewer process; default none
--allow-self                 let the agent the runtime runs inside review too; see Reviewers
--host-model <model>         the model of the agent running this, which a list from the file then skips; see
                             Choosing reviewers in a file
--max-budget-usd <amount>    claude only: pass an API billing cap to Claude Code
--older-than <days>          with prune: remove what was last active this long ago; default 30
```

## Models

Each model named with `--model` keeps its own sessions and jobs, in a directory of its own under `models/` inside the
reviewer's artifact directory, so two models of one reviewer never share a conversation: Codex at `gpt-6.2-astra` and
Codex at `gpt-6.2-sol` are two reviewers, each with its own thread and ledger. A review without `--model` keeps the reviewer's
own directory and its default model. So `again`, `reset`, and `status` or `result` without a job ID act on the model
that `--model` names, or on the default model without it; repeat a reviewer's `--model` on every call for it. `again`
for a model with no active session names the models that have one. A job ID or a `--resume-session` ID finds its own
model, and `prune` covers every model, or only the one `--model` names. A session that an earlier version started with
`--model` stays in the reviewer's own directory and goes on without `--model`, at the model it started with, until it
ends.

A model is a plain name, such as `gpt-6.2-astra` or `claude-fable-5-2`: it must start with a letter or digit and hold
no spaces. Its directory is the name itself when that is lowercase letters, digits, dots, and dashes, and otherwise a
lowercase form of it with a hash of the exact name, so names that differ only in case or punctuation stay apart.
Changing the model starts a new conversation; changing `--effort` or `--speed` does not.

`--speed` picks Codex's service tier for the round: `regular` is Codex's default tier, `fast` the one its model list
calls Fast (`priority`), quicker for more of your usage, and `ultrafast` its Ultrafast tier. Without it,
Codex uses its own `service_tier` setting. Codex runs a model that lacks the tier without it, and the result's
`Warning:` line names what it left out. Claude and `agy` take no `--speed`.

## Choosing reviewers in a file

A `.cross-review.json` names the agents that a request naming none of its own uses, so the user need not repeat them:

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

- Each entry holds `agent` (`codex`, `claude`, or `agy`) and optionally `model`, `effort`, and `speed`, checked as
  their command-line options are. An `agy` model carries its effort in its name, as `agy models` lists them. `research`
  is read by cross-research, which uses `review` when no file sets `research`, so one list can serve both; an empty
  `research` list keeps research to its default researchers.
- The runtime looks in the directory it starts from (the current directory, or `--dir`) and every directory above it,
  then the home directory. For each list, the nearest file that sets it wins, so `~/.cross-review.json` holds a default
  and a repository's file overrides one list while the other still comes from `~`. An empty list counts as set: it
  turns the default above it off.
- A review that names no reviewer runs each listed one as if named, with that entry's options, as a background job of
  its own, and prints every job ID; one that cannot start, such as `agy` before the opt-in, prints its error, and the
  rest still start. Listing the agent the runtime runs inside counts as `--allow-self`. Review entries need distinct
  models, since each model keeps one conversation. `--model`, `--effort`, `--speed`, `--allow-self`,
  `--resume-session`, and `--wait` apply to one reviewer, so such a line refuses them; other options, focus, and scope
  reach every reviewer. `again`, `new`, and `reset` without a reviewer also run for each listed one.
- Decisions after `--` go to the reviewer whose active session on the branch holds each finding, and the rest of the
  focus goes to every reviewer, so one `again -- "reject F-1a2b3c: intentional"` reaches only the reviewer that
  reported F-1a2b3c, and a decision naming findings from two reviewers is split between them. Nothing starts when a
  decision names a finding that no listed reviewer holds, or that two hold under the same id, so name the reviewer for
  that one; when decisions, or any other focus with them, come before `--`; when `new` carries decisions, since a new
  session has no findings; or when the decisions cannot be divided as written.
- The agent running the runtime passes its own model with `--host-model`, and a list from the file then skips an entry
  on that model, since that agent's view is already in the conversation. The review prints the skipped entry with
  `Skipped`. Models are compared without case and without a bracketed suffix such as `[1m]`, and a name that `agy`
  gives, in an entry or as the host's own, without the effort it ends in: `gemini-4-neon-high` matches
  `gemini-4-neon-xhigh`, and an `agy` host on `claude-opus-5-5-high` matches a `claude` entry on `claude-opus-5-5`.
  Identical names always match. The runtime tells which agent is the host from the environment, as for
  `--allow-self`, and when it cannot tell, it reads the host's name by the entry's rules. An alias such as `opus`
  matches no full ID, so list full IDs, and an entry without a model is never skipped. Nothing starts when every entry
  is skipped, or when a decision names a finding that a skipped reviewer holds; name that reviewer, with
  `--allow-self` if it is the host's own agent. `reset` still resets every listed reviewer. Any line accepts
  `--host-model`, and where no list applies it does nothing. A host that does not know its exact model ID leaves it
  out, and then nothing is skipped.
- A file that cannot be read, holds an unknown key, or names an unknown agent, effort, or speed fails with its path
  and the entry. A review or research round checks only the list it uses, and `config` checks both.
- The file never sets a capability, so a repository's file cannot widen what a reviewer may do.
- Whether to commit the file is each person's choice: committed, everyone who clones the repository uses it; ignored,
  for example through a global gitignore, it stays yours. An untracked file that Git does not ignore is part of what a
  `working` review sees. A worktree outside the repository's directory, such as Codex's, finds the repository's file
  only when it is committed, and otherwise uses the one in `~`.

`cross-review.mjs config` prints each list, the file it came from, whether Git tracks or ignores that file, and where
it searched.

## Reviewer capabilities

`full` gives the reviewer everything its agent can normally do, including your MCP servers, hooks, and settings; for
Claude, that includes the project settings of the reviewed repository.

`workspace` differs by reviewer. Codex keeps the `workspace-write` sandbox with network access: the checkout, `/tmp`,
and the scratch directory are writable, and `.git` is protected so it cannot commit, stash, or move refs. For Claude
it behaves like `full`, because Claude Code has no OS sandbox in headless mode.

`read-only` uses Codex's read-only sandbox. For Claude it limits built-in tools to Read, Glob, and Grep, denies
anything without a pre-existing permission rule (your MCP tools follow those rules), and loads only your user
settings, so the reviewed repository's own `.claude/settings.json` hooks do not run.

`agy` offers only `read-only`, because a repository's hooks and MCP commands run with no trust prompt wherever `agy`
starts, even under its sandbox. It starts in an empty directory outside the repository, under `--sandbox`, with write
tools denied and file reads granted for the repository and the Git configuration that `git` needs. Since `agy` also
reads `.agents/` from each parent up to the repository root, the runtime refuses to start when the temporary directory
is inside any Git repository; point `TMPDIR` elsewhere. A resumed conversation runs its commands in the directory it
first started in, so each session keeps one directory, `cross-review-agy-<uid>/<session-id>` under `TMPDIR`, emptied
before and after every round; the runtime refuses a parent that is not a directory only you can open. It can read files and run read-only `git`; a write from a
command fails. It cannot run the repository's tests. A turn that stops to ask for approval, or that returns no
structured review, fails rather than counting as an empty review.

Every session has a scratch directory at `<task directory>/scratch/`, ignored by Git and named in the prompt as the
only place inside the repository the reviewer may create files; it persists across rounds. The prompt tells the
reviewer to leave the checkout as found and never commit or push. After the review, on success or failure, the
runtime compares HEAD, refs, the dirty set by content, the staged blobs, newly ignored paths, and the Git config and
hooks, where Git reads them, with what it saw before; any difference becomes a `Warning:` line naming the paths in the result and a warning section in
the artifact. If HEAD moved, the session keeps the pre-review HEAD as its last reviewed commit. An explicit
`--resume-session` review fails instead when the branch identity, HEAD, or cleanliness changed, or another active
session took the destination; other changes, such as a new tag, are warnings.

## What the reviewer receives

A filtered view of the change. Files whose own names match the credential rules in the README are omitted, as is an
untracked file whose content holds a private key or a provider's access key. In a changed file that holds a private
key, every line of the key is replaced with `[redacted]`, located by position in the blob Git compared on each side;
the file is omitted only when its patch does not match both sides line for line, as in a combined diff, or when that
blob cannot be reproduced, as for a working file a clean filter changes or a side over 64 MB. The filter governs what
the runtime sends; the reviewer can still open any file in the repository. Elsewhere such values, JSON web tokens, and passwords in URLs are replaced with `[redacted]`. An untracked symbolic link is named but never followed. The prompt says what was omitted and
redacted, before the change itself. Committed scopes carry the commit log, the
diff stat, and the SHAs. Up to 256 KB and 40 files are inlined (untracked files up to 512 KB each, 2 MB total); a
larger change is summarized and the patch handed over as per-file patch files and the whole diff under
`<task directory>/context/<job-id>/`, taken from the tree the runtime checked, for every reviewer and scope. The
reviewer is never told to fetch a patch with `git`, since Git asked for one path can pair or select files
differently from the diff the runtime checked. A rename travels as a pair, and one into or out of a credential file
name leaves out both sides.

The patch is the one Git shows for the scope: a commit against its first parent, so a clean merge carries what it
brought in, renames as renames, and file names passed to Git literally. `branch` without a base uses `origin/HEAD`'s
branch, or the remote branch when there is no local one. A working review fails before the reviewer starts if the
tree changes between preparing the review and collecting its context.

`status`, `result`, and the artifact print a `Context:` line with the files, bytes of patch, and route the reviewer
received, `Omitted for safety:` and `Redacted:` lines naming the files the filter acted on, and a `Warning:` line when
Git lists changed files that reached the reviewer with no patch.

## Result format

Findings are sorted by severity then confidence. Each shows its id (`F-` plus six hex characters, assigned by the
runtime and shown back to the reviewer in every later round), severity, title, location, flags such as `pre-existing`, `persisting`, `duplicate id`, or `no location
cited`, then the body, the trigger, quoted evidence, confidence, and recommendation. Results end with numbered next
steps and residual risk. The ids are recorded in the session ledger inside `session.json`. With a checklist,
results end with a checklist coverage section; see Audits.

## Decisions

A disposition records how the review treats a finding. It neither identifies who decided nor grants release
approval. The current request appears in the focus block. When the ledger has findings, the prompt can also
include up to ten earlier notes within a shared 4,096-byte limit.

Write a decision at the start of a sentence or line in the `--` focus text, after an
optional list marker such as `-` or `1.`, as `reject F-1a2b3c: reason`, `accept F-...`, `defer F-...`, or
`reopen F-...`; a focus file's text is never read for decisions. An id may be in backticks, one verb may take several
ids joined by commas or `and`, and the reason may follow a colon, a dash, or nothing. A reason runs to the next semicolon or line end, so put each decision on its own line or separate them with
semicolons. A phrase shaped like a decision that the runtime did not record, such as `accept F-...` inside a reason or
after a comma, or `F-1a2b3c: reject`, gets a `Warning:` line naming it, as does a known finding mentioned without a
decision, and the review still runs, so repeat the decision next round if you
meant one. The runtime does not read more into the text because a wrong decision is worse than a missed one. It records
it on the finding before the reviewer starts, so it survives a review that fails or a
session that retires, and shows every prior finding with its observation, disposition, and decision to the reviewer
in each later round. A rejected finding can only come back as a reopen proposal with new evidence; reviewer output
never changes a disposition. A decision on an id the session does not know fails before the reviewer runs. When a
retired session is replaced, or the branch history is rewritten under an active session, the new session inherits
the ledger and says so; `new` starts without it. An id printed with a `resembles` flag folds into the earlier
finding before the next round and stays usable as an alias, unless you have already decided on the earlier finding,
in which case both stay separate for you to decide.

## Job controls

```text
cross-review.mjs <reviewer> status [job-id] [--wait] [--dir <path>]
cross-review.mjs <reviewer> result [job-id] [--wait] [--dir <path>]
cross-review.mjs <reviewer> cite [job-id] [--dir <path>]
cross-review.mjs <reviewer> cancel [job-id] [--dir <path>]
cross-review.mjs <reviewer> prune [--older-than <days>] [--dir <path>]
cross-review.mjs config [--dir <path>]
```

`prune` removes the named reviewer's finished jobs and inactive sessions last active more than 30 days ago, or
`--older-than` days, along with anything an older version of the plugin wrote, which every command otherwise names in
a notice. It never removes an active session, a running job, state it cannot read or that a newer version wrote, or
anything reached through a link. Job controls and `prune` create nothing in a repository
that has never had a review. A mistyped command or reviewer name fails instead of becoming focus text, and `--help`
anywhere before `--` prints the usage.

Job controls look only at the named reviewer's jobs, at the model `--model` names. When no job ID is supplied, operate
on the latest applicable job. Given a job ID, `status`, `result`, `cite`, and `cancel` need no reviewer or model named:
the ID finds both.
With `--wait`, `status` and `result` poll the job until it reaches a terminal status or `--wait-minutes` elapses, then
print it; a still-running job says so, and another `--wait` call keeps waiting. Every job control first settles a job
whose worker has died, as the next review would, and stops the reviewer's process group. `cancel` returns once the
worker has stopped the reviewer, retired the session, and written the cancelled artifact, forcing it after about 20
seconds, and only once nothing the reviewer started is still running; it signals only a worker it can identify by PID
and start time. A reset made during a round survives that round failing, and `new` whose first round fails before
the reviewer starts restores the sessions it replaced. A round's findings appear only once its session has applied it. A result that misses a schema field is shown as
written with a `Warning:` line and records no findings, and a review run with `--wait` that fails prints the job, its
artifact, and any warning before the error.

`cite` prints each finding of a completed job with the lines it cites and three lines of context, read from the
reviewed revision for committed scopes and from the working tree for working, repo, and include-working scopes
(flagged when the tree or HEAD has changed since the review, and noting when the index or the committed version
of the file differs). Without a job ID it picks the latest job for the current checkout, and fails if that checkout has none. A location it cannot
resolve, or one outside the repository, is marked unverifiable. No lines are shown for a credential-looking path or a
link that resolves to one. A private key's lines print as `[redacted]`, and credential-looking values on other printed
lines are redacted. The host uses it to classify findings before relaying
them.

## Important mappings

Put the reviewer first and add `--background` to each review:

- “Review what I have changed” → `working`
- “Review this branch against main” → `branch main`
- “Review the last commit” → `commit HEAD`
- “Review commit abc123” → `commit abc123`
- “Review everything since v1.2” → `range v1.2..HEAD`
- “Review the architecture/codebase” → `repo`
- “Review it again” → `again`
- “Continue session X over only these fixes” → `--resume-session X range PRIOR_HEAD..HEAD`
- “Reject finding F-1a2b3c, it is intentional” → `again -- reject F-1a2b3c: intentional`
- “Use the checklist in docs/review-focus.md” → add `--focus-file docs/review-focus.md`
- “Audit the generated app with rubric R and checklist C” → `new repo --rubric-file R --checklist-file C`
- “Have Claude confirm or refute Codex's findings” → `claude` with `--checklist-file C`, where C lists each finding
  as `codex:F-1a2b3c <claim>`
- “Start over” → `new`
- “Forget that review thread” → `reset`
- “Is the review done?” → `status`, or `result --wait` to block for the result
- “Review with my usual reviewers” → no reviewer, so `.cross-review.json` chooses
- “From now on, review this repository with Astra and Neon” → write the `review` list in the repository's
  `.cross-review.json`, then run `config`
- “Re-review with Sol only” → `codex --model gpt-6.2-sol again`, with the entry's effort and speed
