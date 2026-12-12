"""FDR Drive movement schedule: ordered OSM ways, heights and lane connections.

A way is an ID, (ID, first, last) for an inclusive node slice, or a negative ID for a
two-way street driven against its digitized direction. Bridge decks are laid out from
the bridge axes in scenery.json, so cars stay on the rendered decks.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Edge:
    lanes: int
    mph: int
    name: str
    ways: tuple = ()
    offset: float = 0  # metres right of the OSM line, for two-way streets mapped as one line
    ground: bool = False  # street level throughout
    width: float = 3.3
    # (bridge, from station, to station, offset right of the driving axis). A station is a
    # distance in metres from the Manhattan end, or None for the Brooklyn end.
    deck: tuple = ()


FDR_N, FDR_S = "FDR Drive North", "FDR Drive South"
BB, MB, WB = "brooklyn-bridge", "manhattan-bridge", "williamsburg-bridge"
BB_E, BB_W = "Brooklyn Bridge · to Brooklyn", "Brooklyn Bridge · to Manhattan"
MB_E, MB_W = "Manhattan Bridge · to Brooklyn", "Manhattan Bridge · to Manhattan"
WB_E, WB_W = "Williamsburg Bridge · to Brooklyn", "Williamsburg Bridge · to Manhattan"

EDGES = {
    # FDR Drive, northbound
    "fdr_nb_in": Edge(2, 40, FDR_N, (22898087, 993795183)),
    "old_slip_in": Edge(1, 25, "South Street → FDR Drive North", (1080964111,)),
    "nb_a": Edge(3, 40, FDR_N, (1080964113,)),
    "old_slip_out": Edge(1, 25, "Exit 1 · South Street", (32934362,)),
    "nb_b": Edge(3, 40, FDR_N, (958158459, 46629378)),
    "nb_c": Edge(2, 40, FDR_N, (1329564964, 32934355)),
    "nb_d": Edge(3, 40, FDR_N, (958203289,)),
    "nb_e": Edge(2, 40, FDR_N, (32935107,)),
    "nb_f": Edge(1, 40, FDR_N + " · at Brooklyn Bridge", (32935108,)),
    "nb_g": Edge(3, 40, FDR_N, (32935109, 32935111)),
    "nb_h": Edge(3, 40, FDR_N, (958162233,)),
    "nb_i": Edge(2, 40, FDR_N, (32936740, 32936735, 32936736)),
    "fdr_nb_out": Edge(3, 40, FDR_N, ((32936741, 0, 19),)),
    # FDR Drive, southbound
    "fdr_sb_in": Edge(3, 40, FDR_S, ((432550168, 11, 35),)),
    "sb_a": Edge(3, 40, FDR_S, (432550169, 32936738, 32936739)),
    "sb_b": Edge(4, 40, FDR_S, (958188025,)),
    "sb_c": Edge(3, 40, FDR_S, (1499648665,)),
    "sb_d": Edge(3, 40, FDR_S, (958188024,)),
    "sb_e": Edge(4, 40, FDR_S, (957524735,)),
    "sb_f": Edge(3, 40, FDR_S, (957524734, 19726066, 420890069, 122660455, 1329580350)),
    "sb_g": Edge(1, 40, FDR_S + " · at Brooklyn Bridge", (1329580351, 414669905)),
    "sb_h": Edge(2, 40, FDR_S, (1329577833, 122660454, 32935106, 989390263)),
    "fdr_sb_out": Edge(2, 40, FDR_S, (989390264,)),
    "battery_out": Edge(1, 25, "Exit 1 · Battery Park", (870681744,)),
    # Brooklyn Bridge interchange, Exit 2
    "x2n": Edge(1, 25, "Exit 2 · Brooklyn Bridge", (25561915, 46177184)),
    "civic_out": Edge(1, 25, "Exit 2 · Civic Center", (25564137, 1188167855)),
    "x2n_bridge": Edge(1, 25, "Exit 2 · Brooklyn Bridge", (46224850, 46177171)),
    "x2s": Edge(2, 25, "Exit 2 · Brooklyn Bridge", (1329580349, 5669194)),
    "wagner_out": Edge(1, 25, "Exit 2 · Civic Center", (420890093, 32922457)),
    "x2s_bridge": Edge(2, 25, "Exit 2 · Brooklyn Bridge", (5672337,)),
    "bb_on": Edge(2, 25, "FDR Drive → Brooklyn Bridge", (1525425388, 1080873869, 1328731144, 46177164)),
    "brooklyn_city_in": Edge(1, 25, "Park Row → Brooklyn Bridge", (122660458, 959785458, 1539100762)),
    "brooklyn_bridge_out": Edge(3, 30, BB_E, width=2.75, deck=(BB, 50, None, 8.2)),
    "brooklyn_bridge_in": Edge(2, 30, BB_W, width=2.75, deck=(BB, None, 135, 8.2)),
    "bb_off": Edge(3, 30, BB_W, width=2.75, deck=(BB, 135, 92, 8.2)),
    "brooklyn_city_out": Edge(2, 25, "Brooklyn Bridge → Park Row", (46116316, 1329897839, 1396464325, 1396464324)),
    "bb_ramp": Edge(2, 25, "Brooklyn Bridge → FDR Drive", (25562077, 1238347038, 414746383, 1408645227)),
    "bb_north": Edge(2, 25, "Brooklyn Bridge → FDR Drive North", (1049640883, 1408645226, 1329589550)),
    "bb_north_1": Edge(1, 25, "Brooklyn Bridge → FDR Drive North", (533472710,)),
    "bb_south": Edge(1, 25, "Brooklyn Bridge → FDR Drive South", (25564255, 32922456, 1238347037)),
    "pearl_in": Edge(2, 25, "Pearl Street", (-420890077, -420890074, 496990645), 3.5, True),
    "pearl_north": Edge(1, 25, "Pearl Street → FDR Drive North", (25562079, 1499312052, 32922459)),
    "pearl_south": Edge(1, 25, "Pearl Street → FDR Drive South", (25562074, 25561967, 1080978581, 32922458)),
    "fly_north": Edge(2, 30, "Brooklyn Bridge → FDR Drive North", (46224855, 46177182)),
    # Manhattan Bridge, Exit 3 and the streets between them
    "manhattan_bridge_in": Edge(2, 35, MB_W, width=3.2, deck=(MB, None, 25, 11.75)),
    "mb_off": Edge(3, 25, MB_W, (46179212, 421826774)),
    "manhattan_city_out": Edge(2, 25, "Chrystie Street", (5672441, 453323025, 166038132), ground=True),
    "canal": Edge(1, 25, "Canal Street", (799825254, 1592861456, 804521766, -804521765, -1004369132), 1.8, True),
    "allen_sb": Edge(2, 25, "Allen Street", (1004369133, 799819816, 452339696), ground=True),
    "pike_sb": Edge(2, 25, "Pike Street", (569451559, -452339695, 1031408125, 910363795, 1031408126,
                                           1031408124, 799813242, 1034528020, 420890085), ground=True),
    "south_eb": Edge(1, 25, "South Street", ((584971524, 3, 5), 1343029766, 46334605, 46154286), 1.8, True),
    "south_st_in": Edge(1, 25, "Montgomery Street", (1188730002,), ground=True),
    "montgomery": Edge(1, 25, "Montgomery Street", (-46154287,), 1.8, True),
    "south_on": Edge(1, 30, "South Street → FDR Drive North", (5671198,), ground=True),
    "x3": Edge(1, 30, "Exit 3 · Manhattan Bridge", (32935112,), ground=True),
    "south_wb_a": Edge(1, 25, "South Street", (46629376, 964220271, 964220270), ground=True),
    "south_wb": Edge(1, 25, "South Street", (1080873868, -46334605, -1343029766), 1.8, True),
    "pike_nb": Edge(2, 25, "Pike Street", (420890080, 834248949, 799813239, 1034528354, 849942510,
                                           1031408122, 904809348), ground=True),
    "allen_out": Edge(2, 25, "Allen Street", (5670652, 110777346, 1031408121, 981500818), ground=True),
    "division_a": Edge(2, 25, "Division Street", (1497537771, 452339696), ground=True),
    "division": Edge(2, 25, "Division Street", (843553759, 1333435320, 414894542, 1335381157, 1341258157,
                                                1329878979, 1317756113, 612743237), ground=True),
    "bowery": Edge(2, 25, "Bowery", (1329595924, 46154285, 496982787, 1330592855, 420355083), ground=True),
    "manhattan_city_in": Edge(2, 25, "Canal Street", (420358887, 1268097052, 420358886), ground=True),
    "mb_on": Edge(2, 25, MB_E, (511905952, 309148657)),
    "manhattan_bridge_out": Edge(2, 35, MB_E, width=3.2, deck=(MB, 25, None, 11.75)),
    # Williamsburg Bridge, Exit 4 and the streets between them
    "williamsburg_bridge_in": Edge(4, 35, WB_W, width=3.2, deck=(WB, None, 2040, 9.6)),
    "wb_in_outer": Edge(2, 35, WB_W, width=3.2, deck=(WB, 2040, 560, 12.6)),
    "wb_in_inner": Edge(2, 35, WB_W, width=3.2, deck=(WB, 2040, 560, 4.2)),
    "wb_in_end": Edge(4, 35, WB_W, width=3.2, deck=(WB, 560, 15, 9.6)),
    "delancey_wb": Edge(4, 25, "Delancey Street", (546364862, 420354146, 463035843, 420354145), ground=True),
    "williamsburg_city_out": Edge(4, 25, "Delancey Street", (40337681, 446864090, 488272734), ground=True),
    "essex": Edge(1, 20, "Essex Street", (-231393430,), 0, True),
    "williamsburg_city_in": Edge(3, 25, "Delancey Street", (451954060, 421827961, 421827960), ground=True),
    "delancey_eb": Edge(3, 25, "Delancey Street", (231393429, 1317731492, 496990216), ground=True),
    "delancey_on": Edge(3, 25, "Delancey Street", (815019389, 1499227875), ground=True),
    "wb_out_start": Edge(4, 35, WB_E, width=3.2, deck=(WB, 15, 560, 9.6)),
    "wb_out_outer": Edge(2, 35, WB_E, width=3.2, deck=(WB, 560, 2040, 12.6)),
    "wb_out_inner": Edge(2, 35, WB_E, width=3.2, deck=(WB, 560, 2040, 4.2)),
    "williamsburg_bridge_out": Edge(4, 35, WB_E, width=3.2, deck=(WB, 2040, None, 9.6)),
    "suffolk": Edge(1, 25, "Suffolk Street", (46349390, 968521513), ground=True),
    "grand_eb": Edge(1, 25, "Grand Street", (1188730092, 1188730093, 1189567313, -767372817, 1007811374,
                                             889627470, 481962592, 908150696, 194923769, 1188964152,
                                             1080978587, 1188954618), 1.8, True),
    "grand_on": Edge(1, 30, "Grand Street → FDR Drive South", (1080873866, 5669190), ground=True),
    "x4": Edge(1, 30, "Exit 4 · Williamsburg Bridge", (420884524, 32935474, 1080873865), ground=True),
    "grand_wb": Edge(1, 25, "Grand Street", (-1188954618, -1080978587, -1188964152, -194923769, -908150696,
                                             -481962592, -889627470, -1007811374, 767372817, 1188730083,
                                             1188730084, 1188730085, 1188730086, 281455419), 1.8, True),
    "grand_out": Edge(1, 25, "Grand Street", (1188730090, 1188730091), ground=True),
    "clinton": Edge(1, 25, "Clinton Street", (347311224, 1189567315, 962602326, 955214801), ground=True),
    # Houston Street, Exit 5
    "x5n": Edge(1, 30, "Exit 5 · East Houston Street", (5671866,)),
    "x5n_end": Edge(2, 25, "Exit 5 · East Houston Street", (1036099866, 959126527, 1080978588, 1036099867)),
    "houston_wb": Edge(2, 25, "East Houston Street", (420629945,)),
    "x5s": Edge(1, 25, "Exit 5 · East Houston Street", (32935868, 46201667, 1080978590, 1533919749)),
    "houston_out": Edge(2, 25, "East Houston Street", (439842817, 452487048, 822128685, 420629940,
                                                       1499261042, 32935551)),
    "houston_in": Edge(2, 25, "East Houston Street", (993797888, 993797890, 525036089, 421830413, 452487050)),
    "houston_eb": Edge(2, 25, "East Houston Street", (421830414,)),
    "houston_on_n": Edge(2, 30, "East Houston Street → FDR Drive North", (1080978589, 1526383602, 46629371)),
    "houston_on_n1": Edge(1, 40, "East Houston Street → FDR Drive North", (959041299,)),
    "houston_on_s": Edge(1, 30, "East Houston Street → FDR Drive South", (32935473, 964304340, 32936733)),
}

# Deck ends do not fall exactly on OSM nodes. Joins name the node each one stands in for.
DECK_NODES = {
    "brooklyn_bridge_out": (486819531, "brooklyn_east_out"),
    "brooklyn_bridge_in": ("brooklyn_east_in", "bb_widen"),
    "bb_off": ("bb_widen", 4158753824),
    "manhattan_bridge_in": ("manhattan_east_in", 7561173777),
    "manhattan_bridge_out": (4160368848, "manhattan_east_out"),
    "williamsburg_bridge_in": ("williamsburg_east_in", "wb_in_split"),
    "wb_in_outer": ("wb_in_split", "wb_in_join"),
    "wb_in_inner": ("wb_in_split", "wb_in_join"),
    "wb_in_end": ("wb_in_join", 5079840929),
    "wb_out_start": (3630249566, "wb_out_split"),
    "wb_out_outer": ("wb_out_split", "wb_out_join"),
    "wb_out_inner": ("wb_out_split", "wb_out_join"),
    "williamsburg_bridge_out": ("wb_out_join", "williamsburg_east_out"),
}

# Heights in metres above the street at OSM nodes, or (way, node index). Everything between
# is interpolated along the connected roads. Estimated from bridge, tunnel and layer tags.
HEIGHTS = {
    # Battery underpass portals, then the South Street viaduct
    42451402: 0, 4149739462: 0, 42451409: 0.5, 370880734: 0.5,
    370880758: 0, 4147546533: 0, 9907745074: 0,
    (32934355, 2): 7, (122660454, 8): 7,
    42451436: 7, 42422270: 7, 205019285: 7, 42451465: 7,
    4145704197: 7, 205019740: 7, 4158644588: 7, 205024443: 7,
    370888098: 5.6, 370888099: 5.6, 42423307: 0, 370888100: 0,
    # Brooklyn Bridge ramps cross over the viaduct, then Pearl Street
    (46177184, 7): 12.5, 278608420: 12.5, 278608718: 12.5, (46224855, 30): 12.5, 278608641: 9,
    278608816: 6.2, 42453792: 6.2, 42422283: 0, 13368199833: 0, 588455738: 0, 278608571: 0.9, 278609863: 0, 42423640: 7,
    278642478: 6,
    # North of the viaduct FDR Drive dips under Houston Street. The scene has no ground
    # below zero, so Houston Street rises over it instead.
    42423549: 0, 370894980: 0, 370892861: 0, 42423039: 0,
    42423051: 6.5, 42454391: 6.5, 42457401: 6.5, 42453365: 0, 3783071246: 0,
}

# Lane zero is the rightmost. Each pair maps an inbound lane to an outbound lane.
TURNS = {
    "fdr_nb_in": {"nb_a": "01 12"},
    "old_slip_in": {"nb_a": "00"},
    "nb_a": {"old_slip_out": "00", "nb_b": "00 11 22"},
    "nb_b": {"nb_c": "00 11 21"},
    "nb_c": {"nb_d": "00 01 12"},
    "nb_d": {"x2n": "00", "nb_e": "10 21"},
    "nb_e": {"nb_f": "00 10"},
    "nb_f": {"nb_g": "02"},
    "fly_north": {"nb_g": "00 11"},
    "nb_g": {"nb_h": "00 11 22"},
    "south_on": {"nb_h": "00"},
    "nb_h": {"x5n": "00", "nb_i": "10 21"},
    "nb_i": {"fdr_nb_out": "01 12"},
    "houston_on_n1": {"fdr_nb_out": "00"},
    "fdr_sb_in": {"x5s": "00", "sb_a": "00 11 22"},
    "sb_a": {"sb_b": "01 12 23"},
    "houston_on_s": {"sb_b": "00"},
    "sb_b": {"x4": "00", "sb_c": "10 21 32"},
    "sb_c": {"sb_d": "00 11 22"},
    "grand_on": {"sb_d": "00"},
    "sb_d": {"sb_e": "00 01 12 23"},
    "sb_e": {"x3": "00", "sb_f": "10 21 32"},
    "sb_f": {"x2s": "00 11", "sb_g": "20"},
    "sb_g": {"sb_h": "01"},
    "pearl_south": {"sb_h": "00"},
    "sb_h": {"battery_out": "00", "fdr_sb_out": "00 11"},
    "x2n": {"civic_out": "00", "x2n_bridge": "00"},
    "x2s": {"wagner_out": "00", "x2s_bridge": "00 11"},
    "x2n_bridge": {"bb_on": "01"},
    "x2s_bridge": {"bb_on": "00 11"},
    "bb_on": {"brooklyn_bridge_out": "00 11"},
    "brooklyn_city_in": {"brooklyn_bridge_out": "02"},
    "brooklyn_bridge_in": {"bb_off": "00 01 12"},
    "bb_off": {"bb_ramp": "00 11", "brooklyn_city_out": "10 21"},
    "bb_ramp": {"bb_south": "10", "bb_north": "00 11"},
    "bb_north": {"bb_north_1": "00 10"},
    "bb_north_1": {"fly_north": "01"},
    "pearl_north": {"fly_north": "00"},
    "bb_south": {"pearl_south": "00"},
    "pearl_in": {"pearl_south": "10", "pearl_north": "00"},
    "manhattan_bridge_in": {"mb_off": "00 01 12"},
    "mb_off": {"canal": "00", "manhattan_city_out": "10 21"},
    "canal": {"allen_sb": "00"},
    "allen_sb": {"pike_sb": "00 11"},
    "pike_sb": {"south_eb": "00 10"},
    "south_eb": {"south_on": "00"},
    "south_st_in": {"montgomery": "00"},
    "montgomery": {"south_on": "00"},
    "x3": {"south_wb_a": "00"},
    "south_wb_a": {"south_wb": "00"},
    "south_wb": {"pike_nb": "00 01"},
    "pike_nb": {"division_a": "10 11", "allen_out": "00 11"},
    "division_a": {"division": "00 11"},
    "division": {"bowery": "00 11"},
    "bowery": {"mb_on": "00 11"},
    "manhattan_city_in": {"mb_on": "00 11"},
    "mb_on": {"manhattan_bridge_out": "00 11"},
    "williamsburg_bridge_in": {"wb_in_outer": "00 11", "wb_in_inner": "20 31"},
    "wb_in_outer": {"wb_in_end": "00 11"},
    "wb_in_inner": {"wb_in_end": "02 13"},
    "wb_in_end": {"delancey_wb": "00 11 22 33"},
    "delancey_wb": {"williamsburg_city_out": "00 11 22 33", "essex": "30"},
    "essex": {"delancey_eb": "02"},
    "williamsburg_city_in": {"delancey_eb": "00 11 22"},
    "delancey_eb": {"suffolk": "00", "delancey_on": "00 11 22"},
    "delancey_on": {"wb_out_start": "01 12 23"},
    "clinton": {"wb_out_start": "00"},
    "wb_out_start": {"wb_out_outer": "00 11", "wb_out_inner": "20 31"},
    "wb_out_outer": {"williamsburg_bridge_out": "00 11"},
    "wb_out_inner": {"williamsburg_bridge_out": "02 13"},
    "suffolk": {"grand_eb": "00"},
    "grand_eb": {"grand_on": "00"},
    "x4": {"grand_wb": "00"},
    "grand_wb": {"clinton": "00", "grand_out": "00"},
    "x5n": {"x5n_end": "00 01"},
    "x5n_end": {"houston_wb": "00 11"},
    "houston_wb": {"houston_out": "00 11"},
    "x5s": {"houston_out": "00"},
    "houston_in": {"houston_on_s": "00", "houston_eb": "00 11"},
    "houston_eb": {"houston_on_n": "00 11"},
    "houston_on_n": {"houston_on_n1": "00 10"},
}

# Real signalized crossings where two modeled movements conflict.
SIGNALS = {42437988, 42438531, 486867513, 42423051, 5161246307, 3884569924}

# Where each entry can lead. Verified against the compiled network.
NORTH, SOUTH = {"fdr_nb_out"}, {"fdr_sb_out", "battery_out"}
X3 = {"allen_out", "manhattan_bridge_out"}
X2S = {"wagner_out", "brooklyn_bridge_out"}
X4 = {"grand_out", "williamsburg_bridge_out"}
X5N = {"houston_out"} | NORTH
FROM_EXIT_4 = X4 | X3 | X2S | SOUTH
FROM_WILLIAMSBURG = {"williamsburg_bridge_out"} | X3 | X2S | SOUTH
MOVEMENTS = {
    "fdr_nb_in": {"old_slip_out", "civic_out", "brooklyn_bridge_out"} | X5N,
    "old_slip_in": {"old_slip_out", "civic_out", "brooklyn_bridge_out"} | X5N,
    "fdr_sb_in": {"houston_out"} | FROM_EXIT_4,
    "houston_in": FROM_EXIT_4 | NORTH,
    "brooklyn_city_in": {"brooklyn_bridge_out"},
    "brooklyn_bridge_in": {"brooklyn_city_out"} | SOUTH | X5N,
    "pearl_in": SOUTH | X5N,
    "manhattan_bridge_in": {"manhattan_city_out"} | X5N,
    "manhattan_city_in": {"manhattan_bridge_out"},
    "south_st_in": X5N,
    "williamsburg_bridge_in": {"williamsburg_city_out"} | FROM_WILLIAMSBURG,
    "williamsburg_city_in": FROM_WILLIAMSBURG,
}
