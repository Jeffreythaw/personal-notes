#!/bin/zsh
set -eu
source_dir=${0:A:h}
output_dir=${1:-"${source_dir:h}"}
output_dir=${output_dir:A}
version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$source_dir/Info.plist")
archive="$output_dir/WE Notes $version.zip"
work=$(mktemp -d "${TMPDIR:-/tmp}/personal-notes-build.XXXXXXXX")
work=${work:A}
trap '/usr/bin/find "$work" -depth -delete' EXIT

if [[ -e "$archive" ]]; then
    print -u2 "Build output already exists: $archive"
    exit 1
fi

cp "$source_dir"/{package.json,package-lock.json,tsconfig.json,export-table.ts,editor.ts,editor-tools.ts,hook-explanation.ts,code-preview.ts,minimap.ts,wiki-links.ts,markdown-notes.ts,Export.swift,Recovery.swift,Notes.swift,GoogleLogin.swift,Gemini.swift,LocalAI.swift} "$work/"
cp -R "$source_dir/web" "$work/web"
cd "$work"
npm ci --no-audit --no-fund
npm run build

staged="$work/WE Notes.app"
mkdir -p "$staged/Contents/MacOS" "$staged/Contents/Resources"
cp "$source_dir/Info.plist" "$staged/Contents/Info.plist"
cp "$source_dir/smoke.js" "$staged/Contents/Resources/smoke.js"
cp "$source_dir/LICENSE" "$staged/Contents/Resources/LICENSE"
cp "$source_dir/assets/WENotes.icns" "$staged/Contents/Resources/WENotes.icns"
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
swiftc -target "$target" -O "$work/Notes.swift" "$work/LocalAI.swift" "$work/GoogleLogin.swift" "$work/Gemini.swift" "$work/Recovery.swift" "$work/Export.swift" -o "$staged/Contents/MacOS/WENotes"
codesign --force --sign - "$staged"
codesign --verify --strict "$staged"
mkdir -p "$output_dir"
ditto -c -k --norsrc --noextattr --noqtn --keepParent "$staged" "$archive"
