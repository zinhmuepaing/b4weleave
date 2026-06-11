# TP Real-Campus Aesthetic — research notes

Source: official TP VR tour (`tp.edu.sg/vrtour`), Marzipano cube previews sampled
2026-06-12 from `categories/<cat>/tiles/<scene>/preview.jpg`: the Plaza (outdoor),
library, main foyer, Engineering foyer + AMC, Business foyer, Applied Science
foyer, Design foyer.

## What the real campus looks like

- **Facades: white / very light grey dominate.** The Plaza horseshoe is white with
  long horizontal **ribbon glazing** bands (dark blue-grey glass strips per floor),
  not punched square windows. Other blocks mix white walls with full glass
  curtain-wall sections. White brick texture appears at Design.
- **Signature trim: a dark blue parapet/roof band** runs along the top of the Plaza
  horseshoe. Covered walkways have **blue roofs**.
- **Per-school accent colors** on bands/canopies/feature walls:
  Engineering = red (round entrance canopy with red band, orange signage),
  Design = lime green, plus yellow panels near the Plaza. Accents appear as
  *bands and trim* on otherwise white buildings.
- **Ground**: Plaza = pale warm-grey stone paving (diagonal pattern); footpaths =
  light grey granite tiles; roads = mid-grey asphalt with white markings;
  **red brick appears only as curb/planter edging**, not paving.
- **Greenery**: saturated tropical green lawns; many **palms** (tall thin trunks,
  frond crowns) alongside broadleaf trees; dense planting beds at roadsides.
- **The TP mushroom**: iconic round white canopy pavilion in the Plaza center.
- Block numbers painted on walls (e.g. "32"); Singapore flag; "♥TP" sign on the
  Plaza lawn.

## Translation to the procedural pipeline (stylized, cel-shaded)

| Element | Real | Pipeline value (linear RGB) |
|---|---|---|
| Building body | white/off-white | whites/light greys, e.g. (0.90,0.89,0.86), (0.85,0.86,0.86) |
| Glazing | dark blue-grey ribbon strips | ribbon quads per floor, (0.18,0.26,0.34) |
| Parapet band | dark blue (Plaza) / school accents | per-building accent band at roofline: TP red (0.72,0.16,0.16), blue (0.16,0.32,0.55), lime (0.55,0.74,0.20), orange (0.92,0.45,0.10), teal (0.15,0.50,0.52) |
| Canopy/walkway roofs | blue | (0.20,0.30,0.42) |
| Footways | light granite | (0.72,0.72,0.70) |
| Roads | asphalt | (0.40,0.41,0.43) |
| Grass | tropical saturated | (0.42,0.65,0.30) |
| Trees | broadleaf + palms | keep cone-trees, add ~40% palm variant |

Sky stays the stylized Messenger teal (deliberate: cel look over literal grey
overcast). Cel sun and cast shadows unchanged.
