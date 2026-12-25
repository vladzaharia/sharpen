"""Authorized LiveBarn subscription downloads for the private processing container.

Use a fresh client with one signed-in session and a private job directory. The
session holds the key that signs its requests, only in this process's memory.
Optional download_hosts pins exact additional provider CDN hosts.
Input names must match exactly or be integer IDs. Times are epoch milliseconds,
offset-aware datetimes/ISO strings or unambiguous Pacific wall times. Optional
lead_seconds/tail_seconds extend the capture. Analyze only the intersection
with [quote.game_start_ms, quote.game_end_ms) unless overtime is authorized.

    client = LiveBarn(sign_in(email, password), download_hosts=approved_hosts)
    quote = client.quote(venue, surface, start, end, view="auto")
    # Persist an exclusive account and team reservation before the only spend.
    files = client.download(quote, job_dir, max_minutes=reserved_minutes)
    # Each file covers [block.start_ms, block.end_ms) in UTC. Keep only
    # [block.trim_start_ms, block.trim_end_ms) relative to the first frame.

Reconcile actual charged_minutes on each Recording or LiveBarnError. If uncertain,
hold the reservation for reconciliation. Never replay a failed download blindly.
The caller removes the entire private job directory after processing.
"""

from .client import LiveBarn
from .planning import (
    Block,
    ErrorCode,
    Instant,
    LiveBarnError,
    Quote,
    Recording,
    View,
    plan_blocks,
)
from .transport import Limits

__all__ = [
    "Block",
    "ErrorCode",
    "Instant",
    "Limits",
    "LiveBarn",
    "LiveBarnError",
    "Quote",
    "Recording",
    "View",
    "plan_blocks",
]
