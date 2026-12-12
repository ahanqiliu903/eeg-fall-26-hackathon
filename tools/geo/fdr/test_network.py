"""Run with .venv/bin/pytest tools/geo/fdr."""
from validate import validate


def test_fdr_network():
    validate()
