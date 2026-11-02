"""The live Odds API client: prices are always fetched fresh, the free event list once per run."""

import httpx

from hoopsedge.data.oddsapi import OddsAPI


def test_live_prices_are_never_served_from_disk(tmp_path):
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.path)
        cost = "0" if req.url.path.endswith("/events") else "3"
        return httpx.Response(200, json=[], headers={"x-requests-remaining": "19990", "x-requests-used": str(len(seen)),
                                                     "x-requests-last": cost})

    for _ in range(2):  # two runs, the second within minutes of the first, sharing data/raw
        api = OddsAPI(api_key="k", cache_dir=tmp_path)
        api.client = httpx.Client(transport=httpx.MockTransport(handler))
        api.events()
        api.events()                       # once per run
        api.game_odds(["h2h", "totals"])
        api.event_odds("e1", ["player_points"])
        assert api.quota.remaining == 19990 and api.quota.last_cost == 3
    # each run fetched its own prices; nothing came back from the first run's files
    assert seen.count("/v4/sports/basketball_nba/events") == 2
    assert seen.count("/v4/sports/basketball_nba/odds") == 2
    assert seen.count("/v4/sports/basketball_nba/events/e1/odds") == 2
