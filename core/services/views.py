from rest_framework import viewsets, permissions, status
from rest_framework.response import Response
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.views import APIView
from rest_framework.exceptions import ValidationError, PermissionDenied
from rest_framework.parsers import MultiPartParser, FormParser
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Sum, Count, Q, F, Value, DecimalField
from django.db.models.functions import Coalesce
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from decimal import Decimal
from .models import (
    SMSLog, SMSTemplate, Stream,
    Work, Payment, EmployeeProfile, JobCategory, WorkFile,
    DailySalesReport, DailySalesReportItem, SalesReportNote, DailyExpense,
    Material, PendingStockAdjustment, Procurement, JobMaterial, StockMovement, MaterialUsage,
    CustomerContact, MarketingMessage, Notification, CreditWriteOff
)
from .serializers import (
    SMSLogSerializer, StreamSerializer,
    WorkSerializer, PaymentSerializer, EmployeeProfileSerializer, 
    JobCategorySerializer, WorkFileSerializer, WorkCreateSerializer, WorkFileUploadSerializer,
    UserActivitySerializer, JobCategorySelectSerializer, WorkSelectSerializer,
    DailySalesReportSerializer, DailySalesReportCreateSerializer, DailySalesReportItemSerializer,
    SalesReportNoteSerializer, DailyExpenseSerializer,
    MaterialSerializer, PendingStockAdjustmentSerializer, ProcurementSerializer, ProcurementDeliverySerializer,
    JobMaterialSerializer, JobMaterialCreateSerializer, StockMovementSerializer,
    StockAdjustmentSerializer, MaterialStatsSerializer, MaterialUsageSerializer,
    CustomerContactSerializer, MarketingMessageSerializer, NotificationSerializer
)
from .permissions import (
    IsOwnerOrAdminForUnsafeMethods, IsManagerOrStaffReadOnly, 
    IsProcurementManager, IsStockManager
)
from .procurement_services import ProcurementService
from rest_framework import permissions as drf_permissions
from .serializers import WorkerSerializer

User = get_user_model()


def is_admin_user(user):
    return bool(user and user.is_authenticated and (user.is_staff or getattr(user, 'is_admin', False)))


def enforce_worker_feature_access(request, feature):
    user = request.user
    if is_admin_user(user):
        return
    if not user or not user.is_authenticated or not getattr(user, 'is_worker', False):
        raise PermissionDenied('You do not have permission to access this resource')
    if not user.has_worker_permission(feature):
        raise PermissionDenied(f'Your assigned role does not allow access to {feature}')


class IsAdminOrReadOnly(permissions.BasePermission):
    """Anyone signed in can read; only admins can change."""

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        return request.method in permissions.SAFE_METHODS or is_admin_user(request.user)


class StreamViewSet(viewsets.ModelViewSet):
    """
    Business lines. Everyone signed in can list them (for tabs, chips and filters);
    only admins create, rename, recolor, reorder or (de)activate them.
    A stream with categories or records cannot be deleted, only deactivated.
    """
    serializer_class = StreamSerializer
    permission_classes = [IsAdminOrReadOnly]
    pagination_class = None

    def get_queryset(self):
        queryset = Stream.objects.annotate(categories_count=Count('categories', distinct=True))
        active = self.request.query_params.get('active')
        if active is not None:
            queryset = queryset.filter(is_active=active.lower() in ('1', 'true', 'yes'))
        return queryset.order_by('display_order', 'name')

    def destroy(self, request, *args, **kwargs):
        stream = self.get_object()
        if stream.has_records():
            return Response(
                {'error': 'This stream has categories or records. Deactivate it instead of deleting it.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return super().destroy(request, *args, **kwargs)


class JobCategoryViewSet(viewsets.ModelViewSet):
    """ViewSet for managing job categories"""
    queryset = JobCategory.objects.filter(is_active=True)
    serializer_class = JobCategorySerializer
    permission_classes = [IsOwnerOrAdminForUnsafeMethods]

    def perform_create(self, serializer):
        user = self.request.user if self.request and self.request.user and self.request.user.is_authenticated else None
        serializer.save(created_by=user)

    @action(detail=False, methods=['get'])
    def select_options(self, request):
        """Lightweight endpoint for category dropdown options. `?stream=<id>` limits them to one stream."""
        categories = JobCategory.objects.filter(is_active=True).select_related(
            'stream', 'material', 'default_material'
        ).order_by('stream__display_order', 'stream__name', 'name')
        stream = request.query_params.get('stream')
        if stream:
            if not stream.isdigit():
                return Response({'stream': 'Must be a stream id.'}, status=status.HTTP_400_BAD_REQUEST)
            categories = categories.filter(stream_id=int(stream))
        serializer = JobCategorySelectSerializer(categories, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=['post'])
    def toggle_active(self, request, pk=None):
        """Toggle active status of a category"""
        try:
            category = self.get_object()
            category.is_active = not category.is_active
            category.save()
            serializer = JobCategorySerializer(category)
            return Response(serializer.data)
        except JobCategory.DoesNotExist:
            return Response({'error': 'Category not found'}, status=404)


class WorkViewSet(viewsets.ModelViewSet):
    """
    Works are shared: everyone with works access sees and progresses every work, not
    only the ones they created. Editing a work's details or reassigning it stays with
    its worker or an admin; deleting is admin only.
    """
    queryset = Work.objects.all().select_related('category', 'worker', 'stream').prefetch_related('files')
    serializer_class = WorkSerializer
    permission_classes = [IsOwnerOrAdminForUnsafeMethods]
    # Any worker with works access may do these on any work (see IsOwnerOrAdminForUnsafeMethods).
    shared_actions = {'mark_completed', 'reopen_work', 'clear_credit'}

    def _is_admin_user(self):
        user = self.request.user
        return is_admin_user(user)

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'works')

    def get_queryset(self):
        from django.utils import timezone
        from datetime import timedelta
        
        queryset = super().get_queryset()
        stream = self.request.query_params.get('stream')
        if stream and stream != 'all':
            queryset = queryset.filter(stream_id=stream)
        
        # Filter by type: daily or archive
        work_type = self.request.query_params.get('type', 'daily')
        today = timezone.now().date()
        
        if work_type == 'archive':
            # Archive: only completed works
            queryset = queryset.filter(completed=True).order_by('-completed_at')
        elif work_type == 'daily':
            # Daily: today's works + incomplete works from before today
            queryset = queryset.filter(
                Q(created_at__date=today) |  # Works created today
                Q(created_at__date__lt=today, completed=False)  # Incomplete works from before today
            ).order_by('-created_at')
        
        return queryset

    def get_serializer_class(self):
        if self.action == 'create':
            return WorkCreateSerializer
        return WorkSerializer

    def perform_create(self, serializer):
        # Set the worker to request.user if they are authenticated and marked as worker
        user = self.request.user if self.request and self.request.user and self.request.user.is_authenticated else None

        mark_as_paid = serializer.validated_data.pop('mark_as_paid', False)
        payment_method = serializer.validated_data.pop('payment_method', None)
        payment_tracking_number = serializer.validated_data.pop('payment_tracking_number', None)
        payment_note = serializer.validated_data.pop('payment_note', None)
        amount_paid = serializer.validated_data.pop('amount_paid', Decimal('0'))
        serializer.validated_data.pop('mark_as_paid', False)
        
        with transaction.atomic():
            if user is not None:
                work = serializer.save(worker=user)
            else:
                work = serializer.save()

            ProcurementService.record_work_material_usage(work, user=user)

            if amount_paid > 0:
                Payment.objects.create(
                    work=work,
                    amount=amount_paid,
                    method=payment_method,
                    tracking_number=payment_tracking_number or '',
                    note=payment_note or 'Payment recorded at work creation',
                    processed_by=user,
                )

    @action(detail=False, methods=['get'])
    def select_options(self, request):
        """Lightweight endpoint for work dropdown options - excludes fully paid works by default"""
        # Check if we should include fully paid works (admin use case)
        include_fully_paid = request.query_params.get('include_fully_paid', '').lower() in ['true', '1', 'yes']
        
        # Get all works with payment totals calculated
        works = Work.objects.filter(
            Q(is_credit=False) | Q(credit_cleared=True)
        ).annotate(
            total_payments=Coalesce(
                Sum('payments__amount'),
                Value(0),
                output_field=DecimalField(max_digits=10, decimal_places=2),
            )
        )

        
        # Exclude fully paid works unless explicitly requested
        if not include_fully_paid:
            works = works.exclude(total_payments__gte=F('price'))
        
        serializer = WorkSelectSerializer(works, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def by_category(self, request):
        """Get works grouped by category"""
        category_id = request.query_params.get('category_id')
        works = Work.objects.all()
        if category_id:
            works = works.filter(category_id=category_id)
        
        serializer = WorkSerializer(works, many=True, context={'request': request})
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def pending(self, request):
        """Get all pending/incomplete works"""
        works = Work.objects.filter(completed=False).select_related('category', 'worker')
        serializer = WorkSerializer(works, many=True, context={'request': request})
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def unpaid_works(self, request):
        """Get all works with outstanding payments for payment processing"""
        # Get works where total payments < work price (or no payments at all)
        works = Work.objects.select_related('category').filter(
            Q(is_credit=False) | Q(credit_cleared=True)
        ).annotate(
            total_payments=Coalesce(
                Sum('payments__amount'),
                Value(0),
                output_field=DecimalField(max_digits=10, decimal_places=2),
            )
        ).filter(
            total_payments__lt=F('price')
        )

        
        serializer = WorkSelectSerializer(works, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def credit_works(self, request):
        """Get credit works with outstanding balances, with status filtering."""
        status_filter = request.query_params.get('status', 'uncleared').lower()

        queryset = Work.objects.select_related('category', 'worker').filter(
            is_credit=True
        ).annotate(
            total_payments=Coalesce(
                Sum('payments__amount'),
                Value(0),
                output_field=DecimalField(max_digits=10, decimal_places=2),
            )
        ).filter(
            total_payments__lt=F('price')
        )


        if status_filter == 'cleared':
            queryset = queryset.filter(credit_cleared=True)
        elif status_filter == 'all':
            pass
        else:
            queryset = queryset.filter(credit_cleared=False)

        serializer = WorkSerializer(queryset, many=True, context={'request': request})
        return Response(serializer.data)

    @action(detail=True, methods=['post'])
    def clear_credit(self, request, pk=None):
        """Mark a credit work as cleared so it can be paid through payments."""
        work = self.get_object()

        if not work.is_credit:
            return Response({'error': 'Only credit works can be cleared'}, status=status.HTTP_400_BAD_REQUEST)
        if work.credit_cleared:
            return Response({'error': 'This credit work is already cleared'}, status=status.HTTP_400_BAD_REQUEST)
        # Credit can only be cleared once payments (or an admin write-off) cover it.
        # Clearing without payment is not allowed; admins use payments/write_off_credit.
        if work.get_credit_balance() > Decimal('0'):
            return Response(
                {'error': 'Credit can only be cleared when payments cover the full balance'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        work.credit_cleared = True
        work.credit_cleared_at = timezone.now()
        work.save(update_fields=['credit_cleared', 'credit_cleared_at'])
        serializer = WorkSerializer(work, context={'request': request})
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def mark_completed(self, request, pk=None):
        """Mark work as completed"""
        try:
            work = self.get_object()
            work.completed = True
            work.save()  # This will auto-set completed_at due to model save method
            serializer = WorkSerializer(work, context={'request': request})
            return Response(serializer.data)
        except Work.DoesNotExist:
            return Response({'error': 'Work not found'}, status=404)

    @action(detail=True, methods=['post'])
    def reopen_work(self, request, pk=None):
        """Reopen a completed work for corrections"""
        try:
            work = self.get_object()
            work.completed = False
            work.save()  # This will auto-set completed_at to None due to model save method
            serializer = WorkSerializer(work, context={'request': request})
            return Response(serializer.data)
        except Work.DoesNotExist:
            return Response({'error': 'Work not found'}, status=404)

    @action(detail=True, methods=['post'])
    def assign_worker(self, request, pk=None):
        """Assign work to a worker"""
        try:
            work = self.get_object()
            worker_id = request.data.get('worker_id')
            
            if worker_id:
                try:
                    worker = User.objects.get(id=worker_id, is_worker=True)
                    work.worker = worker
                    work.save()
                    serializer = WorkSerializer(work, context={'request': request})
                    return Response(serializer.data)
                except User.DoesNotExist:
                    return Response({'error': 'Worker not found'}, status=404)
            else:
                # Unassign worker
                work.worker = None
                work.save()
                serializer = WorkSerializer(work, context={'request': request})
                return Response(serializer.data)
                
        except Work.DoesNotExist:
            return Response({'error': 'Work not found'}, status=404)
    
    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def record_material_usage(self, request, pk=None):
        """Record materials used for this job/work"""
        return Response(
            {'error': 'Manual material usage is deprecated. Material is deducted when the work is created.'},
            status=status.HTTP_410_GONE
        )
    
    @action(detail=True, methods=['get'])
    def materials(self, request, pk=None):
        """Get materials used for this job/work"""
        work = self.get_object()
        job_materials = work.job_materials.select_related('material', 'created_by')
        serializer = JobMaterialSerializer(job_materials, many=True, context={'request': request})
        return Response(serializer.data)


class WorkFileViewSet(viewsets.ModelViewSet):
    """ViewSet for managing work file attachments"""
    queryset = WorkFile.objects.all()
    serializer_class = WorkFileSerializer
    parser_classes = (MultiPartParser, FormParser)
    permission_classes = [IsOwnerOrAdminForUnsafeMethods]

    def get_queryset(self):
        # Filter by work if work_id is provided
        work_id = self.request.query_params.get('work_id')
        if work_id:
            return WorkFile.objects.filter(work_id=work_id)
        return WorkFile.objects.all()

    def get_serializer_class(self):
        if self.action == 'create':
            return WorkFileUploadSerializer
        return WorkFileSerializer

    def create(self, request, *args, **kwargs):
        work_id = request.data.get('work_id')
        
        if not work_id:
            return Response({'error': 'work_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        
        try:
            work = Work.objects.get(id=work_id)
        except Work.DoesNotExist:
            return Response({'error': 'Work not found'}, status=status.HTTP_404_NOT_FOUND)

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        
        # Save with work and uploaded_by
        file_instance = serializer.save(
            work=work,
            uploaded_by=request.user if request.user.is_authenticated else None
        )
        
        # Return full file details
        response_serializer = WorkFileSerializer(file_instance, context={'request': request})
        return Response(response_serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    def bulk_upload(self, request):
        """Upload multiple files at once"""
        work_id = request.data.get('work_id')
        files = request.FILES.getlist('files')
        
        if not work_id:
            return Response({'error': 'work_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        
        if not files:
            return Response({'error': 'No files provided'}, status=status.HTTP_400_BAD_REQUEST)
        
        try:
            work = Work.objects.get(id=work_id)
        except Work.DoesNotExist:
            return Response({'error': 'Work not found'}, status=status.HTTP_404_NOT_FOUND)

        uploaded_files = []
        errors = []

        for file_obj in files:
            serializer = WorkFileUploadSerializer(data={'file': file_obj})
            if serializer.is_valid():
                file_instance = serializer.save(
                    work=work,
                    uploaded_by=request.user if request.user.is_authenticated else None
                )
                uploaded_files.append(file_instance)
            else:
                errors.append({
                    'file': file_obj.name,
                    'errors': serializer.errors
                })

        # Prepare response
        response_data = {
            'uploaded': WorkFileSerializer(uploaded_files, many=True, context={'request': request}).data,
            'errors': errors
        }

        if errors:
            return Response(response_data, status=status.HTTP_207_MULTI_STATUS)
        else:
            return Response(response_data, status=status.HTTP_201_CREATED)


class PaymentViewSet(viewsets.ModelViewSet):
    """Payments: processed_by is set automatically. Non-staff users cannot update or delete payments.

    If an employee makes an error, they should create another Payment with a `note` explaining corrections.
    """
    queryset = Payment.objects.all().select_related('work', 'stream')
    serializer_class = PaymentSerializer
    permission_classes = [IsOwnerOrAdminForUnsafeMethods]

    def _is_admin_user(self):
        user = self.request.user
        return is_admin_user(user)

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'payments')

    def get_queryset(self):
        queryset = super().get_queryset().order_by('-paid_at', '-id')
        stream = self.request.query_params.get('stream')
        if stream and stream != 'all':
            queryset = queryset.filter(stream_id=stream)
        # Everyone with payments access sees all payments.
        return queryset

    def perform_create(self, serializer):
        # tie payment to the employee creating the record
        user = self.request.user if self.request and self.request.user and self.request.user.is_authenticated else None
        work = serializer.validated_data.get('work')
        auto_clear_credit = serializer.validated_data.pop('auto_clear_credit', False)
        with transaction.atomic():
            serializer.save(processed_by=user)
            if auto_clear_credit and work and work.is_credit and not work.credit_cleared:
                if work.get_credit_balance() <= Decimal('0'):
                    work.credit_cleared = True
                    work.credit_cleared_at = timezone.now()
                    work.save(update_fields=['credit_cleared', 'credit_cleared_at'])

    @action(detail=False, methods=['post'])
    def send_debt_reminder(self, request):
        """Send the customer an SMS reminder for a credit balance now."""
        from authentication.sms_backends import is_valid_phone
        from .sms_service import send_debt_reminder

        work = get_object_or_404(Work, pk=request.data.get('work'))
        if not work.is_credit or work.get_credit_balance() <= 0:
            return Response({'error': 'This work has no credit balance owed'}, status=status.HTTP_400_BAD_REQUEST)
        if not is_valid_phone(work.customer_phone):
            return Response({'error': 'This customer has no valid phone number'}, status=status.HTTP_400_BAD_REQUEST)
        message = (request.data.get('message') or '').strip()
        if len(message) > 1600:
            return Response({'error': 'Message cannot be longer than 1600 characters'}, status=status.HTTP_400_BAD_REQUEST)
        log = send_debt_reminder(
            work, user=request.user, message=message or None,
            idempotency_key=request.data.get('idempotency_key') or None,
        )
        return sms_log_response(log)

    @action(detail=False, methods=['get'])
    def debt_reminder_preview(self, request):
        """The reminder text that would be sent for a credit work, for editing before sending."""
        from .sms_service import build_debt_reminder_message

        work = get_object_or_404(Work, pk=request.query_params.get('work'))
        return Response({
            'work': work.id,
            'phone': work.customer_phone,
            'message': build_debt_reminder_message(work),
        })

    @action(detail=False, methods=['get'])
    def credit_owed(self, request):
        """
        Credit works with what the customer owes, for the Payments > Credit owed tab.
        ?status=pending (default, not yet cleared) | cleared | all
        """
        from django.db.models import OuterRef, Subquery
        status_filter = request.query_params.get('status', 'pending').lower()

        paid_sq = (
            Payment.objects.filter(work=OuterRef('pk')).values('work')
            .annotate(total=Sum('amount')).values('total')
        )
        written_sq = (
            CreditWriteOff.objects.filter(work=OuterRef('pk')).values('work')
            .annotate(total=Sum('amount')).values('total')
        )
        money = DecimalField(max_digits=12, decimal_places=2)
        works = Work.objects.filter(is_credit=True).select_related('stream').annotate(
            paid_total=Coalesce(Subquery(paid_sq, output_field=money), Value(0), output_field=money),
            written_off_total=Coalesce(Subquery(written_sq, output_field=money), Value(0), output_field=money),
        ).order_by('created_at')
        # One shared list across streams; optionally narrowed to one stream.
        stream_param = request.query_params.get('stream')
        if stream_param and stream_param != 'all':
            works = works.filter(stream_id=stream_param)


        today = timezone.localdate()
        rows = []
        for w in works:
            balance = max(w.price - w.paid_total - w.written_off_total, Decimal('0'))
            # "Cleared" means nothing is owed. Works cleared with the old button while a
            # balance remained (before this change) are still owed, so they stay Pending /
            # Partly paid until paid or written off.
            if balance <= 0:
                credit_status = 'cleared'
            elif w.paid_total > 0:
                credit_status = 'partly_paid'
            else:
                credit_status = 'pending'
            if status_filter == 'cleared' and credit_status != 'cleared':
                continue
            if status_filter not in ('cleared', 'all') and credit_status == 'cleared':
                continue
            is_settled = credit_status == 'cleared'
            end_date = timezone.localtime(w.credit_cleared_at).date() if (is_settled and w.credit_cleared_at) else today
            rows.append({
                'id': w.id,
                'title': w.title,
                'stream': w.stream_id,
                'stream_name': w.stream.name,
                'stream_color': w.stream.color,
                'customer_name': w.customer_name,
                'customer_phone': w.customer_phone,
                'price': w.price,
                'amount_paid': w.paid_total,
                'written_off': w.written_off_total,
                'balance': balance,
                'credit_status': credit_status,
                # Paid in full but saved without auto-clear: can be cleared without writing off.
                'needs_clearing': balance <= 0 and not w.credit_cleared,
                'credit_cleared_at': w.credit_cleared_at,
                'due_date': w.due_date,
                'last_reminder_sent_at': w.last_reminder_sent_at,
                'reminder_count': w.reminder_count,
                'is_overdue': bool(w.due_date and balance > 0 and w.due_date < today),
                'created_at': w.created_at,
                'days_outstanding': (end_date - timezone.localtime(w.created_at).date()).days,
            })
        return Response(rows)

    @action(detail=False, methods=['post'])
    def clear_paid_credit(self, request):
        """
        Clear a credit work whose payments already cover the full balance (payment
        recorded with auto-clear off). Payments access is enough; nothing is written off.
        """
        work = get_object_or_404(Work, pk=request.data.get('work'))
        if not work.is_credit:
            return Response({'work': 'Only credit works can be cleared'}, status=status.HTTP_400_BAD_REQUEST)
        if work.get_credit_balance() > Decimal('0'):
            return Response(
                {'work': 'Credit can only be cleared when payments cover the full balance'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not work.credit_cleared:
            work.credit_cleared = True
            work.credit_cleared_at = timezone.now()
            work.save(update_fields=['credit_cleared', 'credit_cleared_at'])
        return Response({'work': work.id, 'credit_cleared': True})

    @action(detail=False, methods=['get'])
    def payable_works(self, request):
        """
        Works that can take a payment from the "New payment" form. Same rules as
        works/unpaid_works, but under payments access so cashier-only staff can use it.
        Credit works are paid from the "Credit owed" tab, and written-off works are excluded.
        """
        works = Work.objects.select_related('category').filter(
            Q(is_credit=False) | Q(credit_cleared=True)
        ).exclude(credit_write_offs__isnull=False).annotate(
            total_payments=Coalesce(
                Sum('payments__amount'),
                Value(0),
                output_field=DecimalField(max_digits=10, decimal_places=2),
            )
        ).filter(total_payments__lt=F('price'))


        return Response(WorkSelectSerializer(works, many=True).data)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAdminUser])
    def write_off_credit(self, request):
        """
        Admin only: write off the remaining balance on a credit work and clear it.
        Recorded as a CreditWriteOff, not a Payment, so it is never counted as cash received.
        """
        work = get_object_or_404(Work, pk=request.data.get('work'))
        note = (request.data.get('note') or '').strip()
        if not note:
            return Response({'note': 'A note is required to write off a balance'}, status=status.HTTP_400_BAD_REQUEST)
        if not work.is_credit:
            return Response({'work': 'Only credit works can be written off'}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            balance = work.get_credit_balance()
            if balance <= 0:
                return Response({'work': 'Nothing is owed on this work'}, status=status.HTTP_400_BAD_REQUEST)
            write_off = CreditWriteOff.objects.create(
                work=work, amount=balance, note=note, created_by=request.user
            )
            work.credit_cleared = True
            work.credit_cleared_at = timezone.now()
            work.save(update_fields=['credit_cleared', 'credit_cleared_at'])

        return Response({
            'work': work.id,
            'written_off': balance,
            'write_off_id': write_off.id,
            'stream': write_off.stream_id,
            'note': note,
        })


class EmployeeProfileViewSet(viewsets.ModelViewSet):
    queryset = EmployeeProfile.objects.all()
    serializer_class = EmployeeProfileSerializer


class WorkerViewSet(viewsets.ModelViewSet):
    """Admin-only worker management (list and role updates)."""
    queryset = User.objects.filter(is_worker=True)
    serializer_class = WorkerSerializer
    permission_classes = [drf_permissions.IsAdminUser]
    http_method_names = ['get', 'patch', 'delete', 'head', 'options']

    @action(detail=False, methods=['get'])
    def role_options(self, request):
        options = [{'value': value, 'label': label} for value, label in User.WORKER_ROLE_CHOICES]
        return Response(options)

    def destroy(self, request, *args, **kwargs):
        worker = self.get_object()
        if worker == request.user:
            raise ValidationError({'detail': 'You cannot delete your own account'})
        return super().destroy(request, *args, **kwargs)


class UserViewSet(viewsets.ReadOnlyModelViewSet):
    """For listing users and fetching activity per user."""
    queryset = User.objects.all()
    serializer_class = UserActivitySerializer

    @action(detail=True, methods=["get"])
    def activity(self, request, pk=None):
        """Custom endpoint to fetch all works & payments tied to this user."""
        user = self.get_object()
        serializer = UserActivitySerializer(user, context={'request': request})
        return Response(serializer.data)


def _stream_param(request):
    """Selected stream id from ?stream=, or None for All."""
    value = request.query_params.get('stream')
    if not value or value == 'all':
        return None
    try:
        return int(value)
    except ValueError:
        raise ValidationError({'stream': 'Invalid stream'})


def stream_breakdown(works=None, payments=None, expenses=None):
    """
    Works, payments received, expenses and net per stream, plus Shared expenses and the
    combined total. Optional querysets narrow the inputs (e.g. to a date range).
    """
    works = Work.objects.all() if works is None else works
    payments = Payment.objects.all() if payments is None else payments
    expenses = DailyExpense.objects.all() if expenses is None else expenses

    work_counts = dict(works.values('stream').annotate(n=Count('id')).values_list('stream', 'n'))
    paid = dict(payments.values('stream').annotate(t=Sum('amount')).values_list('stream', 't'))
    spent = dict(expenses.values('stream').annotate(t=Sum('amount')).values_list('stream', 't'))
    shared = spent.pop(None, None) or Decimal('0')

    used = set(work_counts) | set(paid) | set(spent)
    rows = []
    for stream in Stream.objects.filter(Q(is_active=True) | Q(id__in=used)).order_by('display_order', 'name'):
        payments_total = paid.get(stream.id) or Decimal('0')
        expenses_total = spent.get(stream.id) or Decimal('0')
        rows.append({
            'stream': stream.id, 'stream_name': stream.name, 'stream_color': stream.color,
            'is_active': stream.is_active, 'works': work_counts.get(stream.id, 0),
            'payments_received': payments_total, 'expenses': expenses_total,
            'net': payments_total - expenses_total,
        })
    total_payments = sum((r['payments_received'] for r in rows), Decimal('0'))
    total_expenses = sum((r['expenses'] for r in rows), Decimal('0')) + shared
    return {
        'streams': rows,
        'shared_expenses': shared,
        'combined': {
            'works': sum(r['works'] for r in rows),
            'payments_received': total_payments,
            'expenses': total_expenses,
            'net': total_payments - total_expenses,
        },
    }


class AdminDashboardView(APIView):
    """Admin insights. ?stream=<id> narrows every figure to one stream; by_stream always covers all."""
    permission_classes = [permissions.IsAdminUser]

    def get(self, request):
        stream_id = _stream_param(request)
        works = Work.objects.all()
        payments = Payment.objects.all()
        work_filter = Q()
        payment_filter = Q()
        if stream_id:
            works = works.filter(stream_id=stream_id)
            payments = payments.filter(stream_id=stream_id)
            work_filter = Q(works__stream_id=stream_id)
            payment_filter = Q(payments_processed__stream_id=stream_id)

        total_works = works.count()
        completed_works = works.filter(completed=True).count()
        pending_works = works.filter(completed=False).count()
        total_payment_transactions = payments.count()
        total_revenue = payments.aggregate(total=Sum('amount'))['total'] or 0
        categories = JobCategory.objects.filter(is_active=True)
        if stream_id:
            # Categories in the stream now, or with works recorded under it.
            categories = categories.filter(Q(stream_id=stream_id) | Q(works__stream_id=stream_id)).distinct()
        total_categories = categories.count()

        works_by_category = (
            categories.annotate(works_count=Count('works', filter=work_filter, distinct=True))
            .values('id', 'name', 'color', 'works_count')
        )

        payments_by_employee = (
            User.objects.filter(payments_processed__isnull=False, **(
                {'payments_processed__stream_id': stream_id} if stream_id else {}))
            .distinct()
            .annotate(
                payments_count=Count('payments_processed', filter=payment_filter, distinct=True),
                payments_total=Sum('payments_processed__amount', filter=payment_filter),
            )
            .values('id', 'username', 'email', 'payments_count', 'payments_total')
        )

        employee_work_filter = Q(works_done__stream_id=stream_id) if stream_id else Q()
        works_by_employee = (
            User.objects.filter(works_done__isnull=False, **(
                {'works_done__stream_id': stream_id} if stream_id else {}))
            .distinct()
            .annotate(
                works_count=Count('works_done', filter=employee_work_filter, distinct=True),
                completed_works=Count('works_done', filter=employee_work_filter & Q(works_done__completed=True),
                                      distinct=True),
            )
            .values('id', 'username', 'email', 'works_count', 'completed_works')
        )

        unique_customers = works.values('customer_name').distinct().count()

        data = {
            'stream': stream_id,
            'total_customers': unique_customers,
            'total_works': total_works,
            'completed_works': completed_works,
            'pending_works': pending_works,
            'total_payment_transactions': total_payment_transactions,
            'total_payments': total_payment_transactions,  # Keep for backward compatibility
            'total_revenue': total_revenue,
            'total_categories': total_categories,
            'works_by_category': list(works_by_category),
            'payments_by_employee': list(payments_by_employee),
            'works_by_employee': list(works_by_employee),
            'by_stream': stream_breakdown(),
        }
        return Response(data)


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def daily_summary(request):
    """Overview figures. ?stream=<id> narrows every figure to one stream."""
    enforce_worker_feature_access(request, 'works')
    today = timezone.localdate()
    stream_id = _stream_param(request)
    works = Work.objects.all()
    payments = Payment.objects.all()
    files = WorkFile.objects.all()
    if stream_id:
        works = works.filter(stream_id=stream_id)
        payments = payments.filter(stream_id=stream_id)
        files = files.filter(work__stream_id=stream_id)
    
    total_works_done = works.filter(created_at__date=today, completed=True).count()
    incomplete_works = works.filter(completed=False).count()
    new_works_today = works.filter(created_at__date=today).count()
    
    # Revenue = payments RECEIVED today (by payment date), matching sales reports.
    # Credit paid later counts on the day the money came in, not the day the work was created.
    revenue_today = payments.filter(paid_at__date=today).aggregate(total=Sum('amount'))['total'] or 0
    
    files_uploaded_today = files.filter(uploaded_at__date=today).count()
    
    # Count unique customers with works today
    customers_today = works.filter(created_at__date=today).values('customer_name').distinct().count()
    
    total_revenue_all_time = payments.aggregate(total=Sum('amount'))['total'] or 0
    
    # This month's revenue = payments received this month (by payment date).
    month_start = today.replace(day=1)
    revenue_this_month = payments.filter(
        paid_at__date__gte=month_start,
        paid_at__date__lte=today,
    ).aggregate(total=Sum('amount'))['total'] or 0
    
    return Response({
        'date': str(today),
        'stream': stream_id,
        'total_works_done': total_works_done,
        'incomplete_works': incomplete_works,
        'new_works_today': new_works_today,
        'revenue_today': float(revenue_today),
        'files_uploaded_today': files_uploaded_today,
        # Additional fields for WorkAnalytics compatibility
        'works_count': new_works_today,
        'total_revenue': float(total_revenue_all_time),
        'revenue_this_month': float(revenue_this_month),
        'customers_count': customers_today,
    })


# Customer summary removed - Customer model no longer exists
# Customer info is now stored directly on Work model (customer_name, customer_phone)


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def work_statistics(request):
    """Get work statistics by category and status. ?stream=<id> narrows to one stream."""
    enforce_worker_feature_access(request, 'works')
    stream_id = _stream_param(request)
    works = Work.objects.all()
    categories = JobCategory.objects.filter(is_active=True)
    work_q = Q()
    if stream_id:
        works = works.filter(stream_id=stream_id)
        categories = categories.filter(Q(stream_id=stream_id) | Q(works__stream_id=stream_id)).distinct()
        work_q = Q(works__stream_id=stream_id)

    category_stats = (
        categories.annotate(
            total_works=Count('works', filter=work_q, distinct=True),
            completed_works=Count('works', filter=work_q & Q(works__completed=True), distinct=True),
            pending_works=Count('works', filter=work_q & Q(works__completed=False), distinct=True),
            total_revenue=Sum('works__payments__amount', filter=work_q),
        )
        .values('id', 'name', 'color', 'total_works', 'completed_works', 'pending_works', 'total_revenue')
    )
    
    total_works = works.count()
    completed_works = works.filter(completed=True).count()
    pending_works = works.filter(completed=False).count()
    
    return Response({
        'stream': stream_id,
        'overall': {
            'total_works': total_works,
            'completed_works': completed_works,
            'pending_works': pending_works,
            'completion_rate': (completed_works / total_works * 100) if total_works > 0 else 0
        },
        'by_category': list(category_stats)
    })


class DailySalesReportViewSet(viewsets.ModelViewSet):
    """ViewSet for managing daily sales reports"""
    serializer_class = DailySalesReportSerializer
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'sales_reports')
    
    def get_queryset(self):
        user = self.request.user
        if user.is_admin:
            # Admins can see all reports
            return DailySalesReport.objects.all().prefetch_related(
                'report_items__category', 'expenses', 'notes__added_by'
            )
        else:
            # Employees can only see their own reports
            return DailySalesReport.objects.filter(generated_by=user).prefetch_related(
                'report_items__category', 'expenses', 'notes__added_by'
            )
    
    def get_serializer_class(self):
        if self.action == 'create':
            return DailySalesReportCreateSerializer
        return DailySalesReportSerializer
    
    def perform_create(self, serializer):
        serializer.save(generated_by=self.request.user)
    
    def update(self, request, *args, **kwargs):
        """Override update to check edit permissions"""
        instance = self.get_object()
        if not instance.can_be_edited_by(request.user):
            return Response(
                {'error': 'You cannot edit this report. Only admins can edit submitted reports.'},
                status=status.HTTP_403_FORBIDDEN
            )
        return super().update(request, *args, **kwargs)
    
    def partial_update(self, request, *args, **kwargs):
        """Override partial_update to check edit permissions"""
        instance = self.get_object()
        if not instance.can_be_edited_by(request.user):
            return Response(
                {'error': 'You cannot edit this report. Only admins can edit submitted reports.'},
                status=status.HTTP_403_FORBIDDEN
            )
        return super().partial_update(request, *args, **kwargs)
    
    @action(detail=True, methods=['post'])
    def submit(self, request, pk=None):
        """Submit a sales report (locks it for editing by non-admins)"""
        report = self.get_object()
        
        if report.approval_status != DailySalesReport.STATUS_DRAFT:
            return Response(
                {'error': 'Only draft reports can be submitted'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        if not report.can_be_edited_by(request.user):
            return Response(
                {'error': 'You cannot submit this report'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        report.submit_report()
        serializer = self.get_serializer(report)
        return Response(serializer.data)

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        """Approve a submitted sales report."""
        report = self.get_object()

        if not request.user.is_admin:
            return Response(
                {'error': 'Only admins can approve reports'},
                status=status.HTTP_403_FORBIDDEN
            )

        if report.approval_status != DailySalesReport.STATUS_PENDING_APPROVAL:
            return Response(
                {'error': 'Only reports pending approval can be approved'},
                status=status.HTTP_400_BAD_REQUEST
            )

        report.approve_report(request.user)
        serializer = self.get_serializer(report)
        return Response(serializer.data)
    
    @action(detail=True, methods=['post'])
    def generate_from_works(self, request, pk=None):
        """Automatically generate report items from payments received for the day"""
        report = self.get_object()
        
        if not report.can_be_edited_by(request.user):
            return Response(
                {'error': 'You cannot edit this report'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # Build report strictly from payments received on the report date, grouped by the
        # stream stored on each payment (not the category's current stream) and category.
        payments_for_date = Payment.objects.filter(
            paid_at__date=report.date
        ).select_related('work__category', 'stream')

        category_data = {}
        for payment in payments_for_date:
            work = payment.work
            category = work.category or JobCategory.objects.get_or_create(
                name='Uncategorized', defaults={'description': 'Default category for uncategorized works'}
            )[0]
            key = (payment.stream_id, category.id)
            
            if key not in category_data:
                category_data[key] = {
                    'category': category,
                    'stream': payment.stream,
                    'work_ids': set(),
                    'total_amount': 0,
                    'payments_received': 0
                }

            category_data[key]['work_ids'].add(work.id)
            category_data[key]['total_amount'] += payment.amount
            category_data[key]['payments_received'] += payment.amount

        # Non-destructive sync: keep existing draft lines instead of clearing them.
        for data in category_data.values():
            DailySalesReportItem.objects.update_or_create(
                report=report,
                category=data['category'],
                stream=data['stream'],
                defaults={
                    'total_works': len(data['work_ids']),
                    'total_amount': data['total_amount'],
                    'payments_received': data['payments_received'],
                },
            )
        
        # Recalculate report totals. get_object() prefetched report_items before the
        # sync above, so drop that cache or totals would be computed from stale lines.
        report._prefetched_objects_cache = {}
        report.calculate_totals()
        report.save()
        
        serializer = self.get_serializer(report)
        return Response(serializer.data)
    
    @action(detail=False, methods=['get'])
    def by_date_range(self, request):
        """Get reports within a date range"""
        start_date = request.query_params.get('start_date')
        end_date = request.query_params.get('end_date')
        
        queryset = self.get_queryset()
        
        if start_date:
            queryset = queryset.filter(date__gte=start_date)
        if end_date:
            queryset = queryset.filter(date__lte=end_date)
        
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data)


class DailySalesReportItemViewSet(viewsets.ModelViewSet):
    """ViewSet for managing sales report items (category breakdowns)"""
    serializer_class = DailySalesReportItemSerializer
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'sales_reports')
    
    def get_queryset(self):
        report_id = self.request.query_params.get('report_id')
        if report_id:
            return DailySalesReportItem.objects.filter(report_id=report_id)
        return DailySalesReportItem.objects.all()
    
    def create(self, request, *args, **kwargs):
        """Create a new report item"""
        report_id = request.data.get('report_id')
        
        if not report_id:
            return Response(
                {'error': 'report_id is required'}, 
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            report = DailySalesReport.objects.get(id=report_id)
        except DailySalesReport.DoesNotExist:
            return Response(
                {'error': 'Report not found'}, 
                status=status.HTTP_404_NOT_FOUND
            )
        
        if not report.can_be_edited_by(request.user):
            return Response(
                {'error': 'You cannot edit this report'}, 
                status=status.HTTP_403_FORBIDDEN
            )
        
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        report_item = serializer.save(report=report)
        
        # Recalculate report totals
        report.calculate_totals()
        report.save()
        
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        report_item = self.get_object()
        report = report_item.report
        if not report.can_be_edited_by(request.user):
            return Response({'error': 'You cannot edit this report'}, status=status.HTTP_403_FORBIDDEN)
        response = super().update(request, *args, **kwargs)
        report.calculate_totals()
        report.save()
        return response

    def partial_update(self, request, *args, **kwargs):
        report_item = self.get_object()
        report = report_item.report
        if not report.can_be_edited_by(request.user):
            return Response({'error': 'You cannot edit this report'}, status=status.HTTP_403_FORBIDDEN)
        response = super().partial_update(request, *args, **kwargs)
        report.calculate_totals()
        report.save()
        return response

    def destroy(self, request, *args, **kwargs):
        report_item = self.get_object()
        report = report_item.report
        if not report.can_be_edited_by(request.user):
            return Response({'error': 'You cannot edit this report'}, status=status.HTTP_403_FORBIDDEN)
        response = super().destroy(request, *args, **kwargs)
        report.calculate_totals()
        report.save()
        return response


class SalesReportNoteViewSet(viewsets.ModelViewSet):
    """ViewSet for managing sales report notes"""
    serializer_class = SalesReportNoteSerializer
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'sales_reports')
    
    def get_queryset(self):
        report_id = self.request.query_params.get('report_id')
        if report_id:
            return SalesReportNote.objects.filter(report_id=report_id)
        return SalesReportNote.objects.all()
    
    def create(self, request, *args, **kwargs):
        """Create a new note for a sales report"""
        report_id = request.data.get('report_id')
        
        if not report_id:
            return Response(
                {'error': 'report_id is required'}, 
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            report = DailySalesReport.objects.get(id=report_id)
        except DailySalesReport.DoesNotExist:
            return Response(
                {'error': 'Report not found'}, 
                status=status.HTTP_404_NOT_FOUND
            )
        
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        note = serializer.save(report=report, added_by=request.user)
        
        return Response(serializer.data, status=status.HTTP_201_CREATED)


class DailyExpenseViewSet(viewsets.ModelViewSet):
    """ViewSet for managing daily expenses"""
    serializer_class = DailyExpenseSerializer
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'sales_reports')
    
    def get_queryset(self):
        report_id = self.request.query_params.get('report_id')
        if report_id:
            return DailyExpense.objects.filter(report_id=report_id)
        return DailyExpense.objects.all()
    
    def create(self, request, *args, **kwargs):
        """Create a new expense for a sales report"""
        report_id = request.data.get('report_id')
        
        if not report_id:
            return Response(
                {'error': 'report_id is required'}, 
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            report = DailySalesReport.objects.get(id=report_id)
        except DailySalesReport.DoesNotExist:
            return Response(
                {'error': 'Report not found'}, 
                status=status.HTTP_404_NOT_FOUND
            )
        
        if not report.can_be_edited_by(request.user):
            return Response(
                {'error': 'You cannot edit this report'}, 
                status=status.HTTP_403_FORBIDDEN
            )
        
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        expense = serializer.save(report=report, recorded_by=request.user)
        
        # Recalculate report totals
        report.calculate_totals()
        report.save()
        
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        expense = self.get_object()
        report = expense.report
        if not report.can_be_edited_by(request.user):
            return Response({'error': 'You cannot edit this report'}, status=status.HTTP_403_FORBIDDEN)
        response = super().update(request, *args, **kwargs)
        report.calculate_totals()
        report.save()
        return response

    def partial_update(self, request, *args, **kwargs):
        expense = self.get_object()
        report = expense.report
        if not report.can_be_edited_by(request.user):
            return Response({'error': 'You cannot edit this report'}, status=status.HTTP_403_FORBIDDEN)
        response = super().partial_update(request, *args, **kwargs)
        report.calculate_totals()
        report.save()
        return response

    def destroy(self, request, *args, **kwargs):
        expense = self.get_object()
        report = expense.report
        if not report.can_be_edited_by(request.user):
            return Response({'error': 'You cannot edit this report'}, status=status.HTTP_403_FORBIDDEN)
        response = super().destroy(request, *args, **kwargs)
        report.calculate_totals()
        report.save()
        return response


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def sales_report_summary(request):
    """Get summary statistics for sales reports"""
    from django.utils import timezone
    from datetime import timedelta
    
    today = timezone.localdate()
    week_ago = today - timedelta(days=7)
    month_ago = today - timedelta(days=30)
    
    user = request.user
    enforce_worker_feature_access(request, 'sales_reports')
    base_queryset = DailySalesReport.objects.all()
    
    if not user.is_admin:
        base_queryset = base_queryset.filter(generated_by=user)
    
    # Calculate totals
    total_reports = base_queryset.count()
    pending_approval_reports = base_queryset.filter(
        approval_status=DailySalesReport.STATUS_PENDING_APPROVAL
    ).count()
    approved_reports = base_queryset.filter(approval_status=DailySalesReport.STATUS_APPROVED).count()
    draft_reports = base_queryset.filter(approval_status=DailySalesReport.STATUS_DRAFT).count()
    submitted_reports = pending_approval_reports + approved_reports
    
    # Monthly totals
    monthly_reports = base_queryset.filter(date__gte=month_ago)
    total_sales_this_month = monthly_reports.aggregate(total=Sum('total_sales_amount'))['total'] or 0
    total_revenue_this_month = monthly_reports.aggregate(total=Sum('total_payments_received'))['total'] or 0
    total_expenses_this_month = monthly_reports.aggregate(total=Sum('total_expenses'))['total'] or 0
    total_outstanding_this_month = monthly_reports.aggregate(total=Sum('total_outstanding'))['total'] or 0
    
    # Per-stream breakdown for the month (report lines carry the payment's stream; null expense = Shared)
    by_stream = {}
    for row in DailySalesReportItem.objects.filter(report__in=monthly_reports).values(
            'stream', 'stream__name', 'stream__color', 'stream__display_order').annotate(
            payments=Sum('payments_received'), sales=Sum('total_amount')):
        by_stream[row['stream']] = {
            'stream': row['stream'], 'stream_name': row['stream__name'], 'stream_color': row['stream__color'],
            'order': row['stream__display_order'], 'payments_received': row['payments'] or 0,
            'sales': row['sales'] or 0, 'expenses': 0,
        }
    shared_expenses_this_month = 0
    for row in DailyExpense.objects.filter(report__in=monthly_reports).values(
            'stream', 'stream__name', 'stream__color', 'stream__display_order').annotate(total=Sum('amount')):
        if row['stream'] is None:
            shared_expenses_this_month = row['total'] or 0
            continue
        entry = by_stream.setdefault(row['stream'], {
            'stream': row['stream'], 'stream_name': row['stream__name'], 'stream_color': row['stream__color'],
            'order': row['stream__display_order'], 'payments_received': 0, 'sales': 0, 'expenses': 0,
        })
        entry['expenses'] = row['total'] or 0
    stream_breakdown = sorted(by_stream.values(), key=lambda e: (e.pop('order'), e['stream_name']))
    for entry in stream_breakdown:
        entry['net'] = entry['payments_received'] - entry['expenses']

    # Recent reports
    recent_reports = base_queryset.order_by('-date')[:5]
    recent_serializer = DailySalesReportSerializer(recent_reports, many=True, context={'request': request})
    
    # Return data in the format expected by frontend
    return Response({
        'total_reports': total_reports,
        'submitted_reports': submitted_reports,
        'draft_reports': draft_reports,
        'pending_approval_reports': pending_approval_reports,
        'approved_reports': approved_reports,
        'reports_this_week': base_queryset.filter(date__gte=week_ago).count(),
        'reports_this_month': monthly_reports.count(),
        'total_sales_this_month': total_sales_this_month,
        'total_revenue_this_month': total_revenue_this_month,
        'total_revenue': total_revenue_this_month,  # Frontend expects this field
        'total_expenses_this_month': total_expenses_this_month,
        'total_outstanding_this_month': total_outstanding_this_month,
        'total_outstanding': total_outstanding_this_month,  # Frontend expects this field
        'by_stream_this_month': stream_breakdown,
        'shared_expenses_this_month': shared_expenses_this_month,
        'statistics': {
            'total_reports': total_reports,
            'submitted_reports': submitted_reports,
            'pending_approval_reports': pending_approval_reports,
            'approved_reports': approved_reports,
            'draft_reports': draft_reports,
            'reports_this_week': base_queryset.filter(date__gte=week_ago).count(),
            'reports_this_month': monthly_reports.count(),
            'total_sales_this_month': total_sales_this_month,
            'total_revenue_this_month': total_revenue_this_month,
            'total_expenses_this_month': total_expenses_this_month,
        },
        'recent_reports': recent_serializer.data
    })


# ============ PROCUREMENT & INVENTORY VIEWS ============

class MaterialViewSet(viewsets.ModelViewSet):
    """ViewSet for managing materials"""
    queryset = Material.objects.all()
    serializer_class = MaterialSerializer
    permission_classes = [IsManagerOrStaffReadOnly]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'inventory')
    
    def get_queryset(self):
        """Filter materials based on query parameters"""
        queryset = Material.objects.all()
        
        # Filter by category
        category = self.request.query_params.get('category')
        if category:
            queryset = queryset.filter(category=category)
        
        # Filter by archived status
        archived = self.request.query_params.get('archived')
        if archived is not None:
            queryset = queryset.filter(archived=archived.lower() == 'true')
        else:
            # Default to non-archived materials only
            queryset = queryset.filter(archived=False)
        
        # Filter for low stock materials
        low_stock = self.request.query_params.get('low_stock')
        if low_stock and low_stock.lower() == 'true':
            queryset = queryset.filter(current_stock__lte=F('reorder_level'))
        
        # Search by name
        search = self.request.query_params.get('search')
        if search:
            queryset = queryset.filter(name__icontains=search)
        
        return queryset.order_by('name')
    
    def get_serializer_context(self):
        """Add context for serializer"""
        context = super().get_serializer_context()
        context['include_movements'] = self.request.query_params.get('include_movements') == 'true'
        return context
    
    @action(detail=True, methods=['post'], permission_classes=[IsStockManager])
    def adjust_stock(self, request, pk=None):
        """Manually adjust material stock (Manager only)"""
        material = self.get_object()
        serializer = StockAdjustmentSerializer(data=request.data)
        
        if serializer.is_valid():
            try:
                result = ProcurementService.adjust_material_stock(
                    material_id=material.id,
                    adjustment_quantity=serializer.validated_data['adjustment_quantity'],
                    note=serializer.validated_data.get('note', ''),
                    user=request.user
                )
                return Response(result, status=status.HTTP_200_OK)
            except ValueError as e:
                return Response(
                    {'error': str(e)}, 
                    status=status.HTTP_400_BAD_REQUEST
                )
        
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
    
    @action(detail=False, methods=['get'])
    def statistics(self, request):
        """Get material statistics"""
        from django.db.models import F, Sum, Count, Q
        from django.utils import timezone
        from datetime import timedelta
        
        # Basic material statistics
        total_materials = Material.objects.filter(archived=False).count()
        low_stock_count = Material.objects.filter(
            archived=False,
            current_stock__lte=F('reorder_level')
        ).count()
        out_of_stock_count = Material.objects.filter(
            archived=False,
            current_stock=0
        ).count()
        
        # Total stock value (we'll calculate without unit cost for now)
        # Since Material model doesn't have unit_cost, we'll use 0 or get from procurements
        total_stock_value = 0  # Would need unit cost field or procurement data
        
        # Recent movements count (last 30 days)
        thirty_days_ago = timezone.now() - timedelta(days=30)
        recent_movements_count = StockMovement.objects.filter(
            created_at__gte=thirty_days_ago
        ).count()
        
        # Category breakdown
        category_stats = Material.objects.filter(archived=False).values('category').annotate(
            count=Count('id'),
            total_stock=Sum('current_stock'),
            low_stock_items=Count('id', filter=Q(current_stock__lte=F('reorder_level')))
        ).order_by('-count')
        
        stats = {
            'total_materials': total_materials,
            'low_stock_count': low_stock_count,
            'out_of_stock_count': out_of_stock_count,
            'total_stock_value': float(total_stock_value),
            'recent_movements_count': recent_movements_count,
            'category_breakdown': list(category_stats)
        }
        
        return Response(stats)


class PendingStockAdjustmentViewSet(viewsets.ModelViewSet):
    """ViewSet for staff stock addition requests pending admin approval"""
    serializer_class = PendingStockAdjustmentSerializer
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'inventory')

    def get_queryset(self):
        """Everyone with inventory access sees all restock requests."""
        return PendingStockAdjustment.objects.select_related('material', 'submitted_by', 'reviewed_by').all()

    def check_object_permissions(self, request, obj):
        # Requests are visible to all, but only the submitter or an admin may change or delete one.
        super().check_object_permissions(request, obj)
        if request.method not in permissions.SAFE_METHODS and not is_admin_user(request.user) \
                and obj.submitted_by_id != request.user.id:
            raise PermissionDenied('Only the person who submitted this request or an admin can change it')

    def perform_create(self, serializer):
        """Set submitted_by to current user and alert admins that a restock request needs review."""
        adjustment = serializer.save(submitted_by=self.request.user)
        from .notification_service import send_restock_request_notification
        send_restock_request_notification(adjustment)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAdminUser])
    def approve(self, request, pk=None):
        """Admin approves and adds stock (or creates new material)"""
        from .notification_service import send_stock_adjustment_approved_notification

        adjustment = self.get_object()

        if adjustment.status != 'pending':
            return Response({'error': 'Only pending adjustments can be approved'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                material = adjustment.material

                if adjustment.adjustment_type == 'new_material':
                    material = Material.objects.create(
                        name=adjustment.material_name,
                        category=adjustment.material_category,
                        unit=adjustment.material_unit,
                        reorder_level=adjustment.reorder_level,
                        current_stock=adjustment.quantity
                    )
                    adjustment.material = material
                    message = f"New material created: {adjustment.quantity} {adjustment.material_unit} of {adjustment.material_name}"
                else:
                    message = f"Staff request approved: {adjustment.reason}"

                if adjustment.adjustment_type == 'stock_addition':
                    ProcurementService.adjust_material_stock(
                        material_id=material.id,
                        adjustment_quantity=adjustment.quantity,
                        note=message,
                        user=request.user
                    )
                else:
                    StockMovement.objects.create(
                        material=material,
                        movement_type='inflow',
                        quantity=adjustment.quantity,
                        reference_type='adjustment',
                        reference_id=adjustment.id,
                        note=message
                    )

                adjustment.status = 'approved'
                adjustment.reviewed_by = request.user
                adjustment.reviewed_at = timezone.now()
                adjustment.save()

                send_stock_adjustment_approved_notification(adjustment, request.user)

                display_name = adjustment.get_display_name()
                display_unit = adjustment.material_unit if adjustment.adjustment_type == 'new_material' else material.unit

                return Response({
                    'message': f'Added {adjustment.quantity} {display_unit} of {display_name} to stock',
                    'adjustment': PendingStockAdjustmentSerializer(adjustment).data
                })
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAdminUser])
    def reject(self, request, pk=None):
        """Admin rejects the adjustment"""
        from .notification_service import send_stock_adjustment_rejected_notification

        adjustment = self.get_object()

        if adjustment.status != 'pending':
            return Response({'error': 'Only pending adjustments can be rejected'}, status=status.HTTP_400_BAD_REQUEST)

        rejection_reason = request.data.get('rejection_reason', '')
        if not rejection_reason:
            return Response({'error': 'rejection_reason is required'}, status=status.HTTP_400_BAD_REQUEST)

        adjustment.status = 'rejected'
        adjustment.reviewed_by = request.user
        adjustment.reviewed_at = timezone.now()
        adjustment.rejection_reason = rejection_reason
        adjustment.save()

        send_stock_adjustment_rejected_notification(adjustment, request.user)

        return Response({
            'message': 'Adjustment request rejected',
            'adjustment': PendingStockAdjustmentSerializer(adjustment).data
        })

    @action(detail=False, methods=['get'])
    def pending_count(self, request):
        """Get count of pending approvals (admin only)"""
        if not self.request.user.is_admin:
            return Response({'error': 'Only admins can view this'}, status=status.HTTP_403_FORBIDDEN)

        pending_count = PendingStockAdjustment.objects.filter(status='pending').count()
        return Response({'pending_count': pending_count})


class MaterialUsageViewSet(viewsets.ReadOnlyModelViewSet):
    """ViewSet for viewing material usage records"""
    serializer_class = MaterialUsageSerializer
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'inventory')
    
    def get_queryset(self):
        """Filter material usage based on query parameters"""
        queryset = MaterialUsage.objects.select_related('material', 'taken_by').all()
        
        # Filter by material
        material_id = self.request.query_params.get('material_id')
        if material_id:
            queryset = queryset.filter(material_id=material_id)
        
        # Filter by user (taken_by)
        taken_by = self.request.query_params.get('taken_by')
        if taken_by:
            queryset = queryset.filter(taken_by_id=taken_by)
        
        # Filter by date range
        start_date = self.request.query_params.get('start_date')
        end_date = self.request.query_params.get('end_date')
        
        if start_date:
            queryset = queryset.filter(taken_at__date__gte=start_date)
        if end_date:
            queryset = queryset.filter(taken_at__date__lte=end_date)
        
        return queryset.order_by('-taken_at')
    
    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def record_usage(self, request):
        """Record material usage (when employee picks materials)"""
        material_id = request.data.get('material_id')
        quantity_taken = request.data.get('quantity_taken')
        note = request.data.get('note', '')
        
        if not material_id or not quantity_taken:
            return Response(
                {'error': 'material_id and quantity_taken are required'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            quantity_taken = int(quantity_taken)
            result = ProcurementService.record_material_usage(
                material_id=material_id,
                quantity_taken=quantity_taken,
                taken_by=request.user,
                note=note
            )
            return Response(result, status=status.HTTP_201_CREATED)
        except ValueError as e:
            return Response(
                {'error': str(e)}, 
                status=status.HTTP_400_BAD_REQUEST
            )
        except Exception as e:
            return Response(
                {'error': f'Failed to record material usage: {str(e)}'}, 
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )


class ProcurementViewSet(viewsets.ModelViewSet):
    """ViewSet for managing procurements"""
    queryset = Procurement.objects.all()
    serializer_class = ProcurementSerializer
    permission_classes = [IsProcurementManager]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'inventory')
    
    def get_queryset(self):
        """Filter procurements based on query parameters"""
        queryset = Procurement.objects.select_related('material', 'created_by')
        
        # Filter by status
        status_filter = self.request.query_params.get('status')
        if status_filter:
            queryset = queryset.filter(status=status_filter)
        
        # Supplier filter removed (no longer tracked in model)
        
        # Filter by date range
        date_from = self.request.query_params.get('date_from')
        date_to = self.request.query_params.get('date_to')
        if date_from:
            queryset = queryset.filter(order_date__gte=date_from)
        if date_to:
            queryset = queryset.filter(order_date__lte=date_to)
        
        return queryset.order_by('-created_at')
    
    def perform_create(self, serializer):
        """Set the created_by field"""
        serializer.save(created_by=self.request.user)
    
    @action(detail=True, methods=['post'])
    def mark_delivered(self, request, pk=None):
        """Mark procurement as delivered and update stock"""
        procurement = self.get_object()
        
        if procurement.status != 'pending':
            return Response(
                {'error': 'Procurement is not in pending status'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        serializer = ProcurementDeliverySerializer(data=request.data)
        if serializer.is_valid():
            try:
                result = ProcurementService.mark_procurement_delivered(
                    procurement_id=procurement.id,
                    delivery_date=serializer.validated_data.get('delivery_date'),
                    user=request.user
                )
                return Response(result, status=status.HTTP_200_OK)
            except ValueError as e:
                return Response(
                    {'error': str(e)},
                    status=status.HTTP_400_BAD_REQUEST
                )
        
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAdminUser])
    def cancel(self, request, pk=None):
        """Reject a pending procurement from the Restock screen. A reason is required."""
        procurement = self.get_object()

        if procurement.status != 'pending':
            return Response(
                {'error': 'Procurement is not in pending status'},
                status=status.HTTP_400_BAD_REQUEST
            )

        reason = (request.data.get('rejection_reason') or '').strip()
        if not reason:
            return Response({'error': 'rejection_reason is required'}, status=status.HTTP_400_BAD_REQUEST)

        procurement.status = 'cancelled'
        procurement.cancellation_reason = reason
        procurement.save(update_fields=['status', 'cancellation_reason', 'updated_at'])

        if procurement.created_by_id and procurement.created_by_id != request.user.id:
            from .notification_service import send_notification
            send_notification(
                recipient=procurement.created_by,
                notification_type='stock_adjustment_rejected',
                title='Restock request rejected',
                message=f"Your restock request for {procurement.material.name} was rejected. Reason: {reason}",
                material=procurement.material,
                procurement=procurement,
            )

        return Response(ProcurementSerializer(procurement).data)


class JobMaterialViewSet(viewsets.ReadOnlyModelViewSet):
    """ViewSet for viewing job material usage"""
    queryset = JobMaterial.objects.all()
    serializer_class = JobMaterialSerializer
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'inventory')
    
    def get_queryset(self):
        """Filter job materials"""
        queryset = JobMaterial.objects.select_related('job', 'material', 'created_by')
        
        # Filter by job
        job_id = self.request.query_params.get('job')
        if job_id:
            queryset = queryset.filter(job_id=job_id)
        
        # Filter by material
        material_id = self.request.query_params.get('material')
        if material_id:
            queryset = queryset.filter(material_id=material_id)
        
        return queryset.order_by('-created_at')


class StockMovementViewSet(viewsets.ReadOnlyModelViewSet):
    """ViewSet for viewing stock movement audit logs"""
    queryset = StockMovement.objects.all()
    serializer_class = StockMovementSerializer
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = None  # Disable pagination to return all records

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'inventory')
    
    def get_queryset(self):
        """Filter stock movements"""
        queryset = StockMovement.objects.select_related('material')
        
        # Filter by search term (material name)
        search = self.request.query_params.get('search')
        if search:
            queryset = queryset.filter(material__name__icontains=search)
        
        # Filter by material
        material_id = self.request.query_params.get('material')
        if material_id:
            queryset = queryset.filter(material_id=material_id)
        
        # Filter by movement type
        movement_type = self.request.query_params.get('movement_type')
        if movement_type:
            # Map frontend types to backend types
            if movement_type == 'in':
                queryset = queryset.filter(movement_type='inflow')
            elif movement_type == 'out':
                queryset = queryset.filter(movement_type='outflow')
            else:
                queryset = queryset.filter(movement_type=movement_type)
        
        # Filter by stream: only material used by works of that stream (via the work's stored stream)
        stream = self.request.query_params.get('stream')
        if stream and stream != 'all':
            queryset = queryset.filter(
                reference_type='job',
                reference_id__in=Work.objects.filter(stream_id=stream).values('id'),
            )

        # Filter by reference type
        reference_type = self.request.query_params.get('reference_type')
        if reference_type:
            queryset = queryset.filter(reference_type=reference_type)
        
        # Filter by date range
        date_from = self.request.query_params.get('date_from')
        if date_from:
            queryset = queryset.filter(created_at__date__gte=date_from)
        
        date_to = self.request.query_params.get('date_to')
        if date_to:
            queryset = queryset.filter(created_at__date__lte=date_to)
        
        return queryset.order_by('-created_at')


class CustomerContactViewSet(viewsets.ModelViewSet):
    """
    ViewSet for managing customer contacts (marketing database).
    Customers are automatically added when works are created.
    Accessible to admin and staff users.
    """
    queryset = CustomerContact.objects.all()
    serializer_class = CustomerContactSerializer
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_worker_feature_access(request, 'customers')
    
    def get_queryset(self):
        queryset = super().get_queryset()
        
        # Filter by search query
        search = self.request.query_params.get('search')
        if search:
            queryset = queryset.filter(
                Q(name__icontains=search) | 
                Q(phone__icontains=search) |
                Q(notes__icontains=search)
            )
        
        # Filter by marketing eligibility
        can_receive_marketing = self.request.query_params.get('can_receive_marketing')
        if can_receive_marketing == 'true':
            queryset = queryset.filter(opted_out=False)
        elif can_receive_marketing == 'false':
            queryset = queryset.filter(opted_out=True)
        
        # Filter by date range
        date_from = self.request.query_params.get('date_from')
        if date_from:
            queryset = queryset.filter(last_work_date__gte=date_from)
        
        date_to = self.request.query_params.get('date_to')
        if date_to:
            queryset = queryset.filter(last_work_date__lte=date_to)
        
        # Filter by minimum works
        min_works = self.request.query_params.get('min_works')
        if min_works:
            queryset = queryset.filter(total_works__gte=int(min_works))
        
        return queryset.order_by('-last_work_date')
    
    @action(detail=False, methods=['get'])
    def marketing_list(self, request):
        """Get list of customers who can receive marketing messages"""
        contacts = self.get_queryset().filter(opted_out=False)
        serializer = self.get_serializer(contacts, many=True)
        return Response({
            'count': contacts.count(),
            'contacts': serializer.data
        })
    
    @action(detail=True, methods=['post'])
    def opt_out(self, request, pk=None):
        """Mark a customer as opted out of marketing messages"""
        contact = self.get_object()
        contact.opted_out = True
        contact.save()
        return Response({'status': 'Customer opted out of marketing messages'})
    
    @action(detail=True, methods=['post'])
    def opt_in(self, request, pk=None):
        """Mark a customer as opted in to marketing messages"""
        contact = self.get_object()
        contact.opted_out = False
        contact.save()
        return Response({'status': 'Customer opted in to marketing messages'})
    
    @action(detail=False, methods=['post'])
    def send_bulk_sms(self, request):
        """Send one promotional SMS to the selected (opted-in) customers in a single Teleconic batch."""
        from .sms_service import send_marketing_sms

        contact_ids = request.data.get('contact_ids') or []
        message = (request.data.get('message') or '').strip()
        if not contact_ids:
            return Response({'error': 'No contacts selected'}, status=status.HTTP_400_BAD_REQUEST)
        if not message:
            return Response({'error': 'Message is required'}, status=status.HTTP_400_BAD_REQUEST)

        log = send_marketing_sms(
            message, contact_ids=contact_ids, user=request.user,
            idempotency_key=request.data.get('idempotency_key') or None,
        )
        return sms_log_response(log)


class MarketingMessageViewSet(viewsets.ModelViewSet):
    """
    ViewSet for managing marketing message templates.
    Allows creating, editing, and managing promotional message templates.
    Only accessible to admin users.
    """
    queryset = MarketingMessage.objects.all()
    serializer_class = MarketingMessageSerializer
    permission_classes = [permissions.IsAuthenticated, drf_permissions.IsAdminUser]
    
    def get_queryset(self):
        queryset = super().get_queryset()
        
        # Filter by active status
        is_active = self.request.query_params.get('is_active')
        if is_active is not None:
            queryset = queryset.filter(is_active=is_active.lower() == 'true')
        
        # Search by title or message
        search = self.request.query_params.get('search')
        if search:
            queryset = queryset.filter(
                Q(title__icontains=search) | 
                Q(message__icontains=search)
            )
        
        return queryset.order_by('-created_at')
    
    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)
    
    @action(detail=True, methods=['post'])
    def toggle_active(self, request, pk=None):
        """Toggle the active status of a message template"""
        message = self.get_object()
        message.is_active = not message.is_active
        message.save()
        return Response({
            'status': 'Message template updated',
            'is_active': message.is_active
        })
    
    @action(detail=True, methods=['post'])
    def send(self, request, pk=None):
        """
        Send this template to customers by SMS.
        Body: {"contact_ids": [..]} to target some customers; omit to send to every opted-in customer.
        """
        from .sms_service import send_marketing_sms

        template = self.get_object()
        if not template.is_active:
            return Response({'error': 'Activate this template before sending it'}, status=status.HTTP_400_BAD_REQUEST)
        log = send_marketing_sms(
            template.get_full_message(),
            contact_ids=request.data.get('contact_ids') or None,
            marketing_message=template,
            user=request.user,
            idempotency_key=request.data.get('idempotency_key') or None,
        )
        return sms_log_response(log)

    @action(detail=True, methods=['post'])
    def use_template(self, request, pk=None):
        """Mark template as used (called after sending)"""
        message = self.get_object()
        message.increment_usage()
        return Response({'status': 'Template usage recorded'})


class NotificationViewSet(viewsets.ReadOnlyModelViewSet):
    """
    ViewSet for user notifications.
    
    list: Get paginated list of notifications for current user
    retrieve: Get a specific notification
    mark_read: Mark a notification as read
    mark_all_read: Mark all notifications as read
    delete: Delete a notification
    unread_count: Get count of unread notifications
    """
    serializer_class = NotificationSerializer
    permission_classes = [permissions.IsAuthenticated]
    
    def get_queryset(self):
        """Return notifications for current user only"""
        user = self.request.user
        queryset = Notification.objects.filter(
            recipient=user,
            notification_type__in=Notification.ACTIONABLE_TYPES,
        )
        
        # Filter by read status if specified
        is_read = self.request.query_params.get('is_read', None)
        if is_read is not None:
            is_read_bool = is_read.lower() in ['true', '1', 'yes']
            queryset = queryset.filter(is_read=is_read_bool)
        
        # Filter by type if specified
        notification_type = self.request.query_params.get('type', None)
        if notification_type:
            queryset = queryset.filter(notification_type=notification_type)
        
        return queryset
    
    @action(detail=True, methods=['post'])
    def mark_read(self, request, pk=None):
        """Mark a notification as read"""
        from .notification_service import mark_notification_read
        
        notification = self.get_object()
        success = mark_notification_read(notification.id, request.user)
        
        if success:
            return Response({
                'status': 'Notification marked as read',
                'id': notification.id
            })
        else:
            return Response(
                {'error': 'Failed to mark notification as read'},
                status=status.HTTP_400_BAD_REQUEST
            )
    
    @action(detail=False, methods=['post'])
    def mark_all_read(self, request):
        """Mark all notifications as read for current user"""
        from .notification_service import mark_all_notifications_read
        
        count = mark_all_notifications_read(request.user)
        return Response({
            'status': 'All notifications marked as read',
            'count': count
        })
    
    @action(detail=False, methods=['get'])
    def unread_count(self, request):
        """Get count of unread notifications"""
        count = Notification.objects.filter(
            recipient=request.user,
            is_read=False,
            notification_type__in=Notification.ACTIONABLE_TYPES,
        ).count()
        return Response({'count': count})
    
    def destroy(self, request, pk=None):
        """Delete a notification"""
        notification = self.get_object()
        notification.delete()
        return Response(
            {'status': 'Notification deleted'},
            status=status.HTTP_204_NO_CONTENT
        )


def sms_log_response(log):
    """API response for a send: 200 when Teleconic queued it, 502 with the reason otherwise."""
    data = SMSLogSerializer(log).data
    if log.status == SMSLog.STATUS_QUEUED:
        return Response(data, status=status.HTTP_200_OK)
    return Response({**data, 'error': log.error or 'SMS could not be sent'}, status=status.HTTP_502_BAD_GATEWAY)


class SMSLogViewSet(viewsets.ReadOnlyModelViewSet):
    """Admin: history of customer SMS sends, plus the Teleconic wallet balance."""
    serializer_class = SMSLogSerializer
    permission_classes = [permissions.IsAuthenticated, drf_permissions.IsAdminUser]

    def get_queryset(self):
        queryset = SMSLog.objects.select_related('work', 'marketing_message', 'created_by')
        params = self.request.query_params
        if params.get('kind'):
            queryset = queryset.filter(kind=params['kind'])
        if params.get('status'):
            queryset = queryset.filter(status=params['status'])
        if params.get('work'):
            queryset = queryset.filter(work_id=params['work'])
        if params.get('search'):
            term = params['search'].strip()
            queryset = queryset.filter(Q(recipients__icontains=term) | Q(message__icontains=term))
        return queryset

    def list(self, request, *args, **kwargs):
        try:
            limit = min(max(int(request.query_params.get('limit', 200)), 1), 1000)
        except ValueError:
            limit = 200
        queryset = self.get_queryset()
        return Response({
            'count': queryset.count(),
            'results': self.get_serializer(queryset[:limit], many=True).data,
        })

    @action(detail=True, methods=['post'])
    def resend(self, request, pk=None):
        from .sms_service import resend
        return sms_log_response(resend(self.get_object(), user=request.user))

    @action(detail=False, methods=['get'])
    def templates(self, request):
        """The automatic messages (work completion, debt reminder) with their placeholders."""
        from .sms_service import PLACEHOLDERS, TEMPLATE_DEFAULTS, get_template, render_template, sample_context

        rows = []
        for kind, label in SMSTemplate.KIND_CHOICES:
            body, enabled = get_template(kind)
            rows.append({
                'kind': kind,
                'label': label,
                'body': body,
                'is_enabled': enabled,
                'default_body': TEMPLATE_DEFAULTS[kind],
                'preview': render_template(body, sample_context()),
            })
        return Response({'templates': rows, 'placeholders': PLACEHOLDERS})

    @action(detail=False, methods=['put', 'post'], url_path=r'templates/(?P<kind>[a-z_]+)')
    def update_template(self, request, kind=None):
        from .sms_service import TemplateError, render_template, sample_context, validate_template

        if kind not in dict(SMSTemplate.KIND_CHOICES):
            return Response({'error': 'Unknown template'}, status=status.HTTP_404_NOT_FOUND)
        row = SMSTemplate.objects.filter(kind=kind).first()
        body = request.data.get('body', row.body if row else None)
        try:
            body = validate_template(body)
        except TemplateError as exc:
            return Response({'body': [str(exc)]}, status=status.HTTP_400_BAD_REQUEST)
        enabled = request.data.get('is_enabled', row.is_enabled if row else True)
        if isinstance(enabled, str):
            enabled = enabled.lower() in ('1', 'true', 'yes', 'on')
        row, _ = SMSTemplate.objects.update_or_create(
            kind=kind, defaults={'body': body, 'is_enabled': bool(enabled), 'updated_by': request.user},
        )
        return Response({
            'kind': kind, 'body': row.body, 'is_enabled': row.is_enabled,
            'preview': render_template(row.body, sample_context()),
        })

    @action(detail=False, methods=['post'])
    def preview(self, request):
        """Render unsaved template text with example values."""
        from .sms_service import TemplateError, render_template, sample_context, validate_template
        try:
            body = validate_template(request.data.get('body'))
        except TemplateError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'preview': render_template(body, sample_context())})

    @action(detail=False, methods=['get'])
    def balance(self, request):
        from authentication.sms_backends import get_account_balance
        return Response(get_account_balance())
