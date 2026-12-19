import re
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException, Query, Response
from bson import ObjectId

from ..db import get_db
from ..pdf_generator import (
    generate_party_statement_pdf,
    generate_employee_statement_pdf,
    generate_vehicle_statement_pdf,
    generate_daywise_pdf,
)
from .settings import get_business_settings_doc
from ..utils import (
    round_half_up,
    parse_date_range,
    serialize_doc,
    serialize_docs,
    serialize_datetime,
    format_date_dmy,
    is_salary_advance_cat,
)

router = APIRouter(tags=["reports"])


@router.get("/api/statement")
async def get_statement(
    party: str = Query(...),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to")
):
    try:
        db = get_db()
        has_range = bool((from_date and from_date.strip()) or (to_date and to_date.strip()))
        f_dt, t_dt = parse_date_range(from_date, to_date) if has_range else (None, None)

        try:
            p_oid = ObjectId(party)
            p = await db.parties.find_one({"_id": p_oid})
        except Exception:
            p = await db.parties.find_one({"$or": [{"_id": party}, {"name": party}]})

        if not p:
            raise HTTPException(status_code=400, detail="Party not found")

        pid = p["_id"]
        pname = p.get("name", "").strip()
        p_vehicles = [str(v).strip().upper() for v in (p.get("vehicles") or p.get("trucks") or []) if str(v).strip()]

        # Match party as either ObjectId, string ObjectId, party name, OR assigned vehicles
        party_match_list = [pid, str(pid)]
        if pname:
            party_match_list.append(pname)
        party_filter = {"$in": party_match_list}

        load_conditions = [{"party": party_filter}]
        if p_vehicles:
            load_conditions.append({"vehicleNo": {"$in": p_vehicles}})
            for v in p_vehicles:
                load_conditions.append({"vehicleNo": {"$regex": f"^{re.escape(v)}$", "$options": "i"}})
        load_filter = {"$or": load_conditions}

        pre_pay_conditions = [{"party": party_filter}]
        if p_vehicles:
            pre_pay_conditions.append({"vehicle": {"$in": p_vehicles}})
            pre_pay_conditions.append({"vehicleNo": {"$in": p_vehicles}})
            for v in p_vehicles:
                pre_pay_conditions.append({"vehicle": {"$regex": f"^{re.escape(v)}$", "$options": "i"}})
                pre_pay_conditions.append({"vehicleNo": {"$regex": f"^{re.escape(v)}$", "$options": "i"}})
        pre_pay_filter = {"$or": pre_pay_conditions}

        if f_dt is not None:
            # Calculate pre-period opening balance
            pre_loads_pipeline = [
                {"$match": {"$and": [load_filter, {"date": {"$lt": f_dt}}]}},
                {
                    "$group": {
                        "_id": None,
                        "amt": {"$sum": "$amount"},
                        "paid": {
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
            pre_loads_res = await db.loads.aggregate(pre_loads_pipeline).to_list(length=1)
            pre_loads_amt = pre_loads_res[0].get("amt", 0.0) if pre_loads_res else 0.0
            pre_loads_paid = pre_loads_res[0].get("paid", 0.0) if pre_loads_res else 0.0

            pre_pay_pipeline = [
                {"$match": {"$and": [pre_pay_filter, {"date": {"$lt": f_dt}}]}},
                {"$group": {"_id": None, "t": {"$sum": "$amount"}}}
            ]
            pre_pay_res = await db.payments.aggregate(pre_pay_pipeline).to_list(length=1)
            pre_pay_amt = pre_pay_res[0].get("t", 0.0) if pre_pay_res else 0.0
        else:
            pre_loads_amt = 0.0
            pre_loads_paid = 0.0
            pre_pay_amt = 0.0

        opening_balance = float(p.get("openingBalance") or 0.0)
        opening = opening_balance + pre_loads_amt - pre_loads_paid - pre_pay_amt

        # In-range items (or all-time when f_dt/t_dt are None)
        q = {"$and": [load_filter, {"date": {"$gte": f_dt, "$lte": t_dt}}]} if (f_dt and t_dt) else load_filter
        loads_in_range = await db.loads.find(q).to_list(length=None)
        q_pay = {"$and": [pre_pay_filter, {"date": {"$gte": f_dt, "$lte": t_dt}}]} if (f_dt and t_dt) else pre_pay_filter
        pays_in_range = await db.payments.find(q_pay).to_list(length=None)

        rows = []
        for l in loads_in_range:
            l_dt = l.get("date")
            c_val = float(l.get("cash") or 0.0)
            o_val = float(l.get("online") or l.get("upi") or 0.0)
            raw_paid = l.get("paidAmount")
            spot_paid = float(raw_paid if raw_paid is not None else (c_val + o_val))
            upi_acc = (l.get("upiAccount") or "").strip()
            v_no = l.get("vehicleNo", "")
            details_str = v_no or (l.get("notes") or "").strip() or "-"

            rows.append({
                "kind": "loads",
                "id": str(l["_id"]),
                "_id": str(l["_id"]),
                "date": serialize_datetime(l_dt),
                "formattedDate": format_date_dmy(l_dt),
                "details": details_str,
                "vehicleNo": v_no,
                "pass": l.get("royaltyPassNo", ""),
                "mton": float(l.get("mton") or l.get("netTon") or 0.0),
                "rton": float(l.get("royaltyTon") or 0.0),
                "debit": float(l.get("amount") or 0.0),
                "credit": spot_paid,
                "cash": c_val,
                "online": o_val,
                "upi": o_val,
                "upiAccount": upi_acc,
            })

        for y in pays_in_range:
            mode = y.get("mode") or ""
            notes = y.get("notes") or ""
            veh_y = y.get("vehicle") or y.get("vehicleNo") or ""
            parts = [part for part in [veh_y, mode, notes] if part]
            details = " - ".join(parts) or "Payment Received"
            y_dt = y.get("date")
            rows.append({
                "kind": "payments",
                "id": str(y["_id"]),
                "_id": str(y["_id"]),
                "date": serialize_datetime(y_dt),
                "formattedDate": format_date_dmy(y_dt),
                "details": details,
                "pass": "",
                "mton": 0.0,
                "rton": 0.0,
                "debit": 0.0,
                "credit": float(y.get("amount") or 0.0),
            })

        rows.sort(key=lambda r: r["date"])

        bal = opening
        for r in rows:
            bal += r["debit"] - r["credit"]
            r["balance"] = bal

        def sum_key(k: str) -> float:
            return sum(r.get(k, 0.0) for r in rows)

        return {
            "party": serialize_doc(p),
            "opening": opening,
            "rows": rows,
            "t": {
                "mton": sum_key("mton"),
                "rton": sum_key("rton"),
                "debit": sum_key("debit"),
                "credit": sum_key("credit"),
            },
            "pending": bal,
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/api/statement/pdf")
async def get_statement_pdf(
    party: str = Query(..., description="Party ID or Name"),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
):
    try:
        statement_data = await get_statement(party=party, from_date=from_date, to_date=to_date)
        business_settings = await get_business_settings_doc()
        pdf_bytes = generate_party_statement_pdf(statement_data, business_settings, from_date, to_date)

        p_name = statement_data.get("party", {}).get("name", "Party")
        clean_name = re.sub(r"[^a-zA-Z0-9_\-]", "_", p_name.strip())
        clean_name = re.sub(r"_+", "_", clean_name).strip("_") or "Party"
        f_str = from_date or "start"
        t_str = to_date or "end"
        filename = f"Party_Statement_{clean_name}_{f_str}_{t_str}.pdf"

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
        raise HTTPException(status_code=500, detail=f"Failed to generate statement PDF: {e}")


@router.get("/api/empstatement")
async def get_emp_statement(
    employee: str = Query(...),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
    include_expenses: bool = Query(False, alias="includeExpenses")
):
    try:
        db = get_db()
        has_range = bool((from_date and from_date.strip()) or (to_date and to_date.strip()))
        f_dt, t_dt = parse_date_range(from_date, to_date) if has_range else (None, None)

        try:
            e_oid = ObjectId(employee)
            e = await db.employees.find_one({"_id": e_oid})
        except Exception:
            e = await db.employees.find_one({"$or": [{"_id": employee}, {"name": employee}]})

        if not e:
            raise HTTPException(status_code=400, detail="Employee not found")

        eid = e["_id"]
        emp_name = e.get("name", "").strip()
        emp_filter = {"$in": [eid, str(eid)]}

        name_cond = {"$regex": f"^{re.escape(emp_name)}$", "$options": "i"}
        exp_match_or = [
            {"name": name_cond},
            {"employeeId": str(eid)},
            {"employee": eid},
            {"employee": str(eid)}
        ]

        if f_dt is not None:
            # Calculate pre-period opening balance from empentries
            pre_pipeline = [
                {"$match": {"employee": emp_filter, "date": {"$lt": f_dt}}},
                {"$group": {"_id": "$type", "s": {"$sum": "$amount"}}}
            ]
            pre_res = await db.empentries.aggregate(pre_pipeline).to_list(length=None)

            def pre_sum(k: str) -> float:
                for x in pre_res:
                    if x["_id"] == k:
                        return float(x.get("s") or 0.0)
                return 0.0

            pre_exps = await db.expenses.find({
                "date": {"$lt": f_dt},
                "$or": exp_match_or
            }).to_list(length=None)

            pre_exp_sum = 0.0
            pre_adv_sum = 0.0
            for x in pre_exps:
                amt = float(x.get("amount") or 0.0)
                cat = (x.get("category") or "").strip()
                if is_salary_advance_cat(cat):
                    pre_adv_sum += amt
                elif include_expenses:
                    pre_exp_sum += amt

            opening = pre_sum("earned") - pre_sum("paid") - (pre_sum("advance") + pre_adv_sum) - pre_exp_sum
        else:
            opening = 0.0

        # In-period empentries (or all-time)
        emp_q = {"employee": emp_filter}
        if f_dt and t_dt:
            emp_q["date"] = {"$gte": f_dt, "$lte": t_dt}
        raw_entries = await db.empentries.find(emp_q).to_list(length=None)

        formatted_items = []
        for it in raw_entries:
            t_type = it.get("type", "")
            amt = float(it.get("amount") or 0.0)
            is_earned = (t_type == "earned")
            formatted_items.append({
                "_id": str(it["_id"]),
                "date": it.get("date"),
                "type": t_type,
                "kind": "salary" if is_earned else ("payment" if t_type == "paid" else "advance"),
                "category": "Salary" if is_earned else ("Payment" if t_type == "paid" else "Advance"),
                "notes": it.get("notes") or "",
                "amount": amt,
                "credit": amt if is_earned else 0.0,
                "debit": amt if not is_earned else 0.0,
                "isExpense": False,
                "source": "empentry"
            })

        # In-period expenses: Always query so Salary Advances are ALWAYS included as type='advance'
        # General non-advance expenses are included only if include_expenses=True
        exp_in_q = {"$or": exp_match_or}
        if f_dt and t_dt:
            exp_in_q["date"] = {"$gte": f_dt, "$lte": t_dt}
        in_exps = await db.expenses.find(exp_in_q).to_list(length=None)

        expenses_total = 0.0
        for exp in in_exps:
            amt = float(exp.get("amount") or 0.0)
            cat = exp.get("category") or "Expense"
            if is_salary_advance_cat(cat):
                formatted_items.append({
                    "_id": str(exp["_id"]),
                    "date": exp.get("date"),
                    "type": "advance",
                    "kind": "advance",
                    "category": "Salary Advance",
                    "notes": exp.get("notes") or "",
                    "amount": amt,
                    "credit": 0.0,
                    "debit": amt,
                    "isExpense": False,
                    "source": "expense"
                })
            elif include_expenses:
                expenses_total += amt
                formatted_items.append({
                    "_id": str(exp["_id"]),
                    "date": exp.get("date"),
                    "type": "expense",
                    "kind": "expense",
                    "category": cat,
                    "notes": exp.get("notes") or "",
                    "amount": amt,
                    "credit": 0.0,
                    "debit": amt,
                    "isExpense": True,
                    "source": "expense"
                })

        # Sort all items chronologically by date
        formatted_items.sort(key=lambda x: x.get("date") or datetime.min)

        def tot(k: str) -> float:
            return sum(float(i.get("amount") or 0.0) for i in formatted_items if i.get("type") == k)

        earned = tot("earned")
        paid = tot("paid")
        advance = tot("advance")
        total_debit = paid + advance + expenses_total
        pending = opening + earned - total_debit

        res_data = {
            "employee": serialize_doc(e),
            "opening": opening,
            "items": serialize_docs(formatted_items),
            "earned": earned,
            "paid": paid,
            "advance": advance,
            "totalPaid": paid,
            "totalDebit": total_debit,
            "pending": pending
        }
        if include_expenses:
            res_data["expenses"] = expenses_total
        else:
            res_data["expenses"] = 0.0

        return res_data
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/api/empstatement/pdf")
async def get_emp_statement_pdf(
    employee: str = Query(..., description="Employee ID or Name"),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
    include_expenses: bool = Query(True, alias="includeExpenses"),
):
    try:
        statement_data = await get_emp_statement(
            employee=employee,
            from_date=from_date,
            to_date=to_date,
            include_expenses=include_expenses,
        )
        business_settings = await get_business_settings_doc()
        pdf_bytes = generate_employee_statement_pdf(statement_data, business_settings, from_date, to_date)

        e_name = statement_data.get("employee", {}).get("name", "Employee")
        clean_name = re.sub(r"[^a-zA-Z0-9_\-]", "_", e_name.strip())
        clean_name = re.sub(r"_+", "_", clean_name).strip("_") or "Employee"
        f_str = from_date or "start"
        t_str = to_date or "end"
        filename = f"Employee_Statement_{clean_name}_{f_str}_{t_str}.pdf"

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Type": "application/pdf",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate employee statement PDF: {e}")


@router.get("/api/vehicles")
async def get_vehicles():
    try:
        db = get_db()
        vehicles_loads = await db.loads.distinct("vehicleNo")
        vehicles_pay = await db.payments.distinct("vehicle")
        vehicles_pay_no = await db.payments.distinct("vehicleNo")
        parties_docs = await db.parties.find({}, {"vehicles": 1, "trucks": 1}).to_list(length=None)
        party_vehicles = []
        for pd in parties_docs:
            for v in (pd.get("vehicles") or pd.get("trucks") or []):
                if v and str(v).strip():
                    party_vehicles.append(str(v).strip().upper())

        all_v = set()
        for v in (vehicles_loads + vehicles_pay + vehicles_pay_no + party_vehicles):
            if v and str(v).strip():
                all_v.add(str(v).strip().upper())
        return sorted(list(all_v))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/api/vehicle")
async def get_vehicle_report(
    vehicle: str = Query(...),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to")
):
    try:
        db = get_db()
        if not (from_date and from_date.strip()) and not (to_date and to_date.strip()):
            f_dt, t_dt = None, None
        else:
            f_dt, t_dt = parse_date_range(from_date, to_date)
        v_upper = vehicle.upper().strip()
        clean_chars = re.sub(r'[^A-Za-z0-9]', '', v_upper)
        if clean_chars:
            v_pat = r"^[\s\-]*" + r"[\s\-]*".join([re.escape(c) for c in clean_chars]) + r"[\s\-]*$"
            v_filter = {"$regex": v_pat, "$options": "i"}
        else:
            v_filter = {"$regex": f"^{re.escape(v_upper)}$", "$options": "i"}

        # Calculate pre-period opening balance (unpaid balance before from_date)
        opening = 0.0
        if f_dt:
            pre_loads = await db.loads.find({
                "vehicleNo": v_filter,
                "date": {"$lt": f_dt}
            }).to_list(length=None)

            pre_debit = 0.0
            pre_credit = 0.0
            for pl in pre_loads:
                amt = float(pl.get("amount") or 0.0)
                c_val = float(pl.get("cash") or 0.0)
                o_val = float(pl.get("online") or pl.get("upi") or 0.0)
                raw_paid = pl.get("paidAmount")
                paid = float(raw_paid if raw_paid is not None else (c_val + o_val))
                pre_debit += amt
                pre_credit += paid

            pre_payments = await db.payments.find({
                "$or": [
                    {"vehicle": v_filter},
                    {"vehicleNo": v_filter}
                ],
                "date": {"$lt": f_dt}
            }).to_list(length=None)
            for py in pre_payments:
                pre_credit += float(py.get("amount") or 0.0)

            opening = round_half_up(pre_debit - pre_credit, 2)

        # In-period loads
        loads_query = {"vehicleNo": v_filter}
        if f_dt and t_dt:
            loads_query["date"] = {"$gte": f_dt, "$lte": t_dt}
        elif f_dt:
            loads_query["date"] = {"$gte": f_dt}
        elif t_dt:
            loads_query["date"] = {"$lte": t_dt}

        loads = await db.loads.find(loads_query).sort("date", 1).to_list(length=None)

        # In-period payments for this vehicle
        payments_query = {
            "$or": [
                {"vehicle": v_filter},
                {"vehicleNo": v_filter}
            ]
        }
        if f_dt and t_dt:
            payments_query["date"] = {"$gte": f_dt, "$lte": t_dt}
        elif f_dt:
            payments_query["date"] = {"$gte": f_dt}
        elif t_dt:
            payments_query["date"] = {"$lte": t_dt}

        payments = await db.payments.find(payments_query).sort("date", 1).to_list(length=None)

        # Populate party
        party_ids = set()
        for l in loads:
            if l.get("party"):
                party_ids.add(l["party"])
        for py in payments:
            if py.get("party"):
                party_ids.add(py["party"])

        parties_map = {}
        if party_ids:
            clean_ids = []
            for pid in party_ids:
                try:
                    clean_ids.append(ObjectId(str(pid)))
                except Exception:
                    clean_ids.append(pid)
            p_docs = await db.parties.find({
                "$or": [
                    {"_id": {"$in": clean_ids}},
                    {"name": {"$in": [str(x) for x in party_ids]}}
                ]
            }).to_list(length=None)
            for p in p_docs:
                parties_map[str(p["_id"])] = p.get("name", "")
                if p.get("name"):
                    parties_map[p["name"]] = p.get("name", "")

        rows = []
        for l in loads:
            l_dt = l.get("date")
            p_val = l.get("party")
            p_name = ""
            if p_val and str(p_val) in parties_map:
                p_name = parties_map[str(p_val)]
            elif p_val:
                p_name = str(p_val)

            amt = float(l.get("amount") or 0.0)
            c_val = float(l.get("cash") or 0.0)
            o_val = float(l.get("online") or l.get("upi") or 0.0)
            raw_paid = l.get("paidAmount")
            paid = float(raw_paid if raw_paid is not None else (c_val + o_val))
            raw_rem = l.get("remaining")
            pending_row = float(raw_rem if raw_rem is not None else max(0.0, amt - paid))
            mton = float(l.get("mton") or l.get("netTon") or 0.0)
            rton = float(l.get("royaltyTon") or 0.0)
            upi_acc = (l.get("upiAccount") or "").strip()
            notes = (l.get("notes") or "").strip()

            veh_no = (l.get("vehicleNo") or vehicle or "").strip()
            details_str = p_name or (l.get("notes") or "").strip() or veh_no

            rows.append({
                "_id": str(l["_id"]),
                "id": str(l["_id"]),
                "kind": "loads",
                "date": serialize_datetime(l_dt),
                "formattedDate": format_date_dmy(l_dt),
                "party": {"name": p_name} if p_name else {"name": veh_no},
                "partyName": p_name or veh_no,
                "vehicle": veh_no,
                "vehicleNo": veh_no,
                "details": details_str,
                "pass": l.get("royaltyPassNo", "") or "-",
                "royaltyPassNo": l.get("royaltyPassNo", "") or "-",
                "rton": rton,
                "royaltyTon": rton,
                "mton": mton,
                "netTon": mton,
                "debit": amt,
                "credit": paid,
                "amount": amt,
                "paidAmount": paid,
                "cash": c_val,
                "online": o_val,
                "upi": o_val,
                "upiAccount": upi_acc,
                "remaining": pending_row,
                "notes": notes,
            })

        for y in payments:
            y_dt = y.get("date")
            p_val = y.get("party")
            p_name = ""
            if p_val and str(p_val) in parties_map:
                p_name = parties_map[str(p_val)]
            elif p_val:
                p_name = str(p_val)

            veh_no = (y.get("vehicle") or y.get("vehicleNo") or vehicle or "").strip()
            amt = float(y.get("amount") or 0.0)
            mode = y.get("mode") or "Cash"
            notes = (y.get("notes") or "").strip()
            if notes:
                details_str = f"Payment ({mode}): {notes}"
            elif p_name:
                details_str = f"Payment ({mode}) - {p_name}"
            elif veh_no:
                details_str = f"Payment ({mode}) - {veh_no}"
            else:
                details_str = f"Payment ({mode})"

            rows.append({
                "_id": str(y["_id"]),
                "id": str(y["_id"]),
                "kind": "payments",
                "date": serialize_datetime(y_dt),
                "formattedDate": format_date_dmy(y_dt),
                "party": {"name": p_name} if p_name else {"name": veh_no},
                "partyName": p_name or veh_no,
                "vehicle": veh_no,
                "vehicleNo": veh_no,
                "details": details_str,
                "pass": "-",
                "royaltyPassNo": "-",
                "rton": 0.0,
                "royaltyTon": 0.0,
                "mton": 0.0,
                "netTon": 0.0,
                "debit": 0.0,
                "credit": amt,
                "amount": 0.0,
                "paidAmount": amt,
                "cash": amt if mode.lower() == "cash" else 0.0,
                "online": amt if mode.lower() != "cash" else 0.0,
                "upi": amt if mode.lower() == "upi" else 0.0,
                "upiAccount": "",
                "remaining": 0.0,
                "notes": notes,
            })

        # Sort all rows by date ascending
        rows.sort(key=lambda r: r.get("date") or "")

        # Calculate running balance starting with opening balance
        bal = opening
        for r in rows:
            bal += r["debit"] - r["credit"]
            r["balance"] = round_half_up(bal, 2)

        total_rton = sum(r["rton"] for r in rows)
        total_mton = sum(r["mton"] for r in rows)
        total_debit = sum(r["debit"] for r in rows)
        total_credit = sum(r["credit"] for r in rows)
        total_cash = sum(r["cash"] for r in rows)
        total_online = sum(r["online"] for r in rows)

        return {
            "vehicle": vehicle,
            "opening": round_half_up(opening, 2),
            "closing": round_half_up(bal, 2),
            "pending": round_half_up(bal, 2),
            "t": {
                "rton": round_half_up(total_rton, 2),
                "mton": round_half_up(total_mton, 2),
                "debit": round_half_up(total_debit, 2),
                "credit": round_half_up(total_credit, 2),
            },
            "rows": rows,
            "loads": rows,
            "totalBilling": round_half_up(total_debit, 2),
            "totalCash": round_half_up(total_cash, 2),
            "totalOnline": round_half_up(total_online, 2),
            "totalPaid": round_half_up(total_credit, 2),
            "totalPending": round_half_up(bal, 2),
            "totalNetTon": round_half_up(total_mton, 2),
            "totalRoyaltyTon": round_half_up(total_rton, 2),
            "debit": round_half_up(total_debit, 2),
            "credit": round_half_up(total_credit, 2),
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/api/vehicle/pdf")
async def get_vehicle_statement_pdf(
    vehicle: str = Query(...),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
):
    try:
        report_data = await get_vehicle_report(
            vehicle=vehicle,
            from_date=from_date,
            to_date=to_date,
        )
        business_settings = await get_business_settings_doc()
        pdf_bytes = generate_vehicle_statement_pdf(report_data, business_settings, from_date, to_date)

        v_name = report_data.get("vehicle", "Vehicle")
        clean_name = re.sub(r"[^a-zA-Z0-9_\-]", "_", v_name.strip())
        clean_name = re.sub(r"_+", "_", clean_name).strip("_") or "Vehicle"
        f_str = from_date or "start"
        t_str = to_date or "end"
        filename = f"Vehicle_Statement_{clean_name}_{f_str}_{t_str}.pdf"

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Type": "application/pdf",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate vehicle statement PDF: {e}")


@router.get("/api/daywise")
async def get_daywise(
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to")
):
    try:
        db = get_db()
        has_range = bool((from_date and from_date.strip()) or (to_date and to_date.strip()))
        if has_range:
            f_dt, t_dt = parse_date_range(from_date, to_date)
            q = {"date": {"$gte": f_dt, "$lte": t_dt}}
        else:
            q = {}

        loads = await db.loads.find(q).to_list(length=None)
        exps = await db.expenses.find(q).to_list(length=None)

        party_ids = {l["party"] for l in loads if l.get("party")}
        parties_map = {}
        if party_ids:
            p_docs = await db.parties.find({"_id": {"$in": list(party_ids)}}).to_list(length=None)
            for p in p_docs:
                parties_map[str(p["_id"])] = p.get("name", "")

        rows = []
        for l in loads:
            p_name = parties_map.get(str(l.get("party")), "") if l.get("party") else ""
            l_dt = l.get("date")
            is_site_entry = bool(l.get("entryType") == "site" or l.get("site"))
            site_name = (l.get("siteName") or "").strip()
            b_status = l.get("billingStatus") or ("pending" if is_site_entry and not l.get("amount") else "settled")
            load_notes = (l.get("notes") or l.get("remarks") or "").strip()
            paid_together = bool(l.get("paidTogether") or l.get("combinedPayment"))
            if not load_notes and paid_together:
                load_notes = "Combined Paid (2+ trucks)"

            rows.append({
                "date": serialize_datetime(l_dt),
                "formattedDate": format_date_dmy(l_dt),
                "vehicle": l.get("vehicleNo", ""),
                "pass": l.get("royaltyPassNo", ""),
                "mton": float(l.get("mton") or l.get("netTon") or 0.0),
                "rton": float(l.get("royaltyTon") or 0.0),
                "district": l.get("district", ""),
                "notes": load_notes,
                "remarks": load_notes,
                "paidTogether": paid_together,
                "party": p_name,
                "amount": float(l.get("amount") or 0.0),
                "cash": float(l.get("cash") or 0.0),
                "online": float(l.get("online") or l.get("upi") or 0.0),
                "upiAccount": (l.get("upiAccount") or "").strip(),
                "exp": False,
                "adv": False,
                "entryType": l.get("entryType") or ("site" if is_site_entry else "normal"),
                "isSite": is_site_entry,
                "site": str(l["site"]) if l.get("site") else "",
                "siteName": site_name,
                "billingStatus": b_status,
            })

        for x in exps:
            x_dt = x.get("date")
            x_cat = x.get("category", "other")
            is_adv = is_salary_advance_cat(x_cat)
            exp_notes = (x.get("notes") or x.get("remarks") or "").strip()
            rows.append({
                "date": serialize_datetime(x_dt),
                "formattedDate": format_date_dmy(x_dt),
                "vehicle": f"{x_cat} (Udhaar)" if is_adv else x_cat,
                "party": x.get("name", ""),
                "notes": exp_notes,
                "remarks": exp_notes,
                "paidTogether": False,
                "amount": float(x.get("amount") or 0.0),
                "cash": 0.0,
                "online": 0.0,
                "exp": True,
                "adv": is_adv,
            })

        rows.sort(key=lambda r: r["date"])

        grand = sum(float(l.get("amount") or 0.0) for l in loads)
        cash = sum(float(l.get("cash") or 0.0) for l in loads)
        online = sum(float(l.get("online") or l.get("upi") or 0.0) for l in loads)
        total_received = cash + online

        def is_cash_expense(x: dict) -> bool:
            mode = (x.get("mode") or x.get("paymentMode") or "").strip().lower()
            return mode not in ["upi", "online", "bank", "rtgs", "cheque", "chq", "netbanking"]

        cash_expenses = sum(float(x.get("amount") or 0.0) for x in exps if is_cash_expense(x))
        online_expenses = sum(float(x.get("amount") or 0.0) for x in exps if not is_cash_expense(x))
        total_expense = sum(float(x.get("amount") or 0.0) for x in exps)
        general_expense = sum(float(x.get("amount") or 0.0) for x in exps if not is_salary_advance_cat(x.get("category")))
        advance = sum(float(x.get("amount") or 0.0) for x in exps if is_salary_advance_cat(x.get("category")))
        debit = grand - total_received
        net = cash - cash_expenses
        net_profit = round_half_up(grand - total_expense, 2)
        total_cash_summary = round_half_up(net_profit - online, 2)

        total_loads = len(loads)
        site_loads = sum(1 for l in loads if l.get("entryType") == "site" or l.get("site"))
        normal_loads = total_loads - site_loads
        total_net_ton = round_half_up(sum(float(l.get("mton") or l.get("netTon") or 0.0) for l in loads), 2)
        total_royalty_ton = round_half_up(sum(float(l.get("royaltyTon") or 0.0) for l in loads), 2)

        return {
            "rows": rows,
            "grand": grand,
            "cash": cash,
            "online": online,
            "totalReceived": total_received,
            "expense": total_expense,
            "cashExpense": cash_expenses,
            "onlineExpense": online_expenses,
            "generalExpense": general_expense,
            "advance": advance,
            "debit": debit,
            "net": net,
            "netProfit": net_profit,
            "totalLoads": total_loads,
            "normalLoads": normal_loads,
            "siteLoads": site_loads,
            "totalNetTon": total_net_ton,
            "totalRoyaltyTon": total_royalty_ton,
            "cashSettlement": {
                "totalBilling": grand,
                "creditDue": debit,
                "netBilledReceived": total_received,
                "onlineCollection": online,
                "totalCashReceived": cash,
                "cashExpenses": cash_expenses,
                "advancePortion": advance,
                "netCashTakenHome": net,
                "netProfit": net_profit,
                "totalCashSummary": total_cash_summary,
            }
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/api/daywise/pdf")
async def get_daywise_pdf(
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
):
    try:
        report_data = await get_daywise(from_date=from_date, to_date=to_date)
        business_settings = await get_business_settings_doc()
        pdf_bytes = generate_daywise_pdf(report_data, business_settings, from_date, to_date)

        f_str = from_date or "start"
        t_str = to_date or "end"
        filename = f"Daily_Daybook_{f_str}_{t_str}.pdf"

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Type": "application/pdf",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate daywise PDF: {e}")
