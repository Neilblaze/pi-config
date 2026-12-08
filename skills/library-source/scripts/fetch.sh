#!/usr/bin/env bash
# Shallow-clone a git repository into a shared cache, or reuse the cached copy, and print the
# checkout path on stdout. Progress and details go to stderr.
# Works with the bash 3.2 that ships with macOS.
set -u

usage() {
	cat >&2 <<'EOF'
Usage: fetch.sh [--refresh] <repository> [ref]

<repository> can be:
  owner/repo                      (GitHub)
  host/owner/repo                 (for example gitlab.com/group/subgroup/project)
  https://host/owner/repo[.git]   (GitHub /tree/<ref> and /blob/<ref> links are understood)
  git@host:owner/repo.git         (ssh)
  ssh://git@host/owner/repo.git
[ref] is a branch, tag, or full commit hash. Without it, the default branch is used.

--refresh   update an existing cached checkout to the latest remote state

Checkouts live in $PI_SOURCE_CACHE (default $XDG_CACHE_HOME/pi-sources, else
~/.cache/pi-sources), one directory per repository and ref. Treat them as read-only;
other sessions may be reading them.
EOF
	exit 2
}

fail() {
	echo "fetch.sh: $*" >&2
	exit 2
}

refresh=0
while [ $# -gt 0 ]; do
	case $1 in
		--refresh) refresh=1; shift ;;
		-h | --help) usage ;;
		--) shift; break ;;
		-*) fail "unknown option: $1" ;;
		*) break ;;
	esac
done
[ $# -ge 1 ] && [ $# -le 2 ] || usage
spec=$1
ref=${2:-}
command -v git >/dev/null 2>&1 || fail "git is not installed"

# ---- parse the repository spec into host, path, and clone URL ----------------------------
case $spec in *[[:space:]]* | *\\* | *\'* | *\"* | *\`* | *\$* | *\;* | *\|* | *\&*)
	fail "repository contains characters that do not belong in a repository URL: $spec" ;;
esac
spec=${spec%/}
# Normalize the URL styles npm's `repository` field uses.
case $spec in
	git+https://* | git+ssh://*) spec=${spec#git+} ;;
	git://*) spec="https://${spec#git://}" ;;
	github:*) spec=${spec#github:} ;;
esac
host=""
path=""
url=""
case $spec in
	https://*)
		rest=${spec#https://}
		host=${rest%%/*}
		path=${rest#*/}
		[ "$path" != "$rest" ] || fail "missing repository path in $spec"
		case $host in *@*) fail "do not put credentials in the URL; configure git credentials instead" ;; esac
		;;
	ssh://*)
		rest=${spec#ssh://}
		authority=${rest%%/*}
		path=${rest#*/}
		[ "$path" != "$rest" ] || fail "missing repository path in $spec"
		host=${authority#*@}
		;;
	*://* | *::*)
		fail "unsupported URL scheme in $spec (use https or ssh)" ;;
	*@*:*)
		host=${spec#*@}
		host=${host%%:*}
		path=${spec#*:}
		;;
	*/*/*)
		host=${spec%%/*}
		case $host in *.*) ;; *) fail "expected owner/repo or host/owner/repo, got $spec" ;; esac
		path=${spec#*/}
		;;
	*/*)
		host=github.com
		path=$spec
		;;
	*) fail "expected owner/repo, host/owner/repo, or a git URL, got $spec" ;;
esac

# GitHub web links: keep owner/repo, and take the ref from /tree/<ref> or /blob/<ref>.
if [ "$host" = "github.com" ]; then
	case $path in */?*) ;; *) fail "repository path needs at least owner/repo: $spec" ;; esac
	owner=${path%%/*}
	remainder=${path#*/}
	repo=${remainder%%/*}
	extra=""
	[ "$remainder" != "$repo" ] && extra=${remainder#*/}
	if [ -n "$extra" ]; then
		case $extra in
			tree/* | blob/*)
				link_ref=${extra#*/}
				link_ref=${link_ref%%/*}
				if [ -z "$ref" ] && [ -n "$link_ref" ]; then
					ref=$link_ref
					echo "fetch.sh: using ref '$ref' from the link (pass the ref explicitly if the branch name contains '/')" >&2
				fi
				;;
			*) echo "fetch.sh: ignoring '/$extra' after owner/repo" >&2 ;;
		esac
	fi
	path="$owner/$repo"
fi

path=${path%.git}
hostname=${host%%:*}
port=""
[ "$hostname" != "$host" ] && port=${host#*:}

printf '%s\n' "$hostname" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$' ||
	fail "invalid host: $host"
if [ -n "$port" ]; then
	case $port in '' | *[!0-9]*) fail "invalid port in $host" ;; esac
fi

printf '%s\n' "$path" | grep -Eq '^[A-Za-z0-9._~-]+(/[A-Za-z0-9._~-]+)+$' ||
	fail "repository path must look like owner/repo using letters, digits, '.', '_', '~', '-': $path"
case "/$path/" in
	*/./* | */../* | */-*) fail "invalid repository path: $path" ;;
esac

# Rebuild the URL from validated parts so nothing unexpected reaches git.
user=""
case $spec in
	https://*) ;;
	ssh://*)
		user=${authority%@*}
		[ "$user" = "$authority" ] && user=""
		;;
	*@*:*) user=${spec%%@*} ;;
esac
if [ -n "$user" ]; then
	printf '%s\n' "$user" | grep -Eq '^[A-Za-z0-9._][A-Za-z0-9._-]*$' || fail "invalid ssh user in $spec"
fi
case $spec in
	https://*) url="https://$host/$path.git" ;;
	ssh://*) url="ssh://${user:+$user@}$host/$path.git" ;;
	*@*:*) url="$user@$host:$path.git" ;;
	*) url="https://$host/$path.git" ;;
esac

# ---- validate the ref ------------------------------------------------------------------
if [ -n "$ref" ]; then
	# grep checks line by line, so reject line breaks and other whitespace first.
	case $ref in *[[:space:]]*) fail "invalid ref: $ref" ;; esac
	printf '%s\n' "$ref" | grep -Eq '^[A-Za-z0-9._+/-]{1,200}$' || fail "invalid ref: $ref"
	case $ref in
		-* | /* | */ | *//* | *..* | *.lock | *.lock/* | .* | */.*) fail "invalid ref: $ref" ;;
	esac
fi

# ---- cache layout ----------------------------------------------------------------------
cache_root=${PI_SOURCE_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/pi-sources}
host_dir=$hostname
[ -n "$port" ] && host_dir="$hostname-$port"
repo_dir="$cache_root/$host_dir/$path"
# Refs never contain '%' or '@', so this naming cannot collide.
if [ -n "$ref" ]; then
	leaf=$(printf '%s' "$ref" | sed 's#/#%2F#g')
else
	leaf="@default"
fi
dest="$repo_dir/$leaf"

mkdir -p "$repo_dir" || fail "cannot create $repo_dir"

# Never block on a password prompt, and only allow https/ssh transports.
export GIT_TERMINAL_PROMPT=0
[ -z "${GIT_SSH_COMMAND:-}" ] && export GIT_SSH_COMMAND="ssh -o BatchMode=yes"
git_safe() {
	git -c protocol.allow=never -c protocol.https.allow=always -c protocol.ssh.allow=always \
		-c advice.detachedHead=false "$@"
}

describe() {
	git -C "$dest" log -1 --format="%h %cs %s" 2>/dev/null | head -c 200
}

# ---- lock so concurrent runs do not clone into the same place --------------------------
lock="$dest.lock"
tmp=""
have_lock=0
cleanup() {
	[ -n "$tmp" ] && rm -rf "$tmp"
	[ "$have_lock" -eq 1 ] && rmdir "$lock" 2>/dev/null
	return 0
}
trap cleanup EXIT
trap 'exit 130' INT TERM

waited=0
until mkdir "$lock" 2>/dev/null; do
	if [ "$refresh" -eq 0 ] && [ -d "$dest/.git" ]; then
		echo "fetch.sh: cached: $(describe)" >&2
		printf '%s\n' "$dest"
		exit 0
	fi
	if [ "$waited" -ge 300 ]; then
		fail "another fetch has held $lock for 5 minutes; if no fetch is running, remove that directory"
	fi
	[ $((waited % 15)) -eq 0 ] && echo "fetch.sh: waiting for another fetch of $url ..." >&2
	sleep 1
	waited=$((waited + 1))
done
have_lock=1

# ---- reuse or refresh an existing checkout ---------------------------------------------
if [ -d "$dest/.git" ]; then
	if [ "$refresh" -eq 1 ]; then
		echo "fetch.sh: refreshing $dest" >&2
		target=${ref:-HEAD}
		git_safe -C "$dest" fetch --quiet --depth 1 --no-tags origin "$target" ||
			fail "could not fetch '$target' from $url"
		git_safe -C "$dest" reset --quiet --hard FETCH_HEAD || fail "could not update $dest"
		git_safe -C "$dest" clean --quiet -fdx || true
	fi
	echo "fetch.sh: ${ref:-default branch} at $(describe)" >&2
	printf '%s\n' "$dest"
	exit 0
fi
[ -e "$dest" ] && fail "$dest exists but is not a git checkout; remove it and retry"

# ---- fresh clone into a temp dir, then move into place ---------------------------------
tmp=$(mktemp -d "$repo_dir/.clone.XXXXXX") || fail "cannot create a temp dir in $repo_dir"
echo "fetch.sh: cloning $url${ref:+ at $ref} ..." >&2
if [ -z "$ref" ]; then
	git_safe clone --quiet --depth 1 --no-tags -- "$url" "$tmp/src" 2>"$tmp/err" || {
		cat "$tmp/err" >&2
		fail "clone failed (check the name, network access, and credentials for private repositories)"
	}
else
	if ! git_safe clone --quiet --depth 1 --no-tags --branch "$ref" -- "$url" "$tmp/src" 2>"$tmp/err"; then
		# --branch only takes branch and tag names; try the ref as a commit hash.
		rm -rf "$tmp/src"
		if ! { git_safe init --quiet "$tmp/src" &&
			git_safe -C "$tmp/src" remote add origin "$url" &&
			git_safe -C "$tmp/src" fetch --quiet --depth 1 --no-tags origin "$ref" 2>>"$tmp/err" &&
			git_safe -C "$tmp/src" checkout --quiet FETCH_HEAD; }; then
			cat "$tmp/err" >&2
			fail "could not fetch '$ref' from $url (use a branch, a tag, or a full 40-character commit hash)"
		fi
	fi
fi
mv "$tmp/src" "$dest" || fail "could not move the checkout into $dest"
echo "fetch.sh: ${ref:-default branch} at $(describe)" >&2
printf '%s\n' "$dest"
