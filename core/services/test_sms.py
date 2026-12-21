from datetime import timedelta
from decimal import Decimal
from unittest.mock import MagicMock, patch

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from authentication.models import User
from authentication.sms_backends import normalize_phone_number, send_bulk_sms
from services.models import CustomerContact, JobCategory, MarketingMessage, Payment, SMSLog, Work
from services.sms_service import send_due_debt_reminders, build_completion_message


def teleconic_ok(count=1):
    response = MagicMock(ok=True, status_code=200)
    response.json.return_value = {
        'success': True,
        'data': {'request_id': 'req-1', 'recipients_count': count, 'queued': count, 'errored': 0,
                 'remaining_balance': 50, 'sms_ids': list(range(count))},
    }
    return response


def teleconic_error(code, body):
    response = MagicMock(ok=False, status_code=code, headers={})
    response.json.return_value = body
    return response


@override_settings(TELECONIC_API_KEY='test-key', TELECONIC_SENDER_ID='BrainArtz',
                   TELECONIC_API_URL='https://sms.teleconic.com/api/v1')
class TeleconicClientTests(TestCase):
    def test_normalizes_ghana_numbers(self):
        self.assertEqual(normalize_phone_number('024 123 4567'), '233241234567')
        self.assertEqual(normalize_phone_number('+233 24-123-4567'), '233241234567')

    @patch('authentication.sms_backends.requests.post')
    def test_batch_payload_and_headers(self, post):
        post.return_value = teleconic_ok(2)
        result = send_bulk_sms(['0241234567', '+233241234567', '0201112222', 'bad'], 'Hi', idempotency_key='k1')
        self.assertTrue(result.success)
        url = post.call_args.args[0]
        kwargs = post.call_args.kwargs
        self.assertEqual(url, 'https://sms.teleconic.com/api/v1/sms/send')
        self.assertEqual(kwargs['json']['to'], '233241234567,233201112222')
        self.assertEqual(kwargs['json']['sender_id'], 'BrainArtz')
        self.assertEqual(kwargs['headers']['Authorization'], 'Bearer test-key')
        self.assertEqual(kwargs['headers']['Idempotency-Key'], 'k1')

    @patch('authentication.sms_backends.requests.post')
    def test_insufficient_balance_reported(self, post):
        post.return_value = teleconic_error(402, {'success': False, 'error': 'Insufficient balance'})
        result = send_bulk_sms(['0241234567'], 'Hi')
        self.assertFalse(result.success)
        self.assertIn('Insufficient', result.error)

    @override_settings(TELECONIC_API_KEY='')
    def test_missing_key(self):
        self.assertFalse(send_bulk_sms(['0241234567'], 'Hi').success)


@override_settings(TELECONIC_API_KEY='test-key', SMS_BUSINESS_NAME='BrainArtz')
class CustomerSMSTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(email='a@x.com', username='a', password='p', is_admin=True, is_staff=True)
        self.worker = User.objects.create_user(email='w@x.com', username='w', password='p', is_worker=True, worker_role='cashier')
        self.category = JobCategory.objects.create(name='Print', send_completion_notification=True)
        self.client = APIClient()

    def credit_work(self, due_in_days, **extra):
        return Work.objects.create(
            title='Banner', price=Decimal('100'), category=self.category, worker=self.worker,
            customer_name='Ama', customer_phone='0241234567', is_credit=True,
            due_date=timezone.localdate() + timedelta(days=due_in_days), **extra,
        )

    @patch('authentication.sms_backends.requests.post')
    def test_marketing_template_sends_one_batch_to_opted_in(self, post):
        post.return_value = teleconic_ok(2)
        CustomerContact.objects.create(name='A', phone='0241111111')
        CustomerContact.objects.create(name='B', phone='0242222222')
        CustomerContact.objects.create(name='C', phone='0243333333', opted_out=True)
        template = MarketingMessage.objects.create(title='Promo', message='20% off this week')
        self.client.force_authenticate(self.admin)
        r = self.client.post(f'/api/services/marketing-messages/{template.id}/send/', {}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(post.call_count, 1)
        self.assertEqual(set(post.call_args.kwargs['json']['to'].split(',')), {'233241111111', '233242222222'})
        template.refresh_from_db()
        self.assertEqual(template.times_used, 1)
        self.assertEqual(SMSLog.objects.get().kind, SMSLog.KIND_MARKETING)

    @patch('authentication.sms_backends.requests.post')
    def test_failed_send_returns_error(self, post):
        post.return_value = teleconic_error(402, {'error': 'Insufficient balance'})
        CustomerContact.objects.create(name='A', phone='0241111111')
        template = MarketingMessage.objects.create(title='Promo', message='Hi')
        self.client.force_authenticate(self.admin)
        r = self.client.post(f'/api/services/marketing-messages/{template.id}/send/', {}, format='json')
        self.assertEqual(r.status_code, 502)
        self.assertIn('balance', r.data['error'].lower())

    @patch('authentication.sms_backends.requests.post')
    def test_completion_sms_includes_credit_balance(self, post):
        post.return_value = teleconic_ok()
        work = self.credit_work(5)
        Payment.objects.create(work=work, amount=Decimal('40'), method='cash')
        work.completed = True
        work.save()
        from services.tasks import send_work_completion_sms
        self.assertTrue(send_work_completion_sms(work.pk))
        message = post.call_args.kwargs['json']['message']
        self.assertIn('completed', message)
        self.assertIn('GHS 60.00', message)
        # A retry of the same completion is not sent again.
        send_work_completion_sms(work.pk)
        self.assertEqual(post.call_count, 1)

    def test_completion_message_fully_paid(self):
        work = Work.objects.create(title='Flyers', price=Decimal('10'), category=self.category,
                                   customer_name='Kofi', customer_phone='0241234567')
        Payment.objects.create(work=work, amount=Decimal('10'), method='cash')
        self.assertNotIn('Balance', build_completion_message(work))

    @patch('authentication.sms_backends.requests.post')
    def test_daily_reminders_follow_schedule(self, post):
        post.return_value = teleconic_ok()
        due_tomorrow = self.credit_work(1)
        overdue = self.credit_work(-4)
        self.credit_work(10)  # not due yet
        self.credit_work(-4, credit_cleared=True)  # settled
        paid = self.credit_work(-4)
        Payment.objects.create(work=paid, amount=Decimal('100'), method='cash')

        self.assertEqual(send_due_debt_reminders(), {'sent': 2, 'failed': 0})
        self.assertIn('due on', post.call_args_list[0].kwargs['json']['message'] + post.call_args_list[1].kwargs['json']['message'])
        overdue.refresh_from_db()
        self.assertEqual(overdue.reminder_count, 1)

        # Same day again: nothing new. After the interval: both again.
        self.assertEqual(send_due_debt_reminders(), {'sent': 0, 'failed': 0})
        later = timezone.localdate() + timedelta(days=3)
        self.assertEqual(send_due_debt_reminders(today=later), {'sent': 2, 'failed': 0})
        due_tomorrow.refresh_from_db()
        self.assertEqual(due_tomorrow.reminder_count, 2)

    @patch('authentication.sms_backends.requests.post')
    def test_manual_reminder_permissions(self, post):
        post.return_value = teleconic_ok()
        work = self.credit_work(-1)
        # Access follows the role, not who created the work.
        no_payments = User.objects.create_user(email='i@x.com', username='i', password='p', is_worker=True,
                                               worker_role='inventory', worker_roles=['inventory'])
        self.client.force_authenticate(no_payments)
        r = self.client.post('/api/services/payments/send_debt_reminder/', {'work': work.id}, format='json')
        self.assertEqual(r.status_code, 403)
        cashier = User.objects.create_user(email='o@x.com', username='o', password='p', is_worker=True,
                                           worker_role='cashier', worker_roles=['cashier'])
        self.client.force_authenticate(cashier)
        r = self.client.post('/api/services/payments/send_debt_reminder/', {'work': work.id}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIn('overdue', post.call_args.kwargs['json']['message'])

    @patch('authentication.sms_backends.requests.get')
    def test_balance_endpoint(self, get):
        get.return_value = MagicMock(ok=True, status_code=200)
        get.return_value.json.return_value = {'success': True, 'data': {'balance': 99, 'sender_ids': ['BrainArtz']}}
        self.client.force_authenticate(self.admin)
        r = self.client.get('/api/services/sms/balance/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['balance'], 99)


@override_settings(TELECONIC_API_KEY='test-key', SMS_BUSINESS_NAME='BrainArtz', SMS_BUSINESS_PHONE='')
class SMSTemplateTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(email='a@x.com', username='a', password='p', is_admin=True, is_staff=True)
        self.worker = User.objects.create_user(email='w@x.com', username='w', password='p', is_worker=True, worker_role='cashier')
        self.category = JobCategory.objects.create(name='Print', send_completion_notification=True)
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def credit_work(self):
        return Work.objects.create(
            title='Banner', price=Decimal('100'), category=self.category, worker=self.worker,
            customer_name='Ama', customer_phone='0241234567', is_credit=True,
            due_date=timezone.localdate() - timedelta(days=2),
        )

    def test_list_templates_has_defaults_and_preview(self):
        r = self.client.get('/api/services/sms/templates/')
        self.assertEqual(r.status_code, 200)
        kinds = {t['kind']: t for t in r.data['templates']}
        self.assertEqual(set(kinds), {'work_completion', 'debt_reminder'})
        self.assertIn('Ama Mensah', kinds['debt_reminder']['preview'])
        self.assertIn('customer_name', r.data['placeholders'])

    def test_rejects_unknown_placeholder(self):
        r = self.client.put('/api/services/sms/templates/debt_reminder/', {'body': 'Hi {nme}'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('{nme}', r.data['body'][0])

    def test_workers_cannot_edit_templates(self):
        self.client.force_authenticate(self.worker)
        r = self.client.put('/api/services/sms/templates/debt_reminder/', {'body': 'Hi'}, format='json')
        self.assertEqual(r.status_code, 403)

    @patch('authentication.sms_backends.requests.post')
    def test_edited_template_is_used_and_can_be_disabled(self, post):
        post.return_value = teleconic_ok()
        r = self.client.put('/api/services/sms/templates/debt_reminder/',
                            {'body': 'Pay {balance} please, {customer_name}. ({days_overdue} days late)'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        work = self.credit_work()
        send_due_debt_reminders()
        self.assertEqual(post.call_args.kwargs['json']['message'], 'Pay GHS 100.00 please, Ama. (2 days late)')

        self.client.put('/api/services/sms/templates/debt_reminder/', {'is_enabled': False}, format='json')
        later = timezone.localdate() + timedelta(days=5)
        self.assertEqual(send_due_debt_reminders(today=later), {'sent': 0, 'failed': 0})

    @patch('authentication.sms_backends.requests.post')
    def test_manual_reminder_with_edited_text_and_resend(self, post):
        post.return_value = teleconic_ok()
        work = self.credit_work()
        r = self.client.get('/api/services/payments/debt_reminder_preview/', {'work': work.id})
        self.assertIn('overdue', r.data['message'])
        r = self.client.post('/api/services/payments/send_debt_reminder/',
                             {'work': work.id, 'message': 'Custom note for Ama'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(post.call_args.kwargs['json']['message'], 'Custom note for Ama')

        r = self.client.post(f"/api/services/sms/{r.data['id']}/resend/")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(post.call_count, 2)
        r = self.client.get('/api/services/sms/', {'kind': 'debt_reminder'})
        self.assertEqual(r.data['count'], 2)
