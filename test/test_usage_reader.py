import sys
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import usage_reader


class UsageReaderTests(unittest.TestCase):
    def test_usage_records_group_by_conversation_across_days(self):
        records = []
        usage_reader.add_source_usage(records, "Copilot CLI", "session-a", "repo", "2026-12-18", "model-a", 10, 5, 100)
        usage_reader.add_source_usage(records, "Copilot CLI", "session-a", "repo", "2026-12-19", "model-b", 20, 7, 200)

        daily, conversations = usage_reader.aggregate(records)

        self.assertEqual([item["date"] for item in daily], ["2026-12-19", "2026-12-18"])
        self.assertEqual([item["conversationCount"] for item in daily], [1, 1])
        self.assertEqual(len(conversations), 1)
        self.assertEqual(conversations[0]["date"], "2026-12-19")
        self.assertEqual(conversations[0]["totalTokens"], 42)
        self.assertEqual(conversations[0]["costNanoAiu"], 300)

    def test_vscode_usage_uses_session_id_not_nested_request_id(self):
        session = {
            "sessionId": "session-a",
            "requests": [
                {
                    "id": "request-a",
                    "timestamp": "2026-12-19T10:00:00Z",
                    "modelId": "model-a",
                    "usage": {"promptTokens": 12, "completionTokens": 4},
                }
            ],
        }

        usage = list(usage_reader.vscode_usage_nodes(session))

        self.assertEqual(usage, [("2026-12-19T10:00:00Z", "model-a", "session-a", 12, 4)])

    def test_invalid_or_negative_usage_is_not_reported(self):
        records = []

        added = usage_reader.add_source_usage(records, "VS Code", "s", "p", "2026-12-19", "m", -1, 2)

        self.assertFalse(added)
        self.assertEqual(records, [])

    def test_cli_database_is_read_only_and_aggregated(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory) / "copilot-home"
            home.mkdir()
            database = home / "session-store.db"
            connection = sqlite3.connect(database)
            connection.executescript(
                """
                CREATE TABLE sessions (id TEXT, repository TEXT, cwd TEXT);
                CREATE TABLE assistant_usage_events (
                    session_id TEXT, created_at TEXT, model TEXT,
                    input_tokens INTEGER, output_tokens INTEGER, total_nano_aiu INTEGER
                );
                INSERT INTO sessions VALUES ('session-a', 'org/repo', 'C:/work/repo');
                INSERT INTO assistant_usage_events VALUES
                    ('session-a', '2026-12-18T10:00:00Z', 'model-a', 10, 5, 100),
                    ('session-a', '2026-12-19T10:00:00Z', 'model-b', 20, 7, 200);
                """
            )
            connection.close()

            records = []
            sources = []
            warnings = []
            with patch.dict("os.environ", {"COPILOT_HOME": str(home)}):
                usage_reader.read_cli_database(records, sources, warnings)

            _, conversations = usage_reader.aggregate(records)
            self.assertEqual(sources, [{"name": "Copilot CLI", "status": "available", "records": 2}])
            self.assertEqual(warnings, [])
            self.assertEqual(len(conversations), 1)
            self.assertEqual(conversations[0]["totalTokens"], 42)
            self.assertEqual(conversations[0]["costNanoAiu"], 300)
            verification = sqlite3.connect(database)
            try:
                self.assertEqual(verification.execute("SELECT COUNT(*) FROM sessions").fetchone()[0], 1)
            finally:
                verification.close()


if __name__ == "__main__":
    unittest.main()
