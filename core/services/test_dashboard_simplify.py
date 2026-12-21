from django.test import TestCase
from rest_framework.test import APIClient
from authentication.models import User
from services.models import Material, PendingStockAdjustment, Procurement, Notification, StockMovement, Work, JobCategory


class DashboardSimplifyTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(email='a@x.com', username='a', password='p', is_admin=True)
        self.worker = User.objects.create_user(email='w@x.com', username='w', password='p', is_worker=True, worker_role='inventory')
        self.mat = Material.objects.create(name='Paper', unit='reams', current_stock=100, reorder_threshold=5)
        self.c = APIClient()

    def test_restock_flow(self):
        self.c.force_authenticate(self.worker)
        r = self.c.post('/api/services/pending-stock-adjustments/', {'adjustment_type': 'stock_addition', 'material': self.mat.id, 'quantity': 10, 'reason': 'low', 'unit_cost': '2.50'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(str(r.data['unit_cost']), '2.50')
        self.assertTrue(Notification.objects.filter(recipient=self.admin, notification_type='material_request').exists())
        adj_id = r.data['id']
        self.c.force_authenticate(self.admin)
        r = self.c.post(f'/api/services/pending-stock-adjustments/{adj_id}/approve/')
        self.assertEqual(r.status_code, 200, r.data)
        self.mat.refresh_from_db()
        self.assertEqual(self.mat.current_stock, 110)
        self.assertTrue(Notification.objects.filter(recipient=self.worker, notification_type='stock_adjustment_approved').exists())

    def test_procurement_cancel(self):
        p = Procurement.objects.create(material=self.mat, quantity_ordered=5, unit_cost=1, created_by=self.worker)
        self.c.force_authenticate(self.worker)
        r = self.c.post(f'/api/services/procurements/{p.id}/cancel/', {'rejection_reason': 'x'}, format='json')
        self.assertEqual(r.status_code, 403)
        self.c.force_authenticate(self.admin)
        r = self.c.post(f'/api/services/procurements/{p.id}/cancel/', {}, format='json')
        self.assertEqual(r.status_code, 400)
        r = self.c.post(f'/api/services/procurements/{p.id}/cancel/', {'rejection_reason': 'too pricey'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        p.refresh_from_db()
        self.assertEqual((p.status, p.cancellation_reason), ('cancelled', 'too pricey'))
        self.assertTrue(Notification.objects.filter(recipient=self.worker, notification_type='stock_adjustment_rejected').exists())

    def test_procurement_delivered_notifies_requester_only(self):
        p = Procurement.objects.create(material=self.mat, quantity_ordered=5, unit_cost=1, created_by=self.worker)
        other = User.objects.create_user(email='o@x.com', username='o', password='p', is_worker=True)
        self.c.force_authenticate(self.admin)
        r = self.c.post(f'/api/services/procurements/{p.id}/mark_delivered/', {}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(Notification.objects.filter(recipient=self.worker, notification_type='procurement_delivered').exists())
        self.assertFalse(Notification.objects.filter(recipient=other).exists())

    def test_informational_hidden_and_not_created(self):
        Notification.objects.create(recipient=self.admin, notification_type='work_completed', title='t', message='m')
        Notification.objects.create(recipient=self.admin, notification_type='low_stock', title='t', message='m')
        self.c.force_authenticate(self.admin)
        r = self.c.get('/api/services/notifications/')
        data = r.data['results'] if isinstance(r.data, dict) else r.data
        self.assertEqual({n['notification_type'] for n in data}, {'low_stock'})
        self.assertEqual(self.c.get('/api/services/notifications/unread_count/').data['count'], 1)
        from services.notification_service import send_notification
        self.assertIsNone(send_notification(self.admin, 'work_completed', 't', 'm'))

    def test_history_related_work(self):
        cat = JobCategory.objects.create(name='Print')
        w = Work.objects.create(title='Flyers', price=10, category=cat, worker=self.admin)
        StockMovement.objects.create(material=self.mat, movement_type='outflow', quantity=1, reference_type='job', reference_id=w.id)
        StockMovement.objects.create(material=self.mat, movement_type='inflow', quantity=1, reference_type='adjustment', reference_id=0)
        self.c.force_authenticate(self.admin)
        r = self.c.get('/api/services/stock-movements/', {'reference_type': 'job'})
        self.assertEqual(len(r.data), 1)
        self.assertEqual(r.data[0]['related_work_title'], 'Flyers')
        r = self.c.get('/api/services/stock-movements/')
        self.assertEqual(sorted(str(x['related_work_title']) for x in r.data), ['Flyers', 'None'])


class CreditOwedTests(TestCase):
    def setUp(self):
        from datetime import timedelta
        from django.utils import timezone
        self.admin = User.objects.create_user(email='a2@x.com', username='a2', password='p', is_admin=True)
        self.cashier = User.objects.create_user(email='c@x.com', username='c', password='p', is_worker=True, worker_role='cashier')
        self.cat = JobCategory.objects.create(name='Print')
        self.work = Work.objects.create(title='Banner', description='d', price=100, category=self.cat,
                                        worker=self.cashier, is_credit=True, customer_name='Ama', customer_phone='024')
        # Pretend the work was created 5 days ago.
        Work.objects.filter(pk=self.work.pk).update(created_at=timezone.now() - timedelta(days=5))
        self.c = APIClient()

    def owed(self, status='pending'):
        r = self.c.get('/api/services/payments/credit_owed/', {'status': status})
        self.assertEqual(r.status_code, 200, r.data)
        return {row['id']: row for row in r.data}

    def test_receive_payment_partial_then_auto_clear_and_report_date(self):
        from django.utils import timezone
        from services.models import Payment, DailySalesReport
        self.c.force_authenticate(self.cashier)
        row = self.owed()[self.work.id]
        self.assertEqual((row['credit_status'], row['days_outstanding'], row['customer_phone']), ('pending', 5, '024'))

        r = self.c.post('/api/services/payments/', {'work': self.work.id, 'amount': 40, 'method': 'cash', 'auto_clear_credit': True}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        row = self.owed()[self.work.id]
        self.assertEqual((row['credit_status'], float(row['balance'])), ('partly_paid', 60.0))

        # Client cannot backdate the payment.
        r = self.c.post('/api/services/payments/', {'work': self.work.id, 'amount': 60, 'method': 'cash', 'auto_clear_credit': True,
                                                     'paid_at': '2020-01-01T00:00:00Z'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        p = Payment.objects.get(pk=r.data['id'])
        self.assertEqual(timezone.localtime(p.paid_at).date(), timezone.localdate())
        self.work.refresh_from_db()
        self.assertTrue(self.work.credit_cleared)
        self.assertNotIn(self.work.id, self.owed())
        self.assertEqual(self.owed('cleared')[self.work.id]['credit_status'], 'cleared')

        # Sales report for today counts both payments (by payment date), not by work creation date.
        self.c.force_authenticate(self.admin)
        report = DailySalesReport.objects.create(date=timezone.localdate(), generated_by=self.admin)
        r = self.c.post(f'/api/services/sales-reports/{report.id}/generate_from_works/')
        self.assertEqual(r.status_code, 200, r.data)
        report.refresh_from_db()
        self.assertEqual(float(r.data['total_payments_received']), 100.0)
        self.assertEqual(float(report.total_payments_received), 100.0)

    def test_cannot_clear_without_payment(self):
        self.c.force_authenticate(self.admin)
        r = self.c.post(f'/api/services/works/{self.work.id}/clear_credit/')
        self.assertEqual(r.status_code, 400)
        self.work.refresh_from_db()
        self.assertFalse(self.work.credit_cleared)

    def test_write_off_requires_admin_and_note_and_is_not_cash(self):
        from services.models import Payment, CreditWriteOff
        self.c.force_authenticate(self.cashier)
        self.assertEqual(self.c.post('/api/services/payments/write_off_credit/', {'work': self.work.id, 'note': 'x'}, format='json').status_code, 403)
        self.c.force_authenticate(self.admin)
        self.assertEqual(self.c.post('/api/services/payments/write_off_credit/', {'work': self.work.id}, format='json').status_code, 400)
        r = self.c.post('/api/services/payments/write_off_credit/', {'work': self.work.id, 'note': 'customer moved'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(float(CreditWriteOff.objects.get(work=self.work).amount), 100.0)
        self.assertFalse(Payment.objects.filter(work=self.work).exists())
        row = self.owed('cleared')[self.work.id]
        self.assertEqual((float(row['written_off']), float(row['amount_paid']), float(row['balance'])), (100.0, 0.0, 0.0))
        # No further payments can be taken against a written-off balance.
        r = self.c.post('/api/services/payments/', {'work': self.work.id, 'amount': 10, 'method': 'cash'}, format='json')
        self.assertEqual(r.status_code, 400)


class CreditFollowUpTests(CreditOwedTests):
    def test_legacy_cleared_with_balance_is_still_owed(self):
        # Cleared with the old button while 100 was still owed.
        Work.objects.filter(pk=self.work.pk).update(credit_cleared=True)
        self.c.force_authenticate(self.cashier)
        row = self.owed()[self.work.id]
        self.assertEqual((row['credit_status'], float(row['balance'])), ('pending', 100.0))
        self.assertNotIn(self.work.id, self.owed('cleared'))
        # An admin can still write it off.
        self.c.force_authenticate(self.admin)
        r = self.c.post('/api/services/payments/write_off_credit/', {'work': self.work.id, 'note': 'old debt'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(self.owed('cleared')[self.work.id]['credit_status'], 'cleared')

    def test_cashier_can_clear_paid_credit_and_list_payable_works(self):
        self.c.force_authenticate(self.cashier)
        self.assertEqual(self.c.post('/api/services/payments/clear_paid_credit/', {'work': self.work.id}, format='json').status_code, 400)
        r = self.c.post('/api/services/payments/', {'work': self.work.id, 'amount': 100, 'method': 'cash'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        row = self.owed('all')[self.work.id]
        self.assertTrue(row['needs_clearing'])
        r = self.c.post('/api/services/payments/clear_paid_credit/', {'work': self.work.id}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.work.refresh_from_db()
        self.assertTrue(self.work.credit_cleared)

        normal = Work.objects.create(title='Cards', description='d', price=50, category=self.cat, worker=self.cashier)
        r = self.c.get('/api/services/payments/payable_works/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([w['id'] for w in r.data], [normal.id])

    def test_overview_revenue_counts_by_payment_date(self):
        from services.models import Payment
        self.c.force_authenticate(self.admin)
        # Work created 5 days ago (possibly last month); paid today.
        Payment.objects.create(work=self.work, amount=30, method='cash', processed_by=self.admin)
        r = self.c.get('/api/services/summary/daily/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data['revenue_today'], r.data['revenue_this_month']), (30.0, 30.0))
