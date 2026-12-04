import os
import pytest
from app.db import resolve_db_name, get_db, reset_db_connection


def test_db_from_mongodb_uri_weightbridge(monkeypatch):
    """When MONGODB_URI specifies 'weightbridge', it connects to 'weightbridge'."""
    monkeypatch.setenv("MONGODB_URI", "mongodb://localhost:27017/weightbridge")
    assert resolve_db_name() == "weightbridge"


def test_db_from_mongodb_uri_shivmineral(monkeypatch):
    """When MONGODB_URI specifies 'ShivMineral', it connects to 'ShivMineral'."""
    monkeypatch.setenv("MONGODB_URI", "mongodb://localhost:27017/ShivMineral")
    assert resolve_db_name() == "ShivMineral"


def test_db_from_atlas_uri_with_params(monkeypatch):
    """When MONGODB_URI is an Atlas SRV URI with query params, extracts the exact database name."""
    monkeypatch.setenv(
        "MONGODB_URI",
        "mongodb+srv://user:pass@cluster.mongodb.net/ShivMineral?retryWrites=true&w=majority"
    )
    assert resolve_db_name() == "ShivMineral"


def test_db_custom_name_in_uri(monkeypatch):
    """Any custom database name specified in MONGODB_URI path is cleanly extracted."""
    monkeypatch.setenv("MONGODB_URI", "mongodb://localhost:27017/custom_test_db")
    assert resolve_db_name() == "custom_test_db"


def test_db_fallback_when_no_db_in_uri(monkeypatch):
    """If MONGODB_URI has no path, falls back cleanly to 'weightbridge'."""
    monkeypatch.setenv("MONGODB_URI", "mongodb://localhost:27017")
    assert resolve_db_name() == "weightbridge"


@pytest.mark.asyncio
async def test_health_check_endpoint(client, mock_db):
    """Verifies that /api/health endpoint returns 200 OK and database details."""
    resp = await client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert "database" in data
