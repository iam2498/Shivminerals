import logging
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ..db import get_db
from ..config import DEFAULT_BUSINESS_SETTINGS
from ..utils import serialize_doc

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/settings", tags=["settings"])


class BusinessSettingsUpdate(BaseModel):
    name: str = Field(..., min_length=1, max_length=150)
    nameGu: Optional[str] = Field(default="", max_length=150)
    tagline: Optional[str] = Field(default="", max_length=200)
    taglineGu: Optional[str] = Field(default="", max_length=200)
    address: Optional[str] = Field(default="", max_length=300)
    phone: Optional[str] = Field(default="", max_length=50)
    gstin: Optional[str] = Field(default="", max_length=30)
    logo: Optional[str] = Field(default="", max_length=500)
    footerNote: Optional[str] = Field(default="", max_length=300)
    currencySymbol: Optional[str] = Field(default="₹", max_length=10)
    timezone: Optional[str] = Field(default="Asia/Kolkata", max_length=50)
    model_config = ConfigDict(extra="ignore")


async def get_business_settings_doc() -> dict:
    """
    Retrieves the business settings document from the database.
    If none exists, seeds with DEFAULT_BUSINESS_SETTINGS and returns it.
    """
    try:
        db = get_db()
        doc = await db.settings.find_one({"_id": "business"})
        if not doc:
            seed = dict(DEFAULT_BUSINESS_SETTINGS)
            seed["updatedAt"] = datetime.now(timezone.utc)
            await db.settings.insert_one(seed)
            doc = await db.settings.find_one({"_id": "business"})
        return doc or DEFAULT_BUSINESS_SETTINGS
    except Exception as e:
        logger.warning(f"Could not load business settings from DB, using defaults: {e}")
        return dict(DEFAULT_BUSINESS_SETTINGS)


@router.get("/business")
async def get_business_settings():
    doc = await get_business_settings_doc()
    return serialize_doc(doc)


@router.put("/business")
async def update_business_settings(payload: BusinessSettingsUpdate):
    try:
        db = get_db()
        data = payload.model_dump()
        data["updatedAt"] = datetime.now(timezone.utc)

        await db.settings.update_one(
            {"_id": "business"},
            {"$set": data},
            upsert=True
        )
        updated = await db.settings.find_one({"_id": "business"})
        return serialize_doc(updated)
    except Exception as e:
        logger.error(f"Error updating business settings: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to update business settings")

