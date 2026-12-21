from django.test import TestCase
from rest_framework.test import APIClient

from authentication.models import User


class AccountSettingsTests(TestCase):
    """The signed-in user's own account: what they can see and what they can change."""

    def setUp(self):
        self.worker = User.objects.create_user(
            email='w@x.com', username='worker', password='old-pass-123', first_name='Kofi',
            is_worker=True, worker_role='operations', worker_roles=['operations'],
        )
        self.client = APIClient()
        self.client.force_authenticate(self.worker)

    def test_me_returns_account_information(self):
        r = self.client.get('/auth/users/me/')
        self.assertEqual(r.status_code, 200)
        for field in ('email', 'username', 'first_name', 'last_name', 'worker_roles',
                      'worker_permissions', 'date_joined', 'last_login', 'profile'):
            self.assertIn(field, r.data)
        self.assertEqual(r.data['worker_permissions'], ['works'])

    def test_user_can_change_own_name(self):
        r = self.client.patch('/auth/users/me/', {'first_name': ' Ama ', 'last_name': ''}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.worker.refresh_from_db()
        self.assertEqual((self.worker.first_name, self.worker.last_name), ('Ama', ''))

    def test_first_name_cannot_be_blank(self):
        r = self.client.patch('/auth/users/me/', {'first_name': '  '}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_user_cannot_change_own_access(self):
        payload = {'worker_roles': ['generalist'], 'worker_role': 'generalist', 'is_worker': False,
                   'is_active': False, 'is_admin': True, 'email': 'new@x.com', 'username': 'boss'}
        for url in ('/auth/users/me/', f'/auth/users/{self.worker.id}/'):
            r = self.client.patch(url, payload, format='json')
            self.assertEqual(r.status_code, 200, r.data)
        self.worker.refresh_from_db()
        self.assertEqual(self.worker.worker_roles, ['operations'])
        self.assertEqual(self.worker.worker_role, 'operations')
        self.assertTrue(self.worker.is_worker)
        self.assertTrue(self.worker.is_active)
        self.assertFalse(self.worker.is_admin)
        self.assertEqual((self.worker.email, self.worker.username), ('w@x.com', 'worker'))

    def test_change_password(self):
        r = self.client.post('/api/authentication/change-password/', {
            'old_password': 'wrong', 'new_password': 'new-pass-456', 'confirm_password': 'new-pass-456',
        }, format='json')
        self.assertEqual(r.status_code, 400)

        r = self.client.post('/api/authentication/change-password/', {
            'old_password': 'old-pass-123', 'new_password': 'new-pass-456', 'confirm_password': 'new-pass-456',
        }, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.worker.refresh_from_db()
        self.assertTrue(self.worker.check_password('new-pass-456'))

    def test_sign_in_records_last_login(self):
        self.assertIsNone(self.worker.last_login)
        r = APIClient().post('/auth/jwt/create/', {'email': 'w@x.com', 'password': 'old-pass-123'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.worker.refresh_from_db()
        self.assertIsNotNone(self.worker.last_login)


class InviteRegistrationTests(TestCase):
    def setUp(self):
        from datetime import timedelta
        from django.utils import timezone
        from authentication.models import InvitationToken
        self.InvitationToken = InvitationToken
        self.future = timezone.now() + timedelta(hours=24)
        self.past = timezone.now() - timedelta(minutes=1)
        self.invite = InvitationToken.objects.create(phone='0241234567', expires_at=self.future)
        self.client = APIClient()

    def url(self, invite=None):
        return f'/api/authentication/register/{(invite or self.invite).token}/'

    def payload(self, **extra):
        return {'first_name': 'Ama', 'last_name': 'Mensah', 'username': 'ama', 'email': 'ama@x.com',
                'password': 'Str0ng-pass-99', 're_password': 'Str0ng-pass-99', **extra}

    def test_check_invite(self):
        r = self.client.get(self.url())
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.data['valid'], r.data['email'], r.data['phone']), (True, '', '*******567'))

    def test_check_invalid_expired_used(self):
        import uuid
        r = self.client.get(f'/api/authentication/register/{uuid.uuid4()}/')
        self.assertEqual(r.status_code, 400)
        self.assertIn('not valid', r.data['detail'])

        expired = self.InvitationToken.objects.create(phone='1', expires_at=self.past)
        self.assertIn('expired', self.client.get(self.url(expired)).data['detail'])

        used = self.InvitationToken.objects.create(phone='1', expires_at=self.future, used=True)
        self.assertIn('already been used', self.client.get(self.url(used)).data['detail'])

    def test_register_creates_worker_signs_in_and_consumes_invite(self):
        r = self.client.post(self.url(), self.payload(), format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertIn('access', r.data)
        user = User.objects.get(username='ama')
        self.assertEqual((user.first_name, user.last_name, user.email), ('Ama', 'Mensah', 'ama@x.com'))
        self.assertTrue(user.is_worker)
        self.assertFalse(user.is_admin)
        self.assertEqual(user.profile.phone, '0241234567')
        self.invite.refresh_from_db()
        self.assertTrue(self.invite.used)

        # Second use of the same invite is refused and creates nothing.
        r = self.client.post(self.url(), self.payload(username='ama2', email='ama2@x.com'), format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('already been used', r.data['detail'])
        self.assertEqual(User.objects.count(), 1)

        # The worker can sign in with the email they chose.
        r = APIClient().post('/auth/jwt/create/', {'email': 'ama@x.com', 'password': 'Str0ng-pass-99'}, format='json')
        self.assertEqual(r.status_code, 200)

    def test_email_required_without_invite_email(self):
        r = self.client.post(self.url(), self.payload(email=''), format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('email', r.data)
        self.assertFalse(User.objects.exists())

    def test_invite_email_is_used_and_cannot_be_overridden(self):
        invite = self.InvitationToken.objects.create(phone='1', email='Kofi@X.com', expires_at=self.future)
        self.assertEqual(self.client.get(self.url(invite)).data['email'], 'Kofi@X.com')
        r = self.client.post(self.url(invite), self.payload(email='other@x.com'), format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(User.objects.filter(email='Kofi@x.com').exists())

    def test_validation(self):
        r = self.client.post(self.url(), self.payload(first_name=' '), format='json')
        self.assertIn('first_name', r.data)
        r = self.client.post(self.url(), self.payload(re_password='nope-nope-1'), format='json')
        self.assertIn('re_password', r.data)
        User.objects.create_user(email='taken@x.com', username='Taken', password='p')
        r = self.client.post(self.url(), self.payload(username='taken', email='TAKEN@x.com'), format='json')
        self.assertIn('username', r.data)
        self.assertIn('email', r.data)
        self.invite.refresh_from_db()
        self.assertFalse(self.invite.used)


class InviteLinkTests(TestCase):
    """The SMS link must open the dashboard, not this API server (which has no page there)."""

    def setUp(self):
        self.admin = User.objects.create_user(email='a@x.com', username='admin', password='p', is_admin=True)
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def invite(self, **headers):
        from unittest.mock import patch
        with patch('authentication.views.send_sms', return_value=True) as sms:
            r = self.client.post('/api/authentication/invite/', {'phone': '0241234567'}, format='json', **headers)
        self.assertEqual(r.status_code, 201, r.data)
        self.assertIn(r.data['invite_link'], sms.call_args[0][1])
        return r.data['invite_link']

    def test_uses_dashboard_origin(self):
        link = self.invite(HTTP_ORIGIN='http://localhost:3031')
        self.assertRegex(link, r'^http://localhost:3031/portal/register/[0-9a-f-]{36}$')

    def test_ignores_unknown_origin(self):
        link = self.invite(HTTP_ORIGIN='http://evil.example')
        self.assertTrue(link.startswith('http://testserver/portal/register/'))

    def test_frontend_url_setting_wins(self):
        from django.test import override_settings
        with override_settings(FRONTEND_URL='https://app.example.com'):
            link = self.invite(HTTP_ORIGIN='http://localhost:3031')
        self.assertTrue(link.startswith('https://app.example.com/portal/register/'))
