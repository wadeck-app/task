#!/usr/bin/env bash
# Hooks of task for the shared post-publish gates of @wadeck-app/shared-cli (node_modules/@wadeck-app/shared-cli/ci/verify, see its
# README): VERIFY_HOOKS=packages/task-cli/ci/scripts/task-verify-hooks.sh. Sourced by lib.sh, so the helpers (step, run_cli, assert_*,
# fail, last_stdout, last_stderr_file, installed_package_dir, free_port) and $VERSION / $PREVIOUS / $VERIFY_CONFIG_DIR are available.
#
# What these hooks cover that the generic steps do not: the app-core registration (task's updater registers the app-module itself after
# an update, and `cli rollback` after a rollback) and commands that need no project (CI has no project CLI, so no registered project).

# Without this, `task cli register` and the registration after an update would reach the app-core of the machine (port 4850, real
# config folder). The port is one where nothing listens: app-core is "not running" and the SDK leaves a pending registration file.
verify_hook_isolate() {
  export APP_CORE_CONFIG_DIR="$VERIFY_ROOT/app-core"
  mkdir -p "$APP_CORE_CONFIG_DIR"
  export APP_CORE_PORT
  APP_CORE_PORT="$(free_port)"
  # nothing may be published to a real queue from this temp environment
  export QUEUE_SDK_OFF=1
  echo "app-core is not running: APP_CORE_PORT=$APP_CORE_PORT APP_CORE_CONFIG_DIR=$APP_CORE_CONFIG_DIR"
}

stderr_text() { cat "$(last_stderr_file)" 2> /dev/null || true; }

# Functional smoke test of the installed package (verify-install.sh, after the self-check).
verify_hook_install() {
  step "(d1) task cli version names the installed version"
  run_cli cli version || fail "task cli version exited with status $?"
  # "<pkg>: current=<v> latest=<w> (channel: x)" when a newer one exists, "<pkg>@<v> is up to date" when not: the version is in both
  assert_contains "task cli version" "$VERSION" "$(last_stdout)"

  step "(d2) task projects summary needs no project: it says none is registered, exit 0"
  run_cli projects summary || fail "task projects summary exited with status $? (it must work with an empty registry)"
  assert_contains "task projects summary" "no project registered" "$(last_stdout)"

  step "(d3) task strategy help github prints the token guide, exit 0"
  run_cli strategy help github || fail "task strategy help github exited with status $?"
  assert_contains "task strategy help github" "GitHub strategy: create and use the token" "$(last_stdout)"

  step "(d4) a command that needs a project fails with an actionable message (exit 1, names the fix), never silently"
  local status=0
  run_cli list || status=$?
  [ "$status" -eq 1 ] || fail "task list in a folder that is in no project: expected exit 1, got $status"
  assert_contains "task list (stderr)" "no project in scope" "$(stderr_text)"
  assert_contains "task list (stderr)" "project add" "$(stderr_text)"

  step "(d5) the package ships the app-module, and task cli register defers it when app-core is not running"
  local manifest
  manifest="$(installed_package_dir)/app-module/manifest.json"
  assert_file "the packaged manifest of the app-module" "$manifest"
  assert_contains "the packaged manifest of the app-module" "\"id\": \"task\"" "$(cat "$manifest")"
  assert_contains "the packaged manifest of the app-module" "\"version\": \"$VERSION\"" "$(cat "$manifest")"
  run_cli cli register --json || fail "task cli register exited with status $? (it must defer when app-core is not running)"
  # compact JSON: no space after the colon
  assert_contains "task cli register" "\"status\":\"deferred\"" "$(last_stdout)"
  assert_file "the staged copy of the app-module" "$VERIFY_CONFIG_DIR/app-module/$VERSION/manifest.json"
  assert_file "the pending registration for app-core" "$APP_CORE_CONFIG_DIR/modules/task.json"
  run_cli cli unregister --json || fail "task cli unregister exited with status $?"
  [ ! -e "$APP_CORE_CONFIG_DIR/modules/task.json" ] || fail "task cli unregister left the pending registration $APP_CORE_CONFIG_DIR/modules/task.json"
  echo "ok: the pending registration was removed"

  step "(d6) with no app-core config folder at all (app-core not installed), task cli register is skipped: exit 0, nothing created there"
  local missing="$VERIFY_ROOT/no-app-core-installed"
  APP_CORE_CONFIG_DIR="$missing" run_cli cli register --json || fail "task cli register exited with status $? (it must be skipped when app-core is not installed)"
  assert_contains "task cli register" "\"status\":\"skipped\"" "$(last_stdout)"
  [ ! -e "$missing" ] || fail "task cli register created $missing: a machine without app-core must get no app-core folder"
  echo "ok: nothing was written for a missing app-core"
}

# `task cli update` registers the app-module by itself when the shipped module version changed (the updater of the replaced
# version does it, with app-core not running: a pending registration plus the staged copy of the new module).
verify_hook_after_update() {
  step "(h1) the update registered the new app-module (staged copy and pending registration)"
  assert_file "the staged copy of the app-module" "$VERIFY_CONFIG_DIR/app-module/$VERSION/manifest.json"
  assert_file "the pending registration for app-core" "$APP_CORE_CONFIG_DIR/modules/task.json"
}

# `task cli rollback` registers the module of the version it puts back (app-core would otherwise keep the one that was replaced).
verify_hook_after_rollback() {
  step "(h2) the rollback registered the app-module of $PREVIOUS (staged copy)"
  assert_file "the staged copy of the app-module of the restored version" "$VERIFY_CONFIG_DIR/app-module/$PREVIOUS/manifest.json"
  assert_file "the pending registration for app-core" "$APP_CORE_CONFIG_DIR/modules/task.json"
}
