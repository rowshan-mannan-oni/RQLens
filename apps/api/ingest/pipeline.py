"""Synchronous load and profile steps, run by the worker in a thread.

Each step opens the project's DuckDB file itself; the worker holds a per-project lock so only
one writer touches a file at a time.
"""

from pathlib import Path
from typing import Any

import duckdb

from api.config import get_settings
from api.ingest.combine import CombinePlan, run_combine
from api.ingest.formats import load_file
from api.ingest.loader import LoadedColumn, LoadReport
from api.ingest.names import quote
from api.profiler.joins import JoinTable, find_joins
from api.profiler.tables import DatasetProfile, profile_table
from api.profiler.warnings import DataWarning
from api.semantic.pii import PiiResult, detect


def connect(db_path: Path, *, read_only: bool = False) -> duckdb.DuckDBPyConnection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return duckdb.connect(
        str(db_path),
        read_only=read_only,
        config={
            "memory_limit": get_settings().duckdb_memory_limit,
            "enable_external_access": True,  # needed to read the uploaded CSV
        },
    )


def run_load(db_path: Path, path: Path, table_name: str, kind: str = "csv") -> LoadReport:
    with connect(db_path) as con:
        return load_file(con, path, table_name, kind)


def run_combine_plan(db_path: Path, table_name: str, plan: CombinePlan) -> LoadReport:
    with connect(db_path) as con:
        return run_combine(con, table_name, plan)


def run_existing(
    db_path: Path, table_name: str, original_names: dict[str, str], warnings: list[DataWarning]
) -> LoadReport:
    """Describe a table that is already loaded, for profiling it again without reloading.

    Column types come from DuckDB; original headers and load warnings from the first load.
    """
    with connect(db_path) as con:
        described = con.execute(f"DESCRIBE {quote(table_name)}").fetchall()
        result = con.execute(f"SELECT count(*) FROM {quote(table_name)}").fetchone()
    return LoadReport(
        table_name=table_name,
        row_count=int(result[0]) if result else 0,
        columns=[
            LoadedColumn(name=name, original_name=original_names.get(name, name), physical_type=t)
            for name, t, *_ in described
        ],
        warnings=list(warnings),
    )


def run_profile(db_path: Path, report: LoadReport) -> DatasetProfile:
    with connect(db_path) as con:
        return profile_table(con, report)


def run_pii(db_path: Path, profile: DatasetProfile, table_name: str) -> dict[str, PiiResult]:
    with connect(db_path) as con:
        return {
            r.column.name: detect(con, table_name, r.column.name, r.column.physical_type, r.profile)
            for r in profile.columns
        }


def drop_table(db_path: Path, table_name: str) -> None:
    if not db_path.exists():
        return
    with connect(db_path) as con:
        con.execute(f"DROP TABLE IF EXISTS {quote(table_name)}")


def run_joins(db_path: Path, new: JoinTable, others: list[JoinTable]) -> list[dict[str, Any]]:
    if not others:
        return []
    with connect(db_path) as con:
        return find_joins(con, new, others)
