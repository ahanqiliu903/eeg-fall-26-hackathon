"""Made-up trips for the sample and the tests. Not evidence of anything on Fifth Avenue."""

import random

WALKERS = ["walk_fifth_nw", "walk_fifth_ne", "walk_fifth_sw", "walk_fifth_se", "door_channel_gardens", "door_saks", "door_cathedral",
           "walk_49_wn", "walk_50_en", "walk_50_ws", "walk_51_es"]
DRIVES = [("fifth_n", "fifth_s", 6), ("fifth_n", "50_e", 2), ("fifth_n", "51_w", 1), ("fifth_n", "49_w", 1), ("51_e", "51_w", 2),
          ("51_e", "fifth_s", 1), ("50_w", "50_e", 2), ("50_w", "fifth_s", 1), ("49_e", "49_w", 2), ("49_e", "fifth_s", 1)]


def trips(seconds, seed=7, walkers=2400, bikes=150, cars=700, buses=100):
    """Rates are per hour."""
    rng = random.Random(seed)
    out = []

    def times(rate):
        t = rng.expovariate(rate / 3600)
        while t < seconds:
            yield round(t, 1)
            t += rng.expovariate(rate / 3600)

    for i, t in enumerate(times(walkers)):
        a, b = rng.sample(WALKERS, 2)
        out.append(dict(id=f"walk.{i}", mode="walk", departSec=t, fromPortalId=a, toPortalId=b))
    pairs, weights = [d[:2] for d in DRIVES], [d[2] for d in DRIVES]
    for mode, rate in (("bike", bikes), ("car", cars * 0.6), ("taxi", cars * 0.4)):
        for i, t in enumerate(times(rate)):
            a, b = ("fifth_n", "fifth_s") if mode == "bike" and rng.random() < 0.6 else rng.choices(pairs, weights)[0]
            out.append(dict(id=f"{mode}.{i}", mode=mode, departSec=t, fromPortalId=a, toPortalId=b))
    for i, t in enumerate(times(buses)):
        route = rng.choice(["M1", "M4", "X27"])
        stop = {"M1": "450123", "M4": "400515"}.get(route)
        out.append(dict(id=f"bus.{route}.{i}", mode="bus", departSec=t, fromPortalId="fifth_n", toPortalId="fifth_s",
                        bus=dict(route=route, tripId=f"demo-{i}", scheduledSec=round(t), stops=[dict(stopId=stop, dwellSec=25)] if stop else [])))
    return sorted(out, key=lambda t: (t["departSec"], t["id"]))
