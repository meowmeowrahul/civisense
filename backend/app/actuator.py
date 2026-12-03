"""HTTP adapter for the staff-facing ESP32 alert unit."""

from urllib.parse import urlparse

import httpx


class Esp32Actuator:
    def __init__(self) -> None:
        self.ip: str | None = None
        self.last_delivery: dict = {"sent": False, "error": None}

    @property
    def base_url(self) -> str | None:
        return f"http://{self.ip}" if self.ip else None

    def configure(self, ip: str) -> None:
        parsed = urlparse(f"http://{ip}")
        if not parsed.hostname or parsed.path or parsed.query or parsed.fragment:
            raise ValueError("Enter an ESP32 IP address or hostname, optionally with a port")
        self.ip = ip

    async def send_alert(self, level: int, zone: str, count: int) -> dict:
        if not self.base_url:
            self.last_delivery = {"sent": False, "error": "ESP32 IP is not configured"}
            return self.last_delivery
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                response = await client.get(
                    f"{self.base_url}/alert",
                    params={"level": level, "zone": zone, "count": count},
                )
                response.raise_for_status()
            self.last_delivery = {"sent": True, "error": None, "level": level,
                                  "zone": zone, "count": count}
        except httpx.HTTPError as error:
            self.last_delivery = {"sent": False, "error": str(error), "level": level,
                                  "zone": zone, "count": count}
        return self.last_delivery

    async def status(self) -> dict:
        if not self.base_url:
            return {"configured": False, "connected": False,
                    "device": None, "last_delivery": self.last_delivery}
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                response = await client.get(f"{self.base_url}/status")
                response.raise_for_status()
                device_status = response.json()
            return {"configured": True, "connected": True, "ip": self.ip,
                    "device": device_status, "last_delivery": self.last_delivery}
        except (httpx.HTTPError, ValueError) as error:
            return {"configured": True, "connected": False, "ip": self.ip,
                    "device": None, "error": str(error), "last_delivery": self.last_delivery}
