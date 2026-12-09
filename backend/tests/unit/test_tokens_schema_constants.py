"""Dynamic tokenization column naming and struct-schema contract.

Asserts:
- dynamic token column names are deterministic, and
- the token field names Wordflow reads (``TOKENS_*_FIELD``) line up with the
  schema polars-text's ``tokenize`` actually emits.

These are the contracts every tokenization consumer relies on, so any drift
between Rust and Python schemas — or between the naming helper and its consumers
— must fail loudly here.
"""

from __future__ import annotations

from typing import Any, cast

import polars as pl
import polars_text  # noqa: F401
from ldaca_wordflow.analysis.generated_columns import (
    TOKENS_END_FIELD,
    TOKENS_START_FIELD,
    TOKENS_TOKEN_FIELD,
    tokenization_column_name,
)

# Test fixture: canonical (source, model) we use throughout this module.
_TEXT_COLUMN = "text"
_BERT_MODEL = "huggingface:bert-base-uncased"
_TOKENS_NAME = f"tokenization.{_TEXT_COLUMN}.{_BERT_MODEL}"

# List[Struct{token, start, end}], as polars_text::expressions::
# list_token_struct_output emits it.
_TOKENS_DTYPE = pl.List(
    pl.Struct(
        [
            pl.Field(TOKENS_TOKEN_FIELD, pl.String),
            pl.Field(TOKENS_START_FIELD, pl.Int64),
            pl.Field(TOKENS_END_FIELD, pl.Int64),
        ]
    )
)


def test_tokenization_column_name_builds_canonical_label() -> None:
    assert tokenization_column_name(_TEXT_COLUMN, _BERT_MODEL) == _TOKENS_NAME


def test_token_fields_match_polars_text_output() -> None:
    df = pl.DataFrame({"text": ["Hello world"]})
    out = df.select(
        cast(Any, pl.col("text")).text.tokenize(model=_BERT_MODEL).alias(_TOKENS_NAME)
    )
    assert out.schema[_TOKENS_NAME] == _TOKENS_DTYPE, (
        f"polars-text emits {out.schema[_TOKENS_NAME]!r}, "
        f"but Wordflow reads {_TOKENS_DTYPE!r}"
    )
