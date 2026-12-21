"""
Records are shared between workers: what a worker can see and do follows their role,
not who created the record. Editing a record's details stays with its creator or an admin.
"""
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from authentication.models import User
from services.models import JobCategory, Material, Payment, PendingStockAdjustment, Stream, Work


def make_worker(name, *roles):
    return User.objects.create_user(email=f'{name}@x.com', username=name, password='p', is_worker=True,
                                    worker_role=roles[0], worker_roles=list(roles))


class SharedAccessTests(TestCase):
    def setUp(self):
        self.author = make_worker('author', 'operations', 'cashier')
        self.colleague = make_worker('colleague', 'operations')
        self.cashier = make_worker('cashier', 'cashier')
        self.storekeeper = make_worker('store', 'inventory')
        self.other_store = make_worker('store2', 'inventory')
        paper = Material.objects.create(name='Paper', unit='sheets', current_stock=100, reorder_threshold=1)
        cat = JobCategory.objects.create(name='Printing', stream=Stream.get_default(), unit_rate=Decimal('10'),
                                         default_material=paper, material=paper)
        self.work = Work.objects.create(title='Flyers', description='d', price=Decimal('100'), category=cat,
                                        worker=self.author)
        self.payment = Payment.objects.create(work=self.work, amount=Decimal('40'), method='cash',
                                              processed_by=self.author)
        self.client = APIClient()

    def as_user(self, user):
        self.client.force_authenticate(user)
        return self.client

    def test_colleague_sees_and_progresses_other_workers_work(self):
        c = self.as_user(self.colleague)
        ids = [w['id'] for w in c.get('/api/services/works/', {'type': 'daily'}).data]
        self.assertIn(self.work.id, ids)
        self.assertIn(self.work.id, [w['id'] for w in c.get('/api/services/works/pending/').data])

        r = c.post(f'/api/services/works/{self.work.id}/mark_completed/')
        self.assertEqual(r.status_code, 200, r.data)
        self.work.refresh_from_db()
        self.assertTrue(self.work.completed)

    def test_colleague_cannot_edit_details_or_delete(self):
        c = self.as_user(self.colleague)
        r = c.patch(f'/api/services/works/{self.work.id}/', {'title': 'Changed'}, format='json')
        self.assertEqual(r.status_code, 403)
        r = c.delete(f'/api/services/works/{self.work.id}/')
        self.assertEqual(r.status_code, 403)

    def test_cashier_sees_all_payments_and_pays_any_work(self):
        c = self.as_user(self.cashier)
        self.assertIn(self.payment.id, [p['id'] for p in c.get('/api/services/payments/').data])
        self.assertIn(self.work.id, [w['id'] for w in c.get('/api/services/payments/payable_works/').data])
        r = c.post('/api/services/payments/', {'work': self.work.id, 'amount': '60', 'method': 'cash'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        # ...but cannot edit a payment someone else recorded.
        r = c.patch(f'/api/services/payments/{self.payment.id}/', {'note': 'x'}, format='json')
        self.assertEqual(r.status_code, 403)

    def test_role_still_limits_access(self):
        # Operations-only worker has no payments access; inventory worker has no works access.
        self.assertEqual(self.as_user(self.colleague).get('/api/services/payments/').status_code, 403)
        self.assertEqual(self.as_user(self.storekeeper).get('/api/services/works/').status_code, 403)

    def test_restock_requests_shared_but_only_submitter_changes(self):
        req = PendingStockAdjustment.objects.create(
            adjustment_type='existing', material=Material.objects.get(name='Paper'), quantity=5,
            reason='low', submitted_by=self.storekeeper,
        )
        c = self.as_user(self.other_store)
        data = c.get('/api/services/pending-stock-adjustments/').data
        rows = data['results'] if isinstance(data, dict) else data
        self.assertIn(req.id, [row['id'] for row in rows])
        self.assertEqual(c.patch(f'/api/services/pending-stock-adjustments/{req.id}/', {'quantity': 9},
                                 format='json').status_code, 403)
        self.assertEqual(c.delete(f'/api/services/pending-stock-adjustments/{req.id}/').status_code, 403)
        r = self.as_user(self.storekeeper).patch(f'/api/services/pending-stock-adjustments/{req.id}/',
                                                 {'quantity': 9}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
