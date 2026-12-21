from datetime import timedelta
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models.deletion import ProtectedError
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from authentication.models import User
from services.models import (
    CreditWriteOff, DailyExpense, DailySalesReport, JobCategory, Material, Payment, Stream, Work,
)


class StreamTestBase(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(email='a@x.com', username='admin', password='p',
                                              is_admin=True, is_staff=True)
        self.worker = User.objects.create_user(email='w@x.com', username='worker', password='p',
                                               is_worker=True, worker_role='generalist')
        self.general = Stream.get_default()
        self.frames = Stream.objects.create(name='Picture frames', color='#AA5500', display_order=1)
        self.paper = Material.objects.create(name='Paper', unit='sheets', current_stock=1000, reorder_threshold=5)
        self.print_cat = JobCategory.objects.create(name='Printing', stream=self.general, unit_rate=Decimal('2'),
                                                    default_material=self.paper, material=self.paper)
        self.frame_cat = JobCategory.objects.create(name='Framing', stream=self.frames, unit_rate=Decimal('50'),
                                                    default_material=self.paper, material=self.paper)
        self.client = APIClient()

    def make_work(self, category, price='100', **extra):
        return Work.objects.create(title='Job', description='d', price=Decimal(price), category=category,
                                   worker=self.worker, **extra)


class StreamModelTests(StreamTestBase):
    def test_work_and_payment_copy_stream(self):
        work = self.make_work(self.frame_cat)
        payment = Payment.objects.create(work=work, amount=Decimal('40'), method='cash')
        self.assertEqual(work.stream, self.frames)
        self.assertEqual(payment.stream, self.frames)

    def test_changing_category_stream_only_affects_new_works(self):
        old_work = self.make_work(self.frame_cat)
        old_payment = Payment.objects.create(work=old_work, amount=Decimal('10'), method='cash')
        self.frame_cat.stream = self.general
        self.frame_cat.save()

        old_work.refresh_from_db()
        old_work.title = 'edited'
        old_work.save()
        old_work.refresh_from_db()
        self.assertEqual(old_work.stream, self.frames)
        late_payment = Payment.objects.create(work=old_work, amount=Decimal('5'), method='cash')
        self.assertEqual(late_payment.stream, self.frames)
        old_payment.refresh_from_db()
        self.assertEqual(old_payment.stream, self.frames)
        self.assertEqual(self.make_work(self.frame_cat).stream, self.general)

    def test_write_off_copies_stream(self):
        work = self.make_work(self.frame_cat, is_credit=True)
        write_off = CreditWriteOff.objects.create(work=work, amount=Decimal('100'), note='bad debt')
        self.assertEqual(write_off.stream, self.frames)

    def test_expense_shared_is_null(self):
        report = DailySalesReport.objects.create(date=timezone.localdate(), generated_by=self.worker)
        shared = DailyExpense.objects.create(report=report, description='Rent', amount=Decimal('5'))
        tagged = DailyExpense.objects.create(report=report, description='Glass', amount=Decimal('5'),
                                             stream=self.frames)
        self.assertTrue(shared.is_shared)
        self.assertFalse(tagged.is_shared)
        self.assertEqual(DailyExpense.objects.filter(stream__isnull=True).count(), 1)

    def test_name_unique_case_insensitive(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Stream.objects.create(name='picture FRAMES')

    def test_stream_with_records_cannot_be_deleted(self):
        self.make_work(self.frame_cat)
        with self.assertRaises(ProtectedError):
            self.frames.delete()
        self.assertTrue(self.frames.has_records())

    def test_category_without_stream_falls_back_to_general(self):
        category = JobCategory.objects.create(name='Misc')
        self.assertEqual(category.stream, self.general)


class StreamApiTests(StreamTestBase):
    def test_everyone_can_list_admin_manages(self):
        self.client.force_authenticate(self.worker)
        r = self.client.get('/api/services/streams/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual([s['name'] for s in r.data], ['General', 'Picture frames'])
        self.assertEqual(r.data[1]['categories_count'], 1)
        self.assertEqual(self.client.post('/api/services/streams/', {'name': 'X'}).status_code, 403)

        self.client.force_authenticate(self.admin)
        r = self.client.post('/api/services/streams/', {'name': 'Large format', 'color': '#123456'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        r = self.client.post('/api/services/streams/', {'name': 'large FORMAT'}, format='json')
        self.assertEqual(r.status_code, 400)
        r = self.client.post('/api/services/streams/', {'name': '  '}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_delete_rules(self):
        self.client.force_authenticate(self.admin)
        r = self.client.delete(f'/api/services/streams/{self.frames.id}/')
        self.assertEqual(r.status_code, 400)
        r = self.client.patch(f'/api/services/streams/{self.frames.id}/', {'is_active': False}, format='json')
        self.assertEqual(r.status_code, 200)
        empty = Stream.objects.create(name='Unused')
        self.assertEqual(self.client.delete(f'/api/services/streams/{empty.id}/').status_code, 204)
        r = self.client.get('/api/services/streams/', {'active': 'true'})
        self.assertEqual([s['name'] for s in r.data], ['General'])


class CategoryStreamTests(StreamTestBase):
    def setUp(self):
        super().setUp()
        self.client.force_authenticate(self.admin)

    def test_stream_required_on_create(self):
        r = self.client.post('/api/services/job-categories/', {'name': 'Mugs'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('stream', r.data)
        r = self.client.post('/api/services/job-categories/', {'name': 'Mugs', 'stream': self.frames.id}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['stream_name'], 'Picture frames')

    def test_inactive_stream_cannot_be_newly_chosen(self):
        self.frames.is_active = False
        self.frames.save()
        r = self.client.post('/api/services/job-categories/', {'name': 'Mugs', 'stream': self.frames.id}, format='json')
        self.assertEqual(r.status_code, 400)
        # A category already in the deactivated stream can still be edited.
        r = self.client.patch(f'/api/services/job-categories/{self.frame_cat.id}/',
                              {'name': 'Framing 2', 'stream': self.frames.id}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        r = self.client.patch(f'/api/services/job-categories/{self.frame_cat.id}/', {'stream': None}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_select_options_carry_stream(self):
        r = self.client.get('/api/services/job-categories/select_options/')
        by_name = {c['name']: c for c in r.data}
        self.assertEqual(by_name['Framing']['stream_name'], 'Picture frames')

    def test_select_options_filter_by_stream(self):
        r = self.client.get('/api/services/job-categories/select_options/', {'stream': self.frames.id})
        self.assertEqual(r.status_code, 200)
        self.assertEqual([c['name'] for c in r.data], ['Framing'])

        r = self.client.get('/api/services/job-categories/select_options/', {'stream': 'abc'})
        self.assertEqual(r.status_code, 400)


class WorkStreamTests(StreamTestBase):
    def create_work_via_api(self, category, **extra):
        payload = {'title': 'Frame A3', 'description': 'oak', 'category': category.id, 'material_quantity': 1,
                   'payment_method': 'cash', 'amount_paid': 0, 'due_date': str(timezone.localdate()),
                   'customer_name': 'Ama', 'customer_phone': '0241234567', **extra}
        return self.client.post('/api/services/works/', payload, format='json')

    def test_worker_work_takes_category_stream_and_cannot_override(self):
        self.client.force_authenticate(self.worker)
        r = self.create_work_via_api(self.frame_cat, stream=self.general.id)
        self.assertEqual(r.status_code, 201, r.data)
        work = Work.objects.get(title='Frame A3')
        self.assertEqual(work.stream, self.frames)

        r = self.client.get('/api/services/works/', {'type': 'daily'})
        row = next(w for w in r.data if w['id'] == work.id)
        self.assertEqual((row['stream_name'], row['stream_color']), ('Picture frames', '#AA5500'))

    def test_part_payment_at_creation_goes_to_work_stream(self):
        self.client.force_authenticate(self.worker)
        r = self.create_work_via_api(self.frame_cat, amount_paid=20)
        self.assertEqual(r.status_code, 201, r.data)
        payment = Payment.objects.get(work__title='Frame A3')
        self.assertEqual(payment.stream, self.frames)

    def test_stream_filter(self):
        self.make_work(self.frame_cat)
        self.make_work(self.print_cat)
        self.client.force_authenticate(self.admin)
        r = self.client.get('/api/services/works/', {'stream': self.frames.id})
        self.assertEqual({w['stream_name'] for w in r.data}, {'Picture frames'})


class PaymentStreamTests(StreamTestBase):
    def setUp(self):
        super().setUp()
        self.client.force_authenticate(self.admin)

    def test_payment_api_records_work_stream_and_filters(self):
        frame_work = self.make_work(self.frame_cat)
        print_work = self.make_work(self.print_cat)
        r = self.client.post('/api/services/payments/', {'work': frame_work.id, 'amount': '30', 'method': 'cash'},
                             format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['stream_name'], 'Picture frames')
        Payment.objects.create(work=print_work, amount=Decimal('10'), method='cash')
        r = self.client.get('/api/services/payments/', {'stream': self.frames.id})
        self.assertEqual([p['stream_name'] for p in r.data], ['Picture frames'])

    def test_credit_owed_shared_list_with_stream_filter_and_write_off_stream(self):
        frame_credit = self.make_work(self.frame_cat, is_credit=True, customer_name='Ama', customer_phone='0241')
        self.make_work(self.print_cat, is_credit=True, customer_name='Kofi', customer_phone='0242')
        r = self.client.get('/api/services/payments/credit_owed/')
        self.assertEqual({row['stream_name'] for row in r.data}, {'General', 'Picture frames'})
        r = self.client.get('/api/services/payments/credit_owed/', {'stream': self.frames.id})
        self.assertEqual([row['id'] for row in r.data], [frame_credit.id])

        # Partial credit payment is a normal payment in the work's stream; balance stays on the row.
        r = self.client.post('/api/services/payments/', {'work': frame_credit.id, 'amount': '40', 'method': 'cash',
                                                          'auto_clear_credit': True}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        r = self.client.get('/api/services/payments/credit_owed/', {'stream': self.frames.id})
        self.assertEqual((r.data[0]['credit_status'], str(r.data[0]['balance'])), ('partly_paid', '60.00'))

        r = self.client.post('/api/services/payments/write_off_credit/', {'work': frame_credit.id, 'note': 'gone'},
                             format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['stream'], self.frames.id)
        self.assertEqual(CreditWriteOff.objects.get().stream, self.frames)


class ReportStreamTests(StreamTestBase):
    def setUp(self):
        super().setUp()
        self.client.force_authenticate(self.admin)
        self.today = timezone.localdate()

    def new_report(self, date):
        return DailySalesReport.objects.create(date=date, generated_by=self.admin)

    def add_expense(self, report, stream, amount, description='x'):
        return self.client.post('/api/services/daily-expenses/', {
            'report_id': report.id, 'description': description, 'amount': amount, 'category': 'other',
            'stream': stream,
        }, format='json')

    def test_expense_requires_explicit_stream_or_shared(self):
        report = self.new_report(self.today)
        r = self.client.post('/api/services/daily-expenses/', {
            'report_id': report.id, 'description': 'Rent', 'amount': '10', 'category': 'other'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('stream', r.data)
        r = self.add_expense(report, 'shared', '10')
        self.assertEqual((r.status_code, r.data['stream'], r.data['is_shared'], r.data['stream_name']),
                         (201, None, True, 'Shared'))
        r = self.add_expense(report, self.frames.id, '5')
        self.assertEqual((r.status_code, r.data['stream_name']), (201, 'Picture frames'))
        self.frames.is_active = False
        self.frames.save()
        self.assertEqual(self.add_expense(report, self.frames.id, '5').status_code, 400)

    def test_partial_credit_across_two_days_lands_on_each_day_in_payment_stream(self):
        yesterday = self.today - timedelta(days=1)
        credit = self.make_work(self.frame_cat, price='100', is_credit=True, customer_name='Ama', customer_phone='0241')
        first = Payment.objects.create(work=credit, amount=Decimal('30'), method='cash')
        Payment.objects.filter(pk=first.pk).update(paid_at=timezone.now() - timedelta(days=1))
        Payment.objects.create(work=credit, amount=Decimal('50'), method='cash')  # today
        cash_job = self.make_work(self.print_cat, price='20')
        Payment.objects.create(work=cash_job, amount=Decimal('20'), method='cash')  # today, General

        # The category moves stream after the fact: today's report still uses the stored payment stream.
        self.frame_cat.stream = self.general
        self.frame_cat.save()

        y_report = self.new_report(yesterday)
        r = self.client.post(f'/api/services/sales-reports/{y_report.id}/generate_from_works/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([(s['stream_name'], str(s['payments_received'])) for s in r.data['stream_sections']],
                         [('Picture frames', '30.00')])

        report = self.new_report(self.today)
        self.add_expense(report, self.frames.id, '8')
        self.add_expense(report, self.general.id, '2')
        self.add_expense(report, 'shared', '15')
        r = self.client.post(f'/api/services/sales-reports/{report.id}/generate_from_works/')
        self.assertEqual(r.status_code, 200, r.data)
        sections = {s['stream_name']: s for s in r.data['stream_sections']}
        self.assertEqual(list(sections), ['General', 'Picture frames'])  # display order
        self.assertEqual(sections['Picture frames']['payments_received'], Decimal('50'))
        self.assertEqual(sections['Picture frames']['net'], Decimal('42'))
        self.assertEqual(sections['General']['payments_received'], Decimal('20'))
        self.assertEqual(sections['General']['net'], Decimal('18'))
        self.assertEqual(Decimal(r.data['shared_expenses_total']), Decimal('15'))

        # Combined payments equal every payment received that day across streams.
        paid_today = sum(p.amount for p in Payment.objects.filter(paid_at__date=self.today))
        self.assertEqual(Decimal(r.data['total_payments_received']), paid_today)
        self.assertEqual(Decimal(r.data['total_payments_received']),
                         sum(s['payments_received'] for s in r.data['stream_sections']))
        self.assertEqual(Decimal(r.data['total_expenses']), Decimal('25'))
        self.assertEqual(Decimal(r.data['net_total']), Decimal('45'))

        r = self.client.get('/api/services/summary/sales-reports/')
        by_stream = {e['stream_name']: e for e in r.data['by_stream_this_month']}
        self.assertEqual(by_stream['Picture frames']['payments_received'], Decimal('80'))
        self.assertEqual(Decimal(r.data['shared_expenses_this_month']), Decimal('15'))

    def test_legacy_report_lines_show_as_general(self):
        from services.models import DailySalesReportItem
        report = self.new_report(self.today)
        DailySalesReportItem.objects.create(report=report, category=self.print_cat, total_works=1,
                                            total_amount=Decimal('5'), payments_received=Decimal('5'))
        r = self.client.get(f'/api/services/sales-reports/{report.id}/')
        self.assertEqual([s['stream_name'] for s in r.data['stream_sections']], ['General'])


class AnalyticsStreamTests(StreamTestBase):
    def setUp(self):
        super().setUp()
        self.client.force_authenticate(self.admin)
        frame_work = self.make_work(self.frame_cat, price='100', customer_name='Ama')
        self.make_work(self.frame_cat, price='50', customer_name='Esi', completed=True)
        print_work = self.make_work(self.print_cat, price='20', customer_name='Kofi')
        Payment.objects.create(work=frame_work, amount=Decimal('60'), method='cash', processed_by=self.worker)
        Payment.objects.create(work=print_work, amount=Decimal('20'), method='cash', processed_by=self.admin)
        report = DailySalesReport.objects.create(date=timezone.localdate(), generated_by=self.admin)
        DailyExpense.objects.create(report=report, description='Glass', amount=Decimal('10'), stream=self.frames)
        DailyExpense.objects.create(report=report, description='Rent', amount=Decimal('5'))

    def test_overview_respects_stream(self):
        r = self.client.get('/api/services/summary/daily/', {'stream': self.frames.id})
        self.assertEqual((r.data['new_works_today'], r.data['incomplete_works'], r.data['revenue_today']), (2, 1, 60.0))
        r = self.client.get('/api/services/summary/daily/')
        self.assertEqual((r.data['new_works_today'], r.data['revenue_today']), (3, 80.0))
        r = self.client.get('/api/services/statistics/works/', {'stream': self.frames.id})
        self.assertEqual(r.data['overall']['total_works'], 2)
        self.assertEqual({c['name'] for c in r.data['by_category']}, {'Framing'})

    def test_insights_filter_and_by_stream(self):
        r = self.client.get('/api/services/admin-dashboard/', {'stream': self.frames.id})
        self.assertEqual((r.data['total_works'], r.data['total_revenue'], r.data['total_customers']),
                         (2, Decimal('60'), 2))
        self.assertEqual([(e['username'], e['payments_total']) for e in r.data['payments_by_employee']],
                         [('worker', Decimal('60'))])
        self.assertEqual({c['name']: c['works_count'] for c in r.data['works_by_category']}, {'Framing': 2})

        by_stream = r.data['by_stream']
        rows = {row['stream_name']: row for row in by_stream['streams']}
        self.assertEqual((rows['Picture frames']['works'], rows['Picture frames']['net']), (2, Decimal('50')))
        self.assertEqual((rows['General']['payments_received'], rows['General']['expenses']), (Decimal('20'), Decimal('0')))
        self.assertEqual(by_stream['shared_expenses'], Decimal('5'))
        self.assertEqual(by_stream['combined'],
                         {'works': 3, 'payments_received': Decimal('80'), 'expenses': Decimal('15'), 'net': Decimal('65')})


class HistoryStreamTests(StreamTestBase):
    def test_movements_show_and_filter_by_work_stream(self):
        from services.models import StockMovement
        frame_work = self.make_work(self.frame_cat)
        print_work = self.make_work(self.print_cat)
        StockMovement.objects.create(material=self.paper, movement_type='outflow', quantity=1,
                                     reference_type='job', reference_id=frame_work.id)
        StockMovement.objects.create(material=self.paper, movement_type='outflow', quantity=1,
                                     reference_type='job', reference_id=print_work.id)
        StockMovement.objects.create(material=self.paper, movement_type='inflow', quantity=5,
                                     reference_type='adjustment', reference_id=0)
        self.client.force_authenticate(self.admin)
        r = self.client.get('/api/services/stock-movements/')
        self.assertEqual(sorted(str(m['stream_name']) for m in r.data), ['General', 'None', 'Picture frames'])
        r = self.client.get('/api/services/stock-movements/', {'stream': self.frames.id})
        self.assertEqual([(m['related_work_id'], m['stream_name']) for m in r.data],
                         [(frame_work.id, 'Picture frames')])


class NotificationStreamTests(StreamTestBase):
    def test_new_work_notification_names_stream(self):
        from services.models import Notification
        self.make_work(self.frame_cat, customer_name='Ama')
        note = Notification.objects.get(recipient=self.worker, notification_type='new_work')
        self.assertIn('[Picture frames]', note.message)
