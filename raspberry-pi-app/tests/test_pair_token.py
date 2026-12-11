"""`bioversee-pair token`: sign in with the website's install token, pick plant
and device in the shell, then pair with the controller settings from the wizard."""

from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest import mock

from bioversee_pi import pair_cli
from bioversee_pi.devices import DevicesError

TOKEN = "bvinst_" + "a" * 36

LIST_RESPONSE = {
    "ok": True,
    "user_email": "mate@example.com",
    "suggested_plant_id": "plant-2",
    "suggested_device_id": "dev-22",
    "controller": {
        "unit_id": "PLC-102",
        "platform": "revpi_connect",
        "modules": ["revpi_dio", "revpi_dio", "revpi_aio"],
        "protocol": "picontrol",
        "poll_ms": 1000,
    },
    "plants": [
        {
            "id": "plant-1",
            "name": "Lab",
            "devices": [
                {"id": "dev-11", "name": "Reactor A", "type": "bioreactor", "tag": "BR-001", "paired": False},
            ],
        },
        {
            "id": "plant-2",
            "name": "Pilot plant",
            "devices": [
                {"id": "dev-21", "name": "CSTR 1", "type": "bioreactor", "tag": "CSTR-101", "paired": True},
                {"id": "dev-22", "name": "MBR 1", "type": "membrane_bioreactor", "tag": "MBR-201", "paired": False},
            ],
        },
    ],
}


def pair_response(device_id: str, name: str) -> dict:
    return {
        "ok": True,
        "api_key": "bvpi_" + "b" * 48,
        "device_id": device_id,
        "device_name": name,
        "device_type": "bioreactor",
        "controller": LIST_RESPONSE["controller"],
    }


class TokenPairTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.settings = SimpleNamespace(supabase_url="https://x.supabase.co", supabase_anon_key="anon")
        patches = [
            mock.patch.object(pair_cli, "_settings_from_env", return_value=self.settings),
            mock.patch.object(pair_cli, "read_system_hostname", return_value="revpi-test"),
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

    async def test_defaults_pick_the_plant_and_device_from_the_website(self) -> None:
        install = self._install(LIST_RESPONSE, pair_response("dev-22", "MBR 1"))
        with mock.patch("builtins.input", side_effect=["", ""]):
            code = await pair_cli._token_pair_async(token=TOKEN)

        self.assertEqual(code, 0)
        self.assertEqual(install.await_args_list[0].args, (self.settings, TOKEN, {"action": "list"}))
        pair_payload = install.await_args_list[1].args[2]
        self.assertEqual(pair_payload["action"], "pair")
        self.assertEqual(pair_payload["device_id"], "dev-22")
        self.assertEqual(pair_payload["mode"], "replace")
        self.assertIn("revpi-test", pair_payload["label"])

        args = self.pair_async.await_args.args[0]
        self.assertEqual(args.key, "bvpi_" + "b" * 48)
        self.assertEqual(args.device_id, "dev-22")
        self.assertEqual(args.platform, "revpi_connect")
        self.assertEqual(args.modules, ["revpi_dio", "revpi_dio", "revpi_aio"])
        self.assertEqual(args.protocol, "picontrol")
        self.assertEqual(args.poll_ms, 1000)

    async def test_user_can_pick_another_plant_and_device(self) -> None:
        install = self._install(LIST_RESPONSE, pair_response("dev-11", "Reactor A"))
        with mock.patch("builtins.input", side_effect=["1", "1"]):
            code = await pair_cli._token_pair_async(token=TOKEN)

        self.assertEqual(code, 0)
        self.assertEqual(install.await_args_list[1].args[2]["device_id"], "dev-11")

    async def test_paired_device_needs_confirmation(self) -> None:
        install = self._install(LIST_RESPONSE)
        # Plant 2, device 1 (already has a controller, not website-targeted), then cancel.
        with mock.patch("builtins.input", side_effect=["2", "1", "n"]):
            code = await pair_cli._token_pair_async(token=TOKEN)

        self.assertEqual(code, 1)
        self.assertEqual(install.await_count, 1)
        self.pair_async.assert_not_awaited()

    async def test_website_targeted_paired_device_replaces_without_prompt(self) -> None:
        listing = {
            **LIST_RESPONSE,
            "suggested_device_id": "dev-21",
            "replace": True,
            "plants": [
                LIST_RESPONSE["plants"][0],
                {
                    "id": "plant-2",
                    "name": "Pilot plant",
                    "devices": [
                        {
                            "id": "dev-21",
                            "name": "CSTR 1",
                            "type": "bioreactor",
                            "tag": "CSTR-101",
                            "paired": True,
                        },
                    ],
                },
            ],
        }
        install = self._install(
            listing,
            {**pair_response("dev-21", "CSTR 1"), "mode": "replace", "revoked": 1},
        )
        with mock.patch("builtins.input", side_effect=["", ""]):
            code = await pair_cli._token_pair_async(token=TOKEN)

        self.assertEqual(code, 0)
        pair_payload = install.await_args_list[1].args[2]
        self.assertEqual(pair_payload["device_id"], "dev-21")
        self.assertEqual(pair_payload["mode"], "replace")

    async def test_paired_device_can_add_instead_of_replace(self) -> None:
        install = self._install(
            LIST_RESPONSE,
            {**pair_response("dev-21", "CSTR 1"), "mode": "add", "revoked": 0},
        )
        with mock.patch("builtins.input", side_effect=["2", "1", "a"]):
            code = await pair_cli._token_pair_async(token=TOKEN)

        self.assertEqual(code, 0)
        self.assertEqual(install.await_args_list[1].args[2]["mode"], "add")

    async def test_invalid_entries_are_asked_again(self) -> None:
        install = self._install(LIST_RESPONSE, pair_response("dev-22", "MBR 1"))
        with mock.patch("builtins.input", side_effect=["9", "x", "2", "0", "2"]):
            code = await pair_cli._token_pair_async(token=TOKEN)

        self.assertEqual(code, 0)
        self.assertEqual(install.await_args_list[1].args[2]["device_id"], "dev-22")

    async def test_rejects_a_value_that_is_not_an_install_token(self) -> None:
        install = self._install()
        code = await pair_cli._token_pair_async(token="bvpi_notatoken")
        self.assertEqual(code, 2)
        install.assert_not_awaited()

    async def test_expired_token_reports_the_server_message(self) -> None:
        self._install(DevicesError("This install token has expired."))
        with mock.patch("sys.stderr") as err:
            code = await pair_cli._token_pair_async(token=TOKEN)
        self.assertEqual(code, 1)
        written = "".join(call.args[0] for call in err.write.call_args_list)
        self.assertIn("expired", written)
        self.pair_async.assert_not_awaited()

    async def test_closed_stdin_stops_instead_of_looping(self) -> None:
        self._install(LIST_RESPONSE)
        with mock.patch("builtins.input", side_effect=EOFError):
            with self.assertRaises(SystemExit):
                await pair_cli._token_pair_async(token=TOKEN)
        self.pair_async.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
