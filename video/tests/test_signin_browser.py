"""The sign-in browser against made-up pages on this machine. No other host is reachable."""

import json
import os
import shutil
import subprocess
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat
from cryptography.x509.oid import NameOID

VIDEO = Path(__file__).parents[1]
API = "prod-watch-oktaapi.livebarn.com"
LOGIN = "auth.watch.livebarn.com"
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


def certificate() -> dict[str, str]:
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "made-up")])
    now = datetime.now(UTC)
    made = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(1)
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=1))
        .sign(key, SHA256())
    )
    private = key.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption())
    return {"key": private.decode(), "cert": made.public_bytes(Encoding.PEM).decode()}


@unittest.skipUnless(os.environ.get("HONE_BROWSER_PATH"), "No bundled browser")
class SignInBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.pair = certificate()

    def attempt(self, name: str) -> dict[str, object]:
        run = subprocess.run(
            ["node", str(VIDEO / "tests/signin_stub.mjs")],
            input=json.dumps({"name": name, **self.pair}),
            text=True,
            capture_output=True,
            check=True,
            timeout=90,
        )
        self.assertNotIn("made-up-password", run.stdout + run.stderr)
        result = json.loads(run.stdout)
        assert isinstance(result, dict)
        return result

    def test_the_sign_in_browser_opens_no_other_host(self) -> None:
        self.assertTrue(shutil.which("node"))
        subprocess.run(
            ["node", "--input-type=module", "--eval", SCRIPT], cwd=VIDEO, check=True, timeout=60
        )

    def test_signs_in_once_and_hands_back_only_the_code(self) -> None:
        for name in ("usual", "no_account"):
            result = self.attempt(name)
            self.assertEqual(result["code"], "made-up-code-1")
            self.assertEqual(
                result["seen"],
                [
                    f"GET {API}/oauth2/authorization/auth0",
                    f"GET {LOGIN}/u/login/identifier",
                    f"POST {LOGIN}/u/login/identifier",
                    f"GET {LOGIN}/u/login/password",
                    f"POST {LOGIN}/u/login/password password",
                    f"GET {API}/login/oauth2/code/auth0",
                ],
            )
        # Exact names only. A bucket host is shared by everyone who has a bucket.
        self.assertEqual(
            result["rules"],
            "--host-resolver-rules=MAP * ~NOTFOUND, "
            f"EXCLUDE {API}, EXCLUDE {LOGIN}, EXCLUDE *.awswaf.com, EXCLUDE cdn.auth0.com, "
            "EXCLUDE livebarn-prod-auth0-static-data.s3.us-east-1.amazonaws.com",
        )

    def test_a_challenge_another_account_or_another_page_never_gets_the_password(self) -> None:
        for name in ("challenge_first", "challenge_second", "other_account", "elsewhere"):
            with self.subTest(name=name):
                result = self.attempt(name)
                self.assertEqual(result["error"], "sign_in_page")
                self.assertNotIn("password", str(result["seen"]).replace("/password", ""))

    def test_a_refused_password_is_sent_once(self) -> None:
        result = self.attempt("refused")
        self.assertEqual(result["error"], "password")
        self.assertEqual(str(result["seen"]).count(" password"), 1)

    def test_a_blocked_account_is_a_refusal(self) -> None:
        result = self.attempt("blocked")
        self.assertEqual(result["error"], "password")
        self.assertEqual(str(result["seen"]).count(" password"), 1)

    def test_a_server_error_after_the_password_is_no_refusal(self) -> None:
        result = self.attempt("down")
        self.assertEqual(result["error"], "unanswered")
        self.assertEqual(str(result["seen"]).count(" password"), 1)

    def test_a_bare_answer_from_the_login_is_a_refusal(self) -> None:
        result = self.attempt("bare")
        self.assertEqual(result["error"], "password")
        self.assertEqual(str(result["seen"]).count(" password"), 1)

    def test_a_block_that_is_not_the_logins_own_is_no_refusal(self) -> None:
        result = self.attempt("walled")
        self.assertEqual(result["error"], "unanswered")
        self.assertEqual(str(result["seen"]).count(" password"), 1)

    def test_a_token_or_code_from_another_address_is_not_taken(self) -> None:
        for name in ("own_token", "other_path", "other_host", "no_code"):
            with self.subTest(name=name):
                result = self.attempt(name)
                self.assertEqual(result["error"], "unanswered")
                self.assertNotIn("code", result)
                self.assertNotIn("made-up-token", str(result))


if __name__ == "__main__":
    unittest.main()
