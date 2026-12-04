"""Build `backend/src/trailbook/static/places.tsv.gz`: the towns Travels names places after.

Source: GeoNames cities1000 (https://download.geonames.org/export/dump/cities1000.zip,
CC BY 4.0). Download and unzip it, then:  python tools/build_places.py cities1000.txt
"""

import gzip
import sys
from pathlib import Path

OUT = (
    Path(__file__).resolve().parent.parent
    / "backend/src/trailbook/static/places.tsv.gz"
)
# parts of a town (districts) and places that are gone: the town itself is wanted
SKIP = {"PPLX", "PPLH", "PPLQ", "PPLW"}


def main(source: str) -> None:
    rows = []
    with open(source, encoding="utf-8") as fh:
        for line in fh:
            f = line.rstrip("\n").split("\t")
            if f[7] not in SKIP:
                rows.append(f"{float(f[4]):.3f}\t{float(f[5]):.3f}\t{f[1]}\n")
    data = "".join(sorted(rows)).encode("utf-8")
    OUT.write_bytes(gzip.compress(data, 9, mtime=0))
    print(f"{len(rows)} towns, {OUT.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main(sys.argv[1])
