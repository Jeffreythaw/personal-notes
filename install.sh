#!/bin/zsh
set -euo pipefail

if (( $# > 1 )); then
    print -u2 "Usage: $0 [applications-directory]"
    exit 2
fi

if [[ $(uname -s) != Darwin ]]; then
    print -u2 "Personal Notes requires macOS 13 or later."
    exit 1
fi

macos_version=$(sw_vers -productVersion)
if (( ${macos_version%%.*} < 13 )); then
    print -u2 "Personal Notes requires macOS 13 or later."
    exit 1
fi

if ! xcrun --find swiftc >/dev/null 2>&1; then
    print -u2 "Install Apple's Xcode Command Line Tools using xcode-select --install, then rerun this script."
    exit 1
fi

if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
    print -u2 "Install Node.js and npm, then rerun this script."
    exit 1
fi

source_dir=${0:A:h}
applications=${1:-"$HOME/Applications"}
applications=${applications:A}
installed="$applications/Personal Notes.app"

if [[ -e "$installed" || -L "$installed" ]]; then
    print -u2 "Personal Notes.app already exists at $installed. Move that app aside before reinstalling."
    exit 1
fi

mkdir -p "$applications"
work=$(mktemp -d "$applications/.personal-notes-install.XXXXXXXX")
trap '/usr/bin/find "$work" -depth -delete' EXIT

/bin/zsh "$source_dir/build.sh" "$work"
archives=("$work"/"Personal Notes "*.zip(N))
if (( ${#archives} != 1 )); then
    print -u2 "The local build did not produce a single Personal Notes archive."
    exit 1
fi

ditto -x -k "${archives[1]}" "$work"
staged="$work/Personal Notes.app"
codesign --verify --strict "$staged"

# Reserve the final name without overwriting another installation.
if ! mkdir "$installed"; then
    print -u2 "Could not create $installed. Check for an existing installation and directory permissions."
    exit 1
fi
if ! mv "$staged/Contents" "$installed/Contents"; then
    rmdir "$installed" 2>/dev/null || true
    exit 1
fi

print -r -- "Installed $installed"
