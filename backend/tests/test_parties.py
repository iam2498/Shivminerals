import pytest


@pytest.mark.asyncio
async def test_party_pending_and_last_rate(client, mock_db):
    # 1. Create party with opening balance of 5000
    p_res = await client.post("/api/parties", json={
        "name": "Bharat Earthmovers",
        "phone": "9876543210",
        "address": "Mehsana",
        "openingBalance": 5000
    })
    assert p_res.status_code == 200
    party_id = p_res.json()["_id"]

    # 2. Add load 1: (30000 - 10000)/1000 = 20 ton * 500 = 10000.0, cash = 2000
    await client.post("/api/loads", json={
        "date": "2026-10-25T10:00",
        "vehicleNo": "GJ01AA1111",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 30000,
        "rate": 500,
        "cash": 2000
    })

    # 3. Add load 2: (26000 - 10000)/1000 = 16 ton * 550 = 8800.0, cash = 0 (newer date)
    await client.post("/api/loads", json={
        "date": "2026-10-26T10:00",
        "vehicleNo": "GJ01AA1111",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 26000,
        "rate": 550,
        "cash": 0
    })

    # 4. Add payment: amount = 4000
    await client.post("/api/payments", json={
        "date": "2026-10-27T10:00",
        "party": party_id,
        "amount": 4000,
        "mode": "Bank"
    })

    # Total loads = 10000 + 8800 = 18800
    # Total paid = payments (4000) + load cash (2000) = 6000
    # Pending = opening (5000) + total (18800) - paid (6000) = 17800
    # Last rate = 550

    parties_res = await client.get("/api/parties")
    assert parties_res.status_code == 200
    parties = parties_res.json()
    assert len(parties) >= 1

    p_data = next(p for p in parties if p["_id"] == party_id)
    assert p_data["total"] == 18800.0
    assert p_data["paid"] == 6000.0
    assert p_data["pending"] == 17800.0
    assert p_data["lastRate"] == 550.0


@pytest.mark.asyncio
async def test_party_update_and_delete(client, mock_db):
    p_res = await client.post("/api/parties", json={
        "name": "Original Name",
        "phone": "1234567890",
        "address": "Ahmedabad",
        "openingBalance": 5000
    })
    assert p_res.status_code == 200
    party_id = p_res.json()["_id"]

    # Update opening balance to 0 and change address
    up_res = await client.put(f"/api/parties/{party_id}", json={
        "name": "Updated Name",
        "phone": "9999999999",
        "address": "Gandhinagar",
        "openingBalance": 0
    })
    assert up_res.status_code == 200
    updated = up_res.json()
    assert updated["name"] == "Updated Name"
    assert updated["openingBalance"] == 0.0
    assert updated["address"] == "Gandhinagar"

    # Delete party
    del_res = await client.delete(f"/api/parties/{party_id}")
    assert del_res.status_code == 200
    assert del_res.json()["status"] == "deleted"

    # Verify not found
    del_res2 = await client.delete(f"/api/parties/{party_id}")
    assert del_res2.status_code == 404


@pytest.mark.asyncio
async def test_party_trucks_management(client, mock_db):
    # 1. Create party with trucks (with lower-case and comma separated string or list)
    p_res = await client.post("/api/parties", json={
        "name": "Gujarat Builders",
        "phone": "9898012345",
        "address": "Vijapur",
        "openingBalance": 0,
        "vehicles": ["GJ02AT5599", "gj09au3295", "GJ02AT5599"]
    })
    assert p_res.status_code == 200
    party = p_res.json()
    assert party["vehicles"] == ["GJ02AT5599", "GJ09AU3295"]
    assert party["trucks"] == ["GJ02AT5599", "GJ09AU3295"]
    party_id = party["_id"]

    # 2. Get parties list and check trucks
    get_res = await client.get("/api/parties")
    assert get_res.status_code == 200
    parties = get_res.json()
    gb = next(p for p in parties if p["_id"] == party_id)
    assert gb["vehicles"] == ["GJ02AT5599", "GJ09AU3295"]

    # 3. Update party trucks
    up_res = await client.put(f"/api/parties/{party_id}", json={
        "name": "Gujarat Builders",
        "phone": "9898012345",
        "address": "Vijapur",
        "openingBalance": 0,
        "vehicles": ["GJ02AT5599", "GJ09AU3295", "GJ03AT2388"]
    })
    assert up_res.status_code == 200
    updated = up_res.json()
    assert updated["vehicles"] == ["GJ02AT5599", "GJ09AU3295", "GJ03AT2388"]

    # 4. Attempt to assign vehicle GJ02AT5599 to another party without reassign -> must fail with 400
    conflict_res = await client.post("/api/parties", json={
        "name": "Shiv Minerals",
        "phone": "9726482521",
        "vehicles": ["GJ02AT5599"]
    })
    assert conflict_res.status_code == 400
    assert "already assigned to party 'Gujarat Builders'" in conflict_res.json()["detail"]

    # 5. Assign with reassign=True -> must succeed and remove from Gujarat Builders
    reassign_res = await client.post("/api/parties", json={
        "name": "Shiv Minerals",
        "phone": "9726482521",
        "vehicles": ["GJ02AT5599"],
        "reassign": True
    })
    assert reassign_res.status_code == 200
    shiv_party = reassign_res.json()
    assert shiv_party["vehicles"] == ["GJ02AT5599"]

    # Verify Gujarat Builders no longer has GJ02AT5599
    gb_res = await client.get("/api/parties")
    gb_updated = next(p for p in gb_res.json() if p["_id"] == party_id)
    assert "GJ02AT5599" not in gb_updated["vehicles"]
    assert "GJ03AT2388" in gb_updated["vehicles"]

    # 6. Add load with vehicle GJ03AT2388 without explicitly setting party
    load_res = await client.post("/api/loads", json={
        "date": "2026-10-30T10:00",
        "vehicleNo": "GJ03AT2388",
        "amount": 19350,
        "cash": 0,
        "netTon": 45,
        "royaltyPassNo": "1205"
    })
    assert load_res.status_code == 200

    # 7. Check Gujarat Builders statement -> load for GJ03AT2388 MUST be included in the report!
    stmt_res = await client.get(f"/api/statement?party={party_id}&from=2026-10-01&to=2026-10-31")
    assert stmt_res.status_code == 200
    stmt = stmt_res.json()
    assert any("GJ03AT2388" in r["details"] and r["debit"] == 19350 for r in stmt["rows"])
