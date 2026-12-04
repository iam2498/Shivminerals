import re
from datetime import datetime, timezone, timedelta
from typing import Optional
from fastapi import APIRouter, HTTPException, Query, Response
from bson import ObjectId

from ..db import get_db, get_client
from ..models import SiteCreate, SiteUpdate, SiteSettlementCreate, SitePaymentCreate
from ..utils import (
    round_half_up,
    parse_ist_datetime,
    parse_date_range,
    format_date_dmy,
    serialize_doc,
    serialize_docs,
    serialize_datetime,
)
from .settings import get_business_settings_doc
from ..pdf_generator import generate_site_statement_pdf
from ..services.site_service import (
    site_query_list,
    build_site_load_filter,
    build_site_payment_filter,
    normalize_billing_status,
    calculate_site_financials,
    settle_site_loads_atomic,
    safe_rename_site,
    safe_delete_site,
    fetch_all_site_payments,
    to_comparable_utc,
)

router = APIRouter(prefix="/api/sites", tags=["sites"])


@router.get("")
async def get_sites():
    """
    Returns all registered sites with unified and reconciled financials:
    - totalLoads, totalWeight, totalRoyaltyTon
    - confirmedBilling, pendingBillingLoads
    - totalPayments, allocatedPayments, remainingOutstanding, advanceCredit
    """
    try:
        db = get_db()
        sites = await db.sites.find().sort("name", 1).to_list(length=None)

        res = []
        for s in sites:
            sid = s["_id"]
            s_name = s.get("name", "")
            fin = await calculate_site_financials(db, sid, s_name)

            s_dict = serialize_doc(s)
            s_dict.update({
                "totalLoads": fin["totalLoads"],
                "totalWeight": fin["totalWeight"],
                "totalRoyaltyTon": fin["totalRoyaltyTon"],
                "confirmedBilling": fin["confirmedBilling"],
                "pendingBillingLoads": fin["pendingBillingLoads"],
                "totalPayments": fin["totalPayments"],
                "allocatedPayments": fin["allocatedPayments"],
                "remainingOutstanding": fin["remainingOutstanding"],
                "advanceCredit": fin["advanceCredit"],
            })
            res.append(s_dict)

        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("")
async def create_site(payload: SiteCreate):
    """Creates a new site (delivery location) with permanent ObjectId."""
    try:
        db = get_db()
        name = payload.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Site name is required")

        # Duplicate check (case-insensitive)
        existing = await db.sites.find_one({"name": {"$regex": f"^{re.escape(name)}$", "$options": "i"}})
        if existing:
            raise HTTPException(status_code=400, detail=f"Site '{name}' already exists")

        now = datetime.now(timezone.utc)
        doc = payload.model_dump()
        doc["name"] = name
        doc["defaultRate"] = max(0.0, float(payload.defaultRate or 0.0))
        doc["createdAt"] = now
        doc["updatedAt"] = now

        res = await db.sites.insert_one(doc)
        doc["_id"] = res.inserted_id
        return serialize_doc(doc)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{site_id}")
async def get_site(site_id: str):
    """Retrieves single site details with unified accounting totals."""
    try:
        db = get_db()
        try:
            s_oid = ObjectId(site_id)
            site = await db.sites.find_one({"_id": s_oid})
        except Exception:
            site = await db.sites.find_one({"$or": [{"_id": site_id}, {"name": site_id}]})

        if not site:
            raise HTTPException(status_code=404, detail="Site not found")

        sid = site["_id"]
        s_name = site.get("name", "")
        fin = await calculate_site_financials(db, sid, s_name)

        s_dict = serialize_doc(site)
        s_dict.update({
            "totalLoads": fin["totalLoads"],
            "totalWeight": fin["totalWeight"],
            "totalRoyaltyTon": fin["totalRoyaltyTon"],
            "confirmedBilling": fin["confirmedBilling"],
            "pendingBillingLoads": fin["pendingBillingLoads"],
            "totalPayments": fin["totalPayments"],
            "allocatedPayments": fin["allocatedPayments"],
            "remainingOutstanding": fin["remainingOutstanding"],
            "advanceCredit": fin["advanceCredit"],
        })
        return s_dict
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.put("/{site_id}")
async def update_site(site_id: str, payload: SiteUpdate):
    """
    Updates site details. If name is modified, preserves permanent ID
    and synchronizes siteName display snapshots across loads and settlements.
    """
    try:
        db = get_db()
        try:
            s_oid = ObjectId(site_id)
            site = await db.sites.find_one({"_id": s_oid})
        except Exception:
            site = await db.sites.find_one({"$or": [{"_id": site_id}, {"name": site_id}]})

        if not site:
            raise HTTPException(status_code=404, detail="Site not found")

        sid = site["_id"]
        dump = payload.model_dump(exclude_unset=True)

        if "name" in dump and dump["name"]:
            new_name = dump["name"].strip()
            if new_name.lower() != (site.get("name") or "").lower():
                await safe_rename_site(db, sid, new_name)

        updates = {}
        for f in ["contactPerson", "phone", "address", "defaultRate", "notes"]:
            if f in dump:
                if f == "defaultRate":
                    updates[f] = max(0.0, float(dump[f] or 0.0))
                else:
                    updates[f] = dump[f]

        if updates:
            updates["updatedAt"] = datetime.now(timezone.utc)
            await db.sites.update_one({"_id": sid}, {"$set": updates})

        updated = await db.sites.find_one({"_id": sid})
        return serialize_doc(updated)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{site_id}")
async def delete_site(site_id: str):
    """Deletes a site safely if NO truck loads, settlements, or payments exist."""
    try:
        db = get_db()
        try:
            s_oid = ObjectId(site_id)
            site = await db.sites.find_one({"_id": s_oid})
        except Exception:
            site = await db.sites.find_one({"$or": [{"_id": site_id}, {"name": site_id}]})

        if not site:
            raise HTTPException(status_code=404, detail="Site not found")

        return await safe_delete_site(db, site["_id"])
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{site_id}/report")
async def get_site_report(
    site_id: str,
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
):
    """
    Returns comprehensive site ledger & monthly settlement statement:
    - Site Summary with Opening Outstanding, Period Billing, Payments, and Closing Balance
    - Detailed Load History (vehicle, party/truck owner, net ton, royalty, billing status)
    - Past Monthly Settlements
    - Payments Received for this site
    """
    try:
        db = get_db()
        try:
            s_oid = ObjectId(site_id)
            site = await db.sites.find_one({"_id": s_oid})
        except Exception:
            site = await db.sites.find_one({"$or": [{"_id": site_id}, {"name": site_id}]})

        if not site:
            raise HTTPException(status_code=404, detail="Site not found")

        sid = site["_id"]
        s_name = site.get("name", "")

        f_clean = str(from_date).strip() if from_date and isinstance(from_date, str) and from_date.strip() not in ("null", "undefined", "") else None
        t_clean = str(to_date).strip() if to_date and isinstance(to_date, str) and to_date.strip() not in ("null", "undefined", "") else None

        f_dt, t_dt = None, None
        if f_clean or t_clean:
            f_dt, t_dt = parse_date_range(f_clean, t_clean)

        # 1. Centralized Financial Calculations
        financials = await calculate_site_financials(db, sid, s_name, from_dt=f_dt, to_dt=t_dt)

        # 2. Detailed Truck Loads for the report period
        all_site_loads = await db.loads.find(build_site_load_filter(sid, s_name)).sort("date", 1).to_list(length=None)
        if f_dt or t_dt:
            f_cmp = to_comparable_utc(f_dt)
            t_cmp = to_comparable_utc(t_dt)

            def _in_range(raw_dt):
                c_dt = to_comparable_utc(raw_dt)
                if not c_dt:
                    return False
                if f_cmp and c_dt < f_cmp:
                    return False
                if t_cmp and c_dt > t_cmp:
                    return False
                return True

            loads = [l for l in all_site_loads if _in_range(l.get("date"))]
        else:
            loads = all_site_loads

        # Populate Party names (Truck Owners)
        party_ids = {l["party"] for l in loads if l.get("party")}
        parties_map = {}
        if party_ids:
            clean_pids = []
            for pid in party_ids:
                try:
                    clean_pids.append(ObjectId(str(pid)))
                except Exception:
                    clean_pids.append(pid)
            p_docs = await db.parties.find({"_id": {"$in": clean_pids}}).to_list(length=None)
            for p in p_docs:
                parties_map[str(p["_id"])] = p.get("name", "")

        rows = []
        for l in loads:
            p_val = l.get("party")
            p_name = parties_map.get(str(p_val), "") if p_val else ""
            b_status = normalize_billing_status(l)

            rows.append({
                "_id": str(l["_id"]),
                "date": serialize_datetime(l.get("date")),
                "formattedDate": format_date_dmy(l.get("date")),
                "vehicleNo": l.get("vehicleNo", ""),
                "party": p_name,
                "partyId": str(p_val) if p_val else None,
                "royaltyPassNo": l.get("royaltyPassNo", "") or "-",
                "netTon": float(l.get("netTon") or l.get("mton") or 0.0),
                "royaltyTon": float(l.get("royaltyTon") or 0.0),
                "sandType": l.get("sandType", "Sand"),
                "amount": float(l.get("amount") or 0.0),
                "rate": float(l.get("rate") or l.get("settledRate") or 0.0),
                "billingStatus": b_status,
                "settlementId": str(l["settlementId"]) if l.get("settlementId") else None,
            })

        # 3. Payments for this site
        all_site_payments = await fetch_all_site_payments(db, sid, s_name)
        if f_dt or t_dt:
            f_cmp = to_comparable_utc(f_dt)
            t_cmp = to_comparable_utc(t_dt)
            report_payments = [
                p for p in all_site_payments
                if (not f_cmp or (to_comparable_utc(p.get("date")) or datetime.min) >= f_cmp)
                and (not t_cmp or (to_comparable_utc(p.get("date")) or datetime.min) <= t_cmp)
            ]
        else:
            report_payments = all_site_payments

        # 4. Past monthly settlements for this site
        settle_docs = await db.site_settlements.find({
            "siteId": str(sid)
        }).sort("date", -1).to_list(length=None)

        return {
            "site": serialize_doc(site),
            "summary": financials,
            "rows": rows,
            "payments": serialize_docs(report_payments),
            "settlements": serialize_docs(settle_docs),
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{site_id}/unsettled-loads")
async def get_unsettled_loads(
    site_id: str,
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
):
    """
    Returns all truck loads for this site that are pending billing (unsettled),
    ready to be reviewed and billed in a monthly settlement.
    """
    try:
        db = get_db()
        try:
            s_oid = ObjectId(site_id)
            site = await db.sites.find_one({"_id": s_oid})
        except Exception:
            site = await db.sites.find_one({"$or": [{"_id": site_id}, {"name": site_id}]})

        if not site:
            raise HTTPException(status_code=404, detail="Site not found")

        sid = site["_id"]
        s_name = site.get("name", "")

        f_clean = str(from_date).strip() if from_date and isinstance(from_date, str) and from_date.strip() not in ("null", "undefined", "") else None
        t_clean = str(to_date).strip() if to_date and isinstance(to_date, str) and to_date.strip() not in ("null", "undefined", "") else None

        f_dt, t_dt = None, None
        if f_clean or t_clean:
            f_dt, t_dt = parse_date_range(f_clean, t_clean)

        all_site_loads = await db.loads.find(build_site_load_filter(sid, s_name)).sort("date", 1).to_list(length=None)
        if f_dt or t_dt:
            f_cmp = to_comparable_utc(f_dt)
            t_cmp = to_comparable_utc(t_dt)

            def _in_range(raw_dt):
                c_dt = to_comparable_utc(raw_dt)
                if not c_dt:
                    return False
                if f_cmp and c_dt < f_cmp:
                    return False
                if t_cmp and c_dt > t_cmp:
                    return False
                return True

            candidate_loads = [l for l in all_site_loads if _in_range(l.get("date"))]
        else:
            candidate_loads = all_site_loads

        # Filter strictly for pending loads using centralized normalizer
        pending_loads = [l for l in candidate_loads if normalize_billing_status(l) == "pending"]

        # Populate party names (Truck Owners)
        party_ids = {l["party"] for l in pending_loads if l.get("party")}
        parties_map = {}
        if party_ids:
            clean_pids = []
            for pid in party_ids:
                try:
                    clean_pids.append(ObjectId(str(pid)))
                except Exception:
                    clean_pids.append(pid)
            p_docs = await db.parties.find({"_id": {"$in": clean_pids}}).to_list(length=None)
            for p in p_docs:
                parties_map[str(p["_id"])] = p.get("name", "")

        res_loads = []
        for l in pending_loads:
            p_val = l.get("party")
            p_name = parties_map.get(str(p_val), "") if p_val else ""
            res_loads.append({
                "_id": str(l["_id"]),
                "date": serialize_datetime(l.get("date")),
                "formattedDate": format_date_dmy(l.get("date")),
                "vehicleNo": l.get("vehicleNo", ""),
                "party": p_name,
                "royaltyPassNo": l.get("royaltyPassNo", "") or "-",
                "netTon": float(l.get("netTon") or l.get("mton") or 0.0),
                "royaltyTon": float(l.get("royaltyTon") or 0.0),
                "sandType": l.get("sandType", "Sand"),
            })

        total_trucks = len(res_loads)
        total_weight = sum(l["netTon"] for l in res_loads)
        total_royalty_ton = sum(l["royaltyTon"] for l in res_loads)

        return {
            "site": serialize_doc(site),
            "loads": res_loads,
            "totalTrucks": total_trucks,
            "totalWeight": round_half_up(total_weight, 2),
            "totalRoyaltyTon": round_half_up(total_royalty_ton, 2),
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/settle")
async def create_site_settlement(payload: SiteSettlementCreate):
    """
    Saves a monthly settlement for a site atomically:
    - Validates site, load ownership, eligibility, and no duplicate IDs.
    - Proportionally allocates amount among loads with exact rounding difference adjustment.
    - Atomically updates loads and records confirmed settlement.
    """
    try:
        db = get_db()
        client = getattr(db, "client", None) or get_client()

        site_id = payload.siteId
        try:
            s_oid = ObjectId(site_id)
            site = await db.sites.find_one({"_id": s_oid})
        except Exception:
            site = await db.sites.find_one({"$or": [{"_id": site_id}, {"name": site_id}]})

        if not site:
            raise HTTPException(status_code=404, detail="Site not found")

        return await settle_site_loads_atomic(db, client, site, payload)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/payments")
async def create_site_payment(payload: SitePaymentCreate):
    """
    Records a payment received from a site towards its outstanding balance.
    Prevents duplicate submissions and updates site balance.
    """
    try:
        db = get_db()
        site_id = payload.siteId
        try:
            s_oid = ObjectId(site_id)
            site = await db.sites.find_one({"_id": s_oid})
        except Exception:
            site = await db.sites.find_one({"$or": [{"_id": site_id}, {"name": site_id}]})

        if not site:
            raise HTTPException(status_code=404, detail="Site not found")

        amt = float(payload.amount or 0.0)
        if amt <= 0:
            raise HTTPException(status_code=400, detail="Payment amount must be greater than zero")

        p_dt = parse_ist_datetime(payload.date)
        now = datetime.now(timezone.utc)
        mode = (payload.mode or "Bank / Online").strip()
        notes = (payload.notes or "").strip()

        # Prevent duplicate payment submission within 3 seconds
        recent_dup = await db.payments.find_one({
            "site": site["_id"],
            "amount": round_half_up(amt, 2),
            "mode": mode,
            "createdAt": {"$gte": now - timedelta(seconds=3)},
        })
        if recent_dup:
            raise HTTPException(status_code=400, detail="Duplicate payment submission detected. Please wait.")

        pay_doc = {
            "date": p_dt,
            "site": site["_id"],
            "siteName": site.get("name", ""),
            "party": None,
            "amount": round_half_up(amt, 2),
            "mode": mode,
            "notes": notes,
            "createdAt": now,
            "updatedAt": now,
        }

        res = await db.payments.insert_one(pay_doc)
        pay_doc["_id"] = res.inserted_id
        return serialize_doc(pay_doc)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{site_id}/pdf")
async def get_site_pdf(
    site_id: str,
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
):
    """Generates official Site Statement & Monthly Settlement PDF report."""
    try:
        f_clean = str(from_date).strip() if from_date and isinstance(from_date, str) and from_date.strip() not in ("null", "undefined", "") else None
        t_clean = str(to_date).strip() if to_date and isinstance(to_date, str) and to_date.strip() not in ("null", "undefined", "") else None

        report_data = await get_site_report(site_id=site_id, from_date=f_clean, to_date=t_clean)
        business_settings = await get_business_settings_doc()
        pdf_bytes = generate_site_statement_pdf(report_data, business_settings, f_clean, t_clean)

        s_name = report_data.get("site", {}).get("name", "Site")
        clean_name = re.sub(r"[^a-zA-Z0-9_\-]", "_", s_name.strip())
        clean_name = re.sub(r"_+", "_", clean_name).strip("_") or "Site"
        f_str = f_clean or "all"
        t_str = t_clean or "all"
        filename = f"Site_Statement_{clean_name}_{f_str}_{t_str}.pdf"

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Type": "application/pdf"
            }
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate site PDF: {e}")
