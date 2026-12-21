from django.db import models
from django.db.models.functions import Lower
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from decimal import Decimal
import os

User = settings.AUTH_USER_MODEL


def work_file_upload_path(instance, filename):
    """Generate upload path for work files"""
    # Create path like: work_files/customer_name/work_id/filename
    customer_name = instance.work.customer_name.replace(' ', '_')
    return f'work_files/{customer_name}/{instance.work.id}/{filename}'


class Stream(models.Model):
    """
    A business line (e.g. General, Picture frames, Large format). Every job category
    belongs to one stream; works, payments and write-offs copy it when created so later
    category changes never move history. Inventory is shared across streams.
    """
    DEFAULT_NAME = 'General'

    name = models.CharField(max_length=100)
    color = models.CharField(max_length=7, blank=True, default='', help_text='Hex color for chips and tabs')
    is_active = models.BooleanField(default=True)
    display_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['display_order', 'name']
        constraints = [
            models.UniqueConstraint(Lower('name'), name='stream_name_unique_ci'),
        ]

    def __str__(self):
        return self.name

    @classmethod
    def get_default(cls):
        """The General stream, created on first use (used when nothing else applies)."""
        stream = cls.objects.filter(name__iexact=cls.DEFAULT_NAME).first()
        if stream is None:
            stream = cls.objects.create(name=cls.DEFAULT_NAME, display_order=0)
        return stream

    def has_records(self):
        return (
            self.categories.exists() or self.works.exists() or self.payments.exists()
            or self.expenses.exists() or self.credit_write_offs.exists() or self.report_items.exists()
        )


class JobCategory(models.Model):
    """Categories for organizing different types of work/jobs"""
    name = models.CharField(max_length=100, unique=True)
    description = models.TextField(blank=True, null=True)
    color = models.CharField(max_length=7, default='#3B82F6', help_text='Hex color code for UI display')
    is_active = models.BooleanField(default=True)
    PRICING_UNIT_CHOICES = [
        ('pages', 'Pages'), ('pieces', 'Pieces'), ('sq_ft', 'Square feet'), ('flat', 'Flat rate')
    ]
    unit_rate = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    pricing_unit = models.CharField(max_length=10, choices=PRICING_UNIT_CHOICES, default='flat')
    material = models.ForeignKey(
        'Material', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='categories', help_text='Material consumed by this category'
    )
    default_material = models.ForeignKey(
        'Material', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='job_categories', help_text='Material automatically consumed for this category'
    )
    stream = models.ForeignKey(
        Stream, on_delete=models.PROTECT, related_name='categories',
        help_text='Business line this category belongs to. New works copy it.'
    )
    send_completion_notification = models.BooleanField(
        default=False, 
        help_text='Send SMS notification to customer when work in this category is completed'
    )
    requires_customer_info = models.BooleanField(
        default=False,
        help_text='Require a customer name and phone number when creating work in this category'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name='job_categories_created'
    )

    class Meta:
        verbose_name_plural = "Job Categories"
        ordering = ['name']

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if self.stream_id is None:
            self.stream = Stream.get_default()
        super().save(*args, **kwargs)


class Work(models.Model):
    # Customer information stored directly on work
    customer_name = models.CharField(max_length=255, blank=True, default='', help_text='Customer name (optional, only needed for notifications)')
    customer_phone = models.CharField(max_length=20, blank=True, default='', help_text='Customer phone number for SMS notifications (optional)')
    
    title = models.CharField(max_length=200, help_text='Brief title for this work/job')
    description = models.TextField()
    price = models.DecimalField(max_digits=10, decimal_places=2)
    category = models.ForeignKey(
        JobCategory, on_delete=models.SET_NULL, null=True, blank=True, 
        related_name='works', help_text='Job category for better organization'
    )
    material = models.ForeignKey(
        'Material', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='works', help_text='Material consumed when this work is created'
    )
    material_quantity_used = models.FloatField(
        null=True, blank=True, help_text='Quantity deducted from material stock for this work'
    )
    material_used = models.ForeignKey(
        'Material', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='material_used_works'
    )
    material_quantity = models.FloatField(null=True, blank=True)
    calculated_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    discount_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    net_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    due_date = models.DateField(null=True, blank=True)
    worker = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, related_name='works_done'
    )
    # Copied from the category when the work is created; never re-derived afterwards.
    stream = models.ForeignKey(Stream, on_delete=models.PROTECT, related_name='works')
    created_at = models.DateTimeField(auto_now_add=True)
    completed = models.BooleanField(default=False)
    completed_at = models.DateTimeField(null=True, blank=True)
    note = models.TextField(blank=True, null=True)  # Memo field for workers
    is_credit = models.BooleanField(default=False)
    credit_cleared = models.BooleanField(default=False)
    credit_cleared_at = models.DateTimeField(null=True, blank=True)
    # Debt payment reminders sent to the customer for an unpaid credit balance
    last_reminder_sent_at = models.DateTimeField(null=True, blank=True)
    reminder_count = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        customer = self.customer_name if self.customer_name else "No Customer"
        return f"{self.title} - {customer}"

    def save(self, *args, **kwargs):
        if self.stream_id is None:
            category = self.category if self.category_id else None
            self.stream_id = category.stream_id if category and category.stream_id else Stream.get_default().id
        # Auto-set completed_at when work is marked as completed
        if self.completed and not self.completed_at:
            from django.utils import timezone
            self.completed_at = timezone.now()
        elif not self.completed:
            self.completed_at = None
        super().save(*args, **kwargs)

    def get_total_payments(self):
        """Calculate total amount paid for this work"""
        from django.db.models import Sum
        total = self.payments.aggregate(total=Sum('amount'))['total']
        return total if total is not None else 0

    def get_remaining_balance(self):
        """Calculate remaining balance for this work"""
        remaining = self.price - self.get_total_payments()
        return max(remaining, Decimal('0'))

    def get_written_off_total(self):
        """Credit balance written off by an admin. Not cash: never counted as a payment."""
        from django.db.models import Sum
        total = self.credit_write_offs.aggregate(total=Sum('amount'))['total']
        return total if total is not None else Decimal('0')

    def get_credit_balance(self):
        """Amount still owed on a credit work after payments and write-offs."""
        remaining = self.price - self.get_total_payments() - self.get_written_off_total()
        return max(remaining, Decimal('0'))

    def is_fully_paid(self):
        """Check if work is fully paid (total payments >= work price)"""
        return self.get_total_payments() >= self.price

    def get_days_outstanding(self):
        """Get number of days work has been pending (incomplete)"""
        if self.completed:
            return 0
        from django.utils import timezone
        from datetime import datetime
        delta = timezone.now().date() - self.created_at.date()
        return delta.days

    def is_overdue(self, days_threshold=2):
        """Check if incomplete work is overdue (older than threshold days)"""
        if self.completed:
            return False
        return self.get_days_outstanding() >= days_threshold


class WorkFile(models.Model):
    """File attachments for work items"""
    work = models.ForeignKey(Work, on_delete=models.CASCADE, related_name='files')
    file = models.FileField(upload_to=work_file_upload_path, max_length=500)
    original_name = models.CharField(max_length=255, help_text='Original filename when uploaded')
    file_type = models.CharField(max_length=50, blank=True, null=True)
    file_size = models.BigIntegerField(null=True, blank=True)  # Size in bytes
    description = models.CharField(max_length=500, blank=True, null=True, help_text='Optional description of the file')
    uploaded_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name='uploaded_work_files'
    )
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-uploaded_at']

    def __str__(self):
        return f"{self.original_name} - {self.work.title}"

    def save(self, *args, **kwargs):
        if self.file:
            # Auto-populate file metadata
            self.original_name = self.file.name
            self.file_size = self.file.size
            
            # Determine file type from extension
            _, ext = os.path.splitext(self.file.name.lower())
            file_type_mapping = {
                '.pdf': 'PDF Document',
                '.doc': 'Word Document',
                '.docx': 'Word Document', 
                '.jpg': 'Image',
                '.jpeg': 'Image',
                '.png': 'Image',
                '.gif': 'Image',
                '.txt': 'Text File',
                '.zip': 'Archive',
                '.rar': 'Archive',
                '.xlsx': 'Excel Spreadsheet',
                '.xls': 'Excel Spreadsheet',
                '.ppt': 'PowerPoint',
                '.pptx': 'PowerPoint'
            }
            self.file_type = file_type_mapping.get(ext, 'Unknown')
            
        super().save(*args, **kwargs)

    def get_file_size_display(self):
        """Return human-readable file size"""
        if not self.file_size:
            return 'Unknown size'
        
        size = self.file_size
        for unit in ['B', 'KB', 'MB', 'GB']:
            if size < 1024.0:
                return f"{size:.1f} {unit}"
            size /= 1024.0
        return f"{size:.1f} TB"


class Payment(models.Model):
    work = models.ForeignKey(Work, on_delete=models.CASCADE, related_name='payments')
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    paid_at = models.DateTimeField(auto_now_add=True)
    method = models.CharField(max_length=50, choices=(
        ('cash', 'Cash'),
        ('mobile_money', 'Mobile Money'),
        ('card', 'Card'),
        ('bank_transfer', 'Bank Transfer'),
    ))
    tracking_number = models.CharField(max_length=100, blank=True, null=True)
    # NEW: track which employee recorded the payment
    processed_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, related_name='payments_processed'
    )
    # Allow employee to attach a note when creating/correcting a payment
    note = models.TextField(blank=True, null=True)
    # Copied from the work when the payment is recorded.
    stream = models.ForeignKey(Stream, on_delete=models.PROTECT, related_name='payments')

    def save(self, *args, **kwargs):
        if self.stream_id is None:
            self.stream_id = self.work.stream_id or Stream.get_default().id
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.amount} for {self.work}"


class CreditWriteOff(models.Model):
    """
    Admin write-off of an unpaid credit balance.

    Kept separate from Payment on purpose: it is not cash received, so sales reports
    (which are built from Payment.paid_at) never include it.
    """
    work = models.ForeignKey(Work, on_delete=models.CASCADE, related_name='credit_write_offs')
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    note = models.TextField(help_text='Required explanation for writing off the balance')
    created_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, related_name='credit_write_offs'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    # Copied from the work, so write-offs report under the same business line.
    stream = models.ForeignKey(Stream, on_delete=models.PROTECT, related_name='credit_write_offs')

    class Meta:
        ordering = ['-created_at']

    def save(self, *args, **kwargs):
        if self.stream_id is None:
            self.stream_id = self.work.stream_id or Stream.get_default().id
        super().save(*args, **kwargs)

    def __str__(self):
        return f"Write-off {self.amount} on {self.work}"


class EmployeeProfile(models.Model):
    """Extra tracking information for employees (optional)."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='employee_profile')
    position = models.CharField(max_length=100, blank=True, null=True)
    joined_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.user.get_full_name() or str(self.user)


class DailySalesReport(models.Model):
    """Daily sales report generated by employees"""
    STATUS_DRAFT = 'draft'
    STATUS_PENDING_APPROVAL = 'pending_approval'
    STATUS_APPROVED = 'approved'

    STATUS_CHOICES = [
        (STATUS_DRAFT, 'Draft'),
        (STATUS_PENDING_APPROVAL, 'Pending approval'),
        (STATUS_APPROVED, 'Approved'),
    ]

    date = models.DateField()
    generated_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, related_name='sales_reports_generated'
    )
    is_submitted = models.BooleanField(default=False)
    submitted_at = models.DateTimeField(null=True, blank=True)
    approval_status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    approved_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name='sales_reports_approved'
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    
    # Calculated totals
    total_sales_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    total_payments_received = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    total_outstanding = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    total_expenses = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    net_total = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    class Meta:
        unique_together = ['date', 'generated_by']
        ordering = ['-date', '-created_at']
    
    def __str__(self):
        user_name = str(self.generated_by) if self.generated_by else "Deleted User"
        return f"Sales Report - {self.date} by {user_name}"
    
    def can_be_edited_by(self, user):
        """Check if user can edit this report"""
        if user.is_admin:
            return True
        if self.approval_status == self.STATUS_DRAFT and self.generated_by == user:
            return True
        return False
    
    def submit_report(self):
        """Submit the report (locks it for non-admin users)"""
        if self.approval_status == self.STATUS_DRAFT:
            self.is_submitted = True
            self.submitted_at = timezone.now()
            self.approval_status = self.STATUS_PENDING_APPROVAL
            self.calculate_totals()
            self.save()

    def approve_report(self, approver):
        """Approve a previously submitted report."""
        if self.approval_status != self.STATUS_PENDING_APPROVAL:
            return False
        self.approval_status = self.STATUS_APPROVED
        self.approved_by = approver
        self.approved_at = timezone.now()
        self.calculate_totals()
        self.save()
        return True
    
    def calculate_totals(self):
        """Calculate all report totals"""
        # Calculate sales totals from report items
        items = self.report_items.all()
        self.total_sales_amount = sum(item.total_amount for item in items)
        self.total_payments_received = sum(item.payments_received for item in items)
        self.total_outstanding = self.total_sales_amount - self.total_payments_received
        
        # Calculate total expenses
        self.total_expenses = self.expenses.aggregate(
            total=models.Sum('amount')
        )['total'] or 0
        
        # Net total = total payments received - total expenses
        self.net_total = self.total_payments_received - self.total_expenses


class DailySalesReportItem(models.Model):
    """Individual category items in a daily sales report"""
    report = models.ForeignKey(
        DailySalesReport, on_delete=models.CASCADE, related_name='report_items'
    )
    category = models.ForeignKey(
        JobCategory, on_delete=models.CASCADE, related_name='report_items'
    )
    # Stream of the payments on this line (a category can appear under two streams
    # on a day its stream changed).
    stream = models.ForeignKey(Stream, on_delete=models.PROTECT, related_name='report_items')
    
    # Category totals for the day
    total_works = models.IntegerField(default=0)
    total_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    payments_received = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    outstanding_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    
    class Meta:
        unique_together = ['report', 'category', 'stream']
    
    def __str__(self):
        return f"{self.category.name} - {self.report.date}"
    
    def save(self, *args, **kwargs):
        if self.stream_id is None:
            self.stream_id = self.category.stream_id or Stream.get_default().id
        # Auto-calculate outstanding amount
        self.outstanding_amount = self.total_amount - self.payments_received
        super().save(*args, **kwargs)


class SalesReportNote(models.Model):
    """Notes that employees can add to sales after submission"""
    report = models.ForeignKey(
        DailySalesReport, on_delete=models.CASCADE, related_name='notes'
    )
    added_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, related_name='sales_notes_added'
    )
    note = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        ordering = ['-created_at']
    
    def __str__(self):
        user_name = str(self.added_by) if self.added_by else "Deleted User"
        return f"Note on {self.report.date} by {user_name}"


class DailyExpense(models.Model):
    """Daily expenses recorded in sales reports"""
    report = models.ForeignKey(
        DailySalesReport, on_delete=models.CASCADE, related_name='expenses'
    )
    description = models.CharField(max_length=255)
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    category = models.CharField(max_length=100, choices=[
        ('office_supplies', 'Office Supplies'),
        ('transport', 'Transport'),
        ('meals', 'Meals'),
        ('utilities', 'Utilities'),
        ('maintenance', 'Maintenance'),
        ('marketing', 'Marketing'),
        ('other', 'Other'),
    ], default='other')
    receipt_number = models.CharField(max_length=50, blank=True, null=True)
    recorded_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, related_name='expenses_recorded'
    )
    # Null means a Shared expense (not tied to one stream). The API requires an explicit choice.
    stream = models.ForeignKey(
        Stream, on_delete=models.PROTECT, null=True, blank=True, related_name='expenses',
        help_text='Stream this expense belongs to; empty = Shared'
    )

    @property
    def is_shared(self):
        return self.stream_id is None
    recorded_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        ordering = ['-recorded_at']
    
    def __str__(self):
        return f"{self.description} - {self.amount}"


# ============ PROCUREMENT & INVENTORY MODELS ============

class Material(models.Model):
    """Materials used in printing operations (paper, ink, binding supplies, etc.)"""
    
    CATEGORY_CHOICES = [
        ('paper', 'Paper'),
        ('ink', 'Ink'),
        ('binding', 'Binding Supplies'),
        ('other', 'Other'),
    ]
    
    name = models.CharField(max_length=255, help_text='Human-readable name for the material')
    category = models.CharField(max_length=50, choices=CATEGORY_CHOICES, default='other')
    unit = models.CharField(max_length=50, help_text='Unit of measure (reams, liters, sheets, etc.)')
    BASE_UNIT_CHOICES = [
        ('sheets', 'Sheets'), ('sq_ft', 'Square feet'), ('pieces', 'Pieces'), ('liters', 'Liters')
    ]
    base_unit = models.CharField(max_length=10, choices=BASE_UNIT_CHOICES, default='pieces')
    bulk_unit_name = models.CharField(max_length=100, blank=True, default='')
    items_per_bulk_unit = models.FloatField(default=1)
    current_stock = models.FloatField(
        default=0,
        help_text='Current stock quantity in base units'
    )
    reorder_threshold = models.FloatField(
        default=0,
        help_text='Minimum stock level in base units before reorder alert'
    )
    reorder_level = models.FloatField(default=0, help_text='Legacy alias for reorder threshold')
    archived = models.BooleanField(default=False, help_text='Soft delete flag')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    class Meta:
        ordering = ['name']
    
    def __str__(self):
        return f"{self.name} ({self.unit})"
    
    def is_low_stock(self):
        """Check if current stock is at or below reorder level"""
        return self.current_stock <= self.reorder_threshold
    
    def get_suggested_reorder_quantity(self):
        """Simple suggestion: reorder_level * 2"""
        return self.reorder_threshold * 2


class PendingStockAdjustment(models.Model):
    """Staff-submitted stock additions and material creations pending admin approval"""

    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('approved', 'Approved'),
        ('rejected', 'Rejected'),
    ]

    ADJUSTMENT_TYPE_CHOICES = [
        ('stock_addition', 'Stock Addition'),
        ('new_material', 'New Material'),
    ]

    adjustment_type = models.CharField(
        max_length=20,
        choices=ADJUSTMENT_TYPE_CHOICES,
        default='stock_addition',
        help_text='Type of adjustment: stock addition to existing material or creation of new material'
    )

    material = models.ForeignKey(
        Material,
        on_delete=models.CASCADE,
        related_name='pending_adjustments',
        null=True,
        blank=True,
        help_text='Existing material (for stock_addition type)'
    )

    # For new material submissions
    material_name = models.CharField(
        max_length=255,
        blank=True,
        null=True,
        help_text='Name for new material (for new_material type)'
    )
    material_category = models.CharField(
        max_length=50,
        choices=Material.CATEGORY_CHOICES,
        blank=True,
        null=True,
        help_text='Category for new material (for new_material type)'
    )
    material_unit = models.CharField(
        max_length=50,
        blank=True,
        null=True,
        help_text='Unit of measure for new material (for new_material type)'
    )
    reorder_level = models.IntegerField(
        default=0,
        help_text='Reorder level for new material (for new_material type)'
    )

    quantity = models.IntegerField(help_text='Quantity to add to stock')
    reason = models.TextField(help_text='Reason for adding stock or creating material')
    unit_cost = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
        help_text='Optional unit cost supplied with a restock request'
    )

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    submitted_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name='stock_adjustments_submitted')
    submitted_at = models.DateTimeField(auto_now_add=True)

    reviewed_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='stock_adjustments_reviewed')
    reviewed_at = models.DateTimeField(null=True, blank=True)
    rejection_reason = models.TextField(blank=True, null=True)

    class Meta:
        ordering = ['-submitted_at']

    def __str__(self):
        if self.adjustment_type == 'new_material':
            return f"New {self.material_name} ({self.status})"
        return f"{self.material.name} +{self.quantity} ({self.status})"

    def get_display_name(self):
        """Get material name for display"""
        if self.adjustment_type == 'new_material':
            return self.material_name
        return self.material.name if self.material else 'Unknown Material'


class MaterialUsage(models.Model):
    """Track when employees pick materials from inventory"""
    
    material = models.ForeignKey(Material, on_delete=models.CASCADE, related_name='usage_records')
    quantity_taken = models.IntegerField()
    taken_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name='materials_taken')
    taken_at = models.DateTimeField(auto_now_add=True)
    note = models.TextField(blank=True, null=True, help_text='Optional note about the material usage')
    
    # Track stock levels at the time of usage for audit purposes
    stock_before = models.IntegerField(help_text='Stock level before taking materials')
    stock_after = models.IntegerField(help_text='Stock level after taking materials')
    
    class Meta:
        ordering = ['-taken_at']
    
    def __str__(self):
        user_name = self.taken_by.get_full_name() or self.taken_by.username if self.taken_by else "Deleted User"
        return f"{user_name} took {self.quantity_taken} {self.material.unit} of {self.material.name}"


class Procurement(models.Model):
    """Purchase orders/records for materials from suppliers"""
    
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('delivered', 'Delivered'),
        ('cancelled', 'Cancelled'),
    ]
    
    material = models.ForeignKey(Material, on_delete=models.CASCADE, related_name='procurements')
    
    quantity_ordered = models.IntegerField()
    unit_cost = models.DecimalField(max_digits=10, decimal_places=2)
    total_cost = models.DecimalField(max_digits=12, decimal_places=2)  # computed and stored
    
    order_date = models.DateTimeField(default=timezone.now)
    delivery_date = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    cancellation_reason = models.TextField(blank=True, null=True)
    
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name='procurements_created')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    class Meta:
        ordering = ['-created_at']
    
    def __str__(self):
        return f"Procurement #{self.id} - {self.material.name} from {self.supplier_name}"
    
    def save(self, *args, **kwargs):
        # Always compute total_cost
        self.total_cost = self.quantity_ordered * self.unit_cost
        super().save(*args, **kwargs)


class JobMaterial(models.Model):
    """Materials consumed by a work order/job"""
    
    job = models.ForeignKey('Work', on_delete=models.CASCADE, related_name='job_materials')
    material = models.ForeignKey(Material, on_delete=models.CASCADE, related_name='job_usages')
    quantity_used = models.FloatField()
    
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name='job_materials_recorded')
    created_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        ordering = ['-created_at']
    
    def __str__(self):
        return f"{self.material.name} ({self.quantity_used}) used for {self.job.title}"


class StockMovement(models.Model):
    """Immutable audit log of all stock changes"""
    
    MOVEMENT_TYPE_CHOICES = [
        ('inflow', 'Inflow'),
        ('outflow', 'Outflow'),
    ]
    
    REFERENCE_TYPE_CHOICES = [
        ('procurement', 'Procurement'),
        ('job', 'Job Usage'),
        ('adjustment', 'Manual Adjustment'),
        ('material_usage', 'Material Pickup'),
    ]
    
    material = models.ForeignKey(Material, on_delete=models.CASCADE, related_name='stock_movements')
    movement_type = models.CharField(max_length=10, choices=MOVEMENT_TYPE_CHOICES)
    quantity = models.FloatField()
    reference_type = models.CharField(max_length=20, choices=REFERENCE_TYPE_CHOICES)
    reference_id = models.PositiveIntegerField(help_text='ID of procurement, job, adjustment, or material usage record')
    note = models.TextField(blank=True, null=True)
    
    created_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        ordering = ['-created_at']
    
    def __str__(self):
        return f"{self.movement_type.title()} - {self.material.name}: {self.quantity}"


class CustomerContact(models.Model):
    """
    Store customer contact information for marketing and promotional SMS.
    Automatically populated when a work is created with customer info.
    """
    name = models.CharField(max_length=255, help_text='Customer full name')
    phone = models.CharField(max_length=20, unique=True, help_text='Customer phone number (unique)')
    
    # Marketing preferences
    opted_out = models.BooleanField(
        default=False, 
        help_text='Customer has opted out of promotional messages'
    )
    
    # Tracking
    first_work_date = models.DateTimeField(
        auto_now_add=True, 
        help_text='Date when customer was first added'
    )
    last_work_date = models.DateTimeField(
        auto_now=True, 
        help_text='Date of most recent work'
    )
    total_works = models.IntegerField(
        default=0, 
        help_text='Total number of works for this customer'
    )
    total_spent = models.DecimalField(
        max_digits=12, 
        decimal_places=2, 
        default=0,
        help_text='Total amount spent by customer'
    )
    
    # Additional info
    notes = models.TextField(
        blank=True, 
        null=True, 
        help_text='Optional notes about this customer'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    class Meta:
        ordering = ['-last_work_date']
        verbose_name = 'Customer Contact'
        verbose_name_plural = 'Customer Contacts'
    
    def __str__(self):
        return f"{self.name} - {self.phone}"
    
    def can_receive_marketing(self):
        """Check if customer can receive marketing messages"""
        return not self.opted_out


class MarketingMessage(models.Model):
    """
    Template messages for marketing campaigns.
    Allows creating, saving, and reusing promotional messages.
    """
    title = models.CharField(
        max_length=200, 
        help_text='Internal name for this message template'
    )
    message = models.TextField(
        max_length=500,
        help_text='The promotional message content (max 500 characters)'
    )
    link_url = models.URLField(
        blank=True,
        null=True,
        max_length=500,
        help_text='Optional URL to include in the message'
    )
    link_text = models.CharField(
        max_length=100,
        blank=True,
        null=True,
        help_text='Text to display for the link (e.g., "Click here")'
    )
    
    # Metadata
    is_active = models.BooleanField(
        default=True,
        help_text='Whether this message template is active and available for use'
    )
    created_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='marketing_messages_created'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    # Usage tracking
    times_used = models.IntegerField(
        default=0,
        help_text='Number of times this message has been sent'
    )
    last_used = models.DateTimeField(
        null=True,
        blank=True,
        help_text='Date this message was last sent'
    )
    
    class Meta:
        ordering = ['-created_at']
        verbose_name = 'Marketing Message'
        verbose_name_plural = 'Marketing Messages'
    
    def __str__(self):
        return self.title
    
    def get_full_message(self):
        """Return the complete message with link if provided"""
        message = self.message
        if self.link_url:
            link_display = self.link_text if self.link_text else self.link_url
            message += f"\n\n{link_display}: {self.link_url}"
        return message
    
    def increment_usage(self):
        """Increment usage count and update last used timestamp"""
        from django.utils import timezone
        self.times_used += 1
        self.last_used = timezone.now()
        self.save(update_fields=['times_used', 'last_used'])


class Notification(models.Model):
    """Real-time notifications for work and inventory updates"""

    # Types that need someone to act. Others (work completed/reopened, material
    # pickup) are no longer created and are hidden from the API for older rows.
    ACTIONABLE_TYPES = [
        'new_work',
        'low_stock',
        'material_request',
        'procurement_created',
        'procurement_delivered',
        'stock_adjustment_approved',
        'stock_adjustment_rejected',
    ]
    
    NOTIFICATION_TYPES = [
        # Work notifications
        ('new_work', 'New Work'),
        ('work_reopened', 'Work Reopened'),
        ('work_completed', 'Work Completed'),

        # Inventory notifications
        ('low_stock', 'Low Stock Alert'),
        ('material_request', 'Material Request'),
        ('procurement_created', 'Procurement Created'),
        ('procurement_delivered', 'Procurement Delivered'),
        ('material_pickup', 'Material Pickup'),
        ('stock_adjustment_approved', 'Stock Adjustment Approved'),
        ('stock_adjustment_rejected', 'Stock Adjustment Rejected'),
    ]
    
    recipient = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='notifications'
    )
    notification_type = models.CharField(
        max_length=30,
        choices=NOTIFICATION_TYPES
    )
    title = models.CharField(max_length=255)
    message = models.TextField()
    
    # Related objects (optional - depends on notification type)
    work_order = models.ForeignKey(
        Work,
        on_delete=models.CASCADE,
        related_name='notifications',
        null=True,
        blank=True
    )
    material = models.ForeignKey(
        Material,
        on_delete=models.CASCADE,
        related_name='notifications',
        null=True,
        blank=True
    )
    procurement = models.ForeignKey(
        Procurement,
        on_delete=models.CASCADE,
        related_name='notifications',
        null=True,
        blank=True
    )
    
    is_read = models.BooleanField(default=False)
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['recipient', '-created_at']),
            models.Index(fields=['recipient', 'is_read']),
        ]
    
    def __str__(self):
        return f"{self.notification_type} - {self.recipient.username}"
    
    def mark_as_read(self):
        """Mark notification as read"""
        if not self.is_read:
            from django.utils import timezone
            self.is_read = True
            self.read_at = timezone.now()
            self.save(update_fields=['is_read', 'read_at'])


class SMSLog(models.Model):
    """One Teleconic send request (one message to one or many recipients)."""
    KIND_MARKETING = 'marketing'
    KIND_COMPLETION = 'work_completion'
    KIND_DEBT_REMINDER = 'debt_reminder'
    KIND_OTHER = 'other'
    KIND_CHOICES = [
        (KIND_MARKETING, 'Marketing'),
        (KIND_COMPLETION, 'Work completion'),
        (KIND_DEBT_REMINDER, 'Debt reminder'),
        (KIND_OTHER, 'Other'),
    ]
    STATUS_PENDING = 'pending'
    STATUS_QUEUED = 'queued'
    STATUS_FAILED = 'failed'
    STATUS_CHOICES = [
        (STATUS_PENDING, 'Pending'),
        (STATUS_QUEUED, 'Queued at Teleconic'),
        (STATUS_FAILED, 'Failed'),
    ]

    kind = models.CharField(max_length=20, choices=KIND_CHOICES)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_PENDING)
    message = models.TextField()
    recipients = models.TextField(help_text='Comma-separated phone numbers')
    recipients_count = models.PositiveIntegerField(default=0)
    queued_count = models.PositiveIntegerField(default=0)
    idempotency_key = models.CharField(max_length=255, unique=True)
    request_id = models.CharField(max_length=100, blank=True, default='')
    error = models.TextField(blank=True, default='')
    work = models.ForeignKey(Work, on_delete=models.SET_NULL, null=True, blank=True, related_name='sms_logs')
    marketing_message = models.ForeignKey(
        MarketingMessage, on_delete=models.SET_NULL, null=True, blank=True, related_name='sms_logs'
    )
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='sms_sent')
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [models.Index(fields=['kind', '-created_at'])]

    def __str__(self):
        return f"{self.get_kind_display()} SMS to {self.recipients_count} ({self.status})"


class SMSTemplate(models.Model):
    """Admin-editable wording for the automatic customer SMS. Placeholders use {name} syntax."""
    KIND_CHOICES = [
        ('work_completion', 'Work completion'),
        ('debt_reminder', 'Debt reminder'),
    ]
    kind = models.CharField(max_length=20, choices=KIND_CHOICES, unique=True)
    body = models.TextField(max_length=1600)
    is_enabled = models.BooleanField(default=True)
    updated_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.get_kind_display()
