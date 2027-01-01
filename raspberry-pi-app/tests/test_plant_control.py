"""Run: python3 -m unittest discover -s tests  (from raspberry-pi-app/)."""

import unittest

from bioversee_pi.agent.plant_control import (
    compute_outputs,
    parse_plan,
    safe_outputs,
)


def row(device_id, key, cls, symbol, agent_name=None, feedback=False, channel="O_1"):
    return {
        "signal_id": f"{device_id}:{key}",
        "device_id": device_id,
        "key": key,
        "agent_name": agent_name or key,
        "cls": cls,
        "symbol": symbol,
        "feedback": feedback,
        "channel_id": channel,
        "module": {"key": "revpi_dio#1", "type": "revpi_dio", "address": None},
    }


def device(did, dtype, name, config=None):
    return {"id": did, "type": dtype, "name": name, "config": config or {}}


def conn(a, ha, b, hb):
    return {
        "source_device_id": a,
        "source_handle": ha,
        "target_device_id": b,
        "target_handle": hb,
    }


class PlantControlTest(unittest.TestCase):
    def setUp(self):
        self.devices = [
            device("br", "bioreactor", "BR-101"),
            device("br2", "bioreactor", "BR-102"),
            device("k1", "pipe_fitting", "K-101", {"kind": "air_compressor"}),
            device("hx", "pipe_fitting", "TCU-101", {"kind": "jacket_utility"}),
            device("hx2", "pipe_fitting", "TCU-102", {"kind": "jacket_utility"}),
            device("dp", "pipe_fitting", "DP-101", {"kind": "dose_utility"}),
            device("v", "pipe_fitting", "FCV-101", {"kind": "valve", "position": 35}),
            device("vold", "pipe_fitting", "FCV-102", {"kind": "valve", "open": False}),
            device("p", "pipe_fitting", "P-101", {"kind": "pump", "running": False}),
            device("ws", "pipe_fitting", "WS-101", {"kind": "water_source"}),
        ]
        self.connections = [
            conn("k1", "outlet", "br", "air"),
            conn("hx", "outlet", "br", "jacket_in"),
            conn("br", "jacket_out", "hx", "inlet"),
            conn("dp", "outlet", "br", "dose"),
            # TCU-102 feeds the second reactor only.
            conn("hx2", "outlet", "br2", "jacket_in"),
        ]
        rows = [
            row("br", "rotor", "ao", "BR101_rotor"),
            row("br", "aerator", "ao", "BR101_aerator"),
            row("br", "warmPump", "do", "BR101_warmPump"),
            row("br", "coldPump", "do", "BR101_coldPump"),
            row("br", "acidPump", "do", "BR101_acidPump"),
            row("br", "basePump", "do", "BR101_basePump"),
            row("k1", "run", "do", "K101_run"),
            row("hx", "enable", "do", "TCU101_enable"),
            row("hx2", "enable", "do", "TCU102_enable"),
            row("dp", "enable", "do", "DP101_enable"),
            row("v", "position", "ao", "FCV101_position"),
            row("vold", "position", "ao", "FCV102_position"),
            row("p", "run", "do", "P101_run"),
            row("ws", "open", "do", "WS101_open"),
            row("br", "temperature", "rtd", "BR101_temperature", "temperature"),
            row("v", "positionFb", "ai", "FCV101_positionFb", "valvePositionFeedback", True),
        ]
        self.points = parse_plan({"rows": rows})

    def state(self, switches=None, sliders=None):
        return {
            "devices": self.devices,
            "connections": self.connections,
            "switches": {"br": switches or {}},
            "sliders": {"br": sliders or {}},
        }

    def run_plant(self, switches=None, sliders=None, readings=None):
        return compute_outputs(self.points, self.state(switches, sliders), readings or {})

    def test_parse_keeps_all_rows_and_flags_feedback(self):
        self.assertEqual(len(self.points), 16)
        fb = [p for p in self.points if p.feedback]
        self.assertEqual([p.symbol for p in fb], ["FCV101_positionFb"])

    def test_parse_drops_bad_and_duplicate_rows(self):
        good = row("br", "rotor", "ao", "A")
        plan = {"rows": [good, good, {"cls": "xx"}, "nope", row("br", "k", "do", "")]}
        self.assertEqual(len(parse_plan(plan)), 1)
        self.assertEqual(parse_plan(None), [])

    def test_idle_plant_outputs_off(self):
        out = self.run_plant().values
        self.assertFalse(out["BR101_warmPump"])
        self.assertFalse(out["K101_run"])
        self.assertEqual(out["BR101_rotor"], 0.0)

    def test_rotor_is_scaled_from_rpm(self):
        out = self.run_plant(sliders={"rotor": 150, "aerator": 40}).values
        self.assertEqual(out["BR101_rotor"], 50.0)
        self.assertEqual(out["BR101_aerator"], 40.0)

    def test_jacket_heats_and_cools_with_deadband(self):
        sw = {"switchJacketPump": True}
        sl = {"temperature_setpoint": 37}
        cold = {("br", "temperature"): 30.0}
        out = self.run_plant(sw, sl, cold)
        self.assertTrue(out.values["BR101_warmPump"])
        self.assertFalse(out.values["BR101_coldPump"])
        self.assertTrue(out.values["TCU101_enable"])
        self.assertFalse(out.values["TCU102_enable"])  # other reactor, no demand
        hot = {("br", "temperature"): 41.0}
        out = self.run_plant(sw, sl, hot)
        self.assertTrue(out.values["BR101_coldPump"])
        near = {("br", "temperature"): 37.2}
        out = self.run_plant(sw, sl, near)
        self.assertFalse(out.values["BR101_warmPump"] or out.values["BR101_coldPump"])
        self.assertFalse(out.values["TCU101_enable"])

    def test_no_temperature_reading_keeps_jacket_off(self):
        out = self.run_plant({"switchJacketPump": True}, {"temperature_setpoint": 37})
        self.assertFalse(out.values["BR101_warmPump"])
        self.assertEqual(out.notes.get("BR101_warmPump"), "no_temperature")

    def test_overheat_blocks_warm_pump(self):
        out = self.run_plant(
            {"switchJacketPump": True},
            {"temperature_setpoint": 99},
            {("br", "temperature"): 61.0},
        )
        self.assertFalse(out.values["BR101_warmPump"])

    def test_dosing_follows_ph_setpoint(self):
        sw = {"switchDoseControl": True}
        sl = {"ph_setpoint": 7.0}
        out = self.run_plant(sw, sl, {("br", "ph"): 8.0})
        self.assertTrue(out.values["BR101_acidPump"])
        self.assertTrue(out.values["DP101_enable"])
        out = self.run_plant(sw, sl, {("br", "ph"): 6.0})
        self.assertTrue(out.values["BR101_basePump"])
        out = self.run_plant(sw, sl, {("br", "ph"): 7.03})
        self.assertFalse(out.values["BR101_acidPump"] or out.values["BR101_basePump"])
        self.assertFalse(out.values["DP101_enable"])

    def test_compressor_runs_only_for_connected_reactor_air_demand(self):
        out = self.run_plant(sliders={"aerator": 30})
        self.assertTrue(out.values["K101_run"])
        out = self.run_plant(sliders={"aerator": 0})
        self.assertFalse(out.values["K101_run"])

    def test_compressor_off_flag_wins(self):
        for d in self.devices:
            if d["id"] == "k1":
                d["config"]["running"] = False
        out = self.run_plant(sliders={"aerator": 80})
        self.assertFalse(out.values["K101_run"])

    def test_dry_tank_stops_rotor_and_warm_pump(self):
        out = self.run_plant(
            {"switchJacketPump": True},
            {"rotor": 200, "temperature_setpoint": 40, "water_level": 3},
            {("br", "temperature"): 20.0},
        )
        self.assertEqual(out.values["BR101_rotor"], 0.0)
        self.assertFalse(out.values["BR101_warmPump"])

    def test_fittings_follow_their_config(self):
        out = self.run_plant().values
        self.assertEqual(out["FCV101_position"], 35.0)
        self.assertEqual(out["FCV102_position"], 0.0)  # legacy closed valve
        self.assertFalse(out["P101_run"])
        self.assertTrue(out["WS101_open"])

    def test_missing_device_is_safe(self):
        self.devices = [d for d in self.devices if d["id"] != "k1"]
        out = self.run_plant(sliders={"aerator": 50})
        self.assertFalse(out.values["K101_run"])
        self.assertEqual(out.notes["K101_run"], "device_missing")

    def test_feedback_points_are_never_driven(self):
        out = self.run_plant().values
        self.assertNotIn("FCV101_positionFb", out)
        self.assertNotIn("BR101_temperature", out)

    def test_closed_valve_blocks_air_path(self):
        self.connections = [
            conn("k1", "outlet", "vold", "inlet"),
            conn("vold", "outlet", "br", "air"),
        ]
        out = self.run_plant(sliders={"aerator": 50})
        self.assertFalse(out.values["K101_run"])
        self.connections = [
            conn("k1", "outlet", "v", "inlet"),
            conn("v", "outlet", "br", "air"),
        ]
        out = self.run_plant(sliders={"aerator": 50})
        self.assertTrue(out.values["K101_run"])

    def test_inline_sensor_passes_utility_demand(self):
        self.devices = [
            *self.devices,
            device("pt1", "pipe_fitting", "PT-101", {"kind": "sensor", "sensorKind": "pressure"}),
            device("tt1", "pipe_fitting", "TT-101", {"kind": "sensor", "sensorKind": "temperature"}),
        ]
        self.connections = [
            conn("k1", "outlet", "pt1", "inlet"),
            conn("pt1", "outlet", "br", "air"),
            conn("hx", "outlet", "tt1", "inlet"),
            conn("tt1", "outlet", "br", "jacket_in"),
            conn("br", "jacket_out", "hx", "inlet"),
        ]
        out = self.run_plant(
            switches={"switchJacketPump": True},
            sliders={"aerator": 60, "temperature_setpoint": 37.0},
            readings={("br", "temperature"): 25.0},
        )
        self.assertTrue(out.values["K101_run"])
        self.assertTrue(out.values["TCU101_enable"])

    def test_process_vessels_follow_switches_and_knobs(self):
        devices = [
            device("cl", "pipe_fitting", "CL-101", {"kind": "clarifier"}),
            device("st", "pipe_fitting", "TK-101", {"kind": "storage_tank", "open": False}),
        ]
        plan = parse_plan(
            {
                "rows": [
                    row("cl", "scraperRun", "do", "CL_RAKE"),
                    row("cl", "sludgeValve", "do", "CL_SLUDGE"),
                    row("cl", "flocMixer", "ao", "CL_FLOC"),
                    row("cl", "open", "do", "CL_OUT"),
                    row("st", "open", "do", "TK_OUT"),
                    row("st", "rotor", "ao", "TK_MIX"),
                    row("st", "cipSpray", "do", "TK_CIP"),
                ]
            }
        )
        state = {
            "devices": devices,
            "connections": [],
            "switches": {"cl": {"sludgeValve": True}, "st": {"cipSpray": True}},
            "sliders": {"cl": {"flocRpm": 30}, "st": {"rotor": 125, "water_level": 60}},
        }
        out = compute_outputs(plan, state, {}).values
        # Rake runs unless switched off; the outlet follows the switch, else the config.
        self.assertTrue(out["CL_RAKE"])
        self.assertTrue(out["CL_SLUDGE"])
        self.assertEqual(out["CL_FLOC"], 50.0)
        self.assertTrue(out["CL_OUT"])
        self.assertFalse(out["TK_OUT"])
        self.assertEqual(out["TK_MIX"], 50.0)
        self.assertTrue(out["TK_CIP"])
        state["switches"]["cl"]["scraperRun"] = False
        state["switches"]["st"]["open"] = True
        state["sliders"]["st"]["water_level"] = 2
        out = compute_outputs(plan, state, {})
        self.assertFalse(out.values["CL_RAKE"])
        self.assertTrue(out.values["TK_OUT"])
        self.assertEqual(out.values["TK_MIX"], 0.0)
        self.assertEqual(out.notes["TK_MIX"], "dry_tank")

    def test_safe_outputs(self):
        safe = safe_outputs(self.points)
        self.assertEqual(safe["BR101_rotor"], 0.0)
        self.assertIs(safe["K101_run"], False)
        self.assertNotIn("BR101_temperature", safe)


if __name__ == "__main__":
    unittest.main()
