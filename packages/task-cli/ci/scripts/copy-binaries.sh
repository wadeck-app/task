#!/usr/bin/env bash
# Copies the esbuild bundles into the dist package (task-only script; no Go launcher binary any more).
# Usage: bash packages/task-cli/ci/scripts/copy-binaries.sh (run from repo root)
set -euo pipefail

TASK_DIST_BUNDLE="packages/task-cli/dist-bundle"

cp "$TASK_DIST_BUNDLE/task.cjs"           packages/task-cli-dist/task.cjs
cp "$TASK_DIST_BUNDLE/task-updater.cjs"   packages/task-cli-dist/task-updater.cjs
cp "$TASK_DIST_BUNDLE/task-actor.cjs"     packages/task-cli-dist/task-actor.cjs
cp -r "$TASK_DIST_BUNDLE/app-module"      packages/task-cli-dist/app-module
echo "task artifacts copied"
