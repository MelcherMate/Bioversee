"""`bioversee-pair token`: the website's install token names the unit, so the
shell pairs with it without asking for a plant or device."""

from __future__ import annotations

import io
import unittest
from types import SimpleNamespace
from unittest import mock

from bioversee_pi import pair_cli
from bioversee_pi.devices import DevicesError

TOKEN = "bvinst_" + "a" * 36

CONTROLLER = {
    "unit_id": "PLC-102",
    "platform": "revpi_connect",
    "modules": ["revpi_dio", "revpi_dio", "revpi_aio"],
    "protocol": "picontrol",
    "poll_ms": 1000,
}

UNIT = {
    "id": "dev-22",
    "name": "MBR 1",
    "type": "membrane_bioreactor",
    "tag": "MBR-201",
    "paired": False,
    "plant_id": "plant-2",
    "plant_name": "Pilot plant",
}

LIST_RESPONSE = {
    "ok": True,
    "user_email": "mate@example.com",
    "unit": UNIT,
    "controller": CONTROLLER,
    # What pi-install also sends for Pi software before 2.6.2.
    "plants": [{"id": "plant-2", "name": "Pilot plant", "devices": [{k: UNIT[k] for k in ("id", "name", "type", "tag", "paired")}]}],
    "suggested_plant_id": "plant-2",
    "suggested_device_id": "dev-22",
    "replace": True,
}


def pair_response(unit: dict, **extra) -> dict:
    return {
        "ok": True,
        "api_key": "bvpi_" + "b" * 48,
        "device_id": unit["id"],
        "device_name": unit["name"],
        "device_type": unit["type"],
        "unit": unit,
        "controller": CONTROLLER,
        "mode": "replace",
        "revoked": 0,
        **extra,
    }


def no_prompt(*_args, **_kwargs):
    raise AssertionError("the token install must not ask anything")


class TokenPairTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.settings = SimpleNamespace(supabase_url="https://x.supabase.co", supabase_anon_key="anon")
        patches = [
            mock.patch.object(pair_cli, "_settings_from_env", return_value=self.settings),
            mock.patch.object(pair_cli, "read_system_hostname", return_value="revpi-test"),
            mock.patch("builtins.input", side_effect=no_prompt),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.pair_async = mock.AsyncMock(return_value=0)
        p = mock.patch.object(pair_cli, "_pair_async", self.pair_async)
        p.start()
        self.addCleanup(p.stop)

    def _install(self, *responses):
        fake = mock.AsyncMock(side_effect=list(responses))
        p = mock.patch.object(pair_cli, "pi_install", fake)
        p.start()
        self.addCleanup(p.stop)
        return fake

    async def _run(self) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with mock.patch("sys.stdout", out), mock.patch("sys.stderr", err):
            code = await pair_cli._token_pair_async(token=TOKEN)
        return code, out.getvalue(), err.getvalue()

    async def test_pairs_the_unit_from_the_website_without_prompts(self) -> None:
        install = self._install(LIST_RESPONSE, pair_response(UNIT))
        code, out, _err = await self._run()

        self.assertEqual(code, 0)
        self.assertIn("PLC-102 · RevPi Connect · connected to MBR-201 (Pilot plant)", out)
        self.assertIn("can't be changed on this controller", out)
        self.assertNotIn("Your plants", out)
        self.assertEqual(install.await_args_list[0].args, (self.settings, TOKEN, {"action": "list"}))
        pair_payload = install.await_args_list[1].args[2]
        self.assertEqual(pair_payload["action"], "pair")
        self.assertEqual(pair_payload["device_id"], "dev-22")
        self.assertEqual(pair_payload["mode"], "replace")
        self.assertEqual(pair_payload["label"], "revpi-test (MBR-201)")

        args = self.pair_async.await_args.args[0]
        self.assertEqual(args.key, "bvpi_" + "b" * 48)
        self.assertEqual(args.device_id, "dev-22")
        self.assertEqual(args.name, "MBR 1")
        self.assertEqual(args.platform, "revpi_connect")
        self.assertEqual(args.modules, ["revpi_dio", "revpi_dio", "revpi_aio"])
        self.assertEqual(args.protocol, "picontrol")
        self.assertEqual(args.poll_ms, 1000)
        # The Pi keeps the unit the website chose.
        self.assertEqual(
            args.lock, {"plc_id": "PLC-102", "device_tag": "MBR-201", "plant_name": "Pilot plant"}
        )

    async def test_unit_with_a_controller_is_replaced_without_asking(self) -> None:
        unit = {**UNIT, "paired": True}
        self._install({**LIST_RESPONSE, "unit": unit}, pair_response(unit, revoked=1))
        code, out, _err = await self._run()

        self.assertEqual(code, 0)
        self.assertIn("Replacing the controller on MBR-201", out)
        self.assertIn("Revoked 1 previous controller key for MBR-201", out)

    async def test_older_server_without_unit_uses_the_suggested_device(self) -> None:
        listing = {k: v for k, v in LIST_RESPONSE.items() if k != "unit"}
        install = self._install(listing, {k: v for k, v in pair_response(UNIT).items() if k != "unit"})
        code, out, _err = await self._run()

        self.assertEqual(code, 0)
        self.assertIn("connected to MBR-201 (Pilot plant)", out)
        self.assertEqual(install.await_args_list[1].args[2]["device_id"], "dev-22")
        self.assertEqual(self.pair_async.await_args.args[0].lock["plant_name"], "Pilot plant")

    async def test_listing_without_a_unit_stops(self) -> None:
        listing = {**LIST_RESPONSE, "unit": None, "suggested_device_id": None}
        install = self._install(listing)
        code, _out, err = await self._run()

        self.assertEqual(code, 1)
        self.assertIn("new install command in the PLC wizard", err)
        self.assertEqual(install.await_count, 1)
        self.pair_async.assert_not_awaited()

    async def test_server_refusal_is_reported(self) -> None:
        self._install(
            LIST_RESPONSE,
            DevicesError("This install command connects the PLC to MBR-201 (Pilot plant)."),
        )
        code, _out, err = await self._run()

        self.assertEqual(code, 1)
        self.assertIn("Pairing failed: This install command connects the PLC to MBR-201", err)
        self.pair_async.assert_not_awaited()

    async def test_missing_key_in_the_answer_stops(self) -> None:
        self._install(LIST_RESPONSE, {**pair_response(UNIT), "api_key": ""})
        code, _out, err = await self._run()

        self.assertEqual(code, 1)
        self.assertIn("no device key", err)
        self.pair_async.assert_not_awaited()

    async def test_rejects_a_value_that_is_not_an_install_token(self) -> None:
        install = self._install()
        with mock.patch("sys.stderr", io.StringIO()):
            code = await pair_cli._token_pair_async(token="bvpi_notatoken")
        self.assertEqual(code, 2)
        install.assert_not_awaited()

    async def test_expired_token_reports_the_server_message(self) -> None:
        self._install(DevicesError("This install token has expired."))
        code, _out, err = await self._run()
        self.assertEqual(code, 1)
        self.assertIn("expired", err)
        self.pair_async.assert_not_awaited()


class PlcSummaryTest(unittest.TestCase):
    def test_summary_line(self) -> None:
        unit = {"tag": "BR-101", "name": "Reactor A", "plant_name": "Plant A"}
        self.assertEqual(
            pair_cli._plc_summary({"unit_id": "PLC-101", "platform": "raspberry_pi"}, unit),
            "PLC-101 · Raspberry Pi · connected to BR-101 (Plant A)",
        )

    def test_summary_without_tag_or_plant(self) -> None:
        self.assertEqual(
            pair_cli._plc_summary({}, {"name": "Reactor A"}),
            "PLC · auto-detected hardware · connected to Reactor A",
        )


if __name__ == "__main__":
    unittest.main()
