#!/usr/bin/env bash
# Pull the latest Bioversee Pi app from GitHub into /opt/bioversee-pi.
# Usage: sudo bash /opt/bioversee-pi/packaging/update.sh

set -euo pipefail

PREFIX="${BIOVERSEE_PREFIX:-/opt/bioversee-pi}"
export BIOVERSEE_PREFIX="${PREFIX}"
export BIOVERSEE_UPDATE_REPO="${BIOVERSEE_UPDATE_REPO:-MelcherMate/Bioversee}"
export BIOVERSEE_UPDATE_BRANCH="${BIOVERSEE_UPDATE_BRANCH:-master}"
export BIOVERSEE_UPDATE_SUBDIR="${BIOVERSEE_UPDATE_SUBDIR:-raspberry-pi-app}"

if [[ -t 1 ]] && [[ -z "${NO_COLOR:-}" ]]; then
  C_RESET=$'\033[0m' C_BOLD=$'\033[1m' C_TEAL=$'\033[38;5;37m' C_GREEN=$'\033[32m' C_RED=$'\033[31m'
else
  C_RESET="" C_BOLD="" C_TEAL="" C_GREEN="" C_RED=""
fi

if [[ "$(id -u)" -ne 0 ]]; then
  printf "%s✗ Run as root: sudo bash %s%s\n" "${C_RED}" "$0" "${C_RESET}" >&2
  exit 1
fi

BEFORE_VER="$(tr -d '[:space:]' < "${PREFIX}/VERSION" 2>/dev/null || echo "unknown")"
printf "\n%s┌──────────────────────────────────────────────────────────────┐%s\n" "${C_TEAL}" "${C_RESET}"
printf "%s│%s  %sBioversee Edge Studio Updater%s  %s(installed: v%s)%s\n" \
  "${C_TEAL}" "${C_RESET}" "${C_BOLD}" "${C_RESET}" "${C_TEAL}" "${BEFORE_VER}" "${C_RESET}"
printf "%s└──────────────────────────────────────────────────────────────┘%s\n" "${C_TEAL}" "${C_RESET}"

UPDATE_BIN=""
if [[ -x "${PREFIX}/.venv/bin/bioversee-update" ]]; then
  UPDATE_BIN="${PREFIX}/.venv/bin/bioversee-update"
elif command -v bioversee-update >/dev/null 2>&1; then
  UPDATE_BIN="$(command -v bioversee-update)"
else
  printf "%s✗ bioversee-update not found. Run packaging/install.sh first.%s\n" "${C_RED}" "${C_RESET}" >&2
  exit 1
fi

# Prefer --force when available (bypasses stale CDN "already up to date").
# Older installs reject unknown flags — fall back to plain apply.
if "${UPDATE_BIN}" apply --help 2>&1 | grep -q -- '--force'; then
  "${UPDATE_BIN}" apply --force --prefix "${PREFIX}"
else
  "${UPDATE_BIN}" apply --prefix "${PREFIX}"
fi

if [[ -x "${PREFIX}/bin/bioversee-privileged" ]]; then
  "${PREFIX}/bin/bioversee-privileged" restart-agents || true
else
  systemctl try-restart bioversee-agent.service || true
fi
systemctl disable --now bioversee-wizard.service 2>/dev/null || true
rm -f /etc/systemd/system/bioversee-wizard.service
systemctl daemon-reload 2>/dev/null || true

AFTER_VER="$(tr -d '[:space:]' < "${PREFIX}/VERSION" 2>/dev/null || echo "${BEFORE_VER}")"
BRIDGE_STATE="$(systemctl is-active bioversee-agent.service 2>/dev/null || echo "inactive")"
printf "\n%s✓ Update complete%s — version: %sv%s%s · bridge: %s%s\n" \
  "${C_GREEN}${C_BOLD}" "${C_RESET}" "${C_BOLD}" "${AFTER_VER}" "${C_RESET}" "${BRIDGE_STATE}" "${C_RESET}"
printf "  Reopen Bioversee if it was still running.\n\n"
