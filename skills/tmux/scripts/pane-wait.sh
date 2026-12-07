#!/usr/bin/env bash
# Poll a tmux pane until its text matches a pattern, or give up after a timeout.
# Works with the bash 3.2 that ships with macOS.
set -u

usage() {
	cat >&2 <<'EOF'
Usage: pane-wait.sh -t <target> -p <pattern> [options]

Waits until the text of a tmux pane matches <pattern> (extended regex).

  -t <target>   tmux target: session, session:window, or session:window.pane (required)
  -p <pattern>  extended regular expression to wait for (required)
  -F            treat the pattern as a fixed string instead of a regex
  -l            match only the last non-empty line (use this to wait for a prompt)
  -L <name>     tmux socket name (same as tmux -L)
  -S <path>     tmux socket path (same as tmux -S)
  -T <seconds>  give up after this many seconds (default 30)
  -i <seconds>  delay between checks, decimals allowed (default 0.5)
  -n <lines>    how many lines of scrollback to search (default 200)

Exit status: 0 when the pattern matched (the matching line is printed),
1 on timeout (the last lines of the pane go to stderr), 2 on usage or tmux errors.
EOF
	exit 2
}

fail() {
	echo "pane-wait: $*" >&2
	exit 2
}

target=""
pattern=""
fixed=0
last_line_only=0
timeout=30
interval=0.5
lines=200
socket_flag=""
socket_value=""

while getopts ":t:p:FlL:S:T:i:n:h" opt; do
	case $opt in
		t) target=$OPTARG ;;
		p) pattern=$OPTARG ;;
		F) fixed=1 ;;
		l) last_line_only=1 ;;
		L) socket_flag="-L"; socket_value=$OPTARG ;;
		S) socket_flag="-S"; socket_value=$OPTARG ;;
		T) timeout=$OPTARG ;;
		i) interval=$OPTARG ;;
		n) lines=$OPTARG ;;
		h) usage ;;
		:) fail "option -$OPTARG needs a value" ;;
		\?) fail "unknown option -$OPTARG (use -h for help)" ;;
	esac
done
shift $((OPTIND - 1))
[ $# -eq 0 ] || fail "unexpected argument: $1"

[ -n "$target" ] || usage
[ -n "$pattern" ] || usage
case $timeout in '' | *[!0-9]*) fail "-T must be a whole number of seconds" ;; esac
case $lines in '' | *[!0-9]*) fail "-n must be a whole number" ;; esac
[ "$lines" -gt 0 ] || fail "-n must be greater than 0"
echo "$interval" | grep -Eq '^([0-9]+(\.[0-9]+)?|\.[0-9]+)$' || fail "-i must be a number of seconds"
echo "$interval" | grep -Eq '^0*(\.0*)?$' && fail "-i must be greater than 0"
command -v tmux >/dev/null 2>&1 || fail "tmux is not installed"

run_tmux() {
	if [ -n "$socket_flag" ]; then
		tmux "$socket_flag" "$socket_value" "$@"
	else
		tmux "$@"
	fi
}

grep_flags="-E"
[ "$fixed" -eq 1 ] && grep_flags="-F"

# Reject an invalid regex up front instead of waiting for the timeout.
printf '' | grep $grep_flags -q -- "$pattern" 2>/dev/null
[ $? -eq 2 ] && fail "invalid pattern: $pattern"

SECONDS=0
while :; do
	if ! text=$(run_tmux capture-pane -p -J -t "$target" -S "-$lines" 2>&1); then
		fail "cannot read pane '$target': $text"
	fi

	haystack=$text
	if [ "$last_line_only" -eq 1 ]; then
		haystack=$(printf '%s\n' "$text" | awk 'NF { last = $0 } END { print last }')
	fi

	if match=$(printf '%s\n' "$haystack" | grep $grep_flags -- "$pattern" | tail -n 1) && [ -n "$match" ]; then
		printf '%s\n' "$match"
		exit 0
	fi

	if [ "$SECONDS" -ge "$timeout" ]; then
		echo "pane-wait: timed out after ${timeout}s waiting for: $pattern" >&2
		echo "--- last lines of $target ---" >&2
		printf '%s\n' "$text" | awk 'NF { n = NR } { line[NR] = $0 } END { s = n - 19; if (s < 1) s = 1; for (i = s; i <= n; i++) print line[i] }' >&2
		exit 1
	fi
	sleep "$interval"
done
