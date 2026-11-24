# Source-preserving LDaCA imports

Preserve retrieved metadata, relationships and selected transcript tables as
hidden project sources. Publish one live joined collection View with readable
metadata aliases and an automatically selected document column. Sources must be
inspectable through Show Dependencies, survive reopening, and remain independent
across imports. Context joins must not multiply document rows. Import failures
must roll back every source. Metadata-only imports remain unsupported.

Preserve original CSV headers and string values, complete retrieved RO-Crate JSON,
unselected entity metadata, ordered references and crate-scoped IDs. Do not
download unselected media or migrate existing projects.
