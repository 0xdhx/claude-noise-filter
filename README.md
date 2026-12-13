# claude-noise-filter

`noise` is a mod for [Claude Code](https://claude.com/claude-code) that calms the transcript. A finished edit draws as one line instead of a full diff, edits to the same file share a line, and the rows that say nothing hide. Click a line to open it, click `▴ fold` to close it.

It changes what is drawn and nothing else: what runs, what is stored and what the model reads are untouched.

![The same turn with noise off, then on: five diffs become three lines. A click opens one, a second click folds it.](assets/noise.gif)

<sub>Recorded on Claude Code 2.1.346. The clicks are real; the pointer is drawn on.</sub>

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install noise --marketplace 0xdhx/claude-noise-filter
```

Answer `y` to add the marketplace, then pick a scope. It is active at once. From a shell, the same line is `claude plugin install noise --marketplace 0xdhx/claude-noise-filter`.

The one-line install needs Claude Code 2.1.275 or later. The mod is tested on 2.1.346; mods are a recent feature, and an older build may not load it.

## What it draws

| Row | With noise |
| --- | --- |
| Edit, Write, NotebookEdit | One line: the file and its `+` / `-` counts. Edits to one file with nothing between them are one line for the run. |
| Bash | One line saying what the command did and the file it changed; its output opens on a click. Calls of one tool stack under its name. On a narrow screen the description gives way before the file's name does. |
| Progress notes (the short summaries between tool calls) | Dim, two lines at most. |
| A question Claude asked you | The question, its options numbered, your answer marked. |
| A message from another session or agent | The sender and the whole text, at normal brightness. |
| Tool search, task list and skill rows; the count line of a finished run with no failures | Hidden. |
| The count line of a run with a failure (`Ran 6 shell commands · 1 failed`) | Kept, with each call that failed named under it: `⎿ ✗ Bash Run the probe · exit 3`. |

These always draw as Claude Code draws them: a call that failed or was interrupted, a call still running, and everything in the full view (`ctrl+o`, `--verbose`).

## Controls

- **Click** a folded line to open it. `▴ fold` under the opened rows closes them.
- **`/noise`** opens a panel with a switch for each row kind above, and a text width (full screen, 120, 100 or 80 columns). A reply that holds a table keeps the full width: Claude Code sizes a table to the screen, and no mod can narrow one.
- **`/noise off`** draws everything as Claude Code does. **`/noise calm`** turns it back on. Both are kept across sessions.
- **`/noise status`** says which is in force.

## Turning it off

- For a while: `/noise off`.
- For one launch: start Claude Code with `DHX_MODS_OFF=1` in the environment. It overrides whatever is saved, and the panel and `/noise status` say so.
- For good: `claude plugin disable noise@claude-noise-filter`, or `claude plugin uninstall noise@claude-noise-filter`.

## Limits

- **Clicks need the fullscreen renderer** (`"tui": "fullscreen"` in settings). Without it the lines still fold, but only `ctrl+o` or `/noise off` shows what is under them. The main-screen renderer also has an open repaint bug with any mod that draws rows: [anthropics/claude-code#107623](https://github.com/anthropics/claude-code/issues/107623).
- **Scrolling costs a little more.** Claude Code runs a mod's drawing again on every scroll step ([#104462](https://github.com/anthropics/claude-code/issues/104462)), and a short or hidden row can make a wheel scroll jump ([#102893](https://github.com/anthropics/claude-code/issues/102893)). Neither has been a problem in daily use; both are open.
- **An organization that allows only its own mods refuses this one.** That is a policy setting (`allowManagedModsOnly`), not something a mod can ask around.
- **Diffs a shell command made.** When a Bash call changes files and Claude Code draws those diffs under its output, noise folds them too. Claude Code records such diffs in some sessions and not others, and the field it uses is internal, so where it is absent or changes shape nothing folds and the row draws as usual.
- Tested in tmux on Linux. Other terminals and the desktop app are not measured.

## Neighbours

noise is not the first mod here. [marvang/claude-quiet-diffs](https://github.com/marvang/claude-quiet-diffs) folds the diffs a shell command made by the same means, and predates it.

## Development

```
claude plugin validate .
claude plugin test noise
```

Both run in CI on one pinned Claude Code build; neither needs a login.

This repository is an export. The mod is edited and tested in the author's own source tree (the suite here, a type check, and a check that removing any one guard fails a test), and each commit here is one release of it. Issues are welcome. A pull request is read and applied at the source, so it lands as the next export and not as a merge.

## License

MIT. Built with [Claude Code](https://claude.com/claude-code).
