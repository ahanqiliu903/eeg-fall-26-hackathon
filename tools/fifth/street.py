"""Fifth Avenue, 49th to 51st: the measured street and the two cross-sections.

Positions use a street frame. `u` is meters south along the avenue from the middle of 50th Street and
`v` is meters west of the avenue's middle. Every width names where it came from.
"""

from dataclasses import dataclass
import math

from pyproj import Transformer

FT = 0.3048
ORIGIN = (40.7585437, -73.9772064)  # OpenStreetMap node 42440153, Fifth Avenue at 50th Street
AXIS = math.radians(-118.2808)  # southbound direction, fitted through the OpenStreetMap nodes at 51st and 49th
_project = Transformer.from_crs(4326, 32618, always_xy=True)
_OX, _OY = _project.transform(*reversed(ORIGIN))


def to_map(u, v):
    """Street frame to [east, north] meters."""
    c, s = math.cos(AXIS), math.sin(AXIS)
    return u * c + v * s, u * s - v * c


def to_street(east, north):
    c, s = math.cos(AXIS), math.sin(AXIS)
    return east * c + north * s, east * s - north * c


def from_latlon(lat, lon):
    x, y = _project.transform(lon, lat)
    return to_street(x - _OX, y - _OY)


# OpenStreetMap intersection nodes 42446353, 42440452, 42440153, 42432580 and 42443528.
CROSS = {"52": -159.4, "51": -80.4, "50": 0.0, "49": 80.2, "48": 159.4}
PILOT = ("51", "50", "49")
ROW_FT = 100  # building line to building line, NYC announcement of 2026-12-10

BOARD = "https://edc.nyc/sites/default/files/2024-10/Future-of-Fifth-Open-House-Boards-10-29-24.pdf#page=3"
NEWS = ("https://www.nyc.gov/mayors-office/news/2026/12/"
        "mayor-mamdani-unveils-transformational-redesign-of-manhattan-s-i")
CENTERLINE = "https://data.cityofnewyork.us/d/inkn-q76z"


@dataclass(frozen=True)
class Strip:
    """One band of the avenue, listed from the west building line to the east one."""
    kind: str  # walk, furnishing, bus, general, bike
    feet: float
    basis: str  # observed, city_proposal, derived, assumed


EXISTING = (
    Strip("walk", 15, "observed"), Strip("furnishing", 8, "observed"),
    Strip("bus", 10, "observed"), Strip("bus", 11, "observed"),
    Strip("general", 11, "observed"), Strip("general", 11, "observed"), Strip("general", 11, "observed"),
    Strip("furnishing", 8, "observed"), Strip("walk", 15, "observed"))
# The announcement gives 21.8 ft and the modes. The 11 ft lanes and 8.5 ft furnishing zones carry over from the
# 2024 section. The bike lane with its buffer takes what is left of 100 ft. Its side follows the 2026 rendering.
PROPOSAL = (
    Strip("walk", 21.8, "city_proposal"), Strip("furnishing", 8.5, "derived"),
    Strip("bus", 11, "derived"), Strip("bus", 11, "derived"), Strip("general", 11, "derived"),
    Strip("bike", round(ROW_FT - 2 * 21.8 - 2 * 8.5 - 33, 2), "derived"),
    Strip("furnishing", 8.5, "derived"), Strip("walk", 21.8, "city_proposal"))
LAYOUTS = {"existing": EXISTING, "proposal": PROPOSAL}


def bands(layout):
    """Each strip with its west and east edges in meters."""
    v = ROW_FT * FT / 2
    out = []
    for strip in LAYOUTS[layout]:
        out.append((strip, v, v - strip.feet * FT))
        v -= strip.feet * FT
    assert abs(v + ROW_FT * FT / 2) < 1e-6, "The strips must fill the street"
    return out


def carriageway(layout):
    """West and east curbs, the bike lane included."""
    inner = [(a, b) for s, a, b in bands(layout) if s.kind not in ("walk", "furnishing")]
    return inner[0][0], inner[-1][1]


@dataclass(frozen=True)
class SideStreet:
    direction: int  # 1 runs east, -1 runs west
    width_ft: float  # NYC Street Centerline `streetwidth`
    lanes_in: int  # moving lanes on the approach to Fifth
    lanes_out: int
    bike_out: bool


# Directions and widths: NYC Street Centerline, retrieved 2026-12-13. Lanes: its travel lanes plus the marked
# turn lanes of OpenStreetMap ways 458180184 and 569345535. The second 50th Street approach lane is OpenStreetMap's.
SIDES = {
    "49": SideStreet(-1, 32, 2, 1, False),
    "50": SideStreet(1, 30, 2, 1, False),
    "51": SideStreet(-1, 30, 2, 1, True),
}
SIDE_ROW_FT = 60  # assumed: the usual Manhattan side street
SIDE_WALK_FT = 10  # assumed clear path within its 15 ft sidewalk
SIDE_LANE_FT = 10.5
REACH = 110.0  # how far side streets extend from the avenue's middle
ENDS = (-235.0, 235.0)  # entry and exit of the avenue, past the 52nd and 48th Street signals
WALK_ENDS = (-146.0, 146.0)
CROSSWALK_M = 4.6  # assumed
POCKET_M = 35.0  # where cars may enter the bus lane to turn right, assumed
