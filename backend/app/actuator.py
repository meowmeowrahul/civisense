"""HTTP adapter for the staff-facing ESP32 alert unit."""

import ipaddress
import os
import socket
from urllib.parse import urlparse

import httpx


def _is_disallowed_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_unspecified
        or ip.is_reserved
    )


def validate_actuator_target(target: str, allow_local: bool | None = None) -> str:
    """Validate an ESP32 hostname/IP[:port] and reject SSRF loopback/metadata targets."""
    cleaned = target.strip()
    if not cleaned or any(ch.isspace() for ch in cleaned):
        raise ValueError("Enter an ESP32 IP address or hostname, optionally with a port")
    parsed = urlparse(f"http://{cleaned}")
    if (
        not parsed.hostname
        or parsed.path
        or parsed.query
        or parsed.fragment
        or parsed.username
        or parsed.password
    ):
        raise ValueError("Enter an ESP32 IP address or hostname, optionally with a port")
    try:
        port = parsed.port
    except ValueError as error:
        raise ValueError("Invalid port number") from error
    if port is not None and not (1 <= port <= 65535):
        raise ValueError("Port must be between 1 and 65535")

    if allow_local is None:
        allow_local = os.getenv("CIVISENSE_ALLOW_LOCAL_ACTUATOR", "").lower() in {"1", "true", "yes"}
    if not allow_local:
        host_lower = parsed.hostname.lower().rstrip(".")
        if host_lower in {"localhost", "localhost.localdomain"} or host_lower.endswith(".localhost"):
            raise ValueError("Loopback actuator targets are not allowed")
        try:
            ip = ipaddress.ip_address(host_lower)
        except ValueError:
            try:
                infos = socket.getaddrinfo(host_lower, None)
            except OSError:
                infos = []
            for info in infos:
                addr = info[4][0].split("%", 1)[0]
                try:
                    resolved_ip = ipaddress.ip_address(addr)
                except ValueError:
                    continue
                if _is_disallowed_ip(resolved_ip):
                    raise ValueError("Resolved actuator IP is not allowed")
        else:
            if _is_disallowed_ip(ip):
                raise ValueError("Loopback, link-local, and multicast actuator IPs are not allowed")
    return cleaned


class Esp32Actuator:
    def __init__(self, client: httpx.AsyncClient | None = None) -> None:
        self.ip: str | None = None
        self.last_delivery: dict = {"sent": False, "error": None}
        self._client: httpx.AsyncClient | None = client
        self._owns_client = client is None

    @property
    def base_url(self) -> str | None:
        return f"http://{self.ip}" if self.ip else None

    async def startup(self) -> None:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=2.0)
            self._owns_client = True

    async def aclose(self) -> None:
        if self._client is not None and self._owns_client:
            await self._client.aclose()
            self._client = None

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=2.0)
            self._owns_client = True
        return self._client

    def configure(self, ip: str, allow_local: bool | None = None) -> None:
        self.ip = validate_actuator_target(ip, allow_local=allow_local)

    async def send_alert(self, level: int, zone: str, count: int) -> dict:
        if not self.base_url:
            self.last_delivery = {"sent": False, "error": "ESP32 IP is not configured"}
            return self.last_delivery
        try:
            client = self._get_client()
            response = await client.get(
                f"{self.base_url}/alert",
                params={"level": level, "zone": zone, "count": count},
            )
            response.raise_for_status()
            self.last_delivery = {
                "sent": True,
                "error": None,
                "level": level,
                "zone": zone,
                "count": count,
            }
        except httpx.HTTPError as error:
            self.last_delivery = {
                "sent": False,
                "error": str(error),
                "level": level,
                "zone": zone,
                "count": count,
            }
        return self.last_delivery

    async def status(self) -> dict:
        if not self.base_url:
            return {
                "configured": False,
                "connected": False,
                "device": None,
                "last_delivery": self.last_delivery,
            }
        try:
            client = self._get_client()
            response = await client.get(f"{self.base_url}/status")
            response.raise_for_status()
            device_status = response.json()
            return {
                "configured": True,
                "connected": True,
                "ip": self.ip,
                "device": device_status,
                "last_delivery": self.last_delivery,
            }
        except (httpx.HTTPError, ValueError) as error:
            return {
                "configured": True,
                "connected": False,
                "ip": self.ip,
                "device": None,
                "error": str(error),
                "last_delivery": self.last_delivery,
            }
