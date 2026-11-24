# polars-text Architecture

[`polars-text`](https://github.com/Australian-Text-Analytics-Platform/polars-text)
is the independent Polars/PyO3 adapter for the
[wordflow-rs library](wordflow-rs.md). Its Cargo lockfile pins an earlier Wordflow
Git revision whose package is still named `ldaca-rs`. An adapter upgrade must
rename the dependency, forwarded features and Rust imports before updating the pin.

```mermaid
flowchart LR
    Expression["Lazy Expr.text expression"] --> Adapter["Polars plugin and Series conversion"]
    Direct["Python whole-Series utility"] --> Binding["PyO3 binding"]
    Adapter --> Core["wordflow-rs computation"]
    Binding --> Core
    Core --> Result["Rust results"]
    Result --> Output["Polars schemas or Python values"]
```

Python preserves its typed namespace and public call signatures. Rust adapter
code registers plugin symbols, preserves row/null semantics, translates errors,
and constructs the declared Series schemas. It does not own algorithms, model
loading implementations, caches, UDPipe sources, or tokenizer catalogue entries.
Those are owned by `wordflow-rs` and selected through forwarded Cargo features.

Topic modelling remains a scalar whole-column expression with independent
`documents[]`, `topics[]`, metadata, and optional projection context. Direct
projectors return Python structures without re-running model inference. Quotation
preserves source-character offsets and reuses a core extractor per adapter thread.

The adapter retains Polars allocation, list/struct builders, lazy execution, and
binary licence notices. No Python list materialization is required for token
frequency counting. Retired serialized Polars-plan rewriting remains available
in repository history and is not used by the native project format.

See the [API reference](../../reference/polars-text-api.md) for output contracts
and [development runbook](../../runbooks/polars-text-development.md) for checks.
