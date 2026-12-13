import pytest

import lab


@pytest.fixture(autouse=True, scope="module")
def cache(tmp_path_factory):
    lab.CACHE = tmp_path_factory.mktemp("bundles")


def test_movements_name_real_portals():
    portals = {(p.id, p.kind) for p in lab.scenario().scene.portals}
    for group in lab.test().movementGroups:
        for m in group.movements:
            assert (m.origin, "entry") in portals and (m.destination, "exit") in portals


@pytest.mark.parametrize("name", lab.names())
def test_every_reference_design_compiles(name):
    assert lab.compile_design(lab.design(name), cache_dir=lab.CACHE).is_dir()


def test_published_seed_separates_the_designs():
    runs = {n: lab.simulate(lab.design(n)) for n in
            ("original", "widen-extension", "i95-south-flyover", "close-northbound-ramp")}
    met = {n: {c.id: ok for c, _, ok in r.objectives()} for n, r in runs.items()}
    assert not met["original"]["newark-arrivals"]
    assert all(met["widen-extension"].values()) and all(met["i95-south-flyover"].values())
    assert not met["close-northbound-ramp"]["northbound-routes"]
    # The same travelers want to go, cut off or not, and everybody left drives the same vehicle.
    assert len({r.group()["requested"] for r in runs.values()}) == 1
    reference = runs["original"].drivers
    cut = runs["close-northbound-ramp"]
    assert all(reference[v] == d for r in runs.values() for v, d in r.drivers.items())
    assert len(reference) - len(cut.drivers) == cut.group()["unreachable"] > 0
