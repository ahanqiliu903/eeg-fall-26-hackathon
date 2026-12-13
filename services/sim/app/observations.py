"""What one run looked like at fixed simulated times.

The engine produces these, and detection and objectives read them, so neither
depends on the other. Everything is keyed to the network that produced it.
Plain dataclasses: the wire types live in contracts.py.
"""

from dataclasses import dataclass

CADENCE_SEC = 5  # simulated seconds, whatever the playback speed
SLOW_MPS = 3.  # Exit 14 jams crawl at 1-3 m/s and rarely stop, so `halting` alone misses them


@dataclass(frozen=True, slots=True)
class LaneReading:
    """One lane at one instant, including internal junction lanes."""
    vehicles: int
    halting: int  # below 0.1 m/s; excludes obstruction objects
    mean_speed: float | None  # m/s, None when empty
    tail_m: float | None = None  # distance from the lane start to the rearmost slow vehicle
    slow: int = 0  # below SLOW_MPS, including halting


@dataclass(frozen=True, slots=True)
class MovementCount:
    """Every due trip is in exactly one of the last five fields. `admitted` is counted separately."""
    requested: int  # whole schedule up to the cutoff
    due: int
    admitted: int
    unreachable: int
    waiting: int
    traveling: int
    completed: int
    removed: int = 0

    def __post_init__(self):
        if self.due != self.unreachable + self.waiting + self.traveling + self.completed + self.removed:
            raise ValueError("Due trips do not reconcile")


@dataclass(frozen=True, slots=True)
class Observation:
    sim_sec: int
    lanes: dict[str, LaneReading]  # lanes with at least one vehicle; absent means empty
    waiting: dict[str, int]  # entry portal -> routable trips due but not yet on the road
    movements: dict[tuple[str, str, str], MovementCount]  # origin, destination, vehicle class
