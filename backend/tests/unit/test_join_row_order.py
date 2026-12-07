"""A Join Data Block has one row order in every Polars engine (issue 319)."""

from __future__ import annotations

import polars as pl
import pytest

from ldaca_wordflow.services.node_operations import ordered_join

ROWS = 60_000


def _sides() -> tuple[pl.LazyFrame, pl.LazyFrame]:
    left = pl.LazyFrame(
        {"doc": list(range(ROWS)), "user": [f"u{i % 997}" for i in range(ROWS)]}
    )
    right = pl.LazyFrame(
        {"user": [f"u{i}" for i in range(0, 1200, 2)], "gender": ["F", "M"] * 300}
    )
    return left, right


@pytest.mark.parametrize("how", ["inner", "left", "right", "full", "semi", "anti"])
def test_every_join_gives_the_same_rows_in_both_engines(how: str) -> None:
    left, right = _sides()
    joined = ordered_join(
        left, right, how=how, left_on="user", right_on="user", suffix="_right"
    )

    in_memory = joined.collect()
    streaming = joined.collect(engine="streaming")

    assert in_memory.equals(streaming)
    assert "__wordflow_join_left_row" not in in_memory.columns


@pytest.mark.parametrize("how", ["inner", "left", "semi", "anti"])
def test_a_join_keeps_the_left_order(how: str) -> None:
    left, right = _sides()
    joined = ordered_join(
        left, right, how=how, left_on="user", right_on="user", suffix="_right"
    ).collect(engine="streaming")

    assert joined["doc"].is_sorted()


def test_a_cross_join_keeps_left_then_right_order() -> None:
    left = pl.LazyFrame({"a": list(range(3000))})
    right = pl.LazyFrame({"b": [0, 1, 2]})

    joined = ordered_join(
        left, right, how="cross", left_on=None, right_on=None, suffix="_right"
    )

    assert joined.collect().equals(joined.collect(engine="streaming"))
    assert joined.collect()["a"].head(4).to_list() == [0, 0, 0, 1]


def _turns_and_speakers() -> tuple[pl.LazyFrame, pl.LazyFrame]:
    """Speaker codes are unique within a file only (issue 541)."""

    turns = pl.LazyFrame(
        {
            "source_file": ["a", "a", "a", "b", "b", None, "z"],
            "speaker_code": ["s1", "s2", "s1", "s1", "s9", "s1", "s1"],
            "turn": [1, 2, 3, 4, 5, 6, 7],
        }
    )
    speakers = pl.LazyFrame(
        {
            "file": ["a", "a", "b", "c", None],
            "code": ["s1", "s2", "s1", "s1", "s1"],
            "speaker": ["Ann", "Ben", "Cal", "Dee", "Eve"],
        }
    )
    return turns, speakers


def test_a_join_on_two_pairs_matches_both_columns() -> None:
    turns, speakers = _turns_and_speakers()

    joined = ordered_join(
        turns,
        speakers,
        how="left",
        left_on=["source_file", "speaker_code"],
        right_on=["file", "code"],
        suffix="_speakers",
    ).collect()

    # One row per turn, in turn order: the same code in another file is
    # another speaker, and an empty key cell matches nothing.
    assert joined["turn"].to_list() == [1, 2, 3, 4, 5, 6, 7]
    assert joined["speaker"].to_list() == [
        "Ann",
        "Ben",
        "Ann",
        "Cal",
        None,
        None,
        None,
    ]


def test_one_pair_given_as_lists_is_the_join_on_that_pair() -> None:
    left, right = _sides()

    as_names = ordered_join(
        left, right, how="left", left_on="user", right_on="user", suffix="_right"
    ).collect()
    as_lists = ordered_join(
        left, right, how="left", left_on=["user"], right_on=["user"], suffix="_right"
    ).collect()

    assert as_names.equals(as_lists)


@pytest.mark.parametrize("how", ["inner", "left", "right", "full", "semi", "anti"])
def test_a_join_on_two_pairs_gives_the_same_rows_in_both_engines(how: str) -> None:
    turns, speakers = _turns_and_speakers()
    joined = ordered_join(
        turns,
        speakers,
        how=how,
        left_on=["source_file", "speaker_code"],
        right_on=["file", "code"],
        suffix="_speakers",
    )

    assert joined.collect().equals(joined.collect(engine="streaming"))
