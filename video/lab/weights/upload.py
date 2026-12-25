"""Put one model file into the private weights bucket. Run by the owner or the lead.

    python3 video/lab/weights/upload.py FILE [--check]

The credential is an R2 token for that bucket alone, read from HONE_WEIGHTS_ACCOUNT,
HONE_WEIGHTS_KEY_ID and HONE_WEIGHTS_SECRET. It is never printed, and it is not in
the Worker or the container. An object that is already there is never replaced.
"""

from __future__ import annotations

import hmac
import os
import re
import sys
from datetime import UTC, datetime
from hashlib import sha256
from http.client import HTTPSConnection
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2] / "processor"))

from weights import MAX_BYTES, Refused, check_onnx

BUCKET = "sharpen-hone-weights"


def signed(account: str, key: str, secret: str, digest: str, now: datetime) -> dict[str, str]:
    """AWS signature version 4 for one PUT that only creates."""
    stamp = now.strftime("%Y%m%dT%H%M%SZ")
    headers = {
        "host": f"{account}.r2.cloudflarestorage.com",
        "if-none-match": "*",
        "x-amz-content-sha256": digest,
        "x-amz-date": stamp,
    }
    names = ";".join(headers)
    request = "\n".join(
        ["PUT", f"/{BUCKET}/{digest}", ""]
        + [f"{name}:{value}" for name, value in headers.items()]
        + ["", names, digest]
    )
    scope = f"{stamp[:8]}/auto/s3/aws4_request"
    text = f"AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{sha256(request.encode()).hexdigest()}"
    signing = f"AWS4{secret}".encode()
    for step in scope.split("/"):
        signing = hmac.digest(signing, step.encode(), "sha256")
    signature = hmac.new(signing, text.encode(), "sha256").hexdigest()
    headers["authorization"] = (
        f"AWS4-HMAC-SHA256 Credential={key}/{scope}, SignedHeaders={names}, Signature={signature}"
    )
    return headers


def main(arguments: list[str]) -> int:
    if not arguments or arguments[1:] not in ([], ["--check"]):
        print("usage: upload.py FILE [--check]")
        return 2
    try:
        with Path(arguments[0]).open("rb") as file:
            data = file.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise Refused("size")
        check_onnx(data)
    except (OSError, Refused) as error:
        print(f"refused: {error.args[0] if isinstance(error, Refused) else 'unreadable'}")
        return 1
    digest = sha256(data).hexdigest()
    print(f"sha256 {digest}\nbytes {len(data)}")
    if arguments[1:]:
        return 0
    account, key, secret = (
        os.environ.get(f"HONE_WEIGHTS_{name}", "") for name in ("ACCOUNT", "KEY_ID", "SECRET")
    )
    if not re.fullmatch(r"[0-9a-f]{32}", account) or not key or not secret:
        print("missing HONE_WEIGHTS_ACCOUNT, HONE_WEIGHTS_KEY_ID or HONE_WEIGHTS_SECRET")
        return 1
    headers = signed(account, key, secret, digest, datetime.now(UTC))
    connection = HTTPSConnection(headers["host"], timeout=300)
    try:
        connection.request("PUT", f"/{BUCKET}/{digest}", data, headers)
        status = connection.getresponse().status
    except OSError:
        print("failed: no answer")
        return 1
    finally:
        connection.close()
    if status == 200:
        print("uploaded")
        return 0
    print("already there, left as it is" if status == 412 else f"failed: {status}")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
