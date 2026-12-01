#!/usr/bin/env python3
"""Restore a trusted disposable archive with one server request per phase."""
import argparse
import ctypes
from itertools import groupby
import pathlib
import re
import subprocess
import tempfile
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("archive", type=pathlib.Path)
parser.add_argument("insert_archive", type=pathlib.Path)
parser.add_argument("database")
parser.add_argument("--pg-major", choices=("16", "18"), default="18")
args = parser.parse_args()
if not re.fullmatch(r"nasj_(?:diag_[0-9a-f]{32}|[a-z0-9]{40,58})", args.database):
    parser.error("unexpected disposable database name")

restore = [
    f"/usr/lib/postgresql/{args.pg_major}/bin/pg_restore",
    "--no-owner", "--no-acl", "--exit-on-error",
]

def sql_for_phase(archive, phase, selection=None):
    options = [] if selection is None else ["--use-list", selection]
    raw = subprocess.check_output([*restore, f"--section={phase}", *options, "--file=-", archive])
    framing = list(re.finditer(rb"(?m)^\\(restrict|unrestrict) ([A-Za-z0-9]+)\r?\n", raw))
    if (len(framing) != 2
            or framing[0].group(1) != b"restrict"
            or framing[1].groups() != (b"unrestrict", framing[0].group(2))):
        raise RuntimeError("unexpected pg_restore SQL framing")
    sql = raw[framing[0].end():framing[1].start()]
    if not sql or len(sql) > 8 * 1024 * 1024 or b"\x00" in sql:
        raise RuntimeError("invalid or oversized phase SQL")
    return sql

phases = [
    ("pre_data", sql_for_phase(args.archive, "pre-data")),
    ("table_data", sql_for_phase(args.insert_archive, "data")),
]
if re.search(rb"(?m)^COPY\s", phases[1][1]):
    raise RuntimeError("expected INSERT-form data for the batched request")

toc = subprocess.check_output([*restore, "--list", args.archive], text=True)
entries = [line for line in toc.splitlines() if re.match(r"^\d+;", line)]
def post_class(line):
    if re.match(r"^\d+; \d+ \d+ (?:INDEX|CONSTRAINT|FK CONSTRAINT|CHECK CONSTRAINT) ", line):
        return "indexes_and_constraints"
    return "other_post_data"

with tempfile.TemporaryDirectory(prefix="nasj-restore-toc-") as temp:
    selection = pathlib.Path(temp) / "selection"
    for index, (kind, group) in enumerate(groupby(entries, post_class)):
        selection.write_text("\n".join(group) + "\n")
        phases.append((f"{kind}_{index:02}", sql_for_phase(args.archive, "post-data", selection)))

libpq = ctypes.CDLL("libpq.so.5")
def function(name, output, *inputs):
    method = getattr(libpq, name)
    method.restype = output
    method.argtypes = inputs
    return method

ptr = ctypes.c_void_p
string = ctypes.c_char_p
connect = function("PQconnectdb", ptr, string)
status = function("PQstatus", ctypes.c_int, ptr)
execute = function("PQexec", ptr, ptr, string)
result_status = function("PQresultStatus", ctypes.c_int, ptr)
result_error = function("PQresultErrorField", string, ptr, ctypes.c_int)
clear = function("PQclear", None, ptr)
finish = function("PQfinish", None, ptr)

started = time.monotonic()
conn = connect(f"dbname={args.database}".encode("ascii"))
if not conn:
    raise RuntimeError("libpq could not allocate a connection")
try:
    if status(conn) != 0:
        raise RuntimeError("libpq could not establish the pinned database connection")
    print(f"atomic_connection_seconds={time.monotonic() - started:.3f}", flush=True)

    def send(sql, phase):
        start = time.monotonic()
        result = execute(conn, sql)
        if not result:
            raise RuntimeError(f"{phase} produced no SQL result")
        try:
            if result_status(result) not in (1, 2):
                code = result_error(result, ord("C"))
                raise RuntimeError(f"{phase} failed with SQLSTATE {code!r}")
        finally:
            clear(result)
        elapsed = time.monotonic() - start
        print(f"{phase}_seconds={elapsed:.3f} {phase}_sql_bytes={len(sql)}", flush=True)

    send(b"BEGIN", "begin")
    for phase, sql in phases:
        send(sql, phase)
    send(b"COMMIT", "commit")
finally:
    finish(conn)
