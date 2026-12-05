#!/usr/bin/env bash
# Generates the ONE package directory of a launcher-less CLI (JS shim + package.json) for npm publish. No platform package, no
# optionalDependencies, no native file. For a CLI that still ships the Go launcher use generate-platform-packages.sh instead.
# Called by CI before the job copies the bundles into packages/<cli>-cli-dist/. Not needed locally.
#
# Usage:
#   bash ci/scripts/generate-dist-package.sh <cli[:extra-file1[:extra-file2]]>...
#
# Examples:
#   bash ci/scripts/generate-dist-package.sh task:app-module/
#   bash ci/scripts/generate-dist-package.sh my-cli
#   bash ci/scripts/generate-dist-package.sh a:extra1.cjs:extra2.cjs b
#
# Each argument is a CLI name optionally followed by extra entries separated by ':'. They are added to the "files" array of the
# package.json (a file such as "worker.cjs" or a folder such as "app-module/").
#
# Output: packages/<cli>-cli-dist/{bin/<cli>.js, package.json}; the package is @<PKG_SCOPE>/<cli>-cli, the bin is <cli>, the
# bundles <cli>.cjs and <cli>-updater.cjs are expected next to the shim after the copy step (listed in "files").
#
# Environment variables:
#   TEMPLATES_DIR   Directory containing bin-shim.js.tmpl. Defaults to <script-dir>/../templates.
#   REGISTRY        npm registry URL (default: https://npm.pkg.github.com/).
#   PKG_SCOPE       npm scope without leading '@' (default: wadeck-app).
#   PLATFORMS       Comma list of the hosts the shim accepts, among win32-x64, darwin-arm64, darwin-x64, linux-x64. REQUIRED (no
#                   default: a new CLI states what it supports). Baked into the shim as {{PLATFORMS}}: any other host is refused
#                   by the shim with "unsupported platform".
#   NODE_ENGINE     engines.node range written in the package.json (default ">=24", the Node of the whole workspace; the shim
#                   runs the bundle with the Node that runs it, so the published package must say which one it needs).
#   INJECT_BUNDLE_OVERRIDE  0 (default) or 1: baked into the shim as {{INJECT_BUNDLE_OVERRIDE}}. On, the shim sets
#                   LAUNCHER_BUNDLE_OVERRIDE=<its own bundle> in the child environment (replaces a value leaked by a parent CLI).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATES_DIR="${TEMPLATES_DIR:-${SCRIPT_DIR}/../templates}"
REGISTRY="${REGISTRY:-https://npm.pkg.github.com/}"
PKG_SCOPE="${PKG_SCOPE:-wadeck-app}"

if [[ -z "${PLATFORMS:-}" ]]; then
  echo "Error: PLATFORMS is not set. Set it to the comma list of supported hosts, e.g. PLATFORMS=win32-x64,darwin-arm64,linux-x64." >&2
  exit 1
fi

check_platform() {
  case "$1" in
    win32-x64|darwin-arm64|darwin-x64|linux-x64) ;;
    *)
      echo "Error: unsupported platform '$1' in PLATFORMS='${PLATFORMS}'. Allowed: win32-x64, darwin-arm64, darwin-x64, linux-x64." >&2
      return 1
      ;;
  esac
}
case "${INJECT_BUNDLE_OVERRIDE:-0}" in
  1|true) INJECT_VALUE="true" ;;
  0|false) INJECT_VALUE="false" ;;
  *) echo "Error: INJECT_BUNDLE_OVERRIDE='${INJECT_BUNDLE_OVERRIDE}' is not 0, 1, true or false." >&2; exit 1 ;;
esac
IFS=',' read -ra PLATFORM_LIST <<< "$PLATFORMS"
for p in "${PLATFORM_LIST[@]}"; do check_platform "$p"; done

if [[ $# -eq 0 ]]; then
  echo "Error: no CLI names provided." >&2
  echo "Usage: $0 <cli[:extra-file1[:extra-file2]]>..." >&2
  exit 1
fi

SHIM_TMPL="${TEMPLATES_DIR}/bin-shim.js.tmpl"
if [[ ! -f "$SHIM_TMPL" ]]; then
  echo "Error: template not found: $SHIM_TMPL" >&2
  echo "Set TEMPLATES_DIR to the directory containing bin-shim.js.tmpl." >&2
  exit 1
fi

# generate_dist <cli> [extra-entry ...]
generate_dist() {
  local cli="$1"
  shift
  local extra_files_json=""
  for f in "$@"; do
    extra_files_json+="		\"${f}\","$'\n'
  done
  local pkg_name="@${PKG_SCOPE}/${cli}-cli"
  local dir="packages/${cli}-cli-dist"
  mkdir -p "$dir/bin"

  # '|' as the sed delimiter: the package name holds a '/'.
  sed -e "s|{{CLI_NAME}}|${cli}|g" -e "s|{{PKG_NAME}}|${pkg_name}|g" -e "s|{{PLATFORMS}}|${PLATFORMS}|g" \
      -e "s|{{INJECT_BUNDLE_OVERRIDE}}|${INJECT_VALUE}|g" \
      "${SHIM_TMPL}" > "$dir/bin/${cli}.js"
  echo "generated $dir/bin/${cli}.js"

  cat > "$dir/package.json" <<PKG
{
	"name": "${pkg_name}",
	"version": "0.0.0",
	"private": false,
	"type": "commonjs",
	"bin": {
		"${cli}": "./bin/${cli}.js"
	},
	"engines": {
		"node": "${NODE_ENGINE:->=24}"
	},
	"files": [
		"bin/",
		"${cli}.cjs",
		"${cli}-updater.cjs",
${extra_files_json}		"package.json"
	],
	"publishConfig": {
		"registry": "${REGISTRY}"
	}
}
PKG
  echo "generated $dir/package.json"
}

# No chmod of the shim: `npm install` makes the `bin` entries executable itself, and artifact transfers drop file modes anyway
# (so no restore step is needed either). The packed smoke runs the installed command, which is what proves it.
for arg in "$@"; do
  # Split on ':' — first field is the CLI name, remaining fields are extra entries
  IFS=':' read -ra parts <<< "$arg"
  cli="${parts[0]}"
  extra_files=("${parts[@]:1}")
  generate_dist "${cli}" "${extra_files[@]+"${extra_files[@]}"}"
done
