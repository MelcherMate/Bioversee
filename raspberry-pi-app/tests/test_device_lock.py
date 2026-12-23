"""A PLC installed from the website's PLC wizard keeps the unit chosen there:
`bioversee-pair login` refuses, the desktop app has no device step and no Log
out, and the services that pick a device refuse. A Pi paired by sign-in or by
a device key works as before."""

from __future__ import annotations

import asyncio
import io
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from bioversee_pi import config, pair_cli
from bioversee_pi.devices import DevicesError
from bioversee_pi.wizard import gui, services
from tests import fake_ctk

LOCK = {"plc_id": "PLC-101", "device_tag": "BR-101", "plant_name": "Plant A"}


class TempConfig(unittest.TestCase):
    """config.toml in a temp dir, for both the loader and the pairing writer."""

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        for p in (
            mock.patch.object(config, "CONFIG_DIR", self.dir),
            mock.patch.object(config, "CONFIG_PATH", self.dir / "config.toml"),
            mock.patch.dict(os.environ, {"BIOVERSEE_CONFIG_DIR": str(self.dir)}),
        ):
            p.start()
            self.addCleanup(p.stop)

    def pair(self, device_id: str, *, lock: dict | None = None) -> int:
        """`_pair_async` as the token install (with `lock`) or `--key` (without) runs it."""
        ingest = mock.AsyncMock(
            side_effect=lambda _s, _k, body: (
                {"device_id": device_id, "device_name": f"Unit {device_id}", "device_type": "bioreactor"}
                if body["action"] == "handshake"
                else {"ok": True}
            )
        )
        args = SimpleNamespace(
            key="bvpi_" + "k" * 48,
            device_id=None,
            name=None,
            host="pi-lab",
            platform=None,
            poll_ms=None,
            user="pi",
            supabase_url=None,
            anon_key=None,
            no_restart=True,
            **({"lock": lock} if lock is not None else {}),
        )
        with mock.patch.object(pair_cli, "pi_ingest", ingest), \
                mock.patch.object(pair_cli, "close_ingest_client", mock.AsyncMock()), \
                mock.patch.object(pair_cli, "detect_lan_ip", return_value=None), \
                mock.patch.object(pair_cli, "read_hardware_model", return_value=None), \
                mock.patch("sys.stdout", io.StringIO()):
            return asyncio.run(pair_cli._pair_async(args))


class PairingLockTest(TempConfig):
    def test_token_install_stores_the_lock(self) -> None:
        self.assertEqual(self.pair("dev-1", lock=LOCK), 0)
        cfg = config.load_local_config()
        self.assertEqual(cfg.device_id, "dev-1")
        self.assertTrue(config.is_device_locked(cfg))
        self.assertEqual((cfg.plc_id, cfg.device_tag, cfg.plant_name), ("PLC-101", "BR-101", "Plant A"))
        self.assertIn('device_locked = true', (self.dir / "config.toml").read_text())
        self.assertIn("PLC-101 is connected to BR-101 (Plant A)", config.device_lock_message(cfg))

    def test_saving_from_the_desktop_app_keeps_the_lock(self) -> None:
        self.pair("dev-1", lock=LOCK)
        cfg = config.load_local_config()
        cfg.language = "de"
        config.save_local_config(cfg)
        again = config.load_local_config()
        self.assertTrue(config.is_device_locked(again))
        self.assertEqual(again.device_tag, "BR-101")

    def test_key_for_the_same_unit_keeps_the_lock(self) -> None:
        self.pair("dev-1", lock=LOCK)
        self.assertEqual(self.pair("dev-1"), 0)
        self.assertTrue(config.is_device_locked(config.load_local_config()))

    def test_key_for_another_device_clears_the_lock(self) -> None:
        self.pair("dev-1", lock=LOCK)
        self.assertEqual(self.pair("dev-2"), 0)
        cfg = config.load_local_config()
        self.assertEqual(cfg.device_id, "dev-2")
        self.assertFalse(config.is_device_locked(cfg))
        self.assertIsNone(cfg.plc_id)
        self.assertNotIn("device_tag", (self.dir / "config.toml").read_text())

    def test_new_token_install_moves_the_lock(self) -> None:
        self.pair("dev-1", lock=LOCK)
        self.pair("dev-2", lock={"plc_id": "PLC-101", "device_tag": "BR-102", "plant_name": "Plant A"})
        cfg = config.load_local_config()
        self.assertEqual((cfg.device_id, cfg.device_tag), ("dev-2", "BR-102"))
        self.assertTrue(config.is_device_locked(cfg))

    def test_lock_without_a_key_is_not_a_lock(self) -> None:
        cfg = config.LocalConfig(device_id="dev-1", device_locked=True)
        self.assertFalse(config.is_device_locked(cfg))


class LoginRefusalTest(TempConfig):
    def test_login_refuses_on_a_locked_pi(self) -> None:
        self.pair("dev-1", lock=LOCK)
        err = io.StringIO()
        prompt = mock.Mock(side_effect=AssertionError("must not ask"))
        with mock.patch.object(pair_cli, "_prompt", prompt), mock.patch("sys.stderr", err):
            code = asyncio.run(pair_cli._login_and_pair_async())
        self.assertEqual(code, pair_cli.LOCKED_EXIT)
        self.assertEqual(code, 3)
        self.assertIn("PLC-101 is connected to BR-101 (Plant A)", err.getvalue())
        self.assertIn("new install command in the PLC wizard", err.getvalue())
        prompt.assert_not_called()

    def test_login_works_as_before_on_a_pi_paired_by_sign_in(self) -> None:
        self.pair("dev-1")  # a key, no lock
        prompt = mock.Mock(side_effect=["3", ""])  # paste a key… an empty one
        with mock.patch.object(pair_cli, "_prompt", prompt), \
                mock.patch("sys.stdout", io.StringIO()), mock.patch("sys.stderr", io.StringIO()):
            code = asyncio.run(pair_cli._login_and_pair_async())
        self.assertEqual(code, 2)  # invalid key, but it got that far
        self.assertEqual(prompt.call_count, 2)

    def test_status_shows_the_lock(self) -> None:
        self.pair("dev-1", lock=LOCK)
        out = io.StringIO()
        with mock.patch("sys.stdout", out):
            code = asyncio.run(pair_cli._status_or_doctor())
        self.assertEqual(code, 0)
        self.assertIn("Set up from   : bioversee.com (PLC-101 → BR-101 (Plant A)", out.getvalue())


class ServicesLockTest(TempConfig):
    def setUp(self) -> None:
        super().setUp()
        self.settings = config.AppSettings()

    def test_status_reports_the_lock(self) -> None:
        self.pair("dev-1", lock=LOCK)
        with mock.patch.object(services.auth, "get_access_token", mock.AsyncMock(return_value=None)), \
                mock.patch.object(services.auth, "current_user_email", return_value=None):
            st = asyncio.run(services.status(self.settings))
        local = st["local"]
        self.assertTrue(local["device_locked"])
        self.assertEqual((local["plc_id"], local["device_tag"], local["plant_name"]), ("PLC-101", "BR-101", "Plant A"))

    def test_picking_or_creating_a_device_is_refused(self) -> None:
        self.pair("dev-1", lock=LOCK)
        mint = mock.AsyncMock()
        create = mock.AsyncMock()
        with mock.patch.object(services, "mint_device_key", mint), \
                mock.patch.object(services, "create_device_api", create):
            with self.assertRaises(DevicesError) as picked:
                asyncio.run(services.select_device(self.settings, device_id="dev-9"))
            with self.assertRaises(DevicesError):
                asyncio.run(services.create_device(self.settings, name="Reactor 9"))
        self.assertIn("BR-101 (Plant A)", str(picked.exception))
        mint.assert_not_awaited()
        create.assert_not_awaited()
        self.assertEqual(config.load_local_config().device_id, "dev-1")

    def test_unlocked_pi_can_pick_a_device(self) -> None:
        self.pair("dev-1")
        mint = mock.AsyncMock(return_value={"api_key": "bvpi_" + "n" * 48, "credential_id": "cred-9"})
        with mock.patch.object(services, "mint_device_key", mint), \
                mock.patch.object(services, "pi_ingest", mock.AsyncMock(return_value={})), \
                mock.patch.object(services, "ensure_default_bridge_service", return_value={}):
            asyncio.run(services.select_device(self.settings, device_id="dev-9", device_name="Reactor 9"))
        mint.assert_awaited_once()
        self.assertEqual(config.load_local_config().device_id, "dev-9")


def bare_app(*, has_device: bool = True, signed_in: bool = False, email: str | None = None) -> gui.WizardApp:
    """The desktop app's account and sidebar parts on fake widgets."""
    app = object.__new__(gui.WizardApp)
    app.ctk = fake_ctk
    app.lang = "en"
    app.root = fake_ctk.Root()
    app.user_email = email
    app.step = "account"
    app._lock = None
    app._progress = {"signed_in": signed_in, "has_device": has_device, "service_ready": False, "setup_done": False}
    sidebar = fake_ctk.Widget(app.root)
    app.nav_items = {}
    for idx, name in enumerate(gui.STEPS, start=1):
        row = fake_ctk.Widget(sidebar)
        row.pack()
        app.nav_items[name] = {
            "idx": idx,
            "row": row,
            "badge": fake_ctk.Widget(row, text=str(idx)),
            "title": fake_ctk.Widget(row),
            "hint": fake_ctk.Widget(row),
        }
    app.sidebar_user_lbl = fake_ctk.Widget(app.root)
    app.account_guest = fake_ctk.Widget(app.root)
    app.account_signed_in = fake_ctk.Widget(app.root)
    app.account_signed_title = fake_ctk.Widget(app.account_signed_in)
    app.account_signed_email = fake_ctk.Widget(app.account_signed_in)
    app.account_avatar_circle = fake_ctk.Widget(app.account_signed_in)
    app.account_continue_btn = fake_ctk.Widget(app.account_signed_in, text="Continue to devices →")
    app.account_continue_btn.pack()
    app.account_logout_btn = fake_ctk.Widget(app.account_signed_in, text="Log out")
    app.account_logout_btn.pack()
    return app


LOCKED_LOCAL = {
    "device_id": "dev-1",
    "device_name": "Reactor A",
    "has_api_key": True,
    "device_locked": True,
    "plc_id": "PLC-101",
    "device_tag": "BR-101",
    "plant_name": "Plant A",
}


class DesktopAppLockTest(unittest.TestCase):
    def setUp(self) -> None:
        p = mock.patch("bioversee_pi.auth.current_user_email", return_value=None)
        p.start()
        self.addCleanup(p.stop)

    def test_locked_pi_has_no_device_step(self) -> None:
        app = bare_app(signed_in=True)
        app._apply_lock(LOCKED_LOCAL)
        self.assertFalse(app.nav_items["device"]["row"].winfo_ismapped())
        self.assertEqual(
            [app.nav_items[n]["badge"].cget("text") for n in ("account", "service", "wiring", "done")],
            ["1", "2", "3", "4"],
        )
        self.assertFalse(app._step_reachable("device"))
        self.assertTrue(app._step_reachable("service"))

    def test_account_step_shows_the_plc_and_unit_without_log_out(self) -> None:
        app = bare_app()
        app._apply_lock(LOCKED_LOCAL)
        app._refresh_account_view()
        self.assertEqual(app.account_signed_title.cget("text"), "Set up from bioversee.com")
        body = app.account_signed_email.cget("text")
        self.assertIn("PLC-101 is connected to BR-101 (Plant A)", body)
        self.assertIn("new install command", body)
        self.assertFalse(app.account_logout_btn.winfo_ismapped())
        self.assertEqual(app.account_continue_btn.cget("text"), "Continue →")

    def test_lock_wins_over_a_signed_in_account(self) -> None:
        app = bare_app(signed_in=True, email="mate@example.com")
        app._apply_lock(LOCKED_LOCAL)
        app._refresh_account_view()
        self.assertEqual(app.account_signed_title.cget("text"), "Set up from bioversee.com")
        self.assertFalse(app.account_logout_btn.winfo_ismapped())

    def test_sidebar_names_the_plc_and_unit(self) -> None:
        app = bare_app(email="mate@example.com")
        app._apply_lock(LOCKED_LOCAL)
        app._update_sidebar_account()
        self.assertEqual(app.sidebar_user_lbl.cget("text"), "PLC-101 · BR-101 (Plant A)")

    def test_sign_in_skips_the_device_list(self) -> None:
        app = bare_app()
        app._apply_lock(LOCKED_LOCAL)
        went: list[str] = []
        app._goto_step = went.append  # type: ignore[method-assign]
        app._show = mock.Mock()  # type: ignore[method-assign]
        app._open_device_step()
        self.assertEqual(went, ["service"])
        app._show.assert_not_called()

    def test_log_out_keeps_the_unit(self) -> None:
        app = bare_app(signed_in=True, email="mate@example.com")
        app._apply_lock(LOCKED_LOCAL)
        app._show = mock.Mock()  # type: ignore[method-assign]
        with mock.patch.object(gui.services, "logout") as logout:
            app._logout()
        logout.assert_called_once()
        self.assertTrue(app._progress["has_device"])
        self.assertFalse(app._step_reachable("device"))
        app._show.assert_not_called()

    def test_unlocked_pi_keeps_device_step_and_log_out(self) -> None:
        app = bare_app(signed_in=True, email="mate@example.com")
        app._apply_lock({"device_id": "dev-1", "has_api_key": True})
        self.assertIsNone(app._lock)
        self.assertTrue(app.nav_items["device"]["row"].winfo_ismapped())
        self.assertTrue(app._step_reachable("device"))
        app._refresh_account_view()
        self.assertEqual(app.account_signed_title.cget("text"), "You are logged in")
        self.assertTrue(app.account_logout_btn.winfo_ismapped())

    def test_translations_exist(self) -> None:
        from bioversee_pi.i18n import _STRINGS

        for lang in ("en", "de", "hu"):
            for key in ("locked_title", "locked_body", "locked_sidebar", "locked_settings_hint"):
                self.assertIn(key, _STRINGS[lang], (lang, key))
            self.assertIn("{plc}", _STRINGS[lang]["locked_body"])
            self.assertIn("{unit}", _STRINGS[lang]["locked_body"])


if __name__ == "__main__":
    unittest.main()
