import re
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, BackgroundTasks, Query
from bson import ObjectId

from ..db import get_db
from ..models import LoadCreate
from ..sheets import sync_sheet
from ..utils import (
    round_half_up,
    parse_ist_datetime,
    format_ist_text,
    serialize_doc,
    serialize_docs
)

router = APIRouter(prefix="/api/loads", tags=["loads"])


@router.post("")
async def create_load(load: LoadCreate, bg: BackgroundTasks):
    try:
        db = get_db()
        data = load.model_dump()
        now = datetime.now(timezone.utc)
        data["createdAt"] = now
        data["updatedAt"] = now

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
        site_oid = None
        site_name = (data.get("siteName") or "").strip()

        if entry_type == "site":
            # Site is mandatory for Site Entry mode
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
            # In Site Entry mode, financial fields are completely optional:
            # If no amount entered (or 0), mark as pending billing.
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
            # Normal Entry mode: Always clear site association so normal loads never mix with sites
            data["site"] = None
            data["siteName"] = ""

            paid_together = bool(data.get("paidTogether") or data.get("combinedPayment"))
            data["paidTogether"] = paid_together

            if paid_together:
                # Truck payment already paid together with 2+ trucks by owner:
                # Amount, cash, online, and remaining are optional and not mandated.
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
        party_oid = None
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
                # If not a valid ObjectId, search by string or name
                p_doc = await db.parties.find_one({"$or": [{"_id": clean_pid}, {"name": clean_pid}]})
                if p_doc:
                    party_name = p_doc.get("name", "")
                    data["party"] = p_doc["_id"]
                else:
                    data["party"] = clean_pid
        else:
            data["party"] = None
            # Auto-match vehicle to party in Normal Entry mode only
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
