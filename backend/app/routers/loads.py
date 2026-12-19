import re
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException, BackgroundTasks, Query, Response
from bson import ObjectId

from ..db import get_db
from ..models import LoadCreate
from ..pdf_generator import generate_loads_history_pdf
from .settings import get_business_settings_doc
from ..sheets import sync_sheet
from ..utils import (
    round_half_up,
    parse_ist_datetime,
    parse_date_range,
    format_ist_text,
    serialize_doc,
    serialize_docs
)

router = APIRouter(prefix="/api/loads", tags=["loads"])


async def _prepare_load_document(db, load: LoadCreate) -> tuple[dict, str]:
    data = load.model_dump()

    # Date handling
    data["date"] = parse_ist_datetime(data.get("date"))

    # Weights & calculations
    empty_kg = float(data.get("emptyKg") or 0.0)
    loaded_kg = float(data.get("loadedKg") or 0.0)
    rate = float(data.get("rate") or 0.0)
    cash = float(data.get("cash") or 0.0)
    online = float(data.get("online") or data.get("upi") or 0.0)
    upi_account = (data.get("upiAccount") or "").strip()
    paid_amount = round_half_up(cash + online, 2)
    royalty_ton = float(data.get("royaltyTon") or 0.0)

    mton_in = float(data.get("mton") or data.get("netTon") or 0.0)
    if loaded_kg or empty_kg:
        calc_ton = max(0.0, (loaded_kg - empty_kg) / 1000.0)
        net_ton = mton_in if mton_in > 0 else calc_ton
    else:
        net_ton = mton_in

    mton = net_ton
    raw_amt = data.get("amount")

    # Determine entry mode: "normal" | "site"
    raw_entry_type = (data.get("entryType") or "").strip().lower()
    if raw_entry_type == "site" or (not raw_entry_type and data.get("site") and str(data.get("site")).strip() not in ("null", "undefined", "None", "")):
        entry_type = "site"
    else:
        entry_type = "normal"

    # Site ObjectId & Name resolution
    site_id = data.get("site")
    site_name = (data.get("siteName") or "").strip()

    if entry_type == "site":
        if not site_id or str(site_id).strip() in ("null", "undefined", "None", ""):
            raise HTTPException(status_code=400, detail="Site (Delivery Location) is required for Site Entry mode")

    if site_id and str(site_id).strip() and str(site_id).strip() not in ("null", "undefined", "None"):
        clean_sid = str(site_id).strip()
        try:
            site_oid = ObjectId(clean_sid)
            data["site"] = site_oid
            s_doc = await db.sites.find_one({"_id": site_oid})
            if s_doc:
                site_name = s_doc.get("name", "")
        except Exception:
            s_doc = await db.sites.find_one({"$or": [{"_id": clean_sid}, {"name": clean_sid}]})
            if s_doc:
                site_name = s_doc.get("name", "")
                data["site"] = s_doc["_id"]
            else:
                data["site"] = clean_sid
    else:
        data["site"] = None
    data["siteName"] = site_name
    data["entryType"] = entry_type

    # Financial Handling:
    if entry_type == "site":
        has_explicit_amount = raw_amt is not None and str(raw_amt).strip() != "" and float(raw_amt or 0) > 0
        if not has_explicit_amount:
            billing_status = "pending"
            amount = 0.0
            rate = float(data.get("rate") or 0.0)
            cash = float(data.get("cash") or 0.0)
            online = float(data.get("online") or data.get("upi") or 0.0)
            paid_amount = round_half_up(cash + online, 2)
            remaining = 0.0
        else:
            amount = float(raw_amt)
            billing_status = data.get("billingStatus") or "settled"
            paid_amount = round_half_up(cash + online, 2)
            raw_rem = data.get("remaining")
            remaining = float(raw_rem if raw_rem is not None else max(0.0, amount - paid_amount))
            if rate == 0.0 and amount > 0 and net_ton > 0:
                rate = round_half_up(amount / net_ton, 2)
    else:
        data["site"] = None
        data["siteName"] = ""

        paid_together = bool(data.get("paidTogether") or data.get("combinedPayment"))
        data["paidTogether"] = paid_together

        if paid_together:
            billing_status = data.get("billingStatus") or ("clubbed" if not raw_amt or float(raw_amt or 0) == 0 else "billed")
            amount = float(raw_amt or 0.0)
            cash = float(data.get("cash") or 0.0)
            online = float(data.get("online") or data.get("upi") or 0.0)
            paid_amount = round_half_up(cash + online, 2)
            raw_rem = data.get("remaining")
            remaining = float(raw_rem if raw_rem is not None and str(raw_rem).strip() != "" else 0.0)
        else:
            is_pending = (data.get("billingStatus") == "pending")

            if is_pending:
                billing_status = "pending"
                amount = 0.0
                rate = 0.0
                cash = 0.0
                online = 0.0
                paid_amount = 0.0
                remaining = 0.0
            else:
                billing_status = data.get("billingStatus") or "billed"
                amount = float(raw_amt or 0.0)
                if amount == 0.0 and rate > 0 and net_ton > 0:
                    amount = round_half_up(net_ton * rate, 2)
                elif not amount and rate > 0:
                    amount = round_half_up(net_ton * rate, 2)

                if rate == 0.0 and amount > 0 and net_ton > 0:
                    rate = round_half_up(amount / net_ton, 2)

                raw_rem = data.get("remaining")
                remaining = float(raw_rem if raw_rem is not None else max(0.0, amount - paid_amount))

    data["emptyKg"] = empty_kg
    data["loadedKg"] = loaded_kg
    data["netTon"] = net_ton
    data["mton"] = mton
    data["rate"] = rate
    data["cash"] = cash
    data["online"] = online
    data["upi"] = online
    data["upiAccount"] = upi_account
    data["paidAmount"] = paid_amount
    data["royaltyTon"] = royalty_ton
    data["amount"] = amount
    data["remaining"] = remaining
    data["billingStatus"] = billing_status

    # Party ObjectId conversion (optional)
    party_id = data.get("party")
    party_name = ""
    if party_id and str(party_id).strip() and str(party_id).strip() not in ("null", "undefined", "None"):
        clean_pid = str(party_id).strip()
        try:
            party_oid = ObjectId(clean_pid)
            data["party"] = party_oid
            p_doc = await db.parties.find_one({"_id": party_oid})
            if p_doc:
                party_name = p_doc.get("name", "")
        except Exception:
            p_doc = await db.parties.find_one({"$or": [{"_id": clean_pid}, {"name": clean_pid}]})
            if p_doc:
                party_name = p_doc.get("name", "")
                data["party"] = p_doc["_id"]
            else:
                data["party"] = clean_pid
    else:
        data["party"] = None
        if entry_type != "site" and data.get("vehicleNo"):
            clean_veh = str(data["vehicleNo"]).strip().upper()
            if clean_veh:
                matched_p = await db.parties.find_one({
                    "$or": [
                        {"vehicles": clean_veh},
                        {"trucks": clean_veh},
                        {"vehicles": {"$regex": f"^{re.escape(clean_veh)}$", "$options": "i"}},
                        {"trucks": {"$regex": f"^{re.escape(clean_veh)}$", "$options": "i"}},
                    ]
                })
                if matched_p:
                    data["party"] = matched_p["_id"]
                    party_name = matched_p.get("name", "")

    return data, party_name


@router.post("")
async def create_load(load: LoadCreate, bg: BackgroundTasks):
    try:
        db = get_db()
        data, party_name = await _prepare_load_document(db, load)
        now = datetime.now(timezone.utc)
        data["createdAt"] = now
        data["updatedAt"] = now

        result = await db.loads.insert_one(data)
        data["_id"] = result.inserted_id

        # Fire-and-forget sync to Google Sheet
        bg.add_task(
            sync_sheet,
            "Loads",
            [
                format_ist_text(data["date"]),
                data.get("vehicleNo", ""),
                party_name,
                data.get("sandType", "Sand"),
                data.get("royaltyPassNo", ""),
                data.get("emptyKg", 0),
                data.get("loadedKg", 0),
                data.get("netTon", 0),
                data.get("royaltyTon", 0),
                data.get("rate", 0),
                data.get("amount", 0),
                data.get("cash", 0),
                data.get("district", ""),
                data.get("notes", "")
            ]
        )

        return serialize_doc(data)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


async def _populate_loads(db, loads: list) -> list:
    party_ids = set()
    site_ids = set()
    for l in loads:
        p = l.get("party")
        if p:
            party_ids.add(p)
        s = l.get("site")
        if s:
            site_ids.add(s)

    parties_map = {}
    if party_ids:
        p_docs = await db.parties.find({"_id": {"$in": list(party_ids)}}).to_list(length=None)
        for p in p_docs:
            parties_map[str(p["_id"])] = p

    sites_map = {}
    if site_ids:
        s_docs = await db.sites.find({"_id": {"$in": list(site_ids)}}).to_list(length=None)
        for s in s_docs:
            sites_map[str(s["_id"])] = s

    res = []
    for l in loads:
        l_dict = serialize_doc(l)
        p_val = l.get("party")
        if p_val:
            p_obj = parties_map.get(str(p_val))
            if p_obj:
                l_dict["party"] = {"_id": str(p_obj["_id"]), "name": p_obj.get("name", "")}
            else:
                l_dict["party"] = {"_id": str(p_val), "name": str(p_val)}
        else:
            l_dict["party"] = None

        s_val = l.get("site")
        if s_val:
            s_obj = sites_map.get(str(s_val))
            if s_obj:
                l_dict["site"] = {"_id": str(s_obj["_id"]), "name": s_obj.get("name", "")}
            else:
                l_dict["site"] = {"_id": str(s_val), "name": l.get("siteName") or str(s_val)}
        else:
            l_dict["site"] = None

        l_dict["billingStatus"] = l.get("billingStatus", "billed")
        res.append(l_dict)

    return res


async def _build_history_filter(
    db,
    search: Optional[str],
    from_date: Optional[str],
    to_date: Optional[str],
    entry_type: Optional[str],
    party: Optional[str],
) -> tuple[dict, str]:
    conditions = []
    party_name_label = ""

    if from_date or to_date:
        f_dt, t_dt = parse_date_range(from_date, to_date)
        date_cond = {}
        if from_date:
            date_cond["$gte"] = f_dt
        if to_date:
            date_cond["$lte"] = t_dt
        if date_cond:
            conditions.append({"date": date_cond})

    if entry_type and entry_type.strip().lower() in ("normal", "site"):
        et = entry_type.strip().lower()
        if et == "site":
            conditions.append({"$or": [{"entryType": "site"}, {"site": {"$ne": None}}]})
        else:
            conditions.append({"entryType": {"$ne": "site"}, "site": None})

    if party and party.strip():
        clean_p = party.strip()
        p_vals = [clean_p]
        try:
            p_oid = ObjectId(clean_p)
            p_vals.append(p_oid)
            p_doc = await db.parties.find_one({"_id": p_oid}, {"name": 1})
            if p_doc:
                party_name_label = p_doc.get("name", "")
        except Exception:
            pass
        conditions.append({"party": {"$in": p_vals}})

    if search and search.strip():
        q = search.strip()
        rx = {"$regex": re.escape(q), "$options": "i"}
        or_conds = [
            {"vehicleNo": rx},
            {"royaltyPassNo": rx},
            {"siteName": rx},
            {"notes": rx},
            {"remarks": rx},
            {"sandType": rx},
        ]
        matched_parties = await db.parties.find({"name": rx}, {"_id": 1}).to_list(length=None)
        if matched_parties:
            p_ids = []
            for mp in matched_parties:
                p_ids.append(mp["_id"])
                p_ids.append(str(mp["_id"]))
            or_conds.append({"party": {"$in": p_ids}})
        conditions.append({"$or": or_conds})

    return ({"$and": conditions} if conditions else {}), party_name_label


@router.get("/history")
async def get_loads_history(
    search: Optional[str] = Query(None),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
    entry_type: Optional[str] = Query(None, alias="entryType"),
    party: Optional[str] = Query(None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=200),
):
    try:
        db = get_db()
        query_filter, _ = await _build_history_filter(db, search, from_date, to_date, entry_type, party)

        total = await db.loads.count_documents(query_filter)
        loads = await db.loads.find(query_filter).sort("date", -1).skip(skip).limit(limit).to_list(length=limit)
        items = await _populate_loads(db, loads)

        return {
            "items": items,
            "total": total,
            "skip": skip,
            "limit": limit,
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/history/pdf")
async def get_loads_history_pdf(
    search: Optional[str] = Query(None),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
    entry_type: Optional[str] = Query(None, alias="entryType"),
    party: Optional[str] = Query(None),
):
    try:
        db = get_db()
        query_filter, party_name_label = await _build_history_filter(
            db, search, from_date, to_date, entry_type, party
        )
        loads = await db.loads.find(query_filter).sort("date", -1).to_list(length=None)
        items = await _populate_loads(db, loads)
        business_settings = await get_business_settings_doc()

        pdf_bytes = generate_loads_history_pdf(
            items,
            business_settings,
            filters_meta={
                "search": (search or "").strip(),
                "from": from_date or "",
                "to": to_date or "",
                "entryType": (entry_type or "").strip().lower(),
                "partyName": party_name_label,
            },
        )
        f_str = from_date or "all"
        t_str = to_date or "all"
        filename = f"Truck_Load_Report_{f_str}_{t_str}.pdf"
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{load_id}")
async def get_load_by_id(load_id: str):
    try:
        oid = ObjectId(load_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid load ID")

    db = get_db()
    l = await db.loads.find_one({"_id": oid})
    if not l:
        raise HTTPException(status_code=404, detail="Load not found")

    l_dict = serialize_doc(l)
    p_val = l.get("party")
    if p_val:
        p_obj = await db.parties.find_one({"_id": p_val}) if isinstance(p_val, ObjectId) else None
        l_dict["party"] = {"_id": str(p_obj["_id"]), "name": p_obj.get("name", "")} if p_obj else {"_id": str(p_val), "name": str(p_val)}
    else:
        l_dict["party"] = None

    s_val = l.get("site")
    if s_val:
        s_obj = await db.sites.find_one({"_id": s_val}) if isinstance(s_val, ObjectId) else None
        l_dict["site"] = {"_id": str(s_obj["_id"]), "name": s_obj.get("name", "")} if s_obj else {"_id": str(s_val), "name": l.get("siteName") or str(s_val)}
    else:
        l_dict["site"] = None

    return l_dict


@router.put("/{load_id}")
async def update_load(load_id: str, load: LoadCreate):
    try:
        oid = ObjectId(load_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid load ID")

    db = get_db()
    existing = await db.loads.find_one({"_id": oid})
    if not existing:
        raise HTTPException(status_code=404, detail="Load not found")

    if existing.get("settlementId"):
        raise HTTPException(
            status_code=400,
            detail="Cannot edit a load that is already included in a Site Settlement"
        )

    try:
        data, party_name = await _prepare_load_document(db, load)
        data["updatedAt"] = datetime.now(timezone.utc)
        data["createdAt"] = existing.get("createdAt", data["updatedAt"])

        await db.loads.update_one({"_id": oid}, {"$set": data})
        updated = await db.loads.find_one({"_id": oid})
        res = serialize_doc(updated)

        p_val = updated.get("party")
        if p_val:
            res["party"] = {"_id": str(p_val), "name": party_name or str(p_val)}
        else:
            res["party"] = None

        s_val = updated.get("site")
        if s_val:
            res["site"] = {"_id": str(s_val), "name": updated.get("siteName") or str(s_val)}
        else:
            res["site"] = None

        return res
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("")
async def get_loads(limit: int = Query(default=15, ge=1)):
    try:
        db = get_db()
        loads = await db.loads.find().sort("date", -1).limit(limit).to_list(length=limit)

        # Populate party as {_id, name} and site as {_id, name}
        party_ids = set()
        site_ids = set()
        for l in loads:
            p = l.get("party")
            if p:
                party_ids.add(p)
            s = l.get("site")
            if s:
                site_ids.add(s)

        parties_map = {}
        if party_ids:
            p_docs = await db.parties.find({"_id": {"$in": list(party_ids)}}).to_list(length=None)
            for p in p_docs:
                parties_map[str(p["_id"])] = p

        sites_map = {}
        if site_ids:
            s_docs = await db.sites.find({"_id": {"$in": list(site_ids)}}).to_list(length=None)
            for s in s_docs:
                sites_map[str(s["_id"])] = s

        res = []
        for l in loads:
            l_dict = serialize_doc(l)
            p_val = l.get("party")
            if p_val:
                p_obj = parties_map.get(str(p_val))
                if p_obj:
                    l_dict["party"] = {"_id": str(p_obj["_id"]), "name": p_obj.get("name", "")}
                else:
                    l_dict["party"] = {"_id": str(p_val), "name": str(p_val)}
            else:
                l_dict["party"] = None

            s_val = l.get("site")
            if s_val:
                s_obj = sites_map.get(str(s_val))
                if s_obj:
                    l_dict["site"] = {"_id": str(s_obj["_id"]), "name": s_obj.get("name", "")}
                else:
                    l_dict["site"] = {"_id": str(s_val), "name": l.get("siteName") or str(s_val)}
            else:
                l_dict["site"] = None

            l_dict["billingStatus"] = l.get("billingStatus", "billed")
            res.append(l_dict)

        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
