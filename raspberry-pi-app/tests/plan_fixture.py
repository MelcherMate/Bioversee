"""A wiring plan as the website sends it (RevPi Connect: one DIO + one AIO module)."""

from __future__ import annotations

import copy
from typing import Any

DIO = {"key": "revpi_dio#1", "type": "revpi_dio", "address": None}
AIO = {"key": "revpi_aio#1", "type": "revpi_aio", "address": None}


def _row(signal_id: str, device: str, key: str, cls: str, channel: str, module: dict[str, Any], tag: str, label: str, feedback: bool = False) -> dict[str, Any]:
    return {
        "signal_id": signal_id,
        "device_id": device,
        "key": key,
        "agent_name": key,
        "cls": cls,
        "symbol": f"{tag.replace('-', '')}_{key}",
        "feedback": feedback,
        "channel_id": channel,
        "module": dict(module),
        "tag": tag,
        "label": label,
    }


def sample_plan(*, active: bool = True, revision: int = 4) -> dict[str, Any]:
    return copy.deepcopy(
        {
            "version": 1,
            "active": active,
            "platform": "revpi_connect",
            "anchor_device_id": "anchor",
            "updated_at": "2026-12-11T10:00:00+00:00",
            "revision": revision,
            "updated_by": "web",
            "setup_id": "setup-1",
            "setup_name": "PLC-101 wiring",
            "rows": [
                _row("br:warmPump", "br", "warmPump", "do", "O_1", DIO, "BR-101", "Warm water pump"),
                _row("br:coldPump", "br", "coldPump", "do", "O_2", DIO, "BR-101", "Cold water pump"),
                _row("br:acidPump", "br", "acidPump", "do", "O_3", DIO, "BR-101", "Acid dosing pump"),
                _row("br:rotor", "br", "rotor", "ao", "AO1", AIO, "BR-101", "Stirrer speed"),
                _row("br:ph", "br", "ph", "ai", "AI1", AIO, "BR-101", "pH"),
                _row("br:temperature", "br", "temperature", "rtd", "RTD1", AIO, "BR-101", "Temperature"),
            ],
            "modules": [
                {
                    "key": "revpi_dio#1",
                    "type": "revpi_dio",
                    "label": "RevPi DIO #1",
                    "address": None,
                    "fixed": False,
                    "channels": [
                        *({"id": f"O_{i}", "terminal": f"O_{i}", "classes": ["do"]} for i in range(1, 15)),
                        *({"id": f"I_{i}", "terminal": f"I_{i}", "classes": ["di"]} for i in range(1, 15)),
                    ],
                },
                {
                    "key": "revpi_aio#1",
                    "type": "revpi_aio",
                    "label": "RevPi AIO #1",
                    "address": None,
                    "fixed": False,
                    "channels": [
                        *({"id": f"AI{i}", "terminal": f"AI {i}", "classes": ["ai"]} for i in range(1, 5)),
                        *({"id": f"AO{i}", "terminal": f"AO {i}", "classes": ["ao"]} for i in range(1, 3)),
                        *({"id": f"RTD{i}", "terminal": f"RTD {i}", "classes": ["rtd"]} for i in range(1, 3)),
                    ],
                },
            ],
            "skipped": [
                {
                    "signal_id": "br:basePump",
                    "device_id": "br",
                    "key": "basePump",
                    "agent_name": "basePump",
                    "cls": "do",
                    "symbol": "BR101_basePump",
                    "feedback": False,
                    "tag": "BR-101",
                    "label": "Base dosing pump",
                },
                {
                    "signal_id": "br:runFb",
                    "device_id": "br",
                    "key": "runFb",
                    "agent_name": "pumpRunning",
                    "cls": "di",
                    "symbol": "BR101_runFb",
                    "feedback": True,
                    "tag": "BR-101",
                    "label": "Running feedback",
                },
            ],
            "setup_data": {
                "moduleCounts": {"revpi_dio": 1, "revpi_aio": 1},
                "feedback": [],
                "disabled": ["br:basePump"],
                "analogTemp": [],
                "overrides": {},
                "assignments": {
                    "br:warmPump": "revpi_dio#1|O_1",
                    "br:coldPump": "revpi_dio#1|O_2",
                    "br:acidPump": "revpi_dio#1|O_3",
                    "br:rotor": "revpi_aio#1|AO1",
                    "br:ph": "revpi_aio#1|AI1",
                    "br:temperature": "revpi_aio#1|RTD1",
                },
            },
        }
    )
