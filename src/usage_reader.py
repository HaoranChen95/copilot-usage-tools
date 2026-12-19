#!/usr/bin/env python3
import json
import os
import sqlite3
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

MAX_SESSION_FILE_BYTES = 25 * 1024 * 1024
MAX_SESSION_FILES = 10000
MAX_SESSION_DATA_BYTES = 256 * 1024 * 1024
MAX_USAGE_RECORDS = 50000
MAX_JSON_NODES = 1000000
USAGE_COLUMNS = {
    "session_id",
    "created_at",
    "model",
    "input_tokens",
    "output_tokens",
    "total_nano_aiu",
}


class ScanLimitReached(Exception):
    pass


def parse_datetime(value):
    if isinstance(value, (int, float)):
        seconds = value / 1000 if value > 10_000_000_000 else value
        try:
            return datetime.fromtimestamp(seconds, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    if not isinstance(value, str) or not value.strip():
        return None
    normalized = value.strip().replace("Z", "+00:00")
    try:
        result = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    if result.tzinfo is None:
        result = result.replace(tzinfo=timezone.utc)
    return result.astimezone(timezone.utc)


def local_date(value):
    parsed = parse_datetime(value)
    return parsed.astimezone().date().isoformat() if parsed else None


def empty_usage(source, session_id, project, date, model, input_tokens, output_tokens, cost=None):
    return {
        "source": source,
        "sessionId": session_id,
        "project": project or "(unknown)",
        "date": date,
        "model": model or "(unknown)",
        "inputTokens": input_tokens,
        "outputTokens": output_tokens,
        "totalTokens": input_tokens + output_tokens,
        "costNanoAiu": cost,
        "calls": 1,
    }


def add_source_usage(records, source, session_id, project, date, model, input_tokens, output_tokens, cost=None):
    if date is None or input_tokens is None or output_tokens is None:
        return False
    if (
        not isinstance(input_tokens, int)
        or isinstance(input_tokens, bool)
        or not isinstance(output_tokens, int)
        or isinstance(output_tokens, bool)
        or input_tokens < 0
        or output_tokens < 0
    ):
        return False
    if len(records) >= MAX_USAGE_RECORDS:
        return False
    records.append(
        empty_usage(source, session_id, project, date, model, input_tokens, output_tokens, cost)
    )
    return True


def copilot_home():
    configured = os.environ.get("COPILOT_HOME")
    return Path(configured).expanduser() if configured else Path.home() / ".copilot"


def project_name(repository, cwd):
    if isinstance(repository, str) and repository.strip():
        return repository.strip()
    if isinstance(cwd, str) and cwd.strip():
        return Path(cwd).name or "(unknown)"
    return "(unknown)"


def read_cli_database(records, sources, warnings):
    database_path = copilot_home() / "session-store.db"
    if not database_path.is_file():
        sources.append({"name": "Copilot CLI", "status": "not found", "records": 0})
        return

    source = None
    try:
        try:
            source = sqlite3.connect(f"{database_path.resolve().as_uri()}?mode=ro", uri=True)
            source.execute("BEGIN")
        except sqlite3.Error as error:
            warnings.append(f"Copilot CLI database could not be read: {error}")
            sources.append({"name": "Copilot CLI", "status": "unavailable", "records": 0})
            return

        tables = {
            row[0]
            for row in source.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        }
        if "assistant_usage_events" not in tables or "sessions" not in tables:
            warnings.append("Copilot CLI database schema is not supported by this version.")
            sources.append({"name": "Copilot CLI", "status": "unsupported schema", "records": 0})
            return

        usage_columns = {
            row[1] for row in source.execute("PRAGMA table_info('assistant_usage_events')")
        }
        session_columns = {row[1] for row in source.execute("PRAGMA table_info('sessions')")}
        missing_usage = sorted(USAGE_COLUMNS - usage_columns)
        missing_sessions = sorted({"id", "repository", "cwd"} - session_columns)
        if missing_usage or missing_sessions:
            missing = ", ".join(missing_usage + missing_sessions)
            warnings.append(f"Copilot CLI database schema is missing required fields: {missing}.")
            sources.append({"name": "Copilot CLI", "status": "unsupported schema", "records": 0})
            return

        query = """
            SELECT e.session_id, e.created_at, e.model, e.input_tokens, e.output_tokens,
                   e.total_nano_aiu, s.repository, s.cwd
            FROM assistant_usage_events AS e
            LEFT JOIN sessions AS s ON s.id = e.session_id
            ORDER BY e.created_at DESC
        """
        count = 0
        for row in source.execute(query):
            session_id, created_at, model, input_tokens, output_tokens, cost, repository, cwd = row
            date = local_date(created_at)
            added = add_source_usage(
                records,
                "Copilot CLI",
                str(session_id),
                project_name(repository, cwd),
                date,
                model,
                input_tokens,
                output_tokens,
                cost,
            )
            if added:
                count += 1
            if len(records) >= MAX_USAGE_RECORDS:
                warnings.append("Usage records reached the 50,000 record limit; additional records may be omitted.")
                break
        status = "available" if count else "no usage records found"
        sources.append({"name": "Copilot CLI", "status": status, "records": count})
    finally:
        if source is not None:
            source.close()


TOKEN_INPUT_KEYS = ("inputTokens", "input_tokens", "promptTokens", "prompt_tokens")
TOKEN_OUTPUT_KEYS = ("outputTokens", "output_tokens", "completionTokens", "completion_tokens")
TIME_KEYS = ("timestamp", "createdAt", "created_at", "requestTimestamp", "completedAt", "startTime", "date")
MODEL_KEYS = ("model", "modelId", "model_id", "modelName")
SESSION_KEYS = ("sessionId", "session_id")


def first_number(record, keys):
    for key in keys:
        value = record.get(key)
        if isinstance(value, int) and not isinstance(value, bool):
            return value
    return None


def first_value(record, keys, inherited=None):
    for key in keys:
        value = record.get(key)
        if value is not None:
            return value
    return inherited


def vscode_usage_nodes(node, inherited_time=None, inherited_model=None, inherited_session=None):
    pending = [(node, inherited_time, inherited_model, inherited_session)]
    visited = 0
    while pending and visited < MAX_JSON_NODES:
        current, current_time, current_model, current_session = pending.pop()
        visited += 1
        if isinstance(current, dict):
            timestamp = first_value(current, TIME_KEYS, current_time)
            model = first_value(current, MODEL_KEYS, current_model)
            session_id = first_value(current, SESSION_KEYS, current_session)
            input_tokens = first_number(current, TOKEN_INPUT_KEYS)
            output_tokens = first_number(current, TOKEN_OUTPUT_KEYS)

            if input_tokens is not None and output_tokens is not None:
                yield (timestamp, model, session_id, input_tokens, output_tokens)
                continue

            pending.extend(
                (value, timestamp, model, session_id)
                for value in reversed(tuple(current.values()))
                if isinstance(value, (dict, list))
            )
        elif isinstance(current, list):
            pending.extend(
                (value, current_time, current_model, current_session)
                for value in reversed(current)
                if isinstance(value, (dict, list))
            )
    if pending:
        raise ScanLimitReached("VS Code session exceeded the 1,000,000-node scan limit.")


def vscode_storage_roots():
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return []
    user_roots = [
        Path(appdata) / "Code" / "User",
        Path(appdata) / "Code - Insiders" / "User",
        Path(appdata) / "VSCodium" / "User",
    ]
    roots = []
    for user_root in user_roots:
        roots.append(user_root / "workspaceStorage")
        profiles = user_root / "profiles"
        if profiles.is_dir():
            roots.extend(profile / "workspaceStorage" for profile in profiles.iterdir() if profile.is_dir())
    return roots


def vscode_session_files():
    files = []
    for storage_root in vscode_storage_roots():
        if not storage_root.is_dir():
            continue
        for workspace in storage_root.iterdir():
            sessions = workspace / "chatSessions"
            if sessions.is_dir():
                for session_file in sessions.glob("*.json"):
                    files.append(session_file)
                    if len(files) >= MAX_SESSION_FILES:
                        return files, True
    return files, False


def read_vscode_sessions(records, sources, warnings):
    if len(records) >= MAX_USAGE_RECORDS:
        sources.append({"name": "VS Code", "status": "not scanned (record limit reached)", "records": 0})
        return
    files, file_limit_reached = vscode_session_files()
    if file_limit_reached:
        warnings.append("VS Code session discovery reached the 10,000-file limit; later files may be omitted.")
    if not files:
        sources.append({"name": "VS Code", "status": "not found", "records": 0})
        return

    count = 0
    processed_bytes = 0
    for file_path in files:
        if len(records) >= MAX_USAGE_RECORDS:
            warnings.append("Usage records reached the 50,000 record limit; additional records may be omitted.")
            break
        try:
            file_size = file_path.stat().st_size
            if file_size > MAX_SESSION_FILE_BYTES:
                warnings.append(f"VS Code session file skipped because it is larger than 25 MB: {file_path.name}")
                continue
            if processed_bytes + file_size > MAX_SESSION_DATA_BYTES:
                warnings.append("VS Code session scan stopped after reaching the 256 MB read limit.")
                break
            processed_bytes += file_size
            if file_size == 0:
                continue
            with file_path.open("r", encoding="utf-8") as file:
                session = json.load(file)
        except (OSError, UnicodeError, json.JSONDecodeError, RecursionError) as error:
            warnings.append(f"VS Code session file could not be read ({file_path.name}): {error}")
            continue

        fallback_session_id = file_path.stem
        try:
            for timestamp, model, session_id, input_tokens, output_tokens in vscode_usage_nodes(session):
                date = local_date(timestamp)
                if date is None:
                    continue
                if add_source_usage(
                    records,
                    "VS Code",
                    str(session_id or fallback_session_id),
                    "VS Code",
                    date,
                    model,
                    input_tokens,
                    output_tokens,
                ):
                    count += 1
                if len(records) >= MAX_USAGE_RECORDS:
                    warnings.append("Usage scan stopped after reaching the 50,000 record limit.")
                    break
        except (RecursionError, ScanLimitReached) as error:
            warnings.append(f"VS Code session data could not be analyzed ({file_path.name}): {error}")
            continue
        if len(records) >= MAX_USAGE_RECORDS:
            break

    status = "available" if count else "no supported usage records found"
    sources.append({"name": "VS Code", "status": status, "records": count})


def aggregate(records):
    daily = defaultdict(lambda: {"inputTokens": 0, "outputTokens": 0, "calls": 0, "sessions": set()})
    conversations = {}
    for record in records:
        day = daily[record["date"]]
        day["inputTokens"] += record["inputTokens"]
        day["outputTokens"] += record["outputTokens"]
        day["calls"] += record["calls"]
        day["sessions"].add((record["source"], record["sessionId"]))

        key = (record["source"], record["sessionId"])
        conversation = conversations.setdefault(
            key,
            {
                "source": record["source"],
                "sessionId": record["sessionId"],
                "date": record["date"],
                "project": record["project"],
                "models": set(),
                "inputTokens": 0,
                "outputTokens": 0,
                "costNanoAiu": 0,
                "costDataCalls": 0,
                "calls": 0,
            },
        )
        if record["date"] > conversation["date"]:
            conversation["date"] = record["date"]
        conversation["models"].add(record["model"])
        conversation["inputTokens"] += record["inputTokens"]
        conversation["outputTokens"] += record["outputTokens"]
        conversation["calls"] += record["calls"]
        if isinstance(record["costNanoAiu"], (int, float)):
            conversation["costNanoAiu"] += record["costNanoAiu"]
            conversation["costDataCalls"] += 1

    daily_output = []
    for date, data in sorted(daily.items(), reverse=True):
        daily_output.append(
            {
                "date": date,
                "inputTokens": data["inputTokens"],
                "outputTokens": data["outputTokens"],
                "totalTokens": data["inputTokens"] + data["outputTokens"],
                "calls": data["calls"],
                "conversationCount": len(data["sessions"]),
            }
        )

    conversation_output = []
    for data in conversations.values():
        conversation_output.append(
            {
                **data,
                "totalTokens": data["inputTokens"] + data["outputTokens"],
                "models": sorted(data["models"]),
            }
        )
    conversation_output.sort(key=lambda item: (item["date"], item["source"], item["sessionId"]), reverse=True)
    return daily_output, conversation_output


def main():
    records = []
    sources = []
    warnings = []
    read_cli_database(records, sources, warnings)
    read_vscode_sessions(records, sources, warnings)
    daily, conversations = aggregate(records)
    output = {
        "sources": sources,
        "daily": daily,
        "conversations": conversations,
        "warnings": warnings,
    }
    json.dump(output, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
