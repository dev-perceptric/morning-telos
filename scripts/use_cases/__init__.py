"""The jobs on the use case pages, one file per department. scripts/build_use_case.py builds and checks them."""
from importlib import import_module

DEPTS = {k: import_module(f"use_cases.{f}") for k, f in {
    "sales": "sales", "marketing": "marketing", "finance": "finance", "customer-success": "customer_success",
    "engineering": "engineering", "operations": "operations",
}.items()}
PAGES = [{**job, "dept": k} for k, m in DEPTS.items() for job in m.JOBS]
DEPTS = {k: m.DEPT for k, m in DEPTS.items()}
