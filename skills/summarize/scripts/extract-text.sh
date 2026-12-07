#!/usr/bin/env bash
# Convert a document (or a URL) to plain text in a temp file and report its size, so long
# documents can be read in chunks instead of being dumped into context.
# Works with the bash 3.2 that ships with macOS.
set -u

usage() {
	cat >&2 <<'EOF'
Usage: extract-text.sh <file-or-url> [output-file]

Writes plain text to [output-file] (default: a new file under $TMPDIR/pi-summarize/)
and prints: the output path, size (chars, words, lines, estimated tokens), and the converter.

Handles: plain text, Markdown, code, CSV/JSON/YAML (copied as is); HTML; PDF (pdftotext,
with "--- page N ---" markers); Word, RTF, ODT (textutil on macOS, else pandoc); EPUB (pandoc).
Other formats work when markitdown is installed. URLs are downloaded first (max 50 MB).

Exit status: 0 ok, 2 usage error or unreadable input, 3 no converter available for this
format, 4 conversion failed or produced no text.
EOF
	exit 2
}

# fail <message> [exit-status]
fail() {
	echo "extract-text: $1" >&2
	exit "${2:-2}"
}

[ $# -ge 1 ] && [ $# -le 2 ] || usage
case $1 in -h | --help) usage ;; esac
input=$1
output=${2:-}

have() { command -v "$1" >/dev/null 2>&1; }

work=$(mktemp -d "${TMPDIR:-/tmp}/extract-text.XXXXXX") || fail "cannot create a temp dir"
trap 'rm -rf "$work"' EXIT

# ---- URLs: download first ------------------------------------------------------------------
content_type=""
case $input in
	http://* | https://*)
		have curl || fail "curl is needed to download URLs"
		download="$work/download"
		content_type=$(curl -fsSL --proto '=http,https' --max-time 60 --max-filesize 52428800 \
			-A "Mozilla/5.0 (compatible; extract-text)" -o "$download" -w '%{content_type}' -- "$input") ||
			fail "download failed: $input"
		source_name=$(printf '%s' "${input%%[?#]*}" | sed 's#/*$##; s#.*/##')
		[ -n "$source_name" ] || source_name="download"
		file=$download
		;;
	*)
		[ -f "$input" ] || fail "not a file: $input"
		[ -r "$input" ] || fail "cannot read: $input"
		source_name=${input##*/}
		file=$input
		# Paths starting with '-' would be read as options by the converters, so make them
		# explicit relative paths. That is why no converter below needs a "--" marker.
		case $file in -*) file="./$file" ;; esac
		;;
esac

# ---- decide the format -----------------------------------------------------------------
ext=$(printf '%s' "$source_name" | sed -n 's/.*\.\([A-Za-z0-9]*\)$/\1/p' | tr 'A-Z' 'a-z')
mime=$(printf '%s' "$content_type" | sed 's/;.*//' | tr 'A-Z' 'a-z')
if [ -z "$mime" ] && have file; then
	mime=$(file --brief --mime-type "$file" 2>/dev/null | head -n 1)
fi

kind=""
case $ext in
	txt | text | md | markdown | rst | adoc | org | csv | tsv | json | jsonl | yaml | yml | toml | ini | cfg | conf | log | xml | tex | \
		py | js | mjs | cjs | ts | tsx | jsx | go | rs | rb | java | kt | swift | c | h | cc | cpp | hpp | cs | php | sh | bash | zsh | sql | css | scss | svelte | vue)
		kind=text ;;
	html | htm | xhtml) kind=html ;;
	pdf) kind=pdf ;;
	doc | docx | rtf | odt | wordml | webarchive) kind=document ;;
	epub) kind=epub ;;
esac
if [ -z "$kind" ]; then
	case $mime in
		text/html | application/xhtml+xml) kind=html ;;
		application/pdf) kind=pdf ;;
		application/vnd.openxmlformats-officedocument.wordprocessingml.document | application/msword | \
			application/rtf | text/rtf | application/vnd.oasis.opendocument.text)
			kind=document ;;
		application/epub+zip) kind=epub ;;
		text/* | application/json | application/xml | application/x-yaml | application/yaml) kind=text ;;
		*) kind=other ;;
	esac
fi
# A URL saved as "page" or "index.php" is usually HTML; trust the server's content type then.
[ "$kind" = text ] && [ "$mime" = "text/html" ] && kind=html

# ---- convert -------------------------------------------------------------------------------
raw="$work/raw.txt"
converter=""

html_fallback() {
	python3 - "$1" <<'PY'
import html.parser, sys

class Text(html.parser.HTMLParser):
    skip = {"script", "style", "noscript", "svg", "head", "template"}
    block = {"p", "div", "br", "li", "tr", "section", "article", "header", "footer",
             "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "table", "ul", "ol"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.depth = 0
        self.out = []

    def handle_starttag(self, tag, attrs):
        if tag in self.skip:
            self.depth += 1
        elif tag in self.block:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in self.skip and self.depth:
            self.depth -= 1
        elif tag in self.block:
            self.out.append("\n")

    def handle_data(self, data):
        if not self.depth:
            self.out.append(data)

with open(sys.argv[1], "rb") as f:
    data = f.read().decode("utf-8", errors="replace")
parser = Text()
parser.feed(data)
lines = (" ".join(line.split()) for line in "".join(parser.out).splitlines())
sys.stdout.write("\n".join(lines) + "\n")
PY
}

case $kind in
	text)
		cat -- "$file" >"$raw" && converter="copy"
		;;
	html)
		if [ "$(uname)" = Darwin ] && have textutil; then
			textutil -convert txt -stdout -format html "$file" >"$raw" 2>/dev/null && converter="textutil"
		fi
		if [ -z "$converter" ] && have pandoc; then
			pandoc -f html -t plain --wrap=none -o "$raw" "$file" 2>/dev/null && converter="pandoc"
		fi
		if [ -z "$converter" ] && have python3; then
			html_fallback "$file" >"$raw" && converter="python html.parser"
		fi
		;;
	pdf)
		if have pdftotext; then
			pdftotext -enc UTF-8 "$file" "$work/pdf.txt" 2>"$work/pdf.err" &&
				awk 'BEGIN { RS = "\f" } { page++; if ($0 ~ /[^[:space:]]/) printf "\n--- page %d ---\n%s\n", page, $0 }' "$work/pdf.txt" >"$raw" &&
				converter="pdftotext"
		else
			fail "no PDF converter: install poppler (brew install poppler) or use the pdf-reader skill" 3
		fi
		;;
	document)
		if [ "$(uname)" = Darwin ] && have textutil; then
			textutil -convert txt -stdout "$file" >"$raw" 2>/dev/null && converter="textutil"
		fi
		if [ -z "$converter" ] && have pandoc && [ "$ext" != doc ]; then
			pandoc -t plain --wrap=none -o "$raw" "$file" 2>/dev/null && converter="pandoc"
		fi
		;;
	epub)
		if have pandoc; then
			pandoc -f epub -t plain --wrap=none -o "$raw" "$file" 2>/dev/null && converter="pandoc"
		fi
		;;
esac
if [ -z "$converter" ] && have markitdown; then
	markitdown "$file" >"$raw" 2>/dev/null && converter="markitdown"
fi
[ -n "$converter" ] || fail "no converter available for '$source_name' (${mime:-unknown type}); install pandoc or markitdown" 3

# ---- tidy, save, and report -----------------------------------------------------------------
if [ -z "$output" ]; then
	out_dir="${TMPDIR:-/tmp}/pi-summarize"
	mkdir -p "$out_dir" || fail "cannot create $out_dir"
	safe=$(printf '%s' "$source_name" | tr -c 'A-Za-z0-9._-' '_' | cut -c1-80)
	output=$(mktemp "$out_dir/${safe:-document}.XXXXXX") || fail "cannot create an output file"
fi
# Drop carriage returns and NUL bytes, squeeze runs of blank lines.
tr -d '\r\000' <"$raw" | cat -s >"$output" || fail "cannot write $output"

chars=$(LC_ALL=en_US.UTF-8 wc -m <"$output" | tr -d ' ')
words=$(wc -w <"$output" | tr -d ' ')
lines=$(wc -l <"$output" | tr -d ' ')
[ "$words" -gt 0 ] || fail "conversion produced no text (for a PDF this usually means scanned pages that need OCR)" 4

echo "path: $output"
echo "chars: $chars  words: $words  lines: $lines  approx_tokens: $((chars / 4))"
echo "converter: $converter${mime:+  type: $mime}"
if [ "$kind" = pdf ] && have pdfinfo; then
	pages=$(pdfinfo "$file" 2>/dev/null | awk '/^Pages:/ { print $2 }')
	if [ -n "$pages" ] && [ "$pages" -gt 0 ] && [ $((words / pages)) -lt 30 ]; then
		echo "warning: only about $((words / pages)) words per page; some pages may be scanned images that need OCR"
	fi
fi
exit 0
