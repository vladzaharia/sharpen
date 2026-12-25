"""A made-up LiveBarn that checks every signature the way RFC 9449 says to. No network."""

from __future__ import annotations

import hashlib
import json
from base64 import urlsafe_b64decode, urlsafe_b64encode

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.hashes import SHA256

from livebarn.transport import API_HOST, Session

BEARER = "synthetic-session-only"


def signed_in(token: str = BEARER) -> Session:
    session = Session()
    session._token = token
    return session


def _raw(text: str) -> bytes:
    assert "=" not in text
    return urlsafe_b64decode(text + "=" * (-len(text) % 4))


class Verifier:
    """Remembers one key and every proof it has seen."""

    def __init__(self) -> None:
        self.key: tuple[str, str] | None = None
        self.seen: set[str] = set()

    def refusal(
        self, proof: str, method: str, path: str, *, token: str = "", nonce: str = ""
    ) -> str | None:
        """Why this proof is not good for this request, or None."""
        head, body, signature = proof.split(".")
        header, claims = json.loads(_raw(head)), json.loads(_raw(body))
        jwk = header["jwk"]
        if (header["typ"], header["alg"], jwk["kty"], jwk["crv"], len(jwk), len(header)) != (
            "dpop+jwt",
            "ES256",
            "EC",
            "P-256",
            4,
            3,
        ):
            return "header"
        x, y, raw = _raw(jwk["x"]), _raw(jwk["y"]), _raw(signature)
        if (len(x), len(y), len(raw)) != (32, 32, 64):
            return "length"
        public = ec.EllipticCurvePublicNumbers(
            int.from_bytes(x), int.from_bytes(y), ec.SECP256R1()
        ).public_key()
        pair = encode_dss_signature(int.from_bytes(raw[:32]), int.from_bytes(raw[32:]))
        try:
            public.verify(pair, f"{head}.{body}".encode(), ec.ECDSA(SHA256()))
        except InvalidSignature:
            return "signature"
        self.key = self.key or (jwk["x"], jwk["y"])
        if self.key != (jwk["x"], jwk["y"]):
            return "key"
        if claims["jti"] in self.seen:
            return "replay"
        self.seen.add(claims["jti"])
        if claims["htm"] != method:
            return "method"
        if claims["htu"] != f"https://{API_HOST}{path.split('?')[0]}":
            return "address"
        digest = urlsafe_b64encode(hashlib.sha256(token.encode()).digest()).decode().rstrip("=")
        if claims.get("ath") != (digest if token else None):
            return "token"
        if claims.get("nonce", "") != nonce:
            return "nonce"
        return None if type(claims["iat"]) is int else "time"
