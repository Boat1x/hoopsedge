"""Interchangeable, read-only collectors. No order placement or protected scraping.

Raw collection is separate from canonical NBA identity/settlement mapping.
Exchange bids/last trades must never become executable sportsbook offers.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from typing import Callable, Protocol
from urllib.parse import quote

import httpx

from .oddsapi import OddsAPI, flatten


@dataclass(frozen=True)
class MarketKey:
    event: str
    market: str
    participant: str | None
    side: str
    line: float | None
    settlement_rule: str  # e.g. full-game including OT; DNP/void rules version


@dataclass(frozen=True)
class Quote:
    key: MarketKey
    provider: str
    venue: str
    source_id: str | None
    decimal: float
    quoted_at: str
    received_at: str
    raw_sha256: str
    link: str | None = None
    size: float | None = None
    fee: float | None = None
    quote_kind: str = "indicative"  # executable only after depth/fees/rules validation


@dataclass(frozen=True)
class Snapshot:
    provider: str
    resource: str
    received_at: str
    payload: dict | list


class Collector(Protocol):
    def collect(self, event: str, markets: list[str]) -> Snapshot: ...


class SnapshotStore:
    """Append-only content-addressed raw snapshots, portable to object storage."""
    def __init__(self, root: Path):
        self.root = root
        root.mkdir(parents=True, exist_ok=True)

    def put(self, snapshot: Snapshot) -> str:
        blob = json.dumps(asdict(snapshot), sort_keys=True, allow_nan=False).encode()
        digest = hashlib.sha256(blob).hexdigest()
        path = self.root / f"{digest}.json"
        try:
            with path.open("xb") as f:
                f.write(blob)
        except FileExistsError:
            if path.read_bytes() != blob:
                raise RuntimeError("Snapshot hash collision or corrupted archive")
        return digest


class OddsApiCollector:
    """The existing bounded licensed-feed client remains the live fallback."""
    def __init__(self, client: OddsAPI):
        self.client = client

    def collect(self, event: str, markets: list[str]) -> Snapshot:
        data = self.client.event_odds(event, markets)
        return Snapshot("the-odds-api", event, datetime.now(timezone.utc).isoformat(), data)

    @staticmethod
    def quotes(snapshot: Snapshot, digest: str, mapper: Callable[[dict], MarketKey | None]) -> list[Quote]:
        out = []
        for row in flatten(snapshot.payload).to_dict("records"):
            key = mapper(row)  # caller must verify canonical identity + settlement semantics
            price = row.get("price")
            if not key or not row.get("last_update") or not isinstance(price, (float, int)) or abs(price) < 100:
                continue
            decimal = 1 + price/100 if price > 0 else 1 + 100/abs(price)
            out.append(Quote(key, snapshot.provider, row["book"], row.get("source_id"), decimal,
                             row["last_update"], snapshot.received_at, digest, row.get("link")))
        return out


class KalshiCollector:
    """Official public data transport; disabled until storage/display rights exist.

    The default developer agreement does not grant redistribution rights.
    Raw binary-contract prices require a separate validated NBA rules mapper.
    """
    def __init__(self, *, data_license: str | None = None, client: httpx.Client | None = None):
        self.data_license = data_license
        self.client = client or httpx.Client(timeout=20)

    def collect(self, event: str, markets: list[str]) -> Snapshot:
        if not self.data_license:
            raise PermissionError("Kalshi storage/display authorization is not configured")
        r = self.client.get(f"https://external-api.kalshi.com/trade-api/v2/markets/{quote(event, safe='')}/orderbook")
        if r.status_code != 200:
            raise RuntimeError(f"Kalshi market-data HTTP {r.status_code}; no fallback to protected endpoints")
        return Snapshot("kalshi", event, datetime.now(timezone.utc).isoformat(), r.json())


class PolymarketUSCollector:
    """Inject the officially onboarded read-only client, never international bypasses."""
    def __init__(self, reader: Callable[[str], dict] | None = None, agreement_id: str | None = None):
        self.reader, self.agreement_id = reader, agreement_id

    def collect(self, event: str, markets: list[str]) -> Snapshot:
        if not self.reader or not self.agreement_id:
            raise PermissionError("Polymarket US Market Data Agreement and read-only credentials are required")
        data = self.reader(event)
        return Snapshot("polymarket-us", event, datetime.now(timezone.utc).isoformat(), data)


def collect_with_fallback(primary: Collector, fallback: Collector, event: str, markets: list[str]) -> Snapshot:
    try:
        return primary.collect(event, markets)
    except (PermissionError, RuntimeError, httpx.HTTPError):
        return fallback.collect(event, markets)
