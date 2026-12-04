import os
from urllib.parse import urlparse
from motor.motor_asyncio import AsyncIOMotorClient
from .config import MONGODB_URI

_client = None
_db = None


def resolve_db_name(uri: str | None = None) -> str:
    """
    Extracts the database name directly from the MongoDB URI path.
    Examples:
      'mongodb://localhost:27017/weightbridge' -> 'weightbridge'
      'mongodb://localhost:27017/ShivMineral'  -> 'ShivMineral'
      'mongodb+srv://user:pass@cluster.mongodb.net/ShivMineral?retryWrites=true' -> 'ShivMineral'
    Fallback if no database name is specified in URI: 'weightbridge'.
    """
    target_uri = uri or os.getenv("MONGODB_URI") or MONGODB_URI
    try:
        parsed = urlparse(target_uri)
        if parsed.path and len(parsed.path) > 1:
            db_name = parsed.path.lstrip("/").split("?")[0].strip()
            if db_name:
                return db_name
    except Exception:
        pass
    return "weightbridge"


def get_client() -> AsyncIOMotorClient:
    global _client
    if _client is None:
        uri = os.getenv("MONGODB_URI", MONGODB_URI)
        _client = AsyncIOMotorClient(uri)
    return _client


def get_db():
    global _db
    if _db is None:
        client = get_client()
        db_name = resolve_db_name()
        _db = client[db_name]
    return _db


def set_db(mock_db):
    """Allows overriding the database in tests (e.g. with mongomock-motor)."""
    global _db, _client
    _db = mock_db
    _client = getattr(mock_db, "client", None)


def reset_db_connection():
    """Resets cached client and database instances."""
    global _client, _db
    _client = None
    _db = None
