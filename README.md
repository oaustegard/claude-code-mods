# claude-code-mods

Plugins for Claude Code that run code around the agent's tool calls: they can block a call before it runs, add a note to its result, or put a message in front of the person. They work in the terminal and in the desktop app's Code tab. Each folder is one plugin.

| Mod | What it does |
|---|---|
| [`tripwire`](tripwire/) | Blocks or annotates shell mistakes that recur in Claude Code sessions: whole-disk `find`, long foreground sleep loops, errors hidden by `\| tail`, forgotten background shells |
| [`usage-dollars`](usage-dollars/) | Spend in dollars for today and the month so far against a monthly budget: status line, toast at 80% and 100%, `/spend` |
| [`model-advisor`](model-advisor/) | Classifies a session's first prompt with Jev and, when it needs a stronger model than the session is on, offers to run `/model` and resend it |
| [`effort-escalator`](effort-escalator/) | Moves each turn's effort to what the work needs, up or down from the session's default: Jev rates each prompt before the turn starts, and repeated tool failures tell the model to invoke the `escalating-effort` skill. The model ends a moved turn's reply with a line saying so |

The hook API these mods use is marked early access in Claude Code's own type declarations and can change between releases. Those declarations were written by Claude Code 2.1.286, the version tripwire was developed against.

## Layout

A mod folder holds `.claude-plugin/plugin.json`, `hooks/hooks.json` naming one module, the module itself, and `types/index.d.ts` when the mod keeps state. Claude Code generates `.claude-plugin/types/` the first time it loads a mod, so that directory is not in the repo.

## Enabling

List each mod folder, `:`-separated, in the `env` block of `~/.claude/settings.json`. Claude Code reads this variable only from user settings, never from a project's:

```json
"env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/claude-code-mods/tripwire" }
```

Interactive sessions watch the folder and reload on save. To check a change before committing it:

```bash
claude plugin validate tripwire
```

## tripwire

Tripwire was built from 17 local session transcripts: 546 Bash calls. Each rule below answers a mistake that appears in them more than once. A rule can block a call before it runs, add a note the model reads after the result, or show the person a toast or a status line.

| Rule | Kind | Evidence (replayed on the transcripts) |
|---|---|---|
| `find` over `/`, `~`, `$HOME` or `/Users/<name>` with no `-maxdepth` | block | 5 calls, each moved to the background automatically and left running past the end of the task |
| foreground loop whose `sleep` totals more than 120s (an unbounded `while`/`until` with sleep ≥ 5 counts; `timeout N` caps the total) | block | 35 calls; the person's reaction to one: "what on earth is taking so long?" |
| error text in output whose pipeline ends in `tail`/`head` and exits 0 | note | 20 of 233 such calls |
| zsh glob abort, macOS has no `timeout`, `gh pr create` without `--head`, `gh pr view --json merged` | note | one fix line each |
| background shells still open | status line, plus a toast at turn end | "what are the 5 shells that are open still doing?" |
| foreground call running longer than 5 minutes | status line, then a toast | a 51-minute foreground Agent call |

The replay applies the same patterns the rules use to the Bash calls in those transcripts. The counts describe one person's sessions, so another machine will see different numbers.

`# tripwire:allow` in a command lets a block through when the person asked for exactly that. `/tripwire` lists the counts for the current session and for all sessions (kept in the plugin store) and the open background tasks. The counts show whether a rule still fires, and a rule that never trips is a candidate for deletion.

## usage-dollars

Books each session's cost (`$.session.usage().cost.usd`, what `/cost` totals) into a per-day ledger in the plugin store, shared by every session on the machine. The status line shows `$1.20 today · $34.10/$100.00 month (34%)`, a toast fires once at 80% and once at 100% of the budget, and `/spend` prints the same figures plus what remains. Per-conversation spend is not shown: the default donut chart button covers it.

Set the budget in the config menu (`monthlyBudgetUsd`, default 100, 0 hides it). The ledger starts when the mod is first loaded, so earlier spend is not counted, and a resumed session's past cost is not re-booked.

## model-advisor

The first-prompt model advisor from `oaustegard/claude-workspace` (`scripts/model_advisor.py`), rebuilt as a mod. The hook version guessed the session's model from the CLI's argv and could only block the prompt and ask the person to switch and resend by hand. The mod reads the model with `$.session.model()`. On a confident upgrade it holds the prompt and offers three buttons above the prompt box: *Switch to Opus 5.5 and send* (it runs `/model opus` and resends), *Send on Sonnet 5.5*, or *Edit*, which puts the text back in the box. `/advisor switch` and `/advisor send` do the same from the keyboard, and plain `/advisor` lists the recent decisions.

The rules are the hook's: upgrades only, fired at 75% confidence. A prompt that only points at the work (`Resume 71afa1b8`) makes no call, and only the first prompt of a fresh session is classified, since a switch after the first turn re-reads the whole context at full price. A prompt from a phone or the web (the Remote Control bridge), or one carrying an attachment, is never held. It runs, and the model is told to quote the advice and give the substantive work to a subagent on the stronger model. `#no-advice` in a prompt skips it. A Routine or SDK session (`CLAUDE_CODE_ENTRYPOINT` `remote_trigger*`/`sdk*`) is never advised, and `MODEL_ADVISOR=off` turns it off. Any classifier failure lets the prompt through.

The classifier is Jev, a hosted decision model that returns a probability for each option it is given, reached through TypeSafe (`TYPESAFE_API_KEY`) or the Cloudflare AI Gateway (`CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_GATEWAY_ID`), read from the environment. With neither present the mod does nothing. Options: `autoSwitch` switches and resends without asking; `downgrade` also suggests cheaper tiers; `quiet` hides the one-line verdict the status line otherwise shows when it stays silent.

The mod exports `MODEL_ADVISOR_MOD=1`, and the workspace hook stands down when it sees that, so loading both advises once. `hooks/advice.ts` carries the tier table and criteria, and `scripts/model_advisor.py` has a copy that must change with it.

## effort-escalator

Sets each turn's reasoning effort from how hard its prompt's work is and which model the session runs, instead of running every turn at the session's default. Jev, a hosted classifier that returns a probability for each option it is given (the one `model-advisor` uses), rates each prompt as `trivial`, `routine`, `moderate` or `hard`. The rating describes the work, so it is the same on every model. The mod reads the session's model from Claude Code and looks the rating up in the `EFFORT` table in `effort-escalator/hooks/policy.ts`, which gives the effort that model needs for that work. Effort runs `low`, `medium`, `high`, `xhigh`, `max`. This copy of the table must change with the code:

| model | trivial | routine | moderate | hard |
|---|---|---|---|---|
| Fable | low | low | medium | high |
| Opus (and any model not listed) | low | medium | high | xhigh |
| Sonnet | low | medium | xhigh | max |
| Haiku | medium | high | xhigh | max |

`trivial` is one step with nothing to work out: an answer already in the conversation, a one-fact lookup, one named command, a one-line change the prompt spells out. A go-ahead or "continue" for work with several steps is `routine`, not `trivial`. When Jev's probabilities for `trivial` and `routine` together reach the 0.8 bar described below but neither does alone, the turn counts as `routine`.

Only Opus's `routine`, `moderate` and `hard` levels have been evaluated, by comparing the mod's moves with 169 past turns hand-labelled with the effort they needed ([model-router results](https://github.com/oaustegard/experiments/blob/main/model-router/RESULTS.md)). Routine work on Opus runs at `medium` because, on 2026-12-16, go-aheads for multi-step work that ran at `low` were done carelessly. The other rows assume Fable needs less reasoning than Opus for the same work, and Sonnet and Haiku more; they have not been measured.

A Claude Code on the web (CCotw) session runs at `high` whatever the `effortLevel` setting says (measured 2026-12-15), so in CCotw on Opus the mod lowers trivial and routine turns, leaves moderate ones at `high` and raises hard ones.

Claude Code applies an effort change only to a request that carries new input, such as a prompt or a skill's text. A level set on a request whose only new input is tool results does not take effect. So the mod moves a turn at two points:

- **At the prompt.** Each prompt that starts a turn goes to Jev with the end of the previous reply. When one rating gets 0.8 or more and its level on this model differs from the session's default, the turn's first request goes out at that level, and the turn keeps it to the end. With no confident rating, a default below the model's routine level is lifted to it. The mod learns the default from the first request of the first turn it sees and follows `/effort` or the app's effort picker after that. Until it has seen the default, it only ever raises a request above the level the request arrives at, so the first prompt of a session, or of a resumed one, is never lowered. Jev answers in 100–500 ms.
- **Mid-turn.** A note on a tool result cannot change the effort, so after two failed tool calls in a turn the mod did not raise, the next tool result carries a note telling the model to invoke the `escalating-effort` skill, whose `effort: xhigh` frontmatter takes effect from the next request. The skill lives in oaustegard/claude-workspace (`.claude/skills/escalating-effort`); in a project without it the note has nothing to invoke. A permission denial does not count as a failure. The model can also invoke the skill on its own judgment.

The person can override the rating. The same call to Jev asks a second question: does the message ask for more or less effort than usual? At 0.8 or more for `more` ("we need to try harder on this", "that's sloppy, go again properly") the turn is rated `hard` on its model (`xhigh` on Opus, `high` on Fable) and is raised to that level if the default is below it. At 0.8 or more for `less` ("don't overthink it, just bump the version") it is rated one grade below Jev's rating, or `trivial` when Jev gave no confident rating, and is lowered to that level if the default is above it. `#effort <level>` (`low`, `medium`, `high`, `xhigh` or `max`) sets that exact level in either direction, even on a session's first prompt; the mod then skips the Jev call, and the turn gets no mid-turn note.

Some prompts are not rated, and their turns keep the default: slash commands, prompts Claude Code inserts itself, prompts delivered into a turn that is already running, and prompts containing `#no-escalate`. `EFFORT_ESCALATOR=off` turns the mod off.

In a headless session, one whose `CLAUDE_CODE_ENTRYPOINT` starts with `sdk` or `remote_trigger` (`claude -p`, the SDK, and Routines, Claude Code's scheduled tasks), the mod does nothing, so a script that asks for `--effort low` gets `low`.

In a terminal the status line shows each request's effort. The Claude app does not show a cloud session's mod output, so whenever a turn is moved the mod asks the model to end its reply with a line that says so. The arrow is `↑` for a raise, `↓` for a lowering and `→` for an `#effort` level set before the default is known. The text in parentheses gives the reason:

- `opus hard, Jev 0.91`: Jev's rating on the session's model
- `opus, asked for more effort, Jev 0.99`: the person asked for more or less
- `opus unrated, lifted to medium`: no confident rating, default below the routine level
- `#effort high`: the person's exact level
- `skill`: the `escalating-effort` skill ran mid-turn

The mod reaches Jev with `TYPESAFE_API_KEY`, or through a Cloudflare AI Gateway with `CF_ACCOUNT_ID` and `CF_API_TOKEN` (`CF_GATEWAY_ID` optional). With neither, or if Jev fails, the turn stays at the default. Each decision and each moved request is logged to `/tmp/effort-escalator.log`. The mod keeps its state in memory, so when Claude Code reloads the mod in the middle of a turn (after a save to its files), that turn's move is lost.
