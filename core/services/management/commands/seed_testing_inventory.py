"""Populate the local database with repeatable printing inventory test data."""

from decimal import Decimal

from django.core.management.base import BaseCommand
from django.db import transaction

from services.models import JobCategory, Material, Work
from services.procurement_services import ProcurementService


MATERIALS = [
    {
        "key": "paper-a4",
        "name": "TEST - A4 Copier Paper",
        "category": "paper",
        "unit": "sheets",
        "base_unit": "sheets",
        "bulk_unit_name": "ream",
        "items_per_bulk_unit": 500,
        "stock": 5000,
        "reorder": 1000,
    },
    {
        "key": "paper-a3",
        "name": "TEST - A3 Copier Paper",
        "category": "paper",
        "unit": "sheets",
        "base_unit": "sheets",
        "bulk_unit_name": "ream",
        "items_per_bulk_unit": 500,
        "stock": 1000,
        "reorder": 1500,
    },
    {
        "key": "ink-black",
        "name": "TEST - Black Printer Ink",
        "category": "ink",
        "unit": "liters",
        "base_unit": "liters",
        "bulk_unit_name": "bottle",
        "items_per_bulk_unit": 1,
        "stock": 8,
        "reorder": 2,
    },
    {
        "key": "ink-color",
        "name": "TEST - CMYK Ink Set",
        "category": "ink",
        "unit": "liters",
        "base_unit": "liters",
        "bulk_unit_name": "set",
        "items_per_bulk_unit": 4,
        "stock": 1,
        "reorder": 2,
    },
    {
        "key": "binding-coils",
        "name": "TEST - Spiral Binding Coils",
        "category": "binding",
        "unit": "pieces",
        "base_unit": "pieces",
        "bulk_unit_name": "pack",
        "items_per_bulk_unit": 100,
        "stock": 240,
        "reorder": 50,
    },
    {
        "key": "lamination-film",
        "name": "TEST - A4 Lamination Pouches",
        "category": "other",
        "unit": "pieces",
        "base_unit": "pieces",
        "bulk_unit_name": "pack",
        "items_per_bulk_unit": 100,
        "stock": 300,
        "reorder": 60,
    },
]

CATEGORIES = [
    ("TEST - Photocopying", "Copying and document reproduction", "paper-a4"),
    ("TEST - Color Printing", "Color document and flyer printing", "ink-color"),
    ("TEST - Binding", "Spiral binding and document finishing", "binding-coils"),
    ("TEST - Lamination", "Document and ID lamination", "lamination-film"),
]

SAMPLE_WORK = [
    {
        "title": "TEST - A4 Training Handouts",
        "description": "Sample monochrome handout photocopy job.",
        "customer_name": "Sample Customer",
        "category": "TEST - Photocopying",
        "material": "paper-a4",
        "quantity": 120,
        "price": Decimal("60.00"),
    },
    {
        "title": "TEST - Event Flyers",
        "description": "Sample short-run color flyer printing job.",
        "customer_name": "Sample Customer",
        "category": "TEST - Color Printing",
        "material": "ink-color",
        "quantity": 0.25,
        "price": Decimal("180.00"),
    },
    {
        "title": "TEST - Project Report Binding",
        "description": "Sample report printing and spiral binding job.",
        "customer_name": "Sample Customer",
        "category": "TEST - Binding",
        "material": "binding-coils",
        "quantity": 3,
        "price": Decimal("45.00"),
    },
    {
        "title": "TEST - Laminated ID Cards",
        "description": "Sample ID card lamination job.",
        "customer_name": "Sample Customer",
        "category": "TEST - Lamination",
        "material": "lamination-film",
        "quantity": 5,
        "price": Decimal("25.00"),
    },
]


class Command(BaseCommand):
    help = "Create repeatable, TEST-labeled materials and work-order usage records."

    @transaction.atomic
    def handle(self, *args, **options):
        materials = {}
        created_materials = 0
        for item in MATERIALS:
            material, created = Material.objects.get_or_create(
                name=item["name"],
                defaults={
                    "category": item["category"],
                    "unit": item["unit"],
                    "base_unit": item["base_unit"],
                    "bulk_unit_name": item["bulk_unit_name"],
                    "items_per_bulk_unit": item["items_per_bulk_unit"],
                    "current_stock": item["stock"],
                    "reorder_threshold": item["reorder"],
                    "reorder_level": item["reorder"],
                },
            )
            materials[item["key"]] = material
            created_materials += int(created)

        categories = {}
        created_categories = 0
        for name, description, material_key in CATEGORIES:
            category, created = JobCategory.objects.get_or_create(
                name=name,
                defaults={
                    "description": description,
                    "material": materials[material_key],
                    "default_material": materials[material_key],
                    "unit_rate": Decimal("0.00"),
                    "pricing_unit": "flat",
                },
            )
            categories[name] = category
            created_categories += int(created)

        created_works = 0
        created_usages = 0
        for item in SAMPLE_WORK:
            if Work.objects.filter(title=item["title"]).exists():
                continue
            material = materials[item["material"]]
            work = Work.objects.create(
                title=item["title"],
                description=item["description"],
                customer_name=item["customer_name"],
                category=categories[item["category"]],
                material=material,
                material_used=material,
                material_quantity=item["quantity"],
                material_quantity_used=item["quantity"],
                price=item["price"],
                calculated_amount=item["price"],
                net_amount=item["price"],
            )
            ProcurementService.record_work_material_usage(work)
            created_works += 1
            created_usages += 1

        self.stdout.write(
            self.style.SUCCESS(
                "Test inventory seed complete: "
                f"{created_materials} materials, {created_categories} categories, "
                f"{created_works} work orders, {created_usages} job material usages created."
            )
        )
        self.stdout.write(
            "All sample records are labeled TEST -. Running this command again is safe; "
            "existing records are preserved and stock is not deducted twice."
        )
