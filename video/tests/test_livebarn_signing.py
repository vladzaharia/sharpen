"""Our own key, the code exchange and signed requests against a made-up LiveBarn. No network."""

from __future__ import annotations

import http.client
import io
import json
import subprocess
import traceback
import unittest
from collections.abc import Callable
from contextlib import redirect_stderr
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, parse_qsl

from livebarn import LiveBarnError
from livebarn.signin import sign_in
from livebarn.transport import API_BASE, API_HOST, Session, Transport
from watch_stub import BEARER, Verifier, signed_in

START = "/oauth/auth/start?redirect_uri=https%3A%2F%2Fwatch.livebarn.com%2Fauthorize&prompt=login"
CODE = "made-up-code-1"
LOGIN = ("mock-account", "mock-password")
ACCOUNT = "/user/getAccount"
ASK = {"WWW-Authenticate": 'DPoP error="use_dpop_nonce"', "DPoP-Nonce": "nonce-1"}
TOKEN = {"access_token": BEARER, "token_type": "Bearer", "expires_in": 3600}


def answer(
    body: object = None,
    status: int = 200,
    headers: dict[str, str] | None = None,
    *,
    mime: str = "application/json",
    cookies: tuple[str, ...] = (),
) -> http.client.HTTPResponse:
    raw = b"" if body is None else json.dumps(body).encode()
    lines = [
        f"HTTP/1.1 {status} private-reason",
        f"Content-Type: {mime}",
        f"Content-Length: {len(raw)}",
    ]
    lines += [f"{name}: {value}" for name, value in (headers or {}).items()]
    lines += [f"Set-Cookie: {cookie}" for cookie in cookies]
    sock = MagicMock()
    sock.makefile.return_value = io.BytesIO("\r\n".join([*lines, "", ""]).encode() + raw)
    reply = http.client.HTTPResponse(sock)
    reply.begin()
    return reply


def started() -> http.client.HTTPResponse:
    return answer({"server_time": 0}, cookies=("JSESSIONID=abc123; Path=/; Secure", "AWSALB=x+/=="))


class Offline(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.create_connection", side_effect=AssertionError("network")))
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("network")))
        self.https = self.enterContext(patch("http.client.HTTPSConnection"))
        self.server = Verifier()

    def answers(self, *replies: http.client.HTTPResponse) -> None:
        self.https.reset_mock()
        self.https.return_value.getresponse.side_effect = list(replies)

    def sent(self) -> list[tuple[str, str, dict[str, str], bytes | None]]:
        """Every request made, all to the one API host."""
        for call in self.https.call_args_list:
            self.assertEqual(call.args, (API_HOST,))
        return [
            (*call.args, call.kwargs["headers"], call.kwargs["body"])
            for call in self.https.return_value.request.call_args_list
        ]

    def refused(self, act: Callable[[], object], code: str = "unauthorized") -> LiveBarnError:
        try:
            act()
        except LiveBarnError as error:
            self.assertEqual(error.code, code)
            text = traceback.format_exc() + repr(vars(error))
            for secret in (BEARER, CODE, "private-reason", "mock-password", "mock-account"):
                self.assertNotIn(secret, text)
            return error
        raise AssertionError("not refused")


class SessionTests(Offline):
    def test_starts_and_exchanges_with_one_key(self) -> None:
        session = Session()
        self.answers(started(), answer(TOKEN))
        self.assertEqual(session.begin(), [("JSESSIONID", "abc123"), ("AWSALB", "x+/==")])
        self.assertFalse(session.signed_in)
        session.exchange(CODE)
        self.assertTrue(session.signed_in)
        first, second = self.sent()
        self.assertEqual(first[:2], ("GET", START))
        self.assertNotIn("Authorization", first[2])
        self.assertIsNone(self.server.refusal(first[2]["DPoP"], "GET", START))
        self.assertEqual(second[:2], ("POST", "/oauth2/token"))
        self.assertIsNone(self.server.refusal(second[2]["DPoP"], "POST", "/oauth2/token"))
        form = dict(parse_qsl((second[3] or b"").decode()))
        self.assertEqual(
            (form["grant_type"], form["code"], form["redirect_uri"]),
            ("authorization_code", CODE, "https://watch.livebarn.com/authorize"),
        )
        self.assertNotIn(CODE, second[1])

    def test_every_sign_in_has_its_own_key(self) -> None:
        proof = Session()._proof("GET", ACCOUNT)
        self.assertIsNone(self.server.refusal(proof, "GET", ACCOUNT))
        self.assertEqual(self.server.refusal(Session()._proof("GET", ACCOUNT), "GET", ACCOUNT), "key")

    def test_a_proof_is_good_for_one_request_only(self) -> None:
        session = signed_in()
        path = API_BASE + ACCOUNT
        proof = session._proof("GET", path)
        self.assertIsNone(self.server.refusal(proof, "GET", path, token=BEARER))
        self.assertEqual(self.server.refusal(proof, "GET", path, token=BEARER), "replay")
        for method, address, token, reason in [
            ("PUT", path, BEARER, "method"),
            ("GET", "/api/v1.0.0" + ACCOUNT, BEARER, "address"),
            ("GET", path, "another-made-up-token", "token"),
        ]:
            proof = session._proof("GET", path)
            self.assertEqual(self.server.refusal(proof, method, address, token=token), reason)
        head, body, signature = session._proof("GET", path).split(".")
        other = session._proof("GET", path).split(".")[1]
        self.assertEqual(
            self.server.refusal(f"{head}.{other}.{signature}", "GET", path, token=BEARER),
            "signature",
        )

    def test_a_refused_start_or_an_answer_without_cookies_ends_it(self) -> None:
        for reply, code in [
            (answer({}, 400), "invalid_response"),
            (answer({}, 302, {"Location": "https://watch.livebarn.com/"}), "unsafe_url"),
            (answer({"server_time": 0}), "invalid_response"),
            (answer({}, mime="text/html", cookies=("JSESSIONID=a",)), "invalid_response"),
        ]:
            self.answers(reply)
            self.refused(Session().begin, code)
            self.assertEqual(len(self.sent()), 1)

    def test_a_token_is_taken_only_from_a_plain_200_with_a_known_type(self) -> None:
        for reply, code in [
            (answer(TOKEN, 201), "invalid_response"),
            (answer(TOKEN, 302, {"Location": "https://auth.watch.livebarn.com/"}), "unsafe_url"),
            (answer(TOKEN, 400), "invalid_response"),
            (answer(TOKEN, 401, ASK), "unauthorized"),
            (answer(TOKEN, mime="text/html"), "invalid_response"),
            (answer({**TOKEN, "token_type": "mac"}), "unauthorized"),
            (answer({**TOKEN, "token_type": None}), "unauthorized"),
            (answer({**TOKEN, "access_token": "line\r\nheader-value"}), "unauthorized"),
            (answer({**TOKEN, "access_token": "short"}), "unauthorized"),
            (answer({**TOKEN, "access_token": 7}), "unauthorized"),
            (answer([TOKEN]), "unauthorized"),
        ]:
            session = Session()
            self.answers(reply, answer(TOKEN))
            self.refused(lambda session=session: session.exchange(CODE), code)
            self.assertFalse(session.signed_in)
            # The code is good once: it is never sent a second time.
            self.assertEqual(len(self.sent()), 1)


class NonceTests(Offline):
    def setUp(self) -> None:
        super().setUp()
        self.http = Transport(signed_in())

    def check(self, index: int, nonce: str) -> None:
        method, path, headers, _ = self.sent()[index]
        self.assertIsNone(
            self.server.refusal(headers["DPoP"], method, path, token=BEARER, nonce=nonce)
        )

    def test_a_read_is_repeated_once_with_the_nonce_and_keeps_it(self) -> None:
        self.answers(
            answer(None, 401, ASK), answer({"ok": 1}, headers={"DPoP-Nonce": "nonce-2"}), answer({})
        )
        self.assertEqual(self.http.api(ACCOUNT), {"ok": 1})
        self.http.api(ACCOUNT)
        self.assertEqual(len(self.sent()), 3)
        for index, nonce in enumerate(["", "nonce-1", "nonce-2"]):
            self.check(index, nonce)

    def test_a_second_or_malformed_challenge_is_a_refusal(self) -> None:
        for replies, requests in [
            ([answer(None, 401, ASK), answer(None, 401, {**ASK, "DPoP-Nonce": "n"})], 2),
            ([answer(None, 401, {**ASK, "DPoP-Nonce": 'a"b'})], 1),
            ([answer(None, 401, {"WWW-Authenticate": ASK["WWW-Authenticate"]})], 1),
            ([answer(None, 401, {"DPoP-Nonce": "nonce-1"})], 1),
            ([answer(None, 401, {"WWW-Authenticate": 'DPoP error="invalid_dpop_proof"'})], 1),
        ]:
            self.answers(*replies, answer({}))
            self.refused(lambda: self.http.api(ACCOUNT))
            self.assertEqual(len(self.sent()), requests)

    def test_a_charge_is_never_repeated(self) -> None:
        self.answers(answer(None, 401, ASK), answer(None, 204))
        path = "/media/download/mediaid/a/feedmodeid/5"
        self.refused(lambda: self.http.api(path, charge=True))
        self.assertEqual([request[0] for request in self.sent()], ["PUT"])
        self.check(0, "")

    def test_no_redirect_is_followed(self) -> None:
        self.answers(answer({}, 307, {"Location": f"https://{API_HOST}{API_BASE}/other"}), answer({}))
        self.refused(lambda: self.http.api(ACCOUNT), "unsafe_url")
        self.assertEqual(len(self.sent()), 1)

    def test_the_token_never_goes_into_an_address(self) -> None:
        self.refused(lambda: self.http.api("/x/" + BEARER), "unsafe_url")
        self.https.assert_not_called()


class SignInTests(Offline):
    def setUp(self) -> None:
        super().setUp()
        self.browser = self.enterContext(patch("subprocess.run"))
        self.browser.return_value = subprocess.CompletedProcess([], 0, CODE, "")

    def sign_in(self) -> Session:
        return sign_in(*LOGIN)

    def test_the_browser_gets_the_form_values_and_no_key(self) -> None:
        self.answers(started(), answer(TOKEN))
        with patch.dict("os.environ", {"HONE_RUN_TOKEN": "x", "PATH": "/bin"}, clear=True):
            self.assertTrue(self.sign_in().signed_in)
        call = self.browser.call_args
        self.assertEqual(
            json.loads(call.kwargs["input"]),
            ["mock-account", "mock-password", [["JSESSIONID", "abc123"], ["AWSALB", "x+/=="]]],
        )
        self.assertEqual(call.kwargs["env"], {"PATH": "/bin"})
        self.assertNotIn("mock-", str(call.args))
        self.assertEqual(
            parse_qs((self.sent()[1][3] or b"").decode())["code"],
            [CODE],
        )

    def test_a_refusal_names_the_step_and_stops(self) -> None:
        def browser(status: int, out: str, err: str) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess([], status, out, err)

        good = browser(0, CODE, "")
        for replies, login, step, requests, runs in [
            ([answer({}, 403)], good, "sign_in_page", 1, 0),
            ([started()], browser(1, "", ""), "sign_in_page", 1, 1),
            ([started()], browser(1, "", "mock-account said no"), "sign_in_page", 1, 1),
            ([started()], browser(1, "", "password\n"), "password", 1, 1),
            ([started()], browser(1, "", "unanswered\n"), "unanswered", 1, 1),
            ([started()], browser(0, "", ""), "sign_in_page", 1, 1),
            ([started()], browser(0, "two words", ""), "sign_in_page", 1, 1),
            ([started(), answer({}, 400)], good, "token", 2, 1),
        ]:
            self.browser.reset_mock()
            self.browser.return_value = login
            self.answers(*replies)
            words = {"password": "sign_in_refused", "unanswered": "sign_in_unanswered"}
            error = self.refused(self.sign_in, words.get(step, "unauthorized"))
            self.assertEqual(error.step, step)
            self.assertEqual((len(self.sent()), self.browser.call_count), (requests, runs))

    def test_a_browser_that_hangs_or_is_missing_ends_the_attempt(self) -> None:
        for failure, code, step in (
            # The password may have gone out before the time ran out.
            (
                subprocess.TimeoutExpired(["mock-password"], 115, "mock-account"),
                "sign_in_unanswered",
                "unanswered",
            ),
            (FileNotFoundError("node"), "unauthorized", "sign_in_page"),
        ):
            self.browser.side_effect = failure
            self.answers(started())
            self.assertEqual(self.refused(self.sign_in, code).step, step)

    def test_only_the_known_word_reaches_the_log(self) -> None:
        self.browser.return_value = subprocess.CompletedProcess(
            [], 0, CODE, "mock-account\nsign_in_browser_without_sandbox\n"
        )
        self.answers(started(), answer(TOKEN))
        with redirect_stderr(io.StringIO()) as log:
            self.sign_in()
        self.assertEqual(log.getvalue(), "sign_in_browser_without_sandbox\n")


if __name__ == "__main__":
    unittest.main()
