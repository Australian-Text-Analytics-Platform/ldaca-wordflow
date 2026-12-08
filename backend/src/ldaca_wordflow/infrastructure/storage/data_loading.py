"""File-type detection, bounded data loading, and dtype normalization.

``NodeService`` uses this module to turn a validated user-file path into a
fully inferred Polars frame before staging an immutable source Data Block.
File preview instead preserves raw CSV/TSV lexemes as strings; JSON-family
previews use the same record flattening as source creation (``json_records``).
"""

import io
import json
import os
import stat
import unicodedata
import zipfile
from collections import Counter
from dataclasses import dataclass
from pathlib import Path, PurePosixPath, PureWindowsPath
from types import MappingProxyType
from typing import Final

import fastexcel
import polars as pl

from ...shared.elapsed_time import (
    ELAPSED_DTYPE,
    elapsed_from_datetime,
    is_excel_day_zero,
)
from .json_records import (
    InvalidJsonLine,
    JsonRecordsError,
    JsonSource,
    describe_record_path,
    flatten_json_batch,
    flatten_json_sources,
    read_json_document,
)
from .safe_paths import is_link_or_reparse

LOADABLE_FILE_TYPES: Final = MappingProxyType(
    {
        ".csv": "csv",
        ".tsv": "tsv",
        ".json": "json",
        ".jsonl": "jsonl",
        ".ndjson": "jsonl",
        ".parquet": "parquet",
        ".avro": "avro",
        ".arrow": "ipc",
        ".ipc": "ipc",
        ".feather": "ipc",
        ".xlsx": "excel",
        ".xls": "excel",
        ".xlsm": "excel",
        ".xlsb": "excel",
        ".ods": "excel",
        ".txt": "text",
        ".text": "text",
        ".md": "text",
        ".rst": "text",
        ".log": "text",
        ".zip": "zip",
    }
)


class DataFileLoadError(ValueError):
    """A user-provided data file could not be parsed by its canonical loader."""


class DirectoryTooLargeError(ValueError):
    """A folder of documents exceeds the byte or file-count limit."""


def detect_file_type(filename: str) -> str:
    """Detect file type from extension.

    Used by:
    - backend API routes, backend tests, core workspace and worker services because they
      need a backend boundary that validates inputs before delegating to workspace or worker
      state.
    """
    return LOADABLE_FILE_TYPES.get(Path(filename).suffix.lower(), "unknown")


def is_loadable_file(filename: str) -> bool:
    """Return whether one filename is admitted by the canonical allowlist."""

    return Path(filename).suffix.lower() in LOADABLE_FILE_TYPES


def load_data_file(
    file_path: Path,
    sheet_name: str | None = None,
    *,
    max_directory_bytes: int | None = None,
    record_path: str | None = None,
) -> pl.LazyFrame | pl.DataFrame:
    """Build the authoritative loader for one supported user file.

    Used by ``materialize_data_file`` and direct loader tests. Row-oriented
    formats inspect the complete bounded source when establishing their schema,
    so values after Polars' default inference window cannot invalidate a type
    selected from only the first 100 rows. ``record_path`` chooses where a
    JSON or JSON Lines file's rows are; ``None`` takes the place with most text.
    """
    try:
        return _load_data_file(file_path, sheet_name, max_directory_bytes, record_path)
    except _DATA_FILE_LOAD_EXCEPTIONS as exc:
        raise DataFileLoadError("Data file could not be loaded") from exc


def materialize_data_file(
    file_path: Path,
    sheet_name: str | None = None,
    *,
    max_directory_bytes: int | None = None,
    record_path: str | None = None,
) -> pl.DataFrame:
    """Materialize an authoritative source frame under one error boundary.

    Called by ``NodeService`` at the source-file I/O boundary before canonical
    dtype normalization and Parquet staging. Both loader construction and lazy
    collection are translated to ``DataFileLoadError`` so deferred Polars parse
    failures have the same service contract as eager reader failures.
    """
    try:
        loaded = load_data_file(
            file_path,
            sheet_name,
            max_directory_bytes=max_directory_bytes,
            record_path=record_path,
        )
        return loaded.collect() if isinstance(loaded, pl.LazyFrame) else loaded
    except DataFileLoadError:
        raise
    except _DATA_FILE_LOAD_EXCEPTIONS as exc:
        raise DataFileLoadError("Data file could not be loaded") from exc


def load_data_file_preview(
    file_path: Path,
    sheet_name: str | None = None,
    *,
    max_directory_bytes: int | None = None,
    record_path: str | None = None,
) -> pl.LazyFrame | pl.DataFrame:
    """Build the value-inspection loader used by ``FileReadService``.

    CSV and TSV previews disable inference so every field, including lexemes
    such as ``001``, is exposed as a string. JSON-family previews retain full
    record flattening because those formats encode value types directly; all
    remaining formats keep their authoritative loader behavior.
    """
    file_type = detect_file_type(file_path.name)
    try:
        if file_type == "csv":
            return pl.scan_csv(file_path, infer_schema=False)
        if file_type == "tsv":
            return pl.scan_csv(file_path, separator="\t", infer_schema=False)
        return _load_data_file(file_path, sheet_name, max_directory_bytes, record_path)
    except _DATA_FILE_LOAD_EXCEPTIONS as exc:
        raise DataFileLoadError("Data file could not be loaded") from exc


@dataclass(frozen=True, slots=True)
class SkippedJsonFile:
    """A file of a JSON batch that was left out, and why, in plain words."""

    path: str
    reason: str


def materialize_json_files(
    files: list[tuple[Path, str]], record_path: str | None
) -> tuple[pl.DataFrame, list[SkippedJsonFile]]:
    """Read several JSON and JSON Lines files as one table, one way.

    Each pair is a file and the name its rows carry in the leading
    ``file_path`` column. Every file is read at ``record_path`` (``None``:
    the first readable file's default), so a batch never mixes structures.
    A file that isn't valid JSON or UTF-8, or has no records there, is left
    out and returned with its reason; the batch fails only when no file
    gives a row.
    """

    try:
        sources: list[JsonSource] = []
        skipped: list[SkippedJsonFile] = []
        for path, label in files:
            reason, document = _read_batch_json(path)
            if reason is None:
                sources.append(JsonSource(label, document))
            else:
                skipped.append(SkippedJsonFile(label, reason))
        if not sources:
            raise JsonRecordsError(_none_readable(skipped))
        try:
            frame, missing, path = flatten_json_batch(
                sources, record_path, file_column="file_path"
            )
        except JsonRecordsError as exc:
            if not skipped:
                raise
            raise JsonRecordsError(f"{exc} {_none_readable(skipped)}") from exc
        place = describe_record_path(path)
        skipped.extend(SkippedJsonFile(label, f"No records at {place}") for label in missing)
        order = {label: index for index, (_path, label) in enumerate(files)}
        skipped.sort(key=lambda item: order[item.path])
        return frame, skipped
    except _DATA_FILE_LOAD_EXCEPTIONS as exc:
        raise DataFileLoadError("Data file could not be loaded") from exc


def _read_batch_json(path: Path) -> tuple[str | None, object]:
    """Parse one file of a batch: (None, document), or (why it can't be read, None)."""

    try:
        return None, read_json_document(path)
    except InvalidJsonLine as exc:
        return f"Line {exc.line} isn't valid JSON", None
    except UnicodeError:
        return "Not saved as UTF-8 text", None
    except json.JSONDecodeError as exc:
        return f"Not valid JSON (line {exc.lineno})", None


def _none_readable(skipped: list[SkippedJsonFile]) -> str:
    named = "; ".join(f"{item.path}: {item.reason}" for item in skipped[:3])
    more = f" and {len(skipped) - 3} more" if len(skipped) > 3 else ""
    return f"None of the files could be read ({named}{more})."


_DATA_FILE_LOAD_EXCEPTIONS = (
    OSError,
    UnicodeError,
    ValueError,
    zipfile.BadZipFile,
    zipfile.LargeZipFile,
    fastexcel.FastExcelError,
    pl.exceptions.PolarsError,
    # zipfile raises RuntimeError for password-protected members.
    RuntimeError,
)


def describe_load_failure(exc: BaseException, filename: str = "") -> str:
    """Why a file could not be read, and what to do, in plain words (issue 205).

    Looks through the cause chain of a ``DataFileLoadError``; the library's own
    text stays in the diagnostic shown under Details.
    """

    chain: list[BaseException] = []
    current: BaseException | None = exc
    while current is not None and current not in chain:
        chain.append(current)
        current = current.__cause__ or current.__context__
    text = " ".join(str(item).lower() for item in chain)
    kinds = tuple(type(item) for item in chain)
    file_type = detect_file_type(filename) if filename else "unknown"
    records_error = next(
        (item for item in chain if isinstance(item, JsonRecordsError)), None
    )
    if records_error is not None:
        return str(records_error)
    if any(issubclass(kind, UnicodeError) for kind in kinds) or "utf-8" in text or "utf8" in text:
        return (
            "The file isn't saved as UTF-8 text. Save it again as UTF-8 "
            "(in Excel: CSV UTF-8) and upload it again."
        )
    if "encrypted" in text or "password" in text:
        return (
            "The ZIP file is password-protected. Unzip it, or save it again "
            "without a password, then upload it again."
        )
    if any(issubclass(kind, zipfile.BadZipFile) for kind in kinds):
        return "The ZIP file is damaged or incomplete. Create it again and upload it."
    if "empty excel sheet" in text:
        return "The sheet is empty."
    if any(issubclass(kind, pl.exceptions.NoDataError) for kind in kinds) or "empty" in text:
        return "The file is empty."
    if file_type == "excel" or any(issubclass(kind, fastexcel.FastExcelError) for kind in kinds):
        return (
            "Wordflow couldn't read this spreadsheet. Open it in Excel, save it "
            "again as .xlsx, and upload it again."
        )
    if file_type in {"json", "jsonl"} or "json" in text:
        return (
            "The JSON file isn't valid. Check it with a JSON validator, then "
            "upload it again."
        )
    if any(issubclass(kind, pl.exceptions.PolarsError) for kind in kinds):
        return (
            "Wordflow couldn't read the rows of this file. Check that every row "
            "has the same number of columns and that text containing commas is "
            "in quotes."
        )
    return "Wordflow couldn't read this file. Check that it isn't damaged, then try again."


def _load_data_file(
    file_path: Path,
    sheet_name: str | None,
    max_directory_bytes: int | None = None,
    record_path: str | None = None,
) -> pl.LazyFrame | pl.DataFrame:
    # Callers admit only real (no-follow) directories through the user-file gate.
    if file_path.is_dir():
        return read_directory_documents(file_path, max_total_bytes=max_directory_bytes)
    file_type = detect_file_type(file_path.name)

    if file_type == "csv":
        return pl.scan_csv(file_path, infer_schema_length=None)
    if file_type == "parquet":
        return pl.scan_parquet(file_path)
    if file_type == "avro":
        return pl.read_avro(file_path)
    if file_type == "ipc":
        return pl.scan_ipc(file_path)
    if file_type in {"json", "jsonl"}:
        # JSON need not be a table: the rows are the records at
        # ``record_path``, first-level fields only (json_records).
        document = read_json_document(file_path)
        return flatten_json_sources(
            [JsonSource(file_path.name, document)], record_path
        )
    if file_type == "tsv":
        return pl.scan_csv(file_path, separator="\t", infer_schema_length=None)
    if file_type == "excel":
        validate_spreadsheet_container(file_path)
        result = (
            pl.read_excel(file_path, sheet_name=sheet_name)
            if sheet_name is not None
            else pl.read_excel(file_path)
        )
        if not isinstance(result, pl.DataFrame):
            raise RuntimeError("Excel import did not produce one DataFrame")
        return result
    if file_type == "text":
        return read_text_file(file_path)
    if file_type == "zip":
        return read_zip_file(file_path)
    raise ValueError(f"Unsupported file type: {file_type}")


def read_text_file(file_path: Path) -> pl.DataFrame:
    """Read a plain text file into a single-column Polars DataFrame."""
    content = file_path.read_text(encoding="utf-8")
    lines = content.splitlines()
    if not lines:
        return pl.DataFrame({"text": []})
    return pl.DataFrame({"text": lines})


_ZIP_DOCUMENT_SCHEMA = {
    "file_path": pl.String,
    "base_name": pl.String,
    "extension": pl.String,
    "document": pl.String,
}


# A folder may hold at most this many files, bounding memory and listing time.
MAX_DIRECTORY_DOCUMENTS: Final = 100_000

# Only plain-text document files become rows in a folder or ZIP of documents.
DOCUMENT_EXTENSIONS: Final = frozenset(
    suffix for suffix, kind in LOADABLE_FILE_TYPES.items() if kind == "text"
)


@dataclass(frozen=True, slots=True)
class SkippedDocumentFiles:
    """Files left out of a document table, counted per extension and reason."""

    unsupported: dict[str, int]
    not_utf8: dict[str, int]

    def as_report(self) -> list[dict[str, str | int]]:
        """Largest groups first; ``extension`` is lower-case without the dot."""

        rows = [
            {"extension": extension, "reason": reason, "count": count}
            for reason, counts in (
                ("unsupported_type", self.unsupported),
                ("not_utf8", self.not_utf8),
            )
            for extension, count in counts.items()
        ]
        return sorted(rows, key=lambda row: (-int(row["count"]), str(row["extension"])))


def _extension_label(path: PurePosixPath) -> str:
    return path.suffix.lower().lstrip(".")


def _is_skipped_document_path(path: PurePosixPath) -> bool:
    """Ignore OS metadata and hidden entries (``__MACOSX``, ``._*``, ``.DS_Store``, ``.git``)."""

    return any(part == "__MACOSX" or part.startswith(".") for part in path.parts)


class _DocumentCollector:
    """Turn candidate files into document rows and count what was skipped."""

    def __init__(self) -> None:
        self.records: list[dict[str, str]] = []
        self._unsupported: Counter[str] = Counter()
        self._not_utf8: Counter[str] = Counter()

    def wants(self, path: PurePosixPath) -> bool:
        """Return whether ``path`` is a document; count it as skipped otherwise."""

        if path.suffix.lower() in DOCUMENT_EXTENSIONS:
            return True
        self._unsupported[_extension_label(path)] += 1
        return False

    def add(self, path: PurePosixPath, content: bytes) -> None:
        try:
            document = content.decode("utf-8", errors="strict")
        except UnicodeDecodeError:
            self._not_utf8[_extension_label(path)] += 1
            return
        self.records.append(
            {
                "file_path": path.as_posix(),
                "base_name": path.stem,
                "extension": path.suffix,
                "document": document,
            }
        )

    def result(self) -> tuple[pl.DataFrame, SkippedDocumentFiles]:
        return (
            pl.DataFrame(self.records, schema=_ZIP_DOCUMENT_SCHEMA),
            SkippedDocumentFiles(dict(self._unsupported), dict(self._not_utf8)),
        )


def _read_zip_documents(file_path: Path) -> tuple[pl.DataFrame, SkippedDocumentFiles]:
    collector = _DocumentCollector()
    try:
        with zipfile.ZipFile(file_path) as archive:
            members = _validate_zip_members(archive, label="ZIP archive")
            for member in sorted(members, key=lambda item: item.filename):
                if member.is_dir():
                    continue
                path = PurePosixPath(member.filename)
                if _is_skipped_document_path(path) or not collector.wants(path):
                    continue
                collector.add(path, archive.read(member))
    except (OSError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
        raise ValueError("ZIP archive is invalid") from exc
    return collector.result()


def _read_directory_documents(
    root: Path, max_total_bytes: int | None
) -> tuple[pl.DataFrame, SkippedDocumentFiles]:
    return _collect_documents([(root, PurePosixPath())], max_total_bytes)


def _collect_documents(
    entries: list[tuple[Path, PurePosixPath]], max_total_bytes: int | None
) -> tuple[pl.DataFrame, SkippedDocumentFiles]:
    """Read text documents from folders (walked) and single files.

    Each entry is a real path and its row path: a folder's files are named
    below it, a file keeps its own. The folder rules apply to everything:
    hidden and OS files and links are ignored, only text documents become
    rows, and the file count and total size are bounded. A file reached
    twice (selected and inside a selected folder) is read once.
    """

    collector = _DocumentCollector()
    documents: dict[PurePosixPath, Path] = {}
    total_bytes = 0
    file_count = 0
    pending: list[tuple[Path, PurePosixPath]] = []

    def consider(path: Path, relative: PurePosixPath, size: int) -> None:
        nonlocal total_bytes, file_count
        if relative in documents:
            return
        file_count += 1
        if file_count > MAX_DIRECTORY_DOCUMENTS:
            raise DirectoryTooLargeError("Folder contains too many files to load")
        if not collector.wants(relative):
            return
        total_bytes += size
        if max_total_bytes is not None and total_bytes > max_total_bytes:
            raise DirectoryTooLargeError("Folder is too large to load")
        documents[relative] = path

    for path, relative in entries:
        metadata = path.lstat()
        if is_link_or_reparse(metadata):
            continue
        if stat.S_ISDIR(metadata.st_mode):
            pending.append((path, relative))
        elif stat.S_ISREG(metadata.st_mode) and not _is_skipped_document_path(relative):
            consider(path, relative, metadata.st_size)
    while pending:
        directory, relative = pending.pop()
        with os.scandir(directory) as scanned:
            for entry in scanned:
                child = relative / entry.name
                if _is_skipped_document_path(child):
                    continue
                metadata = entry.stat(follow_symlinks=False)
                if is_link_or_reparse(metadata):
                    continue
                if stat.S_ISDIR(metadata.st_mode):
                    pending.append((Path(entry.path), child))
                    continue
                if not stat.S_ISREG(metadata.st_mode):
                    continue
                consider(Path(entry.path), child, metadata.st_size)
    for relative, path in sorted(documents.items(), key=lambda item: item[0].as_posix()):
        collector.add(relative, path.read_bytes())
    return collector.result()


def read_selected_documents(
    entries: list[tuple[Path, PurePosixPath]], *, max_total_bytes: int | None = None
) -> tuple[pl.DataFrame, SkippedDocumentFiles]:
    """Read chosen files and folders as one document table (issue 309).

    ``entries`` pair each real path with its row path, relative to the folder
    that contains the whole selection. Same rules as adding a folder.
    """

    try:
        return _collect_documents(entries, max_total_bytes)
    except _DATA_FILE_LOAD_EXCEPTIONS as exc:
        raise DataFileLoadError("Data file could not be loaded") from exc


def read_zip_file(file_path: Path) -> pl.DataFrame:
    """Read safe UTF-8 text-document ZIP members into the document table."""

    return _read_zip_documents(file_path)[0]


def read_directory_documents(
    root: Path, *, max_total_bytes: int | None = None
) -> pl.DataFrame:
    """Read a folder tree into the same document table as a ZIP of documents.

    Walks subfolders recursively in path order without following symbolic
    links, junctions, or other reparse points (they are ignored), so the walk
    cannot leave the chosen folder. ``file_path`` is relative to ``root``.
    Only text-document files count towards ``max_total_bytes``.
    """

    return _read_directory_documents(root, max_total_bytes)[0]


def read_documents(
    path: Path, *, max_total_bytes: int | None = None
) -> tuple[pl.DataFrame, SkippedDocumentFiles] | None:
    """Read a folder or ZIP as documents plus a skip report; None for other files.

    Used by source Data Block creation, which reports skipped files to the user.
    Only ``.txt``, ``.text``, ``.md``, ``.rst`` and ``.log`` files become rows,
    each holding the whole file; other types and non-UTF-8 text are counted.
    """

    try:
        if path.is_dir():
            return _read_directory_documents(path, max_total_bytes)
        if detect_file_type(path.name) == "zip":
            return _read_zip_documents(path)
    except _DATA_FILE_LOAD_EXCEPTIONS as exc:
        raise DataFileLoadError("Data file could not be loaded") from exc
    return None


# Table formats that a ZIP member (or folder file) can load as its own Data Block.
TABLE_EXTENSIONS: Final = frozenset(
    suffix
    for suffix, kind in LOADABLE_FILE_TYPES.items()
    if kind not in {"text", "zip"}
)


def is_table_path(name: str) -> bool:
    """Return whether ``name`` has a loadable table extension (never ``.zip``)."""

    return PurePosixPath(name).suffix.lower() in TABLE_EXTENSIONS


@dataclass(frozen=True)
class ZipTableListing:
    """The table files inside a ZIP, and the ZIPs inside it that were not opened."""

    # (member path, size, sheet names for a workbook, else None)
    members: list[tuple[str, int, list[str] | None]]
    nested_archives: list[str]
    # Text documents that Texts mode would make rows of.
    text_documents: int = 0


def zip_table_members(file_path: Path, *, max_workbook_bytes: int) -> ZipTableListing:
    """List every table file inside a ZIP, with the sheet names of workbooks.

    Nested ZIPs are not opened (issue 323: one level only, for cost) but are
    listed so the window can say they were skipped; hidden and OS metadata
    members are ignored. A workbook's sheet names come from reading the member
    into memory (bounded by ``max_workbook_bytes``); no sheet is loaded.
    """

    try:
        with zipfile.ZipFile(file_path) as archive:
            members = _validate_zip_members(archive, label="ZIP archive")
            visible = [
                member
                for member in members
                if not member.is_dir()
                and not _is_skipped_document_path(PurePosixPath(member.filename))
            ]
            tables = []
            for member in sorted(visible, key=lambda item: item.filename):
                if not is_table_path(member.filename):
                    continue
                sheets = None
                if detect_file_type(member.filename) == "excel":
                    sheets = _member_sheet_names(archive, member, max_workbook_bytes)
                tables.append((member.filename, member.file_size, sheets))
            nested = sorted(
                member.filename
                for member in visible
                if detect_file_type(member.filename) == "zip"
            )
            texts = sum(
                PurePosixPath(member.filename).suffix.lower() in DOCUMENT_EXTENSIONS
                for member in visible
            )
    except (OSError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
        raise ValueError("ZIP archive is invalid") from exc
    return ZipTableListing(members=tables, nested_archives=nested, text_documents=texts)


def _member_sheet_names(
    archive: zipfile.ZipFile, member: zipfile.ZipInfo, max_bytes: int
) -> list[str] | None:
    """Sheet names of a workbook inside a ZIP, or None when it can't be read."""

    if member.file_size > max_bytes:
        return None
    try:
        with archive.open(member) as source:
            content = source.read(max_bytes + 1)
        if len(content) > max_bytes:
            return None
        return workbook_sheet_names(content, PurePosixPath(member.filename).suffix)
    except (OSError, ValueError, zipfile.BadZipFile, fastexcel.FastExcelError):
        return None


def workbook_sheet_names(source: Path | bytes, suffix: str | None = None) -> list[str]:
    """The sheet names of a workbook, without loading any sheet.

    ``source`` is a file, or a workbook's bytes with its ``suffix``. Raises
    ValueError when the workbook can't be read.
    """

    extension = (source.suffix if isinstance(source, Path) else suffix or "").lower()
    if extension != ".xls":
        # Bound the workbook's own ZIP container before parsing it.
        try:
            container = source if isinstance(source, Path) else io.BytesIO(source)
            with zipfile.ZipFile(container) as workbook:
                _validate_zip_members(workbook, label="Spreadsheet")
        except (OSError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
            raise ValueError("Spreadsheet container is invalid") from exc
    try:
        return [str(name) for name in fastexcel.read_excel(source).sheet_names]
    except fastexcel.FastExcelError as exc:
        raise ValueError("Excel workbook could not be read") from exc


def extract_zip_table_member(
    file_path: Path, member_name: str, destination_dir: Path, *, max_bytes: int
) -> Path:
    """Extract one table member into ``destination_dir`` for the standard loaders.

    The member keeps only its extension on disk (``member.csv``), so its name
    cannot escape the destination. Raises ``DirectoryTooLargeError`` when the
    member exceeds ``max_bytes``.
    """

    if not is_table_path(member_name):
        raise ValueError("ZIP member is not a table file")
    try:
        with zipfile.ZipFile(file_path) as archive:
            members = _validate_zip_members(archive, label="ZIP archive")
            member = next(
                (item for item in members if item.filename == member_name), None
            )
            if member is None or member.is_dir():
                raise ValueError("ZIP member not found")
            if member.file_size > max_bytes:
                raise DirectoryTooLargeError("ZIP member is too large to load")
            target = destination_dir / f"member{PurePosixPath(member_name).suffix.lower()}"
            written = 0
            with archive.open(member) as source, target.open("wb") as sink:
                while chunk := source.read(1024 * 1024):
                    written += len(chunk)
                    if written > max_bytes:
                        raise DirectoryTooLargeError("ZIP member is too large to load")
                    sink.write(chunk)
            return target
    except (OSError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
        raise ValueError("ZIP archive is invalid") from exc


def validate_spreadsheet_container(file_path: Path) -> None:
    """Bound and validate ZIP-based spreadsheet containers before parsing."""

    if file_path.suffix.lower() == ".xls":
        return
    try:
        with zipfile.ZipFile(file_path) as archive:
            _validate_zip_members(archive, label="Spreadsheet")
    except (OSError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
        raise ValueError("Spreadsheet container is invalid") from exc


def _validate_zip_members(
    archive: zipfile.ZipFile,
    *,
    label: str,
) -> list[zipfile.ZipInfo]:
    """Validate a ZIP directory before any member is read."""

    members = archive.infolist()
    seen: set[str] = set()
    for member in members:
        raw_name = member.orig_filename
        name = raw_name[:-1] if member.is_dir() and raw_name.endswith("/") else raw_name
        posix = PurePosixPath(name)
        windows = PureWindowsPath(name)
        if (
            not name
            or "\\" in name
            or "\x00" in name
            or posix.is_absolute()
            or windows.drive
            or windows.root
            or any(part in {"", ".", ".."} for part in name.split("/"))
        ):
            raise ValueError(f"{label} contains an unsafe member path")
        collision = unicodedata.normalize("NFC", name).casefold()
        if collision in seen:
            raise ValueError(f"{label} contains colliding member names")
        seen.add(collision)
        if member.flag_bits & 0x1:
            raise ValueError(f"Encrypted {label.lower()}s are unsupported")
        unix_mode = (member.external_attr >> 16) & 0xFFFF
        kind = stat.S_IFMT(unix_mode)
        allowed = {0, stat.S_IFDIR} if member.is_dir() else {0, stat.S_IFREG}
        if kind not in allowed:
            raise ValueError(f"{label} contains a link or special file")
        if member.file_size:
            if member.compress_size == 0:
                raise ValueError(f"{label} compression ratio is invalid")
            if member.file_size / member.compress_size > 200:
                raise ValueError(f"{label} compression ratio is too high")
    return members


_JS_MAX_SAFE_INTEGER = 2**53 - 1

_CANONICAL_DATETIME = pl.Datetime(time_unit="us", time_zone="UTC")
_INTEGERS_TO_PROMOTE = {
    pl.Int8,
    pl.Int16,
    pl.Int32,
    pl.UInt8,
    pl.UInt16,
    pl.UInt32,
    pl.UInt64,
}


def normalize_dtypes(
    df: pl.DataFrame,
) -> tuple[pl.DataFrame, list[dict[str, str]]]:
    """Coerce columns to the project's canonical dtype profile.

    Returns the normalized frame plus a per-column change log
    ``[{"column", "from_dtype", "to_dtype", "reason"}, ...]`` so callers can
    surface a consolidated warning to the user. The change log is empty when
    nothing needed casting.

    ``NodeService`` returns the change log with the created Data Block so the
    caller can explain any normalization applied at ingestion.
    """
    if df.width == 0:
        return df, []

    changes: list[dict[str, str]] = []
    casts: list[pl.Expr] = []

    for col, dtype in df.schema.items():
        if isinstance(dtype, pl.Datetime) and is_excel_day_zero(df[col]):
            # Times without a date, such as a transcript's 07:58.5 in a cell
            # formatted mm:ss.0, which Excel keeps on its day zero (issue 324).
            casts.append(elapsed_from_datetime(pl.col(col)).alias(col))
            changes.append(
                {
                    "column": col,
                    "from_dtype": str(dtype),
                    "to_dtype": str(ELAPSED_DTYPE),
                    "reason": (
                        "the values are times without a date (Excel keeps them "
                        "on 30 or 31 December 1899), so Wordflow reads them as "
                        "elapsed time"
                    ),
                }
            )
        elif isinstance(dtype, pl.Duration):
            if dtype.time_unit == "us":
                continue
            casts.append(pl.col(col).cast(ELAPSED_DTYPE).alias(col))
            changes.append(
                {
                    "column": col,
                    "from_dtype": str(dtype),
                    "to_dtype": str(ELAPSED_DTYPE),
                    "reason": "stored to the microsecond (a change you won't see)",
                }
            )
        elif isinstance(dtype, pl.Datetime):
            time_unit = dtype.time_unit
            time_zone = dtype.time_zone
            if time_unit == "us" and time_zone == "UTC":
                continue
            expr = pl.col(col)
            reason_parts: list[str] = []
            if time_zone is None:
                expr = expr.dt.replace_time_zone("UTC")
                reason_parts.append(
                    "the times have no time zone, so Wordflow reads them as UTC"
                )
            elif time_zone != "UTC":
                expr = expr.dt.convert_time_zone("UTC")
                reason_parts.append(f"the times were converted from {time_zone} to UTC")
            if time_unit != "us":
                expr = expr.dt.cast_time_unit("us")
                reason_parts.append(
                    "stored to the microsecond (a change you won't see)"
                )
            casts.append(expr.alias(col))
            changes.append(
                {
                    "column": col,
                    "from_dtype": str(dtype),
                    "to_dtype": str(_CANONICAL_DATETIME),
                    "reason": "; ".join(reason_parts),
                }
            )
        elif dtype in _INTEGERS_TO_PROMOTE:
            casts.append(pl.col(col).cast(pl.Int64).alias(col))
            kind = "unsigned" if str(dtype).startswith("UInt") else "narrower signed"
            changes.append(
                {
                    "column": col,
                    "from_dtype": str(dtype),
                    "to_dtype": "Int64",
                    "reason": (
                        f"{kind} whole numbers stored in the standard size, so "
                        "Data Blocks from different files line up (a change "
                        "you won't see)"
                    ),
                }
            )
        elif dtype == pl.Float32:
            casts.append(pl.col(col).cast(pl.Float64).alias(col))
            changes.append(
                {
                    "column": col,
                    "from_dtype": "Float32",
                    "to_dtype": "Float64",
                    "reason": (
                        "decimals stored in the standard size, so Data Blocks "
                        "from different files line up (a change you won't see)"
                    ),
                }
            )
        elif dtype == pl.Null:
            # A column with no value in any row has no type of its own, and
            # the Data Editor could only call it "other". Read as text, an
            # empty column can be filled, converted and joined like any other.
            casts.append(pl.col(col).cast(pl.String).alias(col))
            changes.append(
                {
                    "column": col,
                    "from_dtype": "Null",
                    "to_dtype": "String",
                    "reason": (
                        "every cell is empty, so Wordflow reads the column as "
                        "text (a change you won't see)"
                    ),
                }
            )
        elif isinstance(dtype, pl.List) and dtype.inner == pl.Null:
            # The same for lists that are all empty or missing.
            casts.append(pl.col(col).cast(pl.List(pl.String)).alias(col))
            changes.append(
                {
                    "column": col,
                    "from_dtype": str(dtype),
                    "to_dtype": str(pl.List(pl.String)),
                    "reason": (
                        "every list is empty, so Wordflow reads the column as "
                        "lists of text (a change you won't see)"
                    ),
                }
            )

    if casts:
        df = df.with_columns(casts)
    return df, changes
