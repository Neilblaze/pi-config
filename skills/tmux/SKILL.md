---
name: tmux
description: Drive interactive terminal programs (REPLs, debuggers like pdb/lldb/gdb, TUIs, dev servers, commands that prompt for input) through a private tmux session, sending keystrokes and reading the screen. Use when a program needs live interaction or must keep running in the background while you work, which plain one-shot bash commands cannot do.
---

# tmux

Run interactive programs inside tmux so you can type into them, read their output, and leave them running between commands.

Use plain bash for anything that runs to completion without input. Reach for tmux only when the program is interactive, long-running, or needs a real terminal.

`SKILL_DIR` below means the directory containing this file.

## Ground rules

- Always use the private server `-L pi-agent`, so you never touch the user's own tmux sessions.
- Give every session a specific name, such as `pyrepl`, `api-server`, or `dbg-parser`. Check that the name is free with `tmux -L pi-agent has-session -t NAME 2>/dev/null` before you create it.
- Kill the sessions you created when you are done, unless the user wants them left running.
- Tell the user how to watch: `tmux -L pi-agent attach -t NAME` (add `-r` for read-only).

## Start a session

Start a shell first, then send the command to it. If the program exits or crashes, its output stays on screen for you to read.

```bash
tmux -L pi-agent new-session -d -s pyrepl -x 200 -y 50 -c "$PWD"
tmux -L pi-agent send-keys -t pyrepl -l 'PYTHON_BASIC_REPL=1 python3 -q'
tmux -L pi-agent send-keys -t pyrepl Enter
SKILL_DIR/scripts/pane-wait.sh -L pi-agent -t pyrepl -l -p '^>>>'
```

- `-x 200 -y 50` gives a wide screen so long lines are not wrapped awkwardly.
- `PYTHON_BASIC_REPL=1` turns off the Python 3.13+ REPL's auto-indent, which mangles pasted multi-line code.

## Send input

- Text: `send-keys -t NAME -l 'text'`. The `-l` flag sends the text literally, so words like `Enter` or `C-c` are not read as key names.
- Keys, sent without `-l`: `Enter`, `Tab`, `Escape`, `C-c` (interrupt), `C-d` (EOF), `Up`, `Down`, `BSpace`.
- Send text and `Enter` as two separate commands, as in the example above.
- For multi-line code, send one line at a time with `Enter` after each. In Python, finish a block with an extra `Enter`.

## Read output

```bash
tmux -L pi-agent capture-pane -p -J -t pyrepl -S -200
```

`-S -200` includes 200 lines of scrollback, and `-J` joins wrapped lines. Read the output after every command instead of assuming it worked.

## Wait for output instead of sleeping

`SKILL_DIR/scripts/pane-wait.sh` polls the pane until a pattern shows up:

```bash
# Wait for the program to be ready for input (prompt on the last line):
SKILL_DIR/scripts/pane-wait.sh -L pi-agent -t pyrepl -l -p '^>>>'
# Wait for a log line anywhere in the recent output, for up to 120 seconds:
SKILL_DIR/scripts/pane-wait.sh -L pi-agent -t api-server -p 'Listening on|ready in' -T 120
```

- It exits 0 and prints the matching line when the pattern appears.
- It exits 1 on timeout and prints the last screen lines to stderr, so you can see what happened.
- It exits 2 for usage errors or a missing session.
- Run `pane-wait.sh -h` for every option. `-F` matches a fixed string, `-n` sets how much scrollback to search, and `-i` sets the polling interval.

Old output can match too. If an earlier prompt or log line would satisfy the pattern, clear the history before sending the next command: `tmux -L pi-agent clear-history -t NAME`. Or use `-l` to look only at the last line.

Typical prompts to wait for, with `-l`:

| Program | Pattern |
|---|---|
| Python | `'^>>>'` |
| pdb | `'^\(Pdb\)'` |
| lldb | `'^\(lldb\)'` |
| gdb | `'^\(gdb\)'` |
| node | `'^>'` |
| psql | `'=[#>]$'` |
| shell | `'[$#%] ?$'` (depends on the user's prompt; check with capture-pane first) |

## Common workflows

**Debugger**: start it with `python3 -m pdb script.py`, `lldb ./binary`, or `gdb ./binary`. Wait for the prompt, then set breakpoints, run, and inspect. Wait for the prompt again after every command.

**Dev server**: start it in its own session, then wait for its ready line. Exercise it from plain bash, for example with `curl`. Check the session's output for errors after each request.

**Program that asks questions**: wait for each question with `pane-wait.sh`, then answer with `send-keys -l` and `Enter`. Never type passwords or secrets yourself; ask the user to attach and type them.

## Clean up

```bash
tmux -L pi-agent kill-session -t pyrepl
tmux -L pi-agent ls 2>/dev/null || true   # anything left?
```

Stop the private server with `tmux -L pi-agent kill-server` only when `ls` shows no sessions at all. Other pi instances may be using sessions on the same server.
