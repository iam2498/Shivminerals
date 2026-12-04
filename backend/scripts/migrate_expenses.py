#!/usr/bin/env python3
"""
Expense Module Data Migration & Indexing Script
-----------------------------------------------
Performs idempotent migration on existing expenses and categories:
1. Normalizes legacy category values (e.g. "other" -> "Other", "elec" -> "Electricity").
2. Backfills 'employeeId' and 'employee' on historical expenses by matching 'name' against employees collection.
3. Ensures all amounts are rounded to exact 2 decimal places.
4. Normalizes dates, createdAt and updatedAt to timezone-aware UTC datetimes.
5. Seeds default business settings into 'settings' collection if not already present.
6. Creates optimized indexes on expenses and expense_categories.

Usage:
  python backend/scripts/migrate_expenses.py --dry-run
  python backend/scripts/migrate_expenses.py
"""

import sys
import os
import argparse
import asyncio
import logging
from datetime import datetime, timezone
from decimal import Decimal

# Add backend directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.db import get_db, get_client
from app.config import DEFAULT_CATEGORIES_SEED, DEFAULT_BUSINESS_SETTINGS, TIMEZONE
from app.utils import parse_ist_datetime, round_half_up

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("migration")

LEGACY_CATEGORY_MAP = {
    "other": "Other",
    "diesel": "Diesel",
    "repair": "Vehicle Repair",
    "elec": "Electricity",
    "rent": "Site / Office Rent",
    "food": "Food and Meals",
    "tea": "Tea and Snacks",
    "advance": "Salary Advance",
    "recharge": "Mobile Recharge",
    "petrol": "Personal Bike Petrol",
}


async def run_migration(dry_run: bool = False):
    logger.info("=" * 60)
    logger.info(f"STARTING EXPENSE MODULE MIGRATION (dry_run={dry_run})")
    logger.info("=" * 60)

    db = get_db()

    # 1. Load Employees for Reference
    emp_cursor = db.employees.find({})
    employees = await emp_cursor.to_list(length=None)
    emp_map = {}
    for emp in employees:
        name_clean = emp.get("name", "").strip().lower()
        if name_clean:
            emp_map[name_clean] = emp

    logger.info(f"Loaded {len(employees)} active employees for reference.")

    # 2. Migrate Expense Categories Collection
    logger.info("Migrating expense categories...")
    existing_cats = await db.expense_categories.find({}).to_list(length=None)
    existing_cat_names = {c["name"].lower(): c for c in existing_cats}

    cats_to_seed = []
    now = datetime.now(timezone.utc)
    for idx, cat_name in enumerate(DEFAULT_CATEGORIES_SEED):
        if cat_name.lower() not in existing_cat_names:
            cats_to_seed.append({
                "name": cat_name,
                "order": idx,
                "createdAt": now,
                "updatedAt": now,
            })

    if cats_to_seed:
        logger.info(f"Found {len(cats_to_seed)} default categories to seed.")
        if not dry_run:
            await db.expense_categories.insert_many(cats_to_seed)
            logger.info("Successfully seeded default categories.")
    else:
        logger.info("Categories collection already contains standard categories.")

    # 3. Migrate Expense Records
    logger.info("Scanning expenses collection...")
    expense_cursor = db.expenses.find({})
    expenses = await expense_cursor.to_list(length=None)
    logger.info(f"Total expense records to inspect: {len(expenses)}")

    migrated_count = 0
    updated_cat_count = 0
    linked_emp_count = 0
    normalized_amt_count = 0

    for doc in expenses:
        updates = {}
        oid = doc["_id"]

        # A. Category Normalization
        cat = doc.get("category", "")
        if isinstance(cat, str):
            clean_cat = cat.strip()
            if clean_cat.lower() in LEGACY_CATEGORY_MAP:
                target_cat = LEGACY_CATEGORY_MAP[clean_cat.lower()]
                if target_cat != cat:
                    updates["category"] = target_cat
                    updated_cat_count += 1
            elif not clean_cat:
                updates["category"] = "Other"
                updated_cat_count += 1

        # B. Link Employee ID
        emp_id = doc.get("employeeId")
        name = (doc.get("name") or "").strip()
        if not emp_id and name:
            name_lower = name.lower()
            if name_lower in emp_map:
                matched = emp_map[name_lower]
                updates["employeeId"] = str(matched["_id"])
                updates["employee"] = matched["_id"]
                linked_emp_count += 1

        # C. Amount Normalization
        amt = doc.get("amount")
        if amt is not None:
            try:
                rounded_amt = round_half_up(float(amt), 2)
                if abs(rounded_amt - float(amt)) > 1e-6 or type(amt) is not float:
                    updates["amount"] = rounded_amt
                    normalized_amt_count += 1
            except Exception:
                pass

        # D. Date and Timestamps Normalization
        dt = doc.get("date")
        if dt:
            try:
                utc_dt = parse_ist_datetime(dt)
                if dt != utc_dt:
                    updates["date"] = utc_dt
            except Exception:
                pass

        if "createdAt" not in doc or not isinstance(doc.get("createdAt"), datetime):
            updates["createdAt"] = doc.get("date") if isinstance(doc.get("date"), datetime) else now
        if "updatedAt" not in doc or not isinstance(doc.get("updatedAt"), datetime):
            updates["updatedAt"] = now

        if updates:
            migrated_count += 1
            if not dry_run:
                await db.expenses.update_one({"_id": oid}, {"$set": updates})

    logger.info("-" * 40)
    logger.info(f"Expenses inspected: {len(expenses)}")
    logger.info(f"Records requiring updates: {migrated_count}")
    logger.info(f"  - Category corrections: {updated_cat_count}")
    logger.info(f"  - Employee links resolved: {linked_emp_count}")
    logger.info(f"  - Amounts normalized to 2 decimals: {normalized_amt_count}")

    # 4. Seed Business Settings Collection
    logger.info("Checking business settings collection...")
    biz_doc = await db.settings.find_one({"_id": "business"})
    if not biz_doc:
        logger.info("Business settings document missing. Seeding default settings.")
        if not dry_run:
            seed_settings = dict(DEFAULT_BUSINESS_SETTINGS)
            seed_settings["updatedAt"] = now
            await db.settings.insert_one(seed_settings)
            logger.info("Seeded default business settings into 'settings' collection.")
    else:
        logger.info("Business settings document exists.")

    # 5. Create Database Indexes
    if not dry_run:
        logger.info("Creating database indexes...")
        await db.expenses.create_index([("date", 1)])
        await db.expenses.create_index([("employeeId", 1)])
        await db.expenses.create_index([("name", 1)])
        await db.expenses.create_index([("category", 1)])
        try:
            await db.expense_categories.create_index(
                [("name", 1)],
                unique=True,
                collation={"locale": "en", "strength": 2}
            )
            logger.info("Created unique case-insensitive index on expense_categories(name).")
        except Exception as e:
            logger.warning(f"Category unique index warning: {e}")
        logger.info("All indexes created successfully.")
    else:
        logger.info("DRY-RUN: Skipping index creation.")

    logger.info("=" * 60)
    logger.info("MIGRATION COMPLETED SUCCESSFULLY.")
    logger.info("=" * 60)


def main():
    parser = argparse.ArgumentParser(description="Expense Module Data Migration")
    parser.add_argument("--dry-run", action="store_true", help="Preview migration without modifying database")
    args = parser.parse_args()

    asyncio.run(run_migration(dry_run=args.dry_run))


if __name__ == "__main__":
    main()

