import pytest


@pytest.mark.asyncio
async def test_site_crud_and_validation(client, mock_db):
    # 1. Create a Site
    res = await client.post("/api/sites", json={
        "name": "Vijapur Site",
        "contactPerson": "Ramesh Patel",
        "phone": "9898012345",
        "address": "Opp. GIDC, Vijapur",
        "defaultRate": 450.0,
        "notes": "Highway project"
    })
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["name"] == "Vijapur Site"
    assert data["contactPerson"] == "Ramesh Patel"
    site_id = data["_id"]

    # 2. Duplicate name validation
    dup_res = await client.post("/api/sites", json={"name": "vijapur site"})
    assert dup_res.status_code == 400
    assert "already exists" in dup_res.json()["detail"].lower()

    # 3. Get all sites
    list_res = await client.get("/api/sites")
    assert list_res.status_code == 200
    sites = list_res.json()
    assert any(s["_id"] == site_id for s in sites)

    # 4. Update site
    up_res = await client.put(f"/api/sites/{site_id}", json={
        "contactPerson": "Ramesh K. Patel",
        "phone": "9898099999"
    })
    assert up_res.status_code == 200
    assert up_res.json()["contactPerson"] == "Ramesh K. Patel"
    assert up_res.json()["phone"] == "9898099999"

    # 5. Get single site
    get_res = await client.get(f"/api/sites/{site_id}")
    assert get_res.status_code == 200
    assert get_res.json()["name"] == "Vijapur Site"


@pytest.mark.asyncio
async def test_truck_load_with_site_and_pending_billing(client, mock_db):
    # Create Party (Truck Owner)
    p_res = await client.post("/api/parties", json={
        "name": "Ajay Truck Owner",
        "phone": "9123456789",
        "vehicles": ["GJ01XX1111"]
    })
    assert p_res.status_code == 200
    party_id = p_res.json()["_id"]

    # Create Site (Delivery Location)
    s_res = await client.post("/api/sites", json={
        "name": "Mehsana Highway Site",
        "contactPerson": "Suresh",
        "phone": "9444455555"
    })
    assert s_res.status_code == 200
    site_id = s_res.json()["_id"]

    # 1. Create a Site delivery load with Pending Billing (amount empty, cash=0, upi=0)
    load_res = await client.post("/api/loads", json={
        "date": "2026-10-05T10:00:00Z",
        "vehicleNo": "GJ01XX1111",
        "party": party_id,
        "site": site_id,
        "sandType": "River Sand",
        "royaltyPassNo": "RP-101",
        "emptyKg": 10000.0,
        "loadedKg": 40000.0,
        "netTon": 30.0,
        "royaltyTon": 30.0,
        "billingStatus": "pending",
        "amount": 0.0,
        "cash": 0.0,
        "online": 0.0,
    })
    assert load_res.status_code == 200, load_res.text
    load_data = load_res.json()
    assert load_data["billingStatus"] == "pending"
    assert load_data["amount"] == 0.0
    assert load_data["rate"] == 0.0
    assert load_data["cash"] == 0.0
    assert load_data["netTon"] == 30.0
    load_id_1 = load_data["_id"]

    # 2. Create a second pending load for the same site
    load_res2 = await client.post("/api/loads", json={
        "date": "2026-10-06T11:00:00Z",
        "vehicleNo": "GJ01XX1111",
        "party": party_id,
        "site": site_id,
        "sandType": "River Sand",
        "royaltyPassNo": "RP-102",
        "netTon": 25.0,
        "royaltyTon": 25.0,
        "billingStatus": "pending",
    })
    assert load_res2.status_code == 200
    load_id_2 = load_res2.json()["_id"]

    # 3. Check site unsettled loads endpoint
    unsettled_res = await client.get(f"/api/sites/{site_id}/unsettled-loads")
    assert unsettled_res.status_code == 200
    unsettled = unsettled_res.json()
    assert unsettled["totalTrucks"] >= 2
    assert unsettled["totalWeight"] >= 55.0
    unsettled_ids = [l["_id"] for l in unsettled["loads"]]
    assert load_id_1 in unsettled_ids
    assert load_id_2 in unsettled_ids

    # 4. Check Site Report before settlement
    rep_before = await client.get(f"/api/sites/{site_id}/report")
    assert rep_before.status_code == 200
    summary_before = rep_before.json()["summary"]
    assert summary_before["pendingBillingLoads"] >= 2
    assert summary_before["confirmedBilling"] == 0.0

    # 5. Perform Monthly Settlement with agreed rate per ton = ₹450
    settle_res = await client.post("/api/sites/settle", json={
        "siteId": site_id,
        "fromDate": "2026-10-01",
        "toDate": "2026-10-31",
        "loadIds": [load_id_1, load_id_2],
        "settlementType": "rate_per_ton",
        "ratePerTon": 450.0,
        "billingAmount": 55.0 * 450.0,  # 24,750
        "notes": "October 2026 billing"
    })
    assert settle_res.status_code == 200, settle_res.text
    settle_data = settle_res.json()
    assert settle_data["billingAmount"] == 24750.0
    assert settle_data["truckCount"] == 2

    # 6. Verify loads cannot be billed twice
    double_settle = await client.post("/api/sites/settle", json={
        "siteId": site_id,
        "loadIds": [load_id_1],
        "settlementType": "rate_per_ton",
        "ratePerTon": 450.0,
        "billingAmount": 13500.0,
    })
    assert double_settle.status_code == 400
    assert "cannot be billed twice" in double_settle.json()["detail"].lower()

    # 7. Check Site Report after settlement
    rep_after = await client.get(f"/api/sites/{site_id}/report")
    assert rep_after.status_code == 200
    summary_after = rep_after.json()["summary"]
    assert summary_after["confirmedBilling"] == 24750.0
    assert summary_after["remainingOutstanding"] == 24750.0
    assert summary_after["pendingBillingLoads"] == 0

    # Check rows in site report
    rows = rep_after.json()["rows"]
    r1 = next(r for r in rows if r["_id"] == load_id_1)
    assert r1["billingStatus"] == "settled"
    assert r1["amount"] == 30.0 * 450.0  # 13,500
    assert r1["party"] == "Ajay Truck Owner"

    # 8. Record Site Payment
    pay_res = await client.post("/api/sites/payments", json={
        "siteId": site_id,
        "date": "2026-10-15T14:00:00Z",
        "amount": 20000.0,
        "mode": "Bank / RTGS",
        "notes": "Part payment for October billing"
    })
    assert pay_res.status_code == 200, pay_res.text

    # Verify outstanding balance decreases
    rep_final = await client.get(f"/api/sites/{site_id}/report")
    summary_final = rep_final.json()["summary"]
    assert summary_final["totalPayments"] == 20000.0
    assert summary_final["remainingOutstanding"] == 4750.0

    # 9. Verify Party Statement for Ajay Truck Owner continues functioning without corruption
    party_stmt = await client.get(f"/api/statement?party={party_id}")
    assert party_stmt.status_code == 200
    stmt_data = party_stmt.json()
    assert stmt_data["party"]["name"] == "Ajay Truck Owner"

    # 10. Generate PDF for the Site
    pdf_res = await client.get(f"/api/sites/{site_id}/pdf")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert len(pdf_res.content) > 1000

    # 11. Deleting site with loads/settlements should fail with 400
    del_fail = await client.delete(f"/api/sites/{site_id}")
    assert del_fail.status_code == 400
    assert "cannot delete site" in del_fail.json()["detail"].lower()

    # 12. Create a temporary site with no loads and delete it successfully
    temp_site = await client.post("/api/sites", json={"name": "Temporary Test Site"})
    assert temp_site.status_code == 200
    temp_id = temp_site.json()["_id"]
    del_ok = await client.delete(f"/api/sites/{temp_id}")
    assert del_ok.status_code == 200
    assert del_ok.json()["success"] is True

    # 13. Test report with empty/null/whitespace query strings
    rep_safe = await client.get(f"/api/sites/{site_id}/report?from=&to=")
    assert rep_safe.status_code == 200


@pytest.mark.asyncio
async def test_cross_site_and_duplicate_settlement_rejection(client, mock_db):
    """Verifies that cross-site load settlement and duplicate load IDs are strictly rejected."""
    # 1. Create two sites
    s1 = (await client.post("/api/sites", json={"name": "Alpha Project"})).json()
    s2 = (await client.post("/api/sites", json={"name": "Beta Project"})).json()
    s1_id = s1["_id"]
    s2_id = s2["_id"]

    # 2. Create load for Site Beta
    load_beta = (await client.post("/api/loads", json={
        "date": "2026-10-10T10:00:00Z",
        "vehicleNo": "GJ01AB1234",
        "site": s2_id,
        "netTon": 20.0,
        "billingStatus": "pending",
    })).json()
    load_beta_id = load_beta["_id"]

    # 3. Create load for Site Alpha
    load_alpha = (await client.post("/api/loads", json={
        "date": "2026-10-10T11:00:00Z",
        "vehicleNo": "GJ01AB1234",
        "site": s1_id,
        "netTon": 25.0,
        "billingStatus": "pending",
    })).json()
    load_alpha_id = load_alpha["_id"]

    # 4. Attempt to settle Site Alpha with Site Beta's load -> MUST FAIL (400)
    res_cross = await client.post("/api/sites/settle", json={
        "siteId": s1_id,
        "loadIds": [load_alpha_id, load_beta_id],
        "settlementType": "rate_per_ton",
        "ratePerTon": 400.0,
        "billingAmount": 45.0 * 400.0,
    })
    assert res_cross.status_code == 400
    assert "different site" in res_cross.json()["detail"].lower()

    # 5. Attempt settlement with duplicate load IDs in payload -> MUST FAIL (400)
    res_dup = await client.post("/api/sites/settle", json={
        "siteId": s1_id,
        "loadIds": [load_alpha_id, load_alpha_id],
        "settlementType": "rate_per_ton",
        "ratePerTon": 400.0,
        "billingAmount": 25.0 * 400.0,
    })
    assert res_dup.status_code == 400
    assert "duplicate load ids" in res_dup.json()["detail"].lower()


@pytest.mark.asyncio
async def test_proportional_allocation_penny_exactness(client, mock_db):
    """
    Verifies that proportional manual amount settlement splits without any penny divergence:
    sum(allocated_load_amounts) == total_billing_amount exactly.
    """
    site = (await client.post("/api/sites", json={"name": "Precision Test Site"})).json()
    sid = site["_id"]

    # Create 3 loads with 10.0 net ton each
    l1 = (await client.post("/api/loads", json={"site": sid, "netTon": 10.0, "billingStatus": "pending"})).json()
    l2 = (await client.post("/api/loads", json={"site": sid, "netTon": 10.0, "billingStatus": "pending"})).json()
    l3 = (await client.post("/api/loads", json={"site": sid, "netTon": 10.0, "billingStatus": "pending"})).json()

    # Settle manually for 10,000.00
    settle_res = await client.post("/api/sites/settle", json={
        "siteId": sid,
        "loadIds": [l1["_id"], l2["_id"], l3["_id"]],
        "settlementType": "manual_amount",
        "billingAmount": 10000.00,
    })
    assert settle_res.status_code == 200, settle_res.text

    # Verify that the loads in database sum to exactly 10,000.00
    rep = (await client.get(f"/api/sites/{sid}/report")).json()
    amounts = [r["amount"] for r in rep["rows"]]
    assert len(amounts) == 3
    assert sum(amounts) == 10000.00
    # 3333.33 + 3333.33 + 3333.34 = 10000.00
    assert 3333.34 in amounts
    assert amounts.count(3333.33) == 2


@pytest.mark.asyncio
async def test_date_filtered_period_accounting(client, mock_db):
    """
    Verifies Opening Outstanding, Period Confirmed Billing, Period Payments,
    and Closing Outstanding calculation in date-filtered period accounting.
    """
    site = (await client.post("/api/sites", json={"name": "Accounting Site"})).json()
    sid = site["_id"]

    # 1. September 2026: Prior period load (10,000)
    l_prior = (await client.post("/api/loads", json={
        "date": "2026-09-15T10:00:00Z",
        "site": sid,
        "netTon": 20.0,
        "billingStatus": "pending",
    })).json()

    await client.post("/api/sites/settle", json={
        "siteId": sid,
        "loadIds": [l_prior["_id"]],
        "settlementType": "manual_amount",
        "billingAmount": 10000.0,
    })

    # Prior period payment (4,000)
    await client.post("/api/sites/payments", json={
        "siteId": sid,
        "date": "2026-09-20T10:00:00Z",
        "amount": 4000.0,
    })

    # 2. October 2026: Current period load (8,000)
    l_cur = (await client.post("/api/loads", json={
        "date": "2026-10-10T10:00:00Z",
        "site": sid,
        "netTon": 16.0,
        "billingStatus": "pending",
    })).json()

    await client.post("/api/sites/settle", json={
        "siteId": sid,
        "loadIds": [l_cur["_id"]],
        "settlementType": "manual_amount",
        "billingAmount": 8000.0,
    })

    # Current period payment (5,000)
    await client.post("/api/sites/payments", json={
        "siteId": sid,
        "date": "2026-10-15T10:00:00Z",
        "amount": 5000.0,
    })

    # 3. Query report for October 2026 only
    rep = (await client.get(f"/api/sites/{sid}/report?from=2026-10-01&to=2026-10-31")).json()
    summary = rep["summary"]

    assert summary["isPeriod"] is True
    # Prior billing 10,000 - prior payment 4,000 = Opening 6,000
    assert summary["openingOutstanding"] == 6000.0
    # Period billing in October = 8,000
    assert summary["periodConfirmedBilling"] == 8000.0
    # Period payment in October = 5,000
    assert summary["periodPayments"] == 5000.0
    # Closing Outstanding = (10,000 + 8,000) - (4,000 + 5,000) = 9,000
    assert summary["closingOutstanding"] == 9000.0

    # 4. Query lifetime / all-time report
    all_time_rep = (await client.get(f"/api/sites/{sid}/report")).json()
    all_summary = all_time_rep["summary"]
    assert all_summary["confirmedBilling"] == 18000.0
    assert all_summary["totalPayments"] == 9000.0
    assert all_summary["remainingOutstanding"] == 9000.0

    # 5. Verify PDF generation for period
    pdf_res = await client.get(f"/api/sites/{sid}/pdf?from=2026-10-01&to=2026-10-31")
    assert pdf_res.status_code == 200
    assert len(pdf_res.content) > 1000


@pytest.mark.asyncio
async def test_advance_credit_and_safe_rename(client, mock_db):
    """Verifies advance customer credit calculation and safe site rename updating snapshot fields."""
    site = (await client.post("/api/sites", json={"name": "Metro Extension Site"})).json()
    sid = site["_id"]

    # 1. Billing load 5,000
    l1 = (await client.post("/api/loads", json={
        "date": "2026-10-01T10:00:00Z",
        "site": sid,
        "netTon": 10.0,
        "billingStatus": "pending",
    })).json()

    await client.post("/api/sites/settle", json={
        "siteId": sid,
        "loadIds": [l1["_id"]],
        "settlementType": "manual_amount",
        "billingAmount": 5000.0,
    })

    # 2. Advance Payment of 12,000 (Payment > Billing)
    await client.post("/api/sites/payments", json={
        "siteId": sid,
        "date": "2026-10-02T10:00:00Z",
        "amount": 12000.0,
    })

    rep = (await client.get(f"/api/sites/{sid}/report")).json()
    summary = rep["summary"]
    assert summary["remainingOutstanding"] == 0.0
    assert summary["advanceCredit"] == 7000.0  # 12,000 - 5,000

    # 3. Safe Rename Site
    ren_res = await client.put(f"/api/sites/{sid}", json={"name": "Metro Extension Phase 2"})
    assert ren_res.status_code == 200
    assert ren_res.json()["name"] == "Metro Extension Phase 2"

    # Verify site report under new name
    rep_renamed = (await client.get(f"/api/sites/{sid}/report")).json()
    assert rep_renamed["site"]["name"] == "Metro Extension Phase 2"
    assert rep_renamed["summary"]["advanceCredit"] == 7000.0
    assert len(rep_renamed["rows"]) == 1

    # Safe delete prevention: Cannot delete site because payments and settlements exist
    del_res = await client.delete(f"/api/sites/{sid}")
    assert del_res.status_code == 400
    assert "cannot delete site" in del_res.json()["detail"].lower()


@pytest.mark.asyncio
async def test_normal_vs_site_entry_mode_integration(client, mock_db):
    """
    Comprehensive test for Normal Entry vs Site Entry Mode:
    1. Normal Entry works with immediate billing & payment.
    2. Site Entry requires Site ID (rejects if missing).
    3. Site Entry allows optional Party (can be omitted).
    4. Site Entry saves without billing amounts and defaults to 'pending' billingStatus.
    5. Newly saved Site Entry appears in the EXISTING Site Report and Unsettled Loads.
    6. Both Normal and Site entries appear together in the Daily Daybook.
    7. Pending Site Entry does not corrupt Daily Daybook cash or UPI collections.
    """
    # 1. Setup Party and Site
    p_res = await client.post("/api/parties", json={"name": "Kishan Transport", "vehicles": ["GJ02AA1111"]})
    assert p_res.status_code == 200
    party_id = p_res.json()["_id"]

    s_res = await client.post("/api/sites", json={"name": "Gandhinagar Highway Project"})
    assert s_res.status_code == 200
    site_id = s_res.json()["_id"]

    today_str = "2026-11-02T10:00:00Z"

    # 2. Save Normal Entry (Immediate cash/billing)
    normal_res = await client.post("/api/loads", json={
        "entryType": "normal",
        "date": today_str,
        "vehicleNo": "GJ02AA1111",
        "party": party_id,
        "sandType": "River Sand",
        "netTon": 25.0,
        "amount": 10000.0,
        "cash": 6000.0,
        "online": 4000.0,
    })
    assert normal_res.status_code == 200, normal_res.text
    normal_load = normal_res.json()
    assert normal_load["entryType"] == "normal"
    assert normal_load["amount"] == 10000.0
    assert normal_load["cash"] == 6000.0
    assert normal_load["online"] == 4000.0
    assert normal_load["billingStatus"] == "billed"

    # 3. Test Site Entry Mode - Missing Site MUST FAIL (400)
    site_fail_res = await client.post("/api/loads", json={
        "entryType": "site",
        "date": today_str,
        "vehicleNo": "GJ05BB2222",
        "netTon": 30.0,
    })
    assert site_fail_res.status_code == 400
    assert "site (delivery location) is required" in site_fail_res.json()["detail"].lower()

    # 4. Save Site Entry - Site provided, Party OMITTED (Optional), Financial fields EMPTY
    site_load_res = await client.post("/api/loads", json={
        "entryType": "site",
        "date": today_str,
        "vehicleNo": "GJ05BB2222",
        "site": site_id,
        "party": None,  # party optional
        "sandType": "Black Sand",
        "royaltyPassNo": "RP-999",
        "emptyKg": 12000.0,
        "loadedKg": 42000.0,
        "netTon": 30.0,
        "royaltyTon": 30.0,
        # All financial fields left empty
    })
    assert site_load_res.status_code == 200, site_load_res.text
    site_load = site_load_res.json()
    assert site_load["entryType"] == "site"
    assert site_load["site"] == site_id
    assert site_load["siteName"] == "Gandhinagar Highway Project"
    assert site_load["party"] is None
    assert site_load["amount"] == 0.0
    assert site_load["cash"] == 0.0
    assert site_load["online"] == 0.0
    assert site_load["billingStatus"] == "pending"
    site_load_id = site_load["_id"]

    # 5. Verify the Site Entry appears in the EXISTING Site Report
    site_rep = (await client.get(f"/api/sites/{site_id}/report")).json()
    s_summary = site_rep["summary"]
    assert s_summary["totalLoads"] == 1
    assert s_summary["totalWeight"] == 30.0
    assert s_summary["totalRoyaltyTon"] == 30.0
    assert s_summary["pendingBillingLoads"] == 1
    assert s_summary["confirmedBilling"] == 0.0
    assert len(site_rep["rows"]) == 1
    assert site_rep["rows"][0]["_id"] == site_load_id
    assert site_rep["rows"][0]["billingStatus"] == "pending"

    # 6. Verify the Site Entry appears in Unsettled Loads
    unsettled = (await client.get(f"/api/sites/{site_id}/unsettled-loads")).json()
    assert any(l["_id"] == site_load_id for l in unsettled["loads"])

    # 7. Verify Daily Daybook / Rozmel integration (/api/daywise)
    daywise_res = await client.get("/api/daywise?from=2026-11-02&to=2026-11-02")
    assert daywise_res.status_code == 200, daywise_res.text
    daywise = daywise_res.json()

    # Both Normal and Site entries must be in rows
    dw_rows = daywise["rows"]
    dw_load_rows = [r for r in dw_rows if not r.get("exp")]
    assert len(dw_load_rows) >= 2

    # Check normal load row in daywise
    dw_norm = next(r for r in dw_load_rows if r["vehicle"] == "GJ02AA1111")
    assert dw_norm["amount"] == 10000.0
    assert dw_norm["cash"] == 6000.0
    assert dw_norm["online"] == 4000.0
    assert dw_norm["isSite"] is False

    # Check site load row in daywise
    dw_site = next(r for r in dw_load_rows if r["vehicle"] == "GJ05BB2222")
    assert dw_site["isSite"] is True
    assert dw_site["siteName"] == "Gandhinagar Highway Project"
    assert dw_site["billingStatus"] == "pending"
    assert dw_site["amount"] == 0.0  # Unbilled pending load
    assert dw_site["cash"] == 0.0
    assert dw_site["online"] == 0.0
    assert dw_site["mton"] == 30.0
    assert dw_site["rton"] == 30.0

    # 8. Check that pending site entry did NOT distort cash/UPI collections in Daybook
    # Grand Total billing: only the confirmed normal entry (10,000)
    assert daywise["grand"] == 10000.0
    assert daywise["cash"] == 6000.0
    assert daywise["online"] == 4000.0
    assert daywise["totalReceived"] == 10000.0
    assert daywise["totalNetTon"] >= 55.0  # 25 (normal) + 30 (site)

    # 9. Verify PDF generation for Daybook includes both loads without error
    dw_pdf = await client.get("/api/daywise/pdf?from=2026-11-02&to=2026-11-02")
    assert dw_pdf.status_code == 200
    assert len(dw_pdf.content) > 1000


@pytest.mark.asyncio
async def test_site_date_filtering_and_period_kpi(client, mock_db):
    """
    Verifies that date range filtering and presets accurately filter both rows
    and summary metrics (periodLoadsCount, periodWeight, etc.), preserving lifetime totals.
    """
    # 1. Create a Site
    s_res = await client.post("/api/sites", json={"name": "Date Filter Test Site"})
    assert s_res.status_code == 200
    site_id = s_res.json()["_id"]

    # 2. Add an October load
    await client.post("/api/loads", json={
        "date": "2026-10-15T10:00:00Z",
        "vehicleNo": "GJ01OCT1",
        "site": site_id,
        "emptyKg": 10000.0,
        "loadedKg": 30000.0,
        "netTon": 20.0,
        "royaltyTon": 20.0,
        "billingStatus": "pending",
        "amount": 0.0,
        "cash": 0.0,
        "online": 0.0,
    })

    # 3. Add a November load
    await client.post("/api/loads", json={
        "date": "2026-11-02T14:00:00Z",
        "vehicleNo": "GJ01NOV1",
        "site": site_id,
        "emptyKg": 12000.0,
        "loadedKg": 42000.0,
        "netTon": 30.0,
        "royaltyTon": 30.0,
        "billingStatus": "pending",
        "amount": 0.0,
        "cash": 0.0,
        "online": 0.0,
    })

    # 4. Filter for October (Last Month)
    oct_res = await client.get(f"/api/sites/{site_id}/report?from=2026-10-01&to=2026-10-31")
    assert oct_res.status_code == 200
    oct_data = oct_res.json()
    assert oct_data["summary"]["isPeriod"] is True
    assert oct_data["summary"]["periodLoadsCount"] == 1
    assert oct_data["summary"]["periodWeight"] == 20.0
    assert oct_data["summary"]["totalLoads"] == 2  # Lifetime
    assert len(oct_data["rows"]) == 1
    assert oct_data["rows"][0]["vehicleNo"] == "GJ01OCT1"

    # 5. Filter for November (This Month / Today)
    nov_res = await client.get(f"/api/sites/{site_id}/report?from=2026-11-01&to=2026-11-02")
    assert nov_res.status_code == 200
    nov_data = nov_res.json()
    assert nov_data["summary"]["isPeriod"] is True
    assert nov_data["summary"]["periodLoadsCount"] == 1
    assert nov_data["summary"]["periodWeight"] == 30.0
    assert nov_data["summary"]["totalLoads"] == 2
    assert len(nov_data["rows"]) == 1
    assert nov_data["rows"][0]["vehicleNo"] == "GJ01NOV1"

    # 6. Filter for December (Zero Loads in period)
    dec_res = await client.get(f"/api/sites/{site_id}/report?from=2026-12-01&to=2026-12-31")
    assert dec_res.status_code == 200
    dec_data = dec_res.json()
    assert dec_data["summary"]["isPeriod"] is True
    assert dec_data["summary"]["periodLoadsCount"] == 0
    assert dec_data["summary"]["periodWeight"] == 0.0
    assert dec_data["summary"]["totalLoads"] == 2
    assert len(dec_data["rows"]) == 0

    # 7. All Time (no from/to)
    all_res = await client.get(f"/api/sites/{site_id}/report")
    assert all_res.status_code == 200
    all_data = all_res.json()
    assert all_data["summary"].get("isPeriod") in (False, None)
    assert all_data["summary"]["totalLoads"] == 2
    assert all_data["summary"]["totalWeight"] == 50.0
    assert len(all_data["rows"]) == 2


