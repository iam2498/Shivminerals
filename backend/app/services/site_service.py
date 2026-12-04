import re
from datetime import datetime, timezone
from typing import Any, Optional
from bson import ObjectId
from fastapi import HTTPException
from pymongo.errors import OperationFailure

from ..utils import (
    round_half_up,
    serialize_doc,
    serialize_docs,
    serialize_datetime,
    format_date_dmy,
)


def to_comparable_utc(val: Any) -> Optional[datetime]:
    """Converts any datetime/string to a timezone-naive UTC datetime for safe, error-free comparison."""
    if not val:
        return None
    if isinstance(val, str):
        try:
            val = parse_ist_datetime(val)
        except Exception:
            return None
    if isinstance(val, datetime):
        if val.tzinfo is not None:
            return val.astimezone(timezone.utc).replace(tzinfo=None)
        return val
    return None


def site_query_list(site_id: str | ObjectId, site_name: str = "") -> list:
    """Builds a query list matching a site as ObjectId, string ID, or name."""
    clean_id = str(site_id).strip()
    q_list = [clean_id]
    try:
        q_list.append(ObjectId(clean_id))
    except Exception:
        pass
    if site_name and site_name.strip():
        q_list.append(site_name.strip())
    return q_list


def build_site_load_filter(site_id: str | ObjectId, site_name: str = "") -> dict:
    """
    Returns a MongoDB query filter matching loads for this site either by
    site ObjectId, string ID, or siteName snapshot for full historical compatibility.
    """
    q_list = site_query_list(site_id, site_name)
    clauses = [{"site": {"$in": q_list}}]
    if site_name and site_name.strip():
        clauses.append({"siteName": site_name.strip()})
    return {"$or": clauses}


def build_site_payment_filter(site_id: str | ObjectId, site_name: str = "") -> dict:
    """
    Returns a MongoDB query filter matching payments for this site either by
    site ObjectId, string ID, or siteName snapshot.
    """
    q_list = site_query_list(site_id, site_name)
    clauses = [{"site": {"$in": q_list}}]
    if site_name and site_name.strip():
        clauses.append({"siteName": site_name.strip()})
    return {"$or": clauses}


def normalize_billing_status(load: dict) -> str:
    """
    Centralized normalizer for truck load billing status:
    - 'pending': delivery awaiting agreed monthly settlement / rate determination.
    - 'settled': delivery settled as part of a site monthly settlement.
    - 'billed': regular immediate payment or legacy directly billed transaction.
    """
    raw_status = (load.get("billingStatus") or "").strip().lower()
    if raw_status == "pending":
        return "pending"
    if raw_status == "settled":
        return "settled"
    if raw_status == "billed":
        return "billed"

    # Legacy records without explicit billingStatus:
    # If a site delivery has zero amount, zero cash, zero online and rate == 0, it is pending billing
    amt = float(load.get("amount") or 0.0)
    cash = float(load.get("cash") or 0.0)
    online = float(load.get("online") or 0.0)
    rate = float(load.get("rate") or 0.0)
    has_site = bool(load.get("site") or load.get("siteName"))

    if has_site and amt == 0.0 and cash == 0.0 and online == 0.0 and rate == 0.0:
        return "pending"
    return "billed"


async def fetch_all_site_payments(db, site_id: str | ObjectId, site_name: str = "") -> list:
    """
    Retrieves and reconciles all payments for this site from db.payments and db.site_payments,
    preventing any duplicate counting across collections.
    """
    sid_str = str(site_id)
    pay_q = build_site_payment_filter(site_id, site_name)
    payments = await db.payments.find(pay_q).sort("date", 1).to_list(length=None)

    # Reconcile db.site_payments if any legacy records exist there
    site_payments = await db.site_payments.find({
        "$or": [
            {"siteId": sid_str},
            {"site": {"$in": site_query_list(site_id, site_name)}},
        ]
    }).sort("date", 1).to_list(length=None)

    seen_ids = set()
    unified = []

    for p in payments:
        pid = str(p["_id"])
        if pid not in seen_ids:
            seen_ids.add(pid)
            unified.append(p)

    for sp in site_payments:
        pid = str(sp["_id"])
        if pid not in seen_ids:
            seen_ids.add(pid)
            unified.append(sp)

    # Sort unified payments chronologically
    unified.sort(key=lambda x: x.get("date") or datetime.min)
    return unified


async def calculate_site_financials(
    db,
    site_id: str | ObjectId,
    site_name: str = "",
    from_dt: Optional[datetime] = None,
    to_dt: Optional[datetime] = None,
) -> dict:
    """
    Centralized financial calculation engine for Site Management.
    Accurately computes:
    - All-Time Totals:
        * totalLoads, totalWeight, totalRoyaltyTon
        * confirmedBilling (settled/billed loads)
        * pendingBillingLoads (count of unsettled loads)
        * totalPayments (cash/bank/upi received)
        * allocatedPayments (applied to billing)
        * remainingOutstanding (due balance)
        * advanceCredit (unallocated customer advance)
    - Date-Filtered Period Accounting (if from_dt and to_dt provided):
        * openingOutstanding (prior billing - prior payments)
        * openingAdvance
        * periodConfirmedBilling
        * periodPayments
        * periodPaymentsAllocated
        * periodAdjustments
        * closingOutstanding (opening + period billing - period payments)
        * closingAdvance
    """
    sid_str = str(site_id)
    load_filter = build_site_load_filter(site_id, site_name)
    all_loads = await db.loads.find(load_filter).sort("date", 1).to_list(length=None)
    all_payments = await fetch_all_site_payments(db, site_id, site_name)

    # 1. Lifetime Totals
    lifetime_loads_count = len(all_loads)
    lifetime_weight = sum(float(l.get("netTon") or l.get("mton") or 0.0) for l in all_loads)
    lifetime_royalty_ton = sum(float(l.get("royaltyTon") or 0.0) for l in all_loads)

    lifetime_settled_loads = [l for l in all_loads if normalize_billing_status(l) != "pending"]
    lifetime_pending_loads = [l for l in all_loads if normalize_billing_status(l) == "pending"]

    lifetime_confirmed_billing = sum(float(l.get("amount") or 0.0) for l in lifetime_settled_loads)
    lifetime_pending_count = len(lifetime_pending_loads)

    lifetime_total_payments = sum(float(p.get("amount") or 0.0) for p in all_payments)
    lifetime_allocated_payments = min(lifetime_confirmed_billing, lifetime_total_payments)
    lifetime_outstanding = max(0.0, round_half_up(lifetime_confirmed_billing - lifetime_total_payments, 2))
    lifetime_advance_credit = max(0.0, round_half_up(lifetime_total_payments - lifetime_confirmed_billing, 2))

    summary = {
        "siteName": site_name,
        "totalLoads": lifetime_loads_count,
        "totalWeight": round_half_up(lifetime_weight, 2),
        "totalRoyaltyTon": round_half_up(lifetime_royalty_ton, 2),
        "confirmedBilling": round_half_up(lifetime_confirmed_billing, 2),
        "pendingBillingLoads": lifetime_pending_count,
        "totalPayments": round_half_up(lifetime_total_payments, 2),
        "allocatedPayments": round_half_up(lifetime_allocated_payments, 2),
        "remainingOutstanding": lifetime_outstanding,
        "advanceCredit": lifetime_advance_credit,
    }

    # 2. Date-filtered Period Accounting
    if from_dt or to_dt:
        f_cmp = to_comparable_utc(from_dt)
        t_cmp = to_comparable_utc(to_dt)

        # Prior period loads and payments (strictly before from_dt)
        prior_settled_loads = [
            l for l in lifetime_settled_loads
            if f_cmp and (to_comparable_utc(l.get("date")) or datetime.min) < f_cmp
        ]
        prior_billing = sum(float(l.get("amount") or 0.0) for l in prior_settled_loads)

        prior_payments_list = [
            p for p in all_payments
            if f_cmp and (to_comparable_utc(p.get("date")) or datetime.min) < f_cmp
        ]
        prior_payments = sum(float(p.get("amount") or 0.0) for p in prior_payments_list)

        opening_outstanding = max(0.0, round_half_up(prior_billing - prior_payments, 2))
        opening_advance = max(0.0, round_half_up(prior_payments - prior_billing, 2))

        # Current period loads and payments
        def in_period(raw_dt):
            doc_dt = to_comparable_utc(raw_dt)
            if not doc_dt:
                return False
            if f_cmp and doc_dt < f_cmp:
                return False
            if t_cmp and doc_dt > t_cmp:
                return False
            return True

        period_loads = [l for l in all_loads if in_period(l.get("date"))]
        period_settled_loads = [l for l in period_loads if normalize_billing_status(l) != "pending"]
        period_pending_loads = [l for l in period_loads if normalize_billing_status(l) == "pending"]

        period_confirmed_billing = sum(float(l.get("amount") or 0.0) for l in period_settled_loads)
        period_payments_list = [p for p in all_payments if in_period(p.get("date"))]
        period_payments = sum(float(p.get("amount") or 0.0) for p in period_payments_list)
        period_adjustments = 0.0

        # Cumulative position up to period end
        cumulative_billing = prior_billing + period_confirmed_billing
        cumulative_payments = prior_payments + period_payments

        closing_outstanding = max(0.0, round_half_up(cumulative_billing - cumulative_payments, 2))
        closing_advance = max(0.0, round_half_up(cumulative_payments - cumulative_billing, 2))

        # Period allocated payments = payments in period used towards opening debt or period billing
        total_due_in_period = opening_outstanding + period_confirmed_billing
        period_payments_allocated = min(period_payments, total_due_in_period)

        summary.update({
            "isPeriod": True,
            "openingOutstanding": opening_outstanding,
            "openingAdvance": opening_advance,
            "periodConfirmedBilling": round_half_up(period_confirmed_billing, 2),
            "periodPayments": round_half_up(period_payments, 2),
            "periodPaymentsAllocated": round_half_up(period_payments_allocated, 2),
            "periodAdjustments": period_adjustments,
            "closingOutstanding": closing_outstanding,
            "closingAdvance": closing_advance,
            "periodLoadsCount": len(period_loads),
            "periodWeight": round_half_up(sum(float(l.get("netTon") or l.get("mton") or 0.0) for l in period_loads), 2),
            "periodRoyaltyTon": round_half_up(sum(float(l.get("royaltyTon") or 0.0) for l in period_loads), 2),
            "periodPendingBillingLoads": len(period_pending_loads),
        })

    return summary


def allocate_proportional_amounts(
    loads: list,
    total_amount: float,
    rate_per_ton: float = 0.0,
    settlement_type: str = "rate_per_ton",
) -> list[tuple[dict, float]]:
    """
    Distributes the settlement amount among selected truck loads using proportional
    weight allocation, guaranteeing that the sum of all individual load amounts
    EXACTLY equals the total settlement amount to the penny.
    """
    total_weight = sum(float(l.get("netTon") or l.get("mton") or 0.0) for l in loads)
    truck_count = len(loads)

    if truck_count == 0:
        return []

    allocated = []
    running_sum = 0.0

    for i, l in enumerate(loads):
        is_last = (i == truck_count - 1)
        l_ton = float(l.get("netTon") or l.get("mton") or 0.0)

        if is_last:
            # Adjust final load for any fractional rounding differences
            l_amt = round_half_up(total_amount - running_sum, 2)
        else:
            if settlement_type == "rate_per_ton" and rate_per_ton > 0:
                l_amt = round_half_up(l_ton * rate_per_ton, 2)
            elif total_weight > 0:
                l_amt = round_half_up((l_ton / total_weight) * total_amount, 2)
            else:
                l_amt = round_half_up(total_amount / truck_count, 2)

            running_sum = round_half_up(running_sum + l_amt, 2)

        allocated.append((l, l_amt))

    return allocated


async def settle_site_loads_atomic(db, client, site_doc: dict, payload) -> dict:
    """
    Executes an atomic monthly settlement for selected truck loads:
    1. Validates that the site exists.
    2. Validates that loadIds has no duplicates.
    3. Validates that every selected load exists.
    4. Validates that every selected load belongs to this site.
    5. Validates that every selected load is currently pending billing.
    6. Rejects complete settlement if even one load is invalid.
    7. Calculates proportional amounts with penny rounding adjustment.
    8. Atomically updates loads and inserts settlement document (using Mongo transaction
       with fallback to conditional atomic updates + rollback).
    """
    site_id = site_doc["_id"]
    site_name = site_doc.get("name", "")
    load_ids = payload.loadIds

    if not load_ids:
        raise HTTPException(status_code=400, detail="No truck loads selected for settlement")

    # 1. Reject duplicate load IDs in request
    if len(load_ids) != len(set(load_ids)):
        raise HTTPException(
            status_code=400,
            detail="Duplicate load IDs detected in settlement request. Each load can only be selected once."
        )

    # 2. Convert and validate IDs
    clean_oids = []
    for lid in load_ids:
        try:
            clean_oids.append(ObjectId(str(lid).strip()))
        except Exception:
            clean_oids.append(str(lid).strip())

    # 3. Retrieve all requested loads
    loads = await db.loads.find({"_id": {"$in": clean_oids}}).to_list(length=None)
    found_ids = {str(l["_id"]) for l in loads}

    missing_ids = [str(lid) for lid in load_ids if str(lid) not in found_ids]
    if missing_ids:
        raise HTTPException(
            status_code=400,
            detail=f"The following requested truck load(s) do not exist: {', '.join(missing_ids)}"
        )

    # 4. Validate that all selected loads belong to this site
    valid_site_tokens = site_query_list(site_id, site_name)
    mismatched_loads = []
    for l in loads:
        l_site = l.get("site")
        l_site_name = (l.get("siteName") or "").strip()
        site_matches = (
            l_site in valid_site_tokens
            or str(l_site) in [str(t) for t in valid_site_tokens]
            or (l_site_name and l_site_name.lower() == site_name.strip().lower())
        )
        if not site_matches:
            mismatched_loads.append(f"Load {l.get('vehicleNo', str(l['_id']))} belongs to a different site")

    if mismatched_loads:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot settle loads from multiple sites together: {'; '.join(mismatched_loads)}"
        )

    # 5. Validate that every selected load is currently pending billing
    ineligible_loads = []
    for l in loads:
        status = normalize_billing_status(l)
        if status != "pending":
            ineligible_loads.append(
                f"Vehicle {l.get('vehicleNo', str(l['_id']))} is already '{status}' (cannot be billed twice)"
            )

    if ineligible_loads:
        raise HTTPException(
            status_code=400,
            detail=f"Settlement rejected: {'; '.join(ineligible_loads)}"
        )

    # 6. Validate billing amount & calculations
    total_weight = round_half_up(sum(float(l.get("netTon") or l.get("mton") or 0.0) for l in loads), 2)
    total_royalty_ton = round_half_up(sum(float(l.get("royaltyTon") or 0.0) for l in loads), 2)
    truck_count = len(loads)

    rate_per_ton = float(payload.ratePerTon or 0.0)
    billing_amount = float(payload.billingAmount or 0.0)

    if payload.settlementType == "rate_per_ton":
        if rate_per_ton <= 0:
            raise HTTPException(status_code=400, detail="Agreed rate per ton must be greater than zero")
        calculated_amount = round_half_up(total_weight * rate_per_ton, 2)
        if billing_amount <= 0:
            billing_amount = calculated_amount
    else:
        if billing_amount <= 0:
            raise HTTPException(status_code=400, detail="Agreed billing amount must be greater than zero")

    effective_rate = round_half_up(billing_amount / total_weight, 2) if total_weight > 0 else rate_per_ton

    # Proportional weight distribution with penny rounding adjustment
    allocated_loads = allocate_proportional_amounts(
        loads=loads,
        total_amount=billing_amount,
        rate_per_ton=rate_per_ton,
        settlement_type=payload.settlementType,
    )

    now = datetime.now(timezone.utc)
    settlement_doc = {
        "siteId": str(site_id),
        "siteName": site_name,
        "date": now,
        "fromDate": payload.fromDate,
        "toDate": payload.toDate,
        "loadIds": [str(l["_id"]) for l in loads],
        "truckCount": truck_count,
        "totalWeight": total_weight,
        "totalRoyaltyTon": total_royalty_ton,
        "settlementType": payload.settlementType,
        "ratePerTon": rate_per_ton,
        "effectiveRate": effective_rate,
        "billingAmount": billing_amount,
        "notes": (payload.notes or "").strip(),
        "status": "confirmed",
        "createdAt": now,
    }

    # 7. Atomically apply settlement
    # Attempt MongoDB transaction first if supported (replica set deployment)
    client = client or getattr(db, "client", None)
    can_attempt_tx = client is not None and hasattr(client, "start_session")

    if can_attempt_tx:
        try:
            async with await client.start_session() as session:
                async with session.start_transaction():
                    res = await db.site_settlements.insert_one(settlement_doc, session=session)
                    settlement_id = res.inserted_id
                    settlement_doc["_id"] = settlement_id

                    for l, l_amount in allocated_loads:
                        update_res = await db.loads.update_one(
                            {"_id": l["_id"], "billingStatus": "pending"},
                            {
                                "$set": {
                                    "billingStatus": "settled",
                                    "settlementId": settlement_id,
                                    "settledRate": rate_per_ton if rate_per_ton > 0 else effective_rate,
                                    "amount": l_amount,
                                    "settledAt": now,
                                    "updatedAt": now,
                                }
                            },
                            session=session,
                        )
                        if update_res.modified_count == 0:
                            raise HTTPException(
                                status_code=400,
                                detail=f"Concurrent conflict: Load {l.get('vehicleNo', str(l['_id']))} was modified concurrently."
                            )
                    return serialize_doc(settlement_doc)
        except HTTPException:
            raise
        except Exception as tx_err:
            err_msg = str(tx_err).lower()
            unsupported_keywords = [
                "session", "replica set", "mongomock", "transaction numbers",
                "standalone", "not supported", "not implemented", "event loop is closed", "event loop"
            ]
            is_unsupported = any(kw in err_msg for kw in unsupported_keywords) or isinstance(
                tx_err, (NotImplementedError, OperationFailure, RuntimeError)
            )

            if not is_unsupported:
                raise HTTPException(status_code=400, detail=f"Settlement failed: {tx_err}")

        # Fallback for standalone MongoDB deployments & testing where transactions are not supported:
        # Atomic 2-Phase Conditional Commit with Rollback
        claimed_ids = []
        try:
            # Insert settlement in 'pending_commit' status
            settlement_doc["status"] = "pending_commit"
            res = await db.site_settlements.insert_one(settlement_doc)
            settlement_id = res.inserted_id
            settlement_doc["_id"] = settlement_id

            for l, l_amount in allocated_loads:
                # Conditional atomic claim
                update_res = await db.loads.update_one(
                    {"_id": l["_id"], "billingStatus": "pending"},
                    {
                        "$set": {
                            "billingStatus": "settled",
                            "settlementId": settlement_id,
                            "settledRate": rate_per_ton if rate_per_ton > 0 else effective_rate,
                            "amount": l_amount,
                            "settledAt": now,
                            "updatedAt": now,
                        }
                    }
                )
                if update_res.modified_count == 0:
                    # Concurrency collision or load no longer pending: abort and rollback
                    raise HTTPException(
                        status_code=400,
                        detail=f"Concurrent conflict: Load {l.get('vehicleNo', str(l['_id']))} could not be settled."
                    )
                claimed_ids.append(l["_id"])

            # Finalize settlement
            await db.site_settlements.update_one(
                {"_id": settlement_id},
                {"$set": {"status": "confirmed"}}
            )
            settlement_doc["status"] = "confirmed"
            return serialize_doc(settlement_doc)

        except Exception as e:
            # Rollback claimed loads and remove uncommitted settlement
            if claimed_ids:
                await db.loads.update_many(
                    {"_id": {"$in": claimed_ids}},
                    {
                        "$set": {
                            "billingStatus": "pending",
                            "settlementId": None,
                            "settledRate": None,
                            "amount": 0.0,
                        }
                    }
                )
            if "settlement_id" in locals():
                await db.site_settlements.delete_one({"_id": settlement_id})

            if isinstance(e, HTTPException):
                raise
            raise HTTPException(status_code=400, detail=str(e))


async def safe_rename_site(db, site_id: str | ObjectId, new_name: str) -> dict:
    """
    Renames a site and updates snapshot references in loads, settlements, and payments,
    while preserving the permanent ObjectId relationship everywhere.
    """
    clean_name = new_name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Site name cannot be empty")

    s_oid = ObjectId(str(site_id))
    site = await db.sites.find_one({"_id": s_oid})
    if not site:
        raise HTTPException(status_code=404, detail="Site not found")

    old_name = site.get("name", "")

    # Duplicate check
    existing = await db.sites.find_one({
        "_id": {"$ne": s_oid},
        "name": {"$regex": f"^{re.escape(clean_name)}$", "$options": "i"}
    })
    if existing:
        raise HTTPException(status_code=400, detail=f"Site name '{clean_name}' is already in use")

    now = datetime.now(timezone.utc)
    await db.sites.update_one(
        {"_id": s_oid},
        {"$set": {"name": clean_name, "updatedAt": now}}
    )

    # Update siteName snapshot in loads, settlements, and payments
    site_tokens = site_query_list(s_oid, old_name)
    await db.loads.update_many(
        {"site": {"$in": site_tokens}},
        {"$set": {"siteName": clean_name}}
    )
    await db.site_settlements.update_many(
        {"siteId": str(s_oid)},
        {"$set": {"siteName": clean_name}}
    )
    await db.payments.update_many(
        {"site": {"$in": site_tokens}},
        {"$set": {"siteName": clean_name}}
    )

    updated = await db.sites.find_one({"_id": s_oid})
    return serialize_doc(updated)


async def safe_delete_site(db, site_id: str | ObjectId) -> dict:
    """
    Safely deletes a site only if NO truck loads, settlements, or payments exist.
    Prevents cascade deletion or orphan business records.
    """
    s_oid = ObjectId(str(site_id))
    site = await db.sites.find_one({"_id": s_oid})
    if not site:
        raise HTTPException(status_code=404, detail="Site not found")

    s_name = site.get("name", "")
    load_filter = build_site_load_filter(s_oid, s_name)
    loads_count = await db.loads.count_documents(load_filter)
    if loads_count > 0:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot delete site '{s_name}' because it has {loads_count} associated truck load entries."
        )

    settlements_count = await db.site_settlements.count_documents({"siteId": str(s_oid)})
    if settlements_count > 0:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot delete site '{s_name}' because it has {settlements_count} associated monthly settlements."
        )

    pay_filter = build_site_payment_filter(s_oid, s_name)
    payments_count = await db.payments.count_documents(pay_filter)
    site_pay_count = await db.site_payments.count_documents({"siteId": str(s_oid)})
    total_pays = payments_count + site_pay_count
    if total_pays > 0:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot delete site '{s_name}' because it has {total_pays} associated payment records."
        )

    await db.sites.delete_one({"_id": s_oid})
    return {"success": True, "message": f"Site '{s_name}' deleted successfully"}
