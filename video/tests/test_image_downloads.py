import unittest
from pathlib import Path

DOCKERFILE = Path(__file__).parents[1] / "Dockerfile"


class Downloads(unittest.TestCase):
    def test_every_download_is_patient(self) -> None:
        calls = [line for line in DOCKERFILE.read_text().splitlines() if "curl --" in line]
        self.assertTrue(calls)
        for call in calls:
            for flag in ("--retry 8", "--retry-all-errors", "--connect-timeout"):
                self.assertIn(flag, call)
            # A build has ten minutes: all the tries for a file end well inside them.
            self.assertIn("--max-time 60 --retry-max-time 120 ", call)
            # A set delay would end the growing pause.
            self.assertNotIn("--retry-delay", call)


if __name__ == "__main__":
    unittest.main()
