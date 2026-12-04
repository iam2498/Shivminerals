import re
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException, BackgroundTasks, Query
from bson import ObjectId

from ..db import get_db
from ..models import PaymentCreate
from ..sheets import sync_sheet
from ..utils import (
    parse_ist_datetime,
    format_ist_text,
    serialize_doc
)

router = APIRouter(prefix="/api/payments", tags=["payments"])


@router.get("")
async def get_payments(
    limit: int = Query(25, ge=1, le=100),
    party: Optional[str] = Query(None),
    vehicle: Optional[str] = Query(None)
):
    """Returns recent inward payments with populated party names."""
    try:
        db = get_db()
        q = {}
        if party:
            try:
                q["party"] = ObjectId(party)
            except Exception:
                q["party"] = party
        if vehicle:
            v_upper = vehicle.strip().upper()
            q["$or"] = [
                {"vehicle": v_upper},
                {"vehicleNo": v_upper},
                {"vehicle": {"$regex": f"^{re.escape(v_upper)}$", "$options": "i"}},
                {"vehicleNo": {"$regex": f"^{re.escape(v_upper)}$", "$options": "i"}}
            ]

        docs = await db.payments.find(q).sort("date", -1).limit(limit).to_list(length=None)

        # Populate party names
        party_ids = {d["party"] for d in docs if d.get("party")}
        parties_map = {}
        if party_ids:
            clean_ids = []
            for pid in party_ids:
                try:
                    clean_ids.append(ObjectId(str(pid)))
                except Exception:
                    clean_ids.append(pid)
            p_docs = await db.parties.find({"_id": {"$in": clean_ids}}).to_list(length=None)
            for p in p_docs:
                parties_map[str(p["_id"])] = p.get("name", "")

        res = []
        for d in docs:
            p_val = d.get("party")
            p_name = parties_map.get(str(p_val), "") if p_val else ""
            item = serialize_doc(d)
            item["partyName"] = p_name
            res.append(item)

        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("")
async def create_payment(payment: PaymentCreate, bg: BackgroundTasks):
    """
    Records an inward payment. Supports:
    1. Party payment: party is specified.
    2. Vehicle payment: vehicle is specified. If vehicle belongs to a party,
       it automatically associates with that party.
    3. Individual Truck payment: vehicle has no party, payment is recorded
       directly for the truck and appears in the truck's statement report.
    """
    try:
        db = get_db()
        data = payment.model_dump()
        now = datetime.now(timezone.utc)
        data["createdAt"] = now
        data["updatedAt"] = now

        data["date"] = parse_ist_datetime(data.get("date"))
        data["amount"] = float(data.get("amount") or 0.0)

        vehicle_no = (data.get("vehicle") or data.get("vehicleNo") or "").strip().upper()
        if vehicle_no:
            data["vehicle"] = vehicle_no
            data["vehicleNo"] = vehicle_no
        else:
            data["vehicle"] = None
            data["vehicleNo"] = None

        party_id = data.get("party")
        party_name = ""
        p_doc = None

        # Auto-detect party if vehicle is given but party was not chosen
        if vehicle_no and not party_id:
            p_doc = await db.parties.find_one({
                "$or": [
                    {"vehicles": vehicle_no},
                    {"trucks": vehicle_no},
                    {"vehicles": {"$regex": f"^{re.escape(vehicle_no)}$", "$options": "i"}},
                    {"trucks": {"$regex": f"^{re.escape(vehicle_no)}$", "$options": "i"}}
                ]
            })
            if p_doc:
                party_id = p_doc["_id"]
                party_name = p_doc.get("name", "")
                data["party"] = party_id

        if party_id:
            try:
                party_oid = ObjectId(str(party_id))
                data["party"] = party_oid
                if not p_doc:
                    p_doc = await db.parties.find_one({"_id": party_oid})
                if p_doc:
                    party_name = p_doc.get("name", "")
            except Exception:
                if not p_doc:
                    p_doc = await db.parties.find_one({"$or": [{"_id": party_id}, {"name": party_id}]})
                if p_doc:
                    party_name = p_doc.get("name", "")
        else:
            data["party"] = None

        if not data.get("party") and not vehicle_no:
            raise HTTPException(status_code=400, detail="Either Party or Vehicle must be specified")

        result = await db.payments.insert_one(data)
        data["_id"] = result.inserted_id

        # Target description for Google Sheet sync
        if party_name and vehicle_no:
            target_name = f"{party_name} ({vehicle_no})"
        elif party_name:
            target_name = party_name
        elif vehicle_no:
            target_name = f"Truck: {vehicle_no}"
        else:
            target_name = "-"

        # Fire-and-forget sync to Google Sheet
        bg.add_task(
            sync_sheet,
            "Payments",
            [
                format_ist_text(data["date"]),
                target_name,
                data.get("amount", 0),
                data.get("mode", "Cash"),
                data.get("notes", "")
            ]
        )

        return serialize_doc(data)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
