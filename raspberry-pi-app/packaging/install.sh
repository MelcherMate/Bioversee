#!/usr/bin/env bash
# Install Bioversee Pi desktop app + Website <-> Pi bridge agent on Raspberry Pi OS.
# Usage:
#   cd raspberry-pi-app
#   sudo ./packaging/install.sh

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="${BIOVERSEE_PREFIX:-/opt/bioversee-pi}"
SERVICE_USER="${BIOVERSEE_USER:-${SUDO_USER:-}}"
ENV_DIR="/etc/bioversee"
ENV_FILE="${ENV_DIR}/pi.env"
DEFAULT_SUPABASE_URL="https://duietzxmkepkfqztfrme.supabase.co"
DEFAULT_SUPABASE_ANON_KEY="sb_publishable_aWXEFMXUrGdrWi2Ys8ClkQ_IpQ8wes2"
BIOVERSEE_SUPABASE_URL="${BIOVERSEE_SUPABASE_URL:-${DEFAULT_SUPABASE_URL}}"
BIOVERSEE_SUPABASE_ANON_KEY="${BIOVERSEE_SUPABASE_ANON_KEY:-${DEFAULT_SUPABASE_ANON_KEY}}"
INSTALL_LOG="${TMPDIR:-/tmp}/bioversee-install.log"
APP_VERSION="$(tr -d '[:space:]' < "${ROOT}/VERSION" 2>/dev/null || echo "2.1.0")"

if [[ -t 1 ]] && [[ -z "${NO_COLOR:-}" ]]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_DIM=$'\033[2m'
  C_TEAL=$'\033[38;5;37m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'
else
  C_RESET="" C_BOLD="" C_DIM="" C_TEAL="" C_GREEN="" C_YELLOW="" C_RED=""
fi

step()  { printf "\n%s[%s/%s]%s %s%s%s\n" "${C_TEAL}${C_BOLD}" "$1" "$2" "${C_RESET}" "${C_BOLD}" "$3" "${C_RESET}"; }
info()  { printf "      %s•%s %s\n" "${C_TEAL}" "${C_RESET}" "$1"; }
ok()    { printf "      %s✓%s %s\n" "${C_GREEN}" "${C_RESET}" "$1"; }
warn()  { printf "      %s!%s %s\n" "${C_YELLOW}" "${C_RESET}" "$1"; }
fail()  { printf "      %s✗%s %s\n" "${C_RED}" "${C_RESET}" "$1" >&2; }

run_logged() {
  local label="$1"
  shift
  printf "      %s›%s %s…" "${C_DIM}" "${C_RESET}" "${label}"
  if "$@" >>"${INSTALL_LOG}" 2>&1; then
    printf "\r\033[K      %s✓%s %s\n" "${C_GREEN}" "${C_RESET}" "${label}"
  else
    local rc=$?
    printf "\r\033[K      %s✗%s %s %s(exit %s)%s\n" "${C_RED}" "${C_RESET}" "${label}" "${C_DIM}" "${rc}" "${C_RESET}" >&2
    printf "%s--- Last 25 lines of %s ---%s\n" "${C_DIM}" "${INSTALL_LOG}" "${C_RESET}" >&2
    tail -n 25 "${INSTALL_LOG}" >&2 || true
    return "${rc}"
  fi
}

if [[ "$(id -u)" -ne 0 ]]; then
  fail "Please run as root: sudo $0"
  exit 1
fi

if [[ -z "${SERVICE_USER}" || "${SERVICE_USER}" == "root" ]] || ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  SERVICE_USER="$(logname 2>/dev/null || true)"
fi
if [[ -z "${SERVICE_USER}" || "${SERVICE_USER}" == "root" ]] || ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  SERVICE_USER="$(awk -F: '$3 >= 1000 && $3 < 60000 && $6 ~ /^\/home\// { print $1; exit }' /etc/passwd || true)"
fi
if [[ -z "${SERVICE_USER}" ]] || ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  SERVICE_USER="root"
fi

HW_MODEL="Linux edge controller"
if [[ -r /proc/device-tree/model ]]; then
  HW_MODEL="$(tr -d '\0\n' < /proc/device-tree/model)"
fi

: > "${INSTALL_LOG}"
printf "\n%s┌──────────────────────────────────────────────────────────────┐%s\n" "${C_TEAL}" "${C_RESET}"
printf "%s│%s  %sBioversee Edge Studio Installer%s  %sv%s%s\n" \
  "${C_TEAL}" "${C_RESET}" "${C_BOLD}" "${C_RESET}" "${C_TEAL}" "${APP_VERSION}" "${C_RESET}"
printf "%s└──────────────────────────────────────────────────────────────┘%s\n" "${C_TEAL}" "${C_RESET}"
info "Hardware  : ${HW_MODEL}"
info "Prefix    : ${PREFIX} (service user: ${SERVICE_USER})"
info "Cloud API : ${BIOVERSEE_SUPABASE_URL}"

step 1 6 "Syncing application source to ${PREFIX}"
mkdir -p "${PREFIX}" "${ENV_DIR}"
run_logged "Copying files into ${PREFIX}" rsync -a --delete \
  --exclude '.venv' \
  --exclude '__pycache__' \
  --exclude '*.pyc' \
  --exclude 'bioversee_pi.egg-info' \
  "${ROOT}/" "${PREFIX}/"
chmod 755 "${PREFIX}/packaging/install.sh" "${PREFIX}/packaging/update.sh" 2>/dev/null || true

step 2 6 "Installing OS & edge dependencies"
if command -v apt-get >/dev/null 2>&1; then
  run_logged "Refreshing apt package index" apt-get update -y || warn "apt-get update failed; continuing with cached packages"
  run_logged "Installing core Python, venv & I2C packages" \
    apt-get install -y python3 python3-venv python3-pip i2c-tools \
    || warn "Could not install some core apt packages"
  if [[ "${BIOVERSEE_HEADLESS:-0}" != "1" ]] && [[ -n "${DISPLAY:-}" || -d /usr/share/xsessions || -d /usr/share/wayland-sessions ]]; then
    run_logged "Installing desktop wizard packages (Tk & WebKit2)" \
      apt-get install -y python3-tk gir1.2-webkit2-4.1 \
      || run_logged "Installing fallback WebKit2 packages" \
        apt-get install -y python3-tk gir1.2-webkit2-4.0 \
      || warn "Desktop GUI packages skipped (headless agent unaffected)"
  else
    info "Headless PLC / server OS detected — skipping desktop WebKit packages"
  fi
else
  info "Skipping apt-get (not a Debian/Raspberry Pi OS host)"
fi

step 3 6 "Creating Python virtual environment & installing bioversee-pi"
if [[ ! -d "${PREFIX}/.venv" ]]; then
  run_logged "Creating ${PREFIX}/.venv" python3 -m venv "${PREFIX}/.venv"
else
  ok "Using existing ${PREFIX}/.venv"
fi
run_logged "Upgrading pip in .venv" "${PREFIX}/.venv/bin/pip" install --upgrade pip
run_logged "Installing bioversee-pi package & drivers" \
  bash -c "'${PREFIX}/.venv/bin/pip' install -e '${PREFIX}[pi]' || '${PREFIX}/.venv/bin/pip' install -e '${PREFIX}'"

step 4 6 "Configuring cloud credentials & desktop launcher"
if [[ ! -f "${ENV_FILE}" ]] || [[ -n "${BIOVERSEE_SUPABASE_URL:-}" ]]; then
  cat > "${ENV_FILE}" <<EOF
BIOVERSEE_SUPABASE_URL=${BIOVERSEE_SUPABASE_URL}
BIOVERSEE_SUPABASE_ANON_KEY=${BIOVERSEE_SUPABASE_ANON_KEY}
BIOVERSEE_WIZARD_HOST=127.0.0.1
BIOVERSEE_WIZARD_PORT=8787
EOF
  chmod 644 "${ENV_FILE}"
fi
[[ -f "${ENV_FILE}" ]] && chmod 644 "${ENV_FILE}" || true
ok "Environment written to ${ENV_FILE}"

USER_HOME="$(getent passwd "${SERVICE_USER}" | cut -d: -f6 || true)"
if [[ -n "${USER_HOME}" ]]; then
  mkdir -p "${USER_HOME}/.config/bioversee"
  CONFIG_TOML="${USER_HOME}/.config/bioversee/config.toml"
  if [[ ! -f "${CONFIG_TOML}" ]] || ! grep -q 'supabase_url' "${CONFIG_TOML}" 2>/dev/null; then
    cat > "${CONFIG_TOML}" <<EOF
supabase_url = "${BIOVERSEE_SUPABASE_URL}"
supabase_anon_key = "${BIOVERSEE_SUPABASE_ANON_KEY}"
agent_enabled = false
wiring = []
EOF
    chmod 600 "${CONFIG_TOML}"
    chown "${SERVICE_USER}:${SERVICE_USER}" "${CONFIG_TOML}" || true
  fi
  chown -R "${SERVICE_USER}:${SERVICE_USER}" "${USER_HOME}/.config/bioversee" || true
fi

LAUNCHER="${PREFIX}/bin/bioversee-launch"
mkdir -p "${PREFIX}/bin"
cat > "${LAUNCHER}" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
ENV_FILE="/etc/bioversee/pi.env"
if [[ -r "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ENV_FILE}"
  set +a
fi
exec "/opt/bioversee-pi/.venv/bin/bioversee" "$@"
EOF
sed -i "s|/opt/bioversee-pi|${PREFIX}|g" "${LAUNCHER}" 2>/dev/null || true
chmod 755 "${LAUNCHER}"
ok "Desktop launcher ready at ${LAUNCHER}"

step 5 6 "Installing privileged helper, sudoers & systemd bridge unit"
PRIVILEGED="${PREFIX}/bin/bioversee-privileged"
cp "${PREFIX}/packaging/bioversee-privileged" "${PRIVILEGED}"
chmod 755 "${PRIVILEGED}"
SUDOERS="/etc/sudoers.d/bioversee-pi"
sed "s|SERVICE_USER_PLACEHOLDER|${SERVICE_USER}|g; s|/opt/bioversee-pi|${PREFIX}|g" \
  "${PREFIX}/packaging/sudoers.bioversee" > "${SUDOERS}"
chmod 440 "${SUDOERS}"
if visudo -cf "${SUDOERS}" >/dev/null 2>&1; then
  ok "Passwordless helper policy validated (${SUDOERS})"
else
  warn "sudoers validation failed — removing ${SUDOERS}"
  rm -f "${SUDOERS}"
fi

sed "s/^User=pi$/User=${SERVICE_USER}/; s/^Group=pi$/Group=${SERVICE_USER}/" \
  "${PREFIX}/packaging/bioversee-agent.service" \
  > /etc/systemd/system/bioversee-agent.service
systemctl disable --now bioversee-wizard.service 2>/dev/null || true
rm -f /etc/systemd/system/bioversee-wizard.service
ok "Installed /etc/systemd/system/bioversee-agent.service"

step 6 6 "Installing icons, shortcuts & activating Website <-> Pi bridge"
ICON_48="${PREFIX}/packaging/bioversee-48.png"
ICON_128="${PREFIX}/packaging/bioversee-128.png"
ICON_256="${PREFIX}/packaging/bioversee-256.png"
mkdir -p \
  /usr/share/icons/hicolor/48x48/apps \
  /usr/share/icons/hicolor/128x128/apps \
  /usr/share/icons/hicolor/256x256/apps \
  /usr/share/pixmaps
if [[ -f "${ICON_48}" ]]; then
  cp "${ICON_48}" /usr/share/icons/hicolor/48x48/apps/bioversee.png
  cp "${ICON_48}" /usr/share/pixmaps/bioversee.png
elif [[ -f "${PREFIX}/packaging/bioversee.png" ]]; then
  cp "${PREFIX}/packaging/bioversee.png" /usr/share/pixmaps/bioversee.png
fi
[[ -f "${ICON_128}" ]] && cp "${ICON_128}" /usr/share/icons/hicolor/128x128/apps/bioversee.png
[[ -f "${ICON_256}" ]] && cp "${ICON_256}" /usr/share/icons/hicolor/256x256/apps/bioversee.png
ICON_PATH="/usr/share/pixmaps/bioversee.png"
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f /usr/share/icons/hicolor 2>/dev/null || true
fi

APP_DESKTOP="/usr/share/applications/bioversee.desktop"
cat > "${APP_DESKTOP}" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Bioversee
GenericName=Process control
Comment=Bioversee desktop app for this Raspberry Pi
Exec=${LAUNCHER}
Icon=${ICON_PATH}
Terminal=false
Categories=Science;Utility;
StartupNotify=true
EOF

if [[ -n "${USER_HOME}" && -d "${USER_HOME}" ]]; then
  mkdir -p "${USER_HOME}/Desktop"
  cp "${APP_DESKTOP}" "${USER_HOME}/Desktop/Bioversee.desktop"
  chmod 755 "${USER_HOME}/Desktop/Bioversee.desktop"
  chown "${SERVICE_USER}:${SERVICE_USER}" "${USER_HOME}/Desktop/Bioversee.desktop" || true
  if command -v gio >/dev/null 2>&1; then
    sudo -u "${SERVICE_USER}" gio set "${USER_HOME}/Desktop/Bioversee.desktop" metadata::trusted true 2>/dev/null || true
  fi
  chmod u+x "${USER_HOME}/Desktop/Bioversee.desktop" || true
fi

chown -R "${SERVICE_USER}:${SERVICE_USER}" "${PREFIX}"
mkdir -p "/home/${SERVICE_USER}/.config/bioversee" 2>/dev/null || true
chown -R "${SERVICE_USER}:${SERVICE_USER}" "/home/${SERVICE_USER}/.config/bioversee" 2>/dev/null || true

systemctl daemon-reload 2>/dev/null || true
systemctl enable --now bioversee-agent.service 2>/dev/null || true
BRIDGE_STATE="$(systemctl is-active bioversee-agent.service 2>/dev/null || echo "inactive")"
ok "Website <-> Pi bridge (bioversee-agent.service): ${BRIDGE_STATE}"

printf "\n%s┌──────────────────────────────────────────────────────────────┐%s\n" "${C_GREEN}" "${C_RESET}"
printf "%s│%s  %sBioversee v%s installed successfully!%s\n" "${C_GREEN}" "${C_RESET}" "${C_BOLD}" "${APP_VERSION}" "${C_RESET}"
printf "%s└──────────────────────────────────────────────────────────────┘%s\n" "${C_GREEN}" "${C_RESET}"
info "Launch app  : Applications menu → Bioversee (or Desktop icon)"
info "Bridge unit : bioversee-agent.service (${BRIDGE_STATE})"
info "Update CLI  : sudo ${PREFIX}/bin/bioversee-privileged apply-update"
info "Install log : ${INSTALL_LOG}"
echo
