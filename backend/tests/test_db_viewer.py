"""Tests verifying admin-only read-only DB Viewer whitelist and column redaction."""
from backend.app.routes.audit import DB_VIEWER_TABLES, list_db_tables, read_db_table
from fastapi import HTTPException
import pytest


def test_db_viewer_whitelist_excludes_secrets():
    assert "password_reset_tokens" not in DB_VIEWER_TABLES
    user_cols = DB_VIEWER_TABLES["users"]
    assert "hashed_password" not in user_cols
    assert "email" in user_cols and "role" in user_cols


def test_db_viewer_blocks_non_whitelisted_table(db_session):
    with pytest.raises(HTTPException) as exc:
        read_db_table("password_reset_tokens", limit=10, offset=0, db=db_session, _=None)
    assert exc.value.status_code == 404


def test_db_viewer_lists_and_reads_products(db_session):
    tables = list_db_tables(db=db_session, _=None)["data"]
    assert any(t["name"] == "products" for t in tables)
    data = read_db_table("products", limit=10, offset=0, db=db_session, _=None)["data"]
    assert data["table"] == "products"
    assert "name" in data["columns"]
