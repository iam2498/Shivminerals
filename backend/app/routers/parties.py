import re
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, BackgroundTasks
from bson import ObjectId

from ..db import get_db
from ..models import PartyCreate
from ..sheets import sync_sheet
from ..utils import serialize_doc, serialize_docs

router = APIRouter(prefix="/api/parties", tags=["parties"])


def normalize_vehicles(raw) -> list[str]:
    """Cleans and standardizes vehicle/truck numbers to uppercase trimmed list without duplicates."""
    if not raw:
        return []
    if isinstance(raw, str):
        items = [v.strip().upper() for v in re.split(r"[,;\n\r]+", raw) if v.strip()]
    elif isinstance(raw, list):
        items = []
        for x in raw:
            if isinstance(x, str):
                items.extend([v.strip().upper() for v in re.split(r"[,;\n\r]+", x) if v.strip()])
    else:
        items = []
    seen = set()
    res = []
    for v in items:
        if v not in seen:
            seen.add(v)
            res.append(v)
    return res


@router.get("")
async def get_parties():
    try:
        db = get_db()
        ps = await db.parties.find().sort("name", 1).to_list(length=None)

        # Aggregations for load amounts, load cash, and payments
        load_amounts = {}
        pipeline_load_amounts = [
            {"$group": {"_id": "$party", "t": {"$sum": "$amount"}}}
        ]
        async for doc in db.loads.aggregate(pipeline_load_amounts):
            if doc["_id"] is not None:
                load_amounts[str(doc["_id"])] = doc.get("t", 0.0)

        load_paid = {}
        pipeline_load_paid = [
            {
                "$group": {
                    "_id": "$party",
                    "t": {
                        "$sum": {
                            "$ifNull": [
                                "$paidAmount",
                                {
                                    "$add": [
                                        {"$ifNull": ["$cash", 0.0]},
                                        {"$ifNull": ["$online", {"$ifNull": ["$upi", 0.0]}]}
                                    ]
                                }
                            ]
                        }
                    }
                }
            }
        ]
        async for doc in db.loads.aggregate(pipeline_load_paid):
            if doc["_id"] is not None:
                load_paid[str(doc["_id"])] = doc.get("t", 0.0)

        payment_amounts = {}
        pipeline_payments = [
            {"$group": {"_id": "$party", "t": {"$sum": "$amount"}}}
        ]
        async for doc in db.payments.aggregate(pipeline_payments):
            if doc["_id"] is not None:
                payment_amounts[str(doc["_id"])] = doc.get("t", 0.0)

        res = []
        for p in ps:
            pid = str(p["_id"])
            p_dict = serialize_doc(p)
            clean_v = normalize_vehicles(p.get("vehicles") or p.get("trucks"))
            p_dict["vehicles"] = clean_v
            p_dict["trucks"] = clean_v

            # Find all loads belonging to this party either by party id/name OR assigned vehicle plates
            p_query_list = [p["_id"], pid]
            if p.get("name"):
                p_query_list.append(p.get("name").strip())
            
            p_or_conds = [{"party": {"$in": p_query_list}}]
            if clean_v:
                p_or_conds.append({"vehicleNo": {"$in": clean_v}})

            party_loads = await db.loads.find({"$or": p_or_conds}).to_list(length=None)
            total = sum(float(l.get("amount") or 0.0) for l in party_loads)
            load_paid_amt = sum(
                float(l.get("paidAmount") if l.get("paidAmount") is not None else (
                    float(l.get("cash") or 0.0) + float(l.get("online") or l.get("upi") or 0.0)
                ))
                for l in party_loads
            )
            direct_pay = payment_amounts.get(pid, 0.0)
            paid = direct_pay + load_paid_amt

            opening = float(p.get("openingBalance") or 0.0)
            pending = opening + total - paid

            # Find latest load rate
            party_query = {"$in": [p["_id"], pid]}
            if clean_v:
                last_load = await db.loads.find_one(
                    {"$or": [{"party": party_query}, {"vehicleNo": {"$in": clean_v}}]},
                    sort=[("date", -1)],
                    projection={"rate": 1}
                )
            else:
                last_load = await db.loads.find_one(
                    {"party": party_query},
                    sort=[("date", -1)],
                    projection={"rate": 1}
                )
            last_rate = last_load.get("rate", "") if last_load else ""

            p_dict["total"] = total
            p_dict["paid"] = paid
            p_dict["pending"] = pending
            p_dict["lastRate"] = last_rate
            res.append(p_dict)

        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("")
async def create_party(party: PartyCreate, bg: BackgroundTasks):
    try:
        db = get_db()
        data = party.model_dump()
        now = datetime.now(timezone.utc)
        data["createdAt"] = now
        data["updatedAt"] = now
        data["openingBalance"] = float(data.get("openingBalance") or 0.0)

        clean_v = normalize_vehicles(data.get("vehicles") or data.get("trucks"))
        data["vehicles"] = clean_v
        data["trucks"] = clean_v

        # Validate duplicate vehicle assignment across other parties
        if clean_v:
            conflict_parties = await db.parties.find({
                "$or": [
                    {"vehicles": {"$in": clean_v}},
                    {"trucks": {"$in": clean_v}}
                ]
            }).to_list(length=None)

            if conflict_parties:
                if not party.reassign:
                    conflict_details = []
                    for cp in conflict_parties:
                        cp_trucks = cp.get("vehicles") or cp.get("trucks") or []
                        shared = [v for v in clean_v if v in cp_trucks]
                        if shared:
                            conflict_details.append(f"Vehicle '{', '.join(shared)}' is already assigned to party '{cp.get('name')}'")
                    err_msg = "; ".join(conflict_details) if conflict_details else "Vehicle is already assigned to another party"
                    raise HTTPException(
                        status_code=400,
                        detail=f"{err_msg}. Please confirm to reassign."
                    )
                else:
                    # Reassignment confirmed: remove these vehicles from previous parties
                    await db.parties.update_many(
                        {
                            "$or": [
                                {"vehicles": {"$in": clean_v}},
                                {"trucks": {"$in": clean_v}}
                            ]
                        },
                        {
                            "$pull": {
                                "vehicles": {"$in": clean_v},
                                "trucks": {"$in": clean_v}
                            }
                        }
                    )

        result = await db.parties.insert_one(data)
        party_oid = result.inserted_id
        data["_id"] = party_oid

        # Backfill any existing unlinked loads for these vehicles to this party
        if clean_v:
            v_match_or = [{"vehicleNo": {"$in": clean_v}}]
            for v in clean_v:
                v_match_or.append({"vehicleNo": {"$regex": f"^{re.escape(v)}$", "$options": "i"}})
            await db.loads.update_many(
                {
                    "$or": v_match_or,
                    "party": {"$in": [None, "", "null", "undefined"]}
                },
                {"$set": {"party": party_oid}}
            )

        # Fire-and-forget sync to Google Sheet
        bg.add_task(
            sync_sheet,
            "Parties",
            [
                data.get("name", ""),
                data.get("phone", "") or "",
                data.get("address", "") or "",
                data.get("openingBalance", 0),
                ", ".join(clean_v)
            ]
        )

        return serialize_doc(data)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.put("/{id}")
async def update_party(id: str, party: PartyCreate):
    try:
        db = get_db()
        try:
            p_oid = ObjectId(id)
            query = {"_id": p_oid}
        except Exception:
            p_oid = id
            query = {"_id": id}

        existing = await db.parties.find_one(query)
        if not existing:
            raise HTTPException(status_code=404, detail="Party not found")

        clean_v = normalize_vehicles(getattr(party, "vehicles", None) or getattr(party, "trucks", None))

        # Validate duplicate vehicle assignment across other parties
        if clean_v:
            conflict_parties = await db.parties.find({
                "_id": {"$ne": p_oid},
                "$or": [
                    {"vehicles": {"$in": clean_v}},
                    {"trucks": {"$in": clean_v}}
                ]
            }).to_list(length=None)

            if conflict_parties:
                if not party.reassign:
                    conflict_details = []
                    for cp in conflict_parties:
                        cp_trucks = cp.get("vehicles") or cp.get("trucks") or []
                        shared = [v for v in clean_v if v in cp_trucks]
                        if shared:
                            conflict_details.append(f"Vehicle '{', '.join(shared)}' is already assigned to party '{cp.get('name')}'")
                    err_msg = "; ".join(conflict_details) if conflict_details else "Vehicle is already assigned to another party"
                    raise HTTPException(
                        status_code=400,
                        detail=f"{err_msg}. Please confirm to reassign."
                    )
                else:
                    # Reassignment confirmed: remove these vehicles from previous parties
                    await db.parties.update_many(
                        {"_id": {"$ne": p_oid}},
                        {
                            "$pull": {
                                "vehicles": {"$in": clean_v},
                                "trucks": {"$in": clean_v}
                            }
                        }
                    )

        update_data = {
            "name": party.name.strip(),
            "phone": (party.phone or "").strip(),
            "address": (party.address or "").strip(),
            "openingBalance": float(party.openingBalance or 0.0),
            "vehicles": clean_v,
            "trucks": clean_v,
            "updatedAt": datetime.now(timezone.utc),
        }

        await db.parties.update_one(query, {"$set": update_data})

        # Backfill any existing unlinked loads for these vehicles to this party
        if clean_v:
            v_match_or = [{"vehicleNo": {"$in": clean_v}}]
            for v in clean_v:
                v_match_or.append({"vehicleNo": {"$regex": f"^{re.escape(v)}$", "$options": "i"}})
            await db.loads.update_many(
                {
                    "$or": v_match_or,
                    "party": {"$in": [None, "", "null", "undefined"]}
                },
                {"$set": {"party": p_oid}}
            )

        updated = await db.parties.find_one(query)
        return serialize_doc(updated)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{id}")
async def delete_party(id: str):
    try:
        db = get_db()
        try:
            p_oid = ObjectId(id)
            query = {"_id": p_oid}
        except Exception:
            query = {"_id": id}

        res = await db.parties.delete_one(query)
        if res.deleted_count == 0:
            raise HTTPException(status_code=404, detail="Party not found")
        return {"status": "deleted", "id": id}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
