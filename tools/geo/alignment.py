"""Exit 14 directed movement schedule. Ordered OSM ways, inclusive slice endpoints."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Edge:
    lanes: int
    mph: int
    name: str
    ways: tuple
    cars: bool = False


# Model independent carriageways up to the northern branch point.
EDGES = {
    "i95_nb_inner_in": Edge(3, 55, "I-95 North · Cars Only", (42686635,), True),
    "ni_fork": Edge(4, 55, "I-95 North · Cars Only", (968688228,), True),
    "i95_nb_inner_out": Edge(
        3,
        55,
        "I-95 North · Cars Only",
        (968688227, 39257226, 1086735371, 1086735370, 1507577562),
        True,
    ),
    "i95_nb_outer_in": Edge(4, 55, "I-95 North · All Vehicles", (42686633,)),
    "no_fork": Edge(6, 55, "I-95 North · Exit 14", (961916543,)),
    "no_merge": Edge(4, 55, "I-95 North · All Vehicles", (124801541,)),
    "i95_nb_outer_out": Edge(
        3, 55, "I-95 North · All Vehicles", (124801532, 39257227, 1086735368, 1086735369, 39257221)
    ),
    "i95_sb_inner_in": Edge(
        3,
        55,
        "I-95 South · Cars Only",
        (1341791368, 122095957, 1086735373, 1086735372, 39257219, (39257225, 0, 29)),
        True,
    ),
    "i95_sb_inner_out": Edge(3, 55, "I-95 South · Cars Only", ((39257225, 29, None),), True),
    "i95_sb_outer_in": Edge(
        3, 55, "I-95 South · All Vehicles", (60136256, 1086735374, 1086735375, 39257218, 39257224)
    ),
    "i95_sb_outer_out": Edge(4, 55, "I-95 South · All Vehicles", (579899473, 124801537)),
    "i95_sb_exit14_in": Edge(
        3, 50, "I-95 South · Exit 14", (42779973, 1086735377, 1086735376, 39257217, 907219495)
    ),
    "i95_nb_exit14_out": Edge(
        3, 50, "Exit 14 → I-95 North", (39257228, 1086735367, 1086735366, 39257222)
    ),
    "ni_ramp": Edge(1, 45, "Exit 14 · Cars Only", (167887109, 39257238), True),
    "no_ramp": Edge(2, 45, "Exit 14 · All Vehicles", (907219497,)),
    "ni_e": Edge(1, 35, "I-95 North → I-78 East", (39257239,), True),
    "no_e": Edge(1, 35, "I-95 North → I-78 East", (167887108,)),
    "n_e": Edge(2, 35, "I-95 North → Newark Bay", (907219496, 1507164981)),
    "ni_w": Edge(1, 35, "I-95 North → I-78 West", (39257240,), True),
    "no_w": Edge(1, 35, "I-95 North → I-78 West", (167887120,)),
    "n_w": Edge(2, 30, "I-95 North → Newark Airport", (751442779,)),
    "s_w": Edge(2, 30, "I-95 South → Newark Airport", (39257223,)),
    "s_e": Edge(1, 30, "I-95 South → Newark Bay", (167887126, 39257229)),
    "i78_eb_local_in": Edge(3, 55, "I-78 East · Local", (124370012, 89935739)),
    "i78_eb_express_in": Edge(3, 55, "I-78 East · Express", (124369995,)),
    "us19_in": Edge(2, 35, "US 1&9 / Port Street", (39250298,)),
    "plaza_eb": Edge(5, 25, "Exit 14 · Eastbound plaza", (1507378269,)),
    "th": Edge(2, 45, "I-78 East → Newark Bay", (1380198199, (39257232, 0, 4))),
    "th_merge": Edge(2, 45, "I-78 East → Newark Bay", ((39257232, 4, None),)),
    "tn": Edge(2, 30, "I-78 East → I-95 North", (982777949, 1507370671, 39257244)),
    "ts": Edge(1, 30, "I-78 East → I-95 South", (11675243, 1379447737)),
    "to_south": Edge(2, 40, "Exit 14 → I-95 South", (907219492,)),
    "to_inner": Edge(1, 45, "I-95 South · Cars Only", (579899472, 42686776, 42686775), True),
    "to_outer": Edge(1, 45, "I-95 South · All Vehicles", (907219493,)),
    "hce_eb_out": Edge(
        2,
        50,
        "I-78 East · Newark Bay Extension",
        (1370384477, 996188181, 11617681, (19810975, 0, 6)),
    ),
    "hce_wb_in": Edge(2, 50, "I-78 West · Newark Bay Extension", ((27258025, 6, None), 26831894)),
    "hxt": Edge(2, 45, "I-78 West → Exit 14", (1303731630, (39257233, 0, 9))),
    "hs": Edge(1, 25, "I-78 West → I-95 South", (1507164982, 39257230)),
    "h_w": Edge(
        3, 30, "I-78 West → Express", ((39257233, 9, None), 996188179, 996188180, 39257231)
    ),
    "h_split": Edge(2, 35, "I-78 West → I-95 North / EWR", (1303731631, 907219494)),
    "h_n": Edge(1, 25, "I-78 West → I-95 North", (167887110, 39257234)),
    "hlt": Edge(1, 25, "I-78 West → Newark Airport", (39257245, 39257235)),
    "plaza_wb": Edge(5, 25, "Exit 14 · Westbound plaza", (1507520776,)),
    "us19_out": Edge(1, 30, "US 1&9 North", (1507378271,)),
    "to_express": Edge(2, 30, "I-78 West · Express link", (1507518283,)),
    "to_local": Edge(3, 30, "I-78 West · Local link", (1507378270,)),
    "i78_wb_local_out": Edge(3, 55, "I-78 West · Local", (962165737, 962165736)),
    "i78_wb_express_out": Edge(2, 55, "I-78 West · Express", (27035192,)),
}

# Profile knots at cumulative meters along the projected centerline.
# Knot at zero controls initial height. Final height is held to the end.
HEIGHTS = {
    "i95_nb_inner_out": [(975, 0), (1180, 7), (1600, 7), (1840, 0)],
    "i95_nb_outer_out": [(715, 0), (910, 7), (1300, 7), (1540, 0)],
    "i95_sb_inner_in": [(810, 0), (1070, 7), (1300, 7), (1510, 0)],
    "i95_sb_outer_in": [(600, 0), (830, 7), (1120, 7), (1320, 0)],
    "i95_sb_exit14_in": [(730, 0), (990, 7)],
    "i95_nb_exit14_out": [(0, 7), (430, 7), (680, 0)],
    "ni_ramp": [(250, 0), (475, 7)],
    "no_e": [(80, 0), (320, 7)],
    "ni_e": [(0, 7)],
    "n_e": [(0, 7), (190, 7), (363, 14)],
    "ni_w": [(0, 7), (55, 7), (235, 0)],
    "s_w": [(0, 7), (70, 7), (290, 0)],
    "s_e": [(0, 7), (455, 7), (601, 14)],
    "plaza_eb": [(0, 0), (225, 6)],
    "th": [(0, 6), (215, 14)],
    "th_merge": [(0, 14)],
    "tn": [(0, 6), (323, 15), (500, 21), (561, 21), (780, 7)],
    "ts": [(0, 6), (60, 6), (270, 0)],
    "to_inner": [(180, 0), (370, 7), (515, 7), (790, 0)],
    "hce_eb_out": [(0, 14), (480, 7), (760, 7), (1500, 24)],
    "hce_wb_in": [(0, 24), (870, 7)],
    "hxt": [(0, 7), (320, 14)],
    "hs": [(0, 14), (75, 14), (300, 0)],
    "h_w": [(0, 14), (160, 14), (420, 0)],
    "h_split": [(0, 7)],
    "h_n": [(0, 7)],
    "hlt": [(0, 7), (338, 7), (505, 0)],
}

# Lane index zero is the rightmost. Pairs map inbound lane -> outbound lane.
TURNS = {
    "i95_nb_inner_in": {"ni_fork": "00 01 12 23"},
    "ni_fork": {"ni_ramp": "00", "i95_nb_inner_out": "10 21 32"},
    "i95_nb_outer_in": {"no_fork": "00 01 12 23 34 35"},
    "no_fork": {"no_ramp": "00 11", "no_merge": "20 31 42 53"},
    "no_merge": {"i95_nb_outer_out": "00 10 21 32"},
    "i95_sb_inner_in": {"i95_sb_inner_out": "00 11 22"},
    "i95_sb_outer_in": {"i95_sb_outer_out": "01 12 23"},
    "i95_sb_exit14_in": {"s_w": "00 11", "s_e": "20"},
    "ni_ramp": {"ni_e": "00", "ni_w": "00"},
    "no_ramp": {"no_e": "10", "no_w": "00"},
    "ni_e": {"n_e": "01"},
    "no_e": {"n_e": "00"},
    "ni_w": {"n_w": "01"},
    "no_w": {"n_w": "00"},
    "n_e": {"hce_eb_out": "00 10"},
    "th_merge": {"hce_eb_out": "01 11"},
    "s_e": {"th_merge": "00"},
    "th": {"th_merge": "00 11"},
    "i78_eb_local_in": {"plaza_eb": "00 11 21"},
    "us19_in": {"plaza_eb": "02 12"},
    "i78_eb_express_in": {"plaza_eb": "03 14 24"},
    "plaza_eb": {"ts": "00", "tn": "10 21", "th": "30 41"},
    "tn": {"i95_nb_exit14_out": "01 12"},
    "h_n": {"i95_nb_exit14_out": "00"},
    "ts": {"to_south": "00"},
    "hs": {"to_south": "01"},
    "to_south": {"to_outer": "00", "to_inner": "10"},
    "to_inner": {"i95_sb_inner_out": "00"},
    "to_outer": {"i95_sb_outer_out": "00"},
    "hce_wb_in": {"h_split": "00 01", "hxt": "10 11"},
    "h_split": {"hlt": "00", "h_n": "10"},
    "hxt": {"hs": "00", "h_w": "00 11 12"},
    "s_w": {"plaza_wb": "03 14"},
    "n_w": {"plaza_wb": "00 11"},
    "hlt": {"plaza_wb": "02"},
    "plaza_wb": {"us19_out": "00", "to_local": "10 21 22", "to_express": "30 41"},
    "h_w": {"i78_wb_express_out": "00 11 21"},
    "to_express": {"i78_wb_express_out": "00 10"},
    "to_local": {"i78_wb_local_out": "00 11 22"},
}
