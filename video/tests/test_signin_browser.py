import os
import shutil
import subprocess
import unittest
from pathlib import Path

VIDEO = Path(__file__).parents[1]
# A page served beside the test stands for any host other than LiveBarn.
SCRIPT = """
import { createServer } from "node:http";
import { launch } from "./livebarn/signin.mjs";
const server = createServer((_, response) => response.end("open"));
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await launch();
const page = await browser.newPage();
const url = `http://127.0.0.1:${server.address().port}/`;
const opened = await page.goto(url).then(() => true, () => false);
await browser.close();
server.close();
process.exitCode = opened ? 1 : 0;
"""


class SignInBrowserTests(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("HONE_BROWSER_PATH"), "No bundled browser")
    def test_the_sign_in_browser_opens_no_other_host(self) -> None:
        self.assertTrue(shutil.which("node"))
        subprocess.run(
            ["node", "--input-type=module", "--eval", SCRIPT], cwd=VIDEO, check=True, timeout=60
        )


if __name__ == "__main__":
    unittest.main()
