import json
import logging
import asyncio
from datetime import datetime, timezone
import httpx

from .config import SHEET_WEBHOOK_URL
from .db import get_db

logger = logging.getLogger("sheets_sync")


async def record_sheet_sync_log(sheet: str, row: list, status: str, attempts: int, error: str = ""):
    """Records sheet synchronization outcome in database for observability and audit."""
    try:
        db = get_db()
        await db.sheet_sync_logs.insert_one({
            "sheet": sheet,
            "row": row,
            "status": status,
            "attempts": attempts,
            "error": error,
            "createdAt": datetime.now(timezone.utc),
        })
    except Exception as e:
        logger.warning(f"Could not record sheet sync log: {e}")


async def sync_sheet(sheet: str, row: list, max_retries: int = 2):
    """
    Copies row to Google Sheet webhook asynchronously in the background.
    Includes retries, structured logging, and DB log recording.
    Never blocks or crashes main application workflows.
    """
    url = SHEET_WEBHOOK_URL
    if not url:
        logger.debug(f"Sheet sync skipped: SHEET_WEBHOOK_URL is not configured.")
        return

    payload = json.dumps({"sheet": sheet, "row": row})
    last_error = ""

    for attempt in range(1, max_retries + 2):
        try:
            async with httpx.AsyncClient(follow_redirects=True, timeout=10.0) as client:
                resp = await client.post(
                    url,
                    headers={"Content-Type": "text/plain"},
                    content=payload,
                )
                if resp.status_code < 400:
                    logger.info(f"Google Sheet sync succeeded for '{sheet}' on attempt {attempt}")
                    await record_sheet_sync_log(sheet, row, "success", attempt)
                    return
                else:
                    last_error = f"HTTP {resp.status_code}: {resp.text}"
                    logger.warning(f"Google Sheet webhook error (attempt {attempt}): {last_error}")
        except Exception as e:
            last_error = str(e)
            logger.warning(f"Google Sheet connection exception (attempt {attempt}): {last_error}")

        if attempt <= max_retries:
            await asyncio.sleep(1.0 * attempt)

    # If all attempts failed:
    logger.error(f"Google Sheet sync permanently failed for '{sheet}' after {max_retries + 1} attempts: {last_error}")
    await record_sheet_sync_log(sheet, row, "failed", max_retries + 1, last_error)
