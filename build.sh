#!/bin/zsh
set -eu
source_dir=${0:A:h}
output_dir=${1:-"${source_dir:h}"}
output_dir=${output_dir:A}
archive="$output_dir/Personal Notes 0.1.0.zip"
work=$(mktemp -d "${TMPDIR:-/tmp}/personal-notes-build.XXXXXXXX")
work=${work:A}
trap '/usr/bin/find "$work" -depth -delete' EXIT

if [[ -e "$archive" ]]; then
    print -u2 "Build output already exists: $archive"
    exit 1
fi

cp "$source_dir"/{package.json,package-lock.json,tsconfig.json,editor.ts,Notes.swift} "$work/"
cp -R "$source_dir/web" "$work/web"
cd "$work"
npm ci --no-audit --no-fund
npm run build

staged="$work/Personal Notes.app"
mkdir -p "$staged/Contents/MacOS" "$staged/Contents/Resources"
cp "$source_dir/Info.plist" "$staged/Contents/Info.plist"
cp "$source_dir/smoke.js" "$staged/Contents/Resources/smoke.js"
cp "$source_dir/LICENSE" "$staged/Contents/Resources/LICENSE"
cp -R "$work/web" "$staged/Contents/Resources/web"
npm ls --omit=dev --all --parseable | while IFS= read -r dependency; do
    [[ "$dependency" == "$work/node_modules/"* ]] || continue
    relative=${dependency#"$work/node_modules/"}
    licenses=("$dependency"/(LICENSE|LICENCE|COPYING|NOTICE)*(N))
    if (( ${#licenses} )); then
        license_dir="$staged/Contents/Resources/Licenses/$relative"
        mkdir -p "$license_dir"
        cp "${licenses[@]}" "$license_dir/"
    fi
done
target="$(uname -m)-apple-macos13.0"
swiftc -target "$target" -O "$work/Notes.swift" -o "$staged/Contents/MacOS/PersonalNotes"
codesign --force --sign - "$staged"
codesign --verify --strict "$staged"
mkdir -p "$output_dir"
ditto -c -k --norsrc --noextattr --noqtn --keepParent "$staged" "$archive"
