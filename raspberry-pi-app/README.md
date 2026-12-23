# Bioversee Raspberry Pi app

**Version: v2.6.2** (`2.6.2`) — **native desktop setup wizard** (CustomTkinter). Sign in and wire GPIO entirely in the app; control the bioreactor from the Bioversee website.

## Recommended install (from the website)

On the Raspberry Pi, open **Install on this Pi** on the Bioversee site (About → Raspberry Pi, or `/pi-setup`).

1. Tap **Copy install command**
2. Open **Terminal** (Ctrl+Alt+T)
3. Paste (Ctrl+Shift+V) and press Enter
4. Confirm the Install dialog

Then open **Bioversee** from the Desktop or the Applications menu.

## Sign in (in-app only)

- **Email + password** — sign in or create an account in the desktop window
- **Continue with Google** — opens an embedded sign-in window (no system browser)

## What you get

1. **Bioversee desktop wizard**
   - Sign in inside the app
   - Create a device or select one from your profile
   - Live **40-pin GPIO** board (HIGH / LOW / idle) with sensor auto-detect
2. **`bioversee-agent`** (systemd) — reads sensors, applies actuators, talks to `pi-ingest` in the background so the website can control the process

## Plant mode (one controller for the whole plant)

On the website open the plant's **Controllers** tab and press **Add new PLC** (or
**Hardware** on a controller card). The wizard has four steps:

1. **Controller**: PLC ID, the **connected unit** (the PLC's key belongs to it),
   the other units it **controls**, hardware (Raspberry Pi, RevPi Connect / Core /
   Compact, external PLC) and the I/O modules you own.
2. **Wiring**: a suggested channel for every signal of the plant. Move any signal to
   another channel from its list or on the channel board; two signals on one channel,
   or a channel that can't carry the signal, show up as conflicts and block sending.
   Save the result as a named **wiring setup**; any PLC of the plant can use a setup.
3. **Install**: copy the command (it carries a one-time install token, valid 2 h) and
   run it on the controller:
   `curl -fsSL https://www.bioversee.com/downloads/bioversee-pi-setup.sh | sudo bash -s -- --token bvinst_…`
   After the install the shell signs in with the token and pairs the controller with
   the connected unit from step 1; there is nothing to pick on the Pi.
   `sudo bioversee-pair token <token>` runs that step again. The unit is then locked:
   the desktop app has no device step and no Log out, and `bioversee-pair login` refuses.
   To move the PLC to another unit, add a PLC for that unit on the website and run its
   install command on the controller.
4. **Send wiring**: send the plan and switch on **Controller runs this plan**. The
   agent then serves every device of the plant: valves, pumps, compressor, heat
   exchanger and dosing skid from the plant layout, and the reactor outputs from each
   reactor's controls. Heating / cooling, pH dosing and the compressor demand are
   decided on the controller.

### Changing the wiring later (website or Pi, always in sync)

The wiring plan is stored once, in the cloud, on the controller's device. The
website and the Pi both edit that one copy:

- **Website:** Controllers → **Wiring** on a connected PLC opens its wiring
  directly. Move, add or remove signals, press **Send to controller**, check the
  list of changes and confirm.
- **Pi shell:** `bioversee-wiring` (also from the website's Remote Shell):

  ```bash
  bioversee-wiring               # interactive editor
  bioversee-wiring list          # numbered list of every signal
  bioversee-wiring set 3 O_7     # move signal 3 to O_7
  bioversee-wiring swap 3 O_2    # move it and give the other signal its old channel
  bioversee-wiring remove ph     # take a signal out of the wiring
  bioversee-wiring add base      # wire it again (first free channel, or name one)
  ```

  Every change shows a review and asks "Are you sure?" (`--yes` skips the question).

- **Pi desktop app:** Wiring step → **Plant wiring**.

Each save gets a new revision number and records who made it. If the other side
saved in the meantime, the save is refused and you choose: load the new wiring,
or keep your edits and send them on top. A change from the Pi shows up on the
website within a few seconds, and the other way round.

When the controller runs, a wiring change only touches the channels that
change: their outputs switch off while they move, and readings of a moved
sensor pause until its new channel is read. Everything else keeps running.
Sensor readings keep going to the same device and data stream, because a
stream belongs to the signal, not to the channel it is wired to.

- Needs the current `supabase/schema.sql` (or `supabase/changes/plc_setup.sql` on an older
  project), the `pi-install` function and a redeployed `pi-ingest`.
- The plan is stored on the controller's device (`config.plc_plan`), so a plant can run
  several controllers with different plans.
- On a RevPi, name each I/O point in piCtory like the channel name in the plan.
- The **Loop check** table on the website shows every channel live and can drive one
  output for 5 seconds.
- While plant mode is active the manual wiring of the desktop app (below) is not
  scanned; the app keeps it and the controller uses it again when the plan is off.
- Without a state update for 2 minutes all loads switch off.
- Tests: `.venv/bin/python -m unittest discover -s tests -t .`

## Cloud setup (once)

In the Supabase SQL editor, run [`supabase/schema.sql`](../supabase/schema.sql). It includes
the device credentials, plant mode and PLC wizard tables and functions.

On a project set up before the schema was merged, run the missing scripts from
[`supabase/changes/`](../supabase/changes) instead, such as
[`device_credentials_pi.sql`](../supabase/changes/device_credentials_pi.sql) and
[`plc_setup.sql`](../supabase/changes/plc_setup.sql).

Deploy Edge Functions:

```bash
supabase functions deploy mint-device-key
supabase functions deploy pi-ingest --no-verify-jwt
supabase functions deploy pi-install --no-verify-jwt
```

## Manual / developer install

```bash
export BIOVERSEE_SUPABASE_URL="https://YOUR_PROJECT.supabase.co"
export BIOVERSEE_SUPABASE_ANON_KEY="your-anon-key"
sudo -E ./packaging/install.sh
bioversee   # opens the desktop wizard
```

Requires `python3-tk` and WebKitGTK (`gir1.2-webkit2-4.1`) — installed by `install.sh`.

## Updates

```bash
bioversee-update check
sudo bioversee-update apply
```

From the website: open the controller's **Remote Shell** and press **Update Bioversee**.
It checks GitHub and, only if a newer version exists, runs the update in its own
systemd unit, so it finishes even though the bridge restart ends the shell session:

```bash
sudo /opt/bioversee-pi/bin/bioversee-privileged update-start   # prints the unit name
journalctl -u bioversee-update-<timestamp>.service -f           # follow progress
```

Bump `VERSION` when shipping; Pis detect updates from GitHub.

## Develop on a Mac / PC

```bash
cd raspberry-pi-app
python3 -m venv .venv
source .venv/bin/activate
pip install -e .
# macOS: Tk is included with python.org builds
bioversee
```

GPIO probing runs in simulation mode off-Pi.
