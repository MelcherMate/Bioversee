"""Hardware layer for the plant-wide PLC runner.

One class, ``PlantIO``, turns wiring-plan points into real pin / channel
access:

* RevPi modules through piControl (``revpimodio2`` or ``piTest``), addressed
  by the channel name the user gave the point in piCtory.
* Raspberry Pi 40-pin header through gpiozero (relay board outputs, hardware
  PWM for the 0-10 V converters, opto-isolated inputs).
* MCP23017 expanders, ADS1115 ADCs (4-20 mA over a 150 ohm shunt) and
  MCP4728 DACs over I2C (``smbus2``).
* DS18B20 probes on the 1-Wire bus.

Off hardware it runs in simulation: outputs are latched, inputs return
plausible values, so the loop-check screen works on any machine.
"""

from __future__ import annotations

import logging
import math
import threading
import time
from pathlib import Path
from typing import Any, Callable

from bioversee_pi.agent.plant_control import IoPoint

log = logging.getLogger("bioversee.plant_io")

# 4-20 mA span -> engineering units, per signal. Adjust the transmitter range
# to match (or change these defaults) until the plan page carries scaling.
SCALES: dict[str, tuple[float, float]] = {
    "temperature": (0.0, 100.0),
    "ph": (0.0, 14.0),
    "pressure": (0.0, 100.0),
    "tmp": (0.0, 100.0),
    "uvIrradiance": (0.0, 100.0),
    "turbidity": (0.0, 100.0),
    "valvePositionFeedback": (0.0, 100.0),
    # Lid-port sensors (website: client-react-ts/src/lib/reactorPorts.ts).
    "dissolvedOxygen": (0.0, 20.0),  # mg/L
    "orp": (-500.0, 500.0),  # mV
    "conductivity": (0.0, 2000.0),  # µS/cm
    "ammonia": (0.0, 100.0),  # mg/L NH4-N
    "nitrate": (0.0, 100.0),  # mg/L NO3-N
    "chlorine": (0.0, 5.0),  # mg/L
    "cod": (0.0, 500.0),  # mg/L
    "level": (0.0, 100.0),  # %
    "levelHydrostatic": (0.0, 100.0),  # %
}
DEFAULT_SCALE = (0.0, 100.0)

SHUNT_OHMS = 150.0
WIRE_BREAK_MA = 3.0

_SIM_BASE = {
    "temperature": 25.0,
    "ph": 7.0,
    "pressure": 20.0,
    "tmp": 15.0,
    "uvIrradiance": 18.0,
    "turbidity": 12.0,
    "dissolvedOxygen": 7.5,
    "orp": 150.0,
    "conductivity": 450.0,
    "ammonia": 2.0,
    "nitrate": 8.0,
    "chlorine": 0.5,
    "cod": 40.0,
    "level": 70.0,
    "levelHydrostatic": 70.0,
}


def base_sensor(agent_name: str) -> str:
    """`temperature_p5` (a second probe on lid port 5) -> `temperature`."""
    head, sep, tail = agent_name.rpartition("_p")
    return head if sep and tail.isdigit() else agent_name


# Feedback input -> the command output of the same device it mirrors.
_FEEDBACK_OF = {
    "valvePositionFeedback": "valvePosition",
    "pumpRunning": "pumpRun",
    "compressorRunning": "compressorRun",
    "openFeedback": "open",
}


def scale_4_20(milliamps: float, name: str) -> float:
    lo, hi = SCALES.get(base_sensor(name), DEFAULT_SCALE)
    frac = max(0.0, min(1.0, (milliamps - 4.0) / 16.0))
    return round(lo + frac * (hi - lo), 3)


class _Mcp23017:
    IODIR = (0x00, 0x01)
    GPPU = (0x0C, 0x0D)
    GPIO = (0x12, 0x13)
    OLAT = (0x14, 0x15)

    def __init__(self, bus: Any, address: int) -> None:
        self.bus = bus
        self.address = address
        self.iodir = [0xFF, 0xFF]
        self.olat = [0x00, 0x00]
        self.pullups = [0x00, 0x00]

    @staticmethod
    def pin(channel_id: str) -> tuple[int, int]:
        port = 0 if channel_id.startswith("GPA") else 1
        return port, int(channel_id[3:])

    def set_output(self, channel_id: str, on: bool) -> None:
        port, bit = self.pin(channel_id)
        if self.iodir[port] & (1 << bit):
            self.iodir[port] &= ~(1 << bit)
            self.bus.write_byte_data(self.address, self.IODIR[port], self.iodir[port])
        if on:
            self.olat[port] |= 1 << bit
        else:
            self.olat[port] &= ~(1 << bit)
        self.bus.write_byte_data(self.address, self.OLAT[port], self.olat[port])

    def read_input(self, channel_id: str) -> bool:
        """True when the opto-isolated input pulls the pin low (active)."""
        port, bit = self.pin(channel_id)
        if not self.pullups[port] & (1 << bit):
            self.pullups[port] |= 1 << bit
            self.bus.write_byte_data(self.address, self.GPPU[port], self.pullups[port])
        raw = self.bus.read_byte_data(self.address, self.GPIO[port])
        return not bool(raw & (1 << bit))

    def release(self) -> None:
        self.olat = [0x00, 0x00]
        for port in (0, 1):
            self.bus.write_byte_data(self.address, self.OLAT[port], 0x00)


class _Ads1115:
    def __init__(self, bus: Any, address: int) -> None:
        self.bus = bus
        self.address = address

    def read_volts(self, channel: int) -> float:
        # Single shot, AINn vs GND, +/-4.096 V, 128 SPS, comparator off.
        config = 0x8000 | (0x4000 + channel * 0x1000) | 0x0200 | 0x0100 | 0x0080 | 0x0003
        self.bus.write_i2c_block_data(
            self.address, 0x01, [(config >> 8) & 0xFF, config & 0xFF]
        )
        time.sleep(0.010)
        hi, lo = self.bus.read_i2c_block_data(self.address, 0x00, 2)
        raw = (hi << 8) | lo
        if raw & 0x8000:
            raw -= 0x10000
        return raw * 4.096 / 32768.0


class _Mcp4728:
    def __init__(self, bus: Any, address: int) -> None:
        self.bus = bus
        self.address = address
        self.values = [0, 0, 0, 0]

    def write(self, channel: int, percent: float) -> None:
        self.values[channel] = int(round(max(0.0, min(100.0, percent)) / 100.0 * 4095))
        data: list[int] = []
        for v in self.values:
            data += [(v >> 8) & 0x0F, v & 0xFF]
        self.bus.write_i2c_block_data(self.address, data[0], data[1:])

    def release(self) -> None:
        for ch in range(4):
            self.values[ch] = 0
        self.bus.write_i2c_block_data(self.address, 0x00, [0x00] * 7)


def _parse_address(raw: str | None, default: int) -> int:
    try:
        return int(str(raw), 0)
    except (TypeError, ValueError):
        return default


class PlantIO:
    def __init__(
        self,
        points: list[IoPoint],
        *,
        simulate: bool,
        bus_factory: Callable[[int], Any] | None = None,
        revpi: bool = False,
    ) -> None:
        self.points = points
        self.simulate = simulate
        self.revpi = revpi
        self._bus_factory = bus_factory
        self._bus: Any = None
        self._lock = threading.RLock()
        self._latched: dict[str, bool | float] = {}
        self._latched_by_key: dict[tuple[str, str], bool | float] = {}
        self._mcp: dict[str, _Mcp23017] = {}
        self._ads: dict[str, _Ads1115] = {}
        self._dac: dict[str, _Mcp4728] = {}
        self._gpio_out: dict[int, Any] = {}
        self._gpio_pwm: dict[int, Any] = {}
        self._gpio_in: dict[int, Any] = {}
        self._fault: dict[str, str] = {}

    # --- helpers --------------------------------------------------------

    def fault(self, symbol: str) -> str | None:
        return self._fault.get(symbol)

    def _i2c(self) -> Any:
        if self._bus is None:
            if self._bus_factory is not None:
                self._bus = self._bus_factory(1)
            else:
                from smbus2 import SMBus  # type: ignore

                self._bus = SMBus(1)
        return self._bus

    def _mcp_for(self, p: IoPoint) -> _Mcp23017:
        dev = self._mcp.get(p.module_key)
        if dev is None:
            dev = _Mcp23017(self._i2c(), _parse_address(p.address, 0x20))
            self._mcp[p.module_key] = dev
        return dev

    def _ads_for(self, p: IoPoint) -> _Ads1115:
        dev = self._ads.get(p.module_key)
        if dev is None:
            dev = _Ads1115(self._i2c(), _parse_address(p.address, 0x48))
            self._ads[p.module_key] = dev
        return dev

    def _dac_for(self, p: IoPoint) -> _Mcp4728:
        dev = self._dac.get(p.module_key)
        if dev is None:
            dev = _Mcp4728(self._i2c(), _parse_address(p.address, 0x60))
            self._dac[p.module_key] = dev
        return dev

    @staticmethod
    def _bcm(p: IoPoint) -> int:
        return int(p.channel_id.replace("GPIO", ""))

    # --- outputs --------------------------------------------------------

    def write(self, p: IoPoint, value: bool | float) -> None:
        with self._lock:
            self._latched[p.symbol] = value
            self._latched_by_key[(p.device_id, p.agent_name)] = value
            if self.simulate:
                return
            try:
                self._write_hw(p, value)
                self._fault.pop(p.symbol, None)
            except Exception as exc:  # noqa: BLE001
                self._fault[p.symbol] = "write_failed"
                log.warning("Write %s failed: %s", p.symbol, exc)

    def _write_hw(self, p: IoPoint, value: bool | float) -> None:
        mt = p.module_type
        if mt.startswith("revpi_"):
            from bioversee_pi.agent.revpi import write_revpi_output
            from bioversee_pi.config import WiringEntry

            wire = WiringEntry(
                role="actuator",
                name=p.symbol,
                driver="revpi_aio" if p.cls == "ao" else "revpi_dio",
                revpi_io=p.symbol,
            )
            if p.cls == "ao":
                level = float(value)
                write_revpi_output(wire, on=level > 0.0, level=level)
            else:
                write_revpi_output(wire, on=bool(value), level=None)
            return
        if mt == "gpio":
            bcm = self._bcm(p)
            if p.cls == "ao":
                from gpiozero import PWMOutputDevice  # type: ignore

                dev = self._gpio_pwm.get(bcm)
                if dev is None:
                    dev = PWMOutputDevice(bcm, frequency=1000)
                    self._gpio_pwm[bcm] = dev
                dev.value = max(0.0, min(1.0, float(value) / 100.0))
            else:
                from gpiozero import DigitalOutputDevice  # type: ignore

                dev = self._gpio_out.get(bcm)
                if dev is None:
                    dev = DigitalOutputDevice(bcm)
                    self._gpio_out[bcm] = dev
                dev.on() if value else dev.off()
            return
        if mt == "mcp23017":
            self._mcp_for(p).set_output(p.channel_id, bool(value))
            return
        if mt == "mcp4728":
            self._dac_for(p).write("ABCD".index(p.channel_id[-1]), float(value))
            return
        raise ValueError(f"unsupported output module {mt}")

    def readback(self, p: IoPoint) -> bool | float | None:
        """What the output is actually doing (hardware where it can tell)."""
        with self._lock:
            if self.simulate:
                return self._latched.get(p.symbol)
            try:
                if p.module_type == "gpio":
                    bcm = self._bcm(p)
                    if p.cls == "ao" and bcm in self._gpio_pwm:
                        return round(float(self._gpio_pwm[bcm].value) * 100.0, 2)
                    if bcm in self._gpio_out:
                        return bool(self._gpio_out[bcm].value)
                elif p.module_type == "mcp23017" and p.module_key in self._mcp:
                    dev = self._mcp[p.module_key]
                    port, bit = dev.pin(p.channel_id)
                    return bool(dev.olat[port] & (1 << bit))
                elif p.module_type.startswith("revpi_"):
                    from bioversee_pi.agent.revpi import read_revpi_output
                    from bioversee_pi.config import WiringEntry

                    wire = WiringEntry(
                        role="actuator",
                        name=p.symbol,
                        driver="revpi_aio" if p.cls == "ao" else "revpi_dio",
                        revpi_io=p.symbol,
                    )
                    return read_revpi_output(wire, is_slider=p.cls == "ao")
            except Exception as exc:  # noqa: BLE001
                log.debug("Readback %s failed: %s", p.symbol, exc)
            return self._latched.get(p.symbol)

    # --- inputs ---------------------------------------------------------

    def read(self, p: IoPoint) -> bool | float | None:
        with self._lock:
            if self.simulate:
                return self._read_sim(p)
            try:
                value = self._read_hw(p)
                if value is None:
                    self._fault[p.symbol] = "no_signal"
                else:
                    self._fault.pop(p.symbol, None)
                return value
            except Exception as exc:  # noqa: BLE001
                self._fault[p.symbol] = "read_failed"
                log.debug("Read %s failed: %s", p.symbol, exc)
                return None

    def _read_sim(self, p: IoPoint) -> bool | float | None:
        mirrored = _FEEDBACK_OF.get(p.agent_name)
        if mirrored is not None:
            cmd = self._latched_by_key.get((p.device_id, mirrored))
            if cmd is None:
                return None
            if p.cls == "di":
                return bool(cmd)
            return float(cmd) if not isinstance(cmd, bool) else (100.0 if cmd else 0.0)
        base = _SIM_BASE.get(base_sensor(p.agent_name), 1.0)
        wobble = math.sin(time.monotonic() * 0.3 + (hash(p.symbol) % 7)) * 0.05
        return round(base + wobble, 3)

    def _read_hw(self, p: IoPoint) -> bool | float | None:
        mt = p.module_type
        if mt.startswith("revpi_"):
            from bioversee_pi.agent.revpi import read_revpi_input
            from bioversee_pi.config import WiringEntry

            lo, hi = SCALES.get(base_sensor(p.agent_name), DEFAULT_SCALE)
            wire = WiringEntry(
                role="sensor",
                name=p.agent_name,
                driver="revpi_aio" if p.cls != "di" else "revpi_dio",
                revpi_io=p.symbol,
                **(
                    {"scale_min": lo, "scale_max": hi}
                    if p.cls == "ai"
                    else {}
                ),
            )
            raw = read_revpi_input(wire)
            if raw is None:
                return None
            if p.cls == "di":
                return bool(int(raw))
            if p.cls == "rtd":
                return round(float(raw) / 10.0, 2)  # RevPi AIO reports 0.1 degC
            return float(raw)
        if mt == "ads1115":
            volts = self._ads_for(p).read_volts(int(p.channel_id[1:]))
            milliamps = volts / SHUNT_OHMS * 1000.0
            if milliamps < WIRE_BREAK_MA:
                return None
            return scale_4_20(milliamps, p.agent_name)
        if mt == "mcp23017":
            return self._mcp_for(p).read_input(p.channel_id)
        if mt == "gpio" and p.cls == "di":
            from gpiozero import DigitalInputDevice  # type: ignore

            bcm = self._bcm(p)
            dev = self._gpio_in.get(bcm)
            if dev is None:
                dev = DigitalInputDevice(bcm, pull_up=True)
                self._gpio_in[bcm] = dev
            return bool(dev.value)
        if mt == "onewire":
            return self._read_ds18b20(int(p.channel_id.replace("ow", "")))
        raise ValueError(f"unsupported input module {mt}")

    @staticmethod
    def _read_ds18b20(index: int) -> float | None:
        """Probe n is the n-th DS18B20 in sorted ID order."""
        root = Path("/sys/bus/w1/devices")
        if not root.exists():
            return None
        ids = sorted(p.name for p in root.glob("28-*"))
        if index < 1 or index > len(ids):
            return None
        try:
            text = (root / ids[index - 1] / "w1_slave").read_text()
        except OSError:
            return None
        if "YES" not in text:
            return None
        for part in text.split():
            if part.startswith("t="):
                return round(int(part[2:]) / 1000.0, 3)
        return None

    # --- plan changes ---------------------------------------------------

    @staticmethod
    def same_channel(a: IoPoint, b: IoPoint) -> bool:
        """True when two points of one signal sit on the same hardware channel."""
        return (
            a.module_type == b.module_type
            and a.module_key == b.module_key
            and a.address == b.address
            and a.channel_id == b.channel_id
            and a.cls == b.cls
        )

    def update_points(self, points: list[IoPoint]) -> list[IoPoint]:
        """Switch to a new plan without touching channels that stay as they are.

        Outputs of signals that moved to another channel or were removed are put
        in their safe state first (loads off, analog 0 %); everything else keeps
        running. Returns the old points that were released.
        """
        released: list[IoPoint] = []
        with self._lock:
            new_by_symbol = {p.symbol: p for p in points}
            for old in self.points:
                kept = new_by_symbol.get(old.symbol)
                if kept is not None and self.same_channel(old, kept):
                    continue
                if old.is_output:
                    safe: bool | float = False if old.cls == "do" else 0.0
                    self._latched[old.symbol] = safe
                    self._latched_by_key.pop((old.device_id, old.agent_name), None)
                    if not self.simulate:
                        self._safely(lambda p=old, v=safe: self._write_hw(p, v))
                released.append(old)
            for symbol in [s for s in self._latched if s not in new_by_symbol]:
                self._latched.pop(symbol, None)
            for symbol in [s for s in self._fault if s not in new_by_symbol]:
                self._fault.pop(symbol, None)
            if not self.simulate:
                self._close_unused_gpio(points)
            self.points = list(points)
        return released

    def _close_unused_gpio(self, points: list[IoPoint]) -> None:
        """Free Pi header pins no signal uses any more (so another signal can take them)."""
        gpio = [p for p in points if p.module_type == "gpio"]
        use_out = {self._bcm(p) for p in gpio if p.cls == "do"}
        use_pwm = {self._bcm(p) for p in gpio if p.cls == "ao"}
        use_in = {self._bcm(p) for p in gpio if p.cls == "di"}
        for table, used in (
            (self._gpio_out, use_out),
            (self._gpio_pwm, use_pwm),
            (self._gpio_in, use_in),
        ):
            for bcm in [b for b in table if b not in used]:
                dev = table.pop(bcm)
                self._safely(dev.close)

    # --- shutdown -------------------------------------------------------

    def release_all(self) -> None:
        """Put every output in its safe state (loads off, analog 0 %)."""
        with self._lock:
            for p in self.points:
                if p.is_output:
                    self._latched[p.symbol] = False if p.cls == "do" else 0.0
            if self.simulate:
                return
            for dev in self._gpio_out.values():
                self._safely(dev.off)
            for dev in self._gpio_pwm.values():
                self._safely(lambda d=dev: setattr(d, "value", 0.0))
            for mcp in self._mcp.values():
                self._safely(mcp.release)
            for dac in self._dac.values():
                self._safely(dac.release)
            if any(p.module_type.startswith("revpi_") and p.is_output for p in self.points):
                for p in self.points:
                    if p.module_type.startswith("revpi_") and p.is_output:
                        self._safely(
                            lambda p=p: self._write_hw(p, False if p.cls == "do" else 0.0)
                        )

    @staticmethod
    def _safely(fn: Callable[[], Any]) -> None:
        try:
            fn()
        except Exception as exc:  # noqa: BLE001
            log.warning("Release step failed: %s", exc)
