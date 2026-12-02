"""The platform's Croissant manifests load with mlcroissant (#826).

`mlcroissant` is the reference Croissant library, and the one the PyTorch and
TensorFlow Croissant loaders are built on. "Our datasets load in PyTorch" is
only true if every manifest the platform serves passes it.

The manifests under `fixtures/croissant/` are written by the platform's own
TypeScript (the publish wizard's generator and the seed manifests, as the API
serves them) and kept in step by `packages/croissant/test/loader-fixtures.spec.ts`.
Regenerate with `pnpm --filter @oci/croissant fixtures:loader`.

`mlcroissant` is a dev dependency of this package only; installing the runner
does not pull it in. No network: metadata is checked for every manifest, and records
are read for the one whose file is in the repo.
"""

from __future__ import annotations

import itertools
import json
from pathlib import Path

import pytest

mlc = pytest.importorskip("mlcroissant")

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "croissant"
REPO = Path(__file__).resolve().parents[3]
NIH_FILES = (
    REPO / "packages/database/seed/profiles/radiology-workshop/fixtures/nih-chestxray14-workshop"
)

LOADABLE = sorted(p.name for p in FIXTURES.glob("*.json") if not p.name.startswith("broken-"))


def test_every_shape_is_covered() -> None:
    names = set(LOADABLE)
    assert {
        "wizard-hosted.json",
        "wizard-referenced.json",
        "wizard-dicom-series.json",
        "wizard-splits.json",
    } <= names
    assert len([n for n in names if n.startswith("seed-")]) >= 5


@pytest.mark.parametrize("name", LOADABLE)
def test_manifest_loads(name: str) -> None:
    dataset = mlc.Dataset(jsonld=FIXTURES / name)
    assert dataset.metadata.name


def test_files_the_platform_hosts_are_addressed_by_url() -> None:
    metadata = mlc.Dataset(jsonld=FIXTURES / "wizard-hosted.json").metadata
    urls = [d.content_url for d in metadata.distribution]
    assert urls
    assert all(u.startswith("https://oci.example/v2/catalog/datasets/") for u in urls)


def test_records_are_read(tmp_path: Path) -> None:
    """The first records of each record set, from the file in the repo.

    The served manifest addresses the file on the platform; pointing it at the
    same file on disk reads it without the network.
    """
    manifest = json.loads((FIXTURES / "seed-nih-chestxray14-workshop.json").read_text())
    for dist in manifest["distribution"]:
        local = NIH_FILES / dist["name"]
        if local.exists():
            dist["contentUrl"] = local.name
            (tmp_path / local.name).write_bytes(local.read_bytes())
    path = tmp_path / "manifest.json"
    path.write_text(json.dumps(manifest))

    dataset = mlc.Dataset(jsonld=path)
    record_sets = dataset.metadata.record_sets
    assert record_sets
    for record_set in record_sets:
        rows = list(itertools.islice(dataset.records(record_set=record_set.uuid), 3))
        assert len(rows) == 3, record_set.uuid
        assert all(rows[0].keys())


def _text(value: object) -> str:
    """mlcroissant yields text as bytes or str depending on the record set."""
    return value.decode() if isinstance(value, bytes) else str(value)


def test_splits_are_read_without_fetching_a_file() -> None:
    """The wizard's splits (#827) are inline record sets: a loader lists which
    file is in which split from the manifest alone."""
    dataset = mlc.Dataset(jsonld=FIXTURES / "wizard-splits.json")
    splits = {
        _text(r["splits/name"]): _text(r["splits/url"])
        for r in dataset.records(record_set="splits")
    }
    assert splits == {
        "train": "cr:TrainingSplit",
        "validation": "cr:ValidationSplit",
        "test": "cr:TestSplit",
    }
    files = {
        _text(r["file-splits/file"]): _text(r["file-splits/split"])
        for r in dataset.records(record_set="file-splits")
    }
    assert files == {"part-0": "train", "part-1": "validation", "part-2": "test"}


def test_a_manifest_as_stored_fails() -> None:
    """The check can fail: the stored context alone does not define the
    Croissant terms, which is what the API adds when it serves the manifest."""
    with pytest.raises(Exception):  # noqa: B017 — any refusal will do
        mlc.Dataset(jsonld=FIXTURES / "broken-as-stored.json")
