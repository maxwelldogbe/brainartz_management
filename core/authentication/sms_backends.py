"""Teleconic SMS client.

Docs: https://sms.teleconic.com/api/v1
  POST /sms/send          (scope sms:send)
  GET  /sms/status/{id}   (scope sms:read)
  GET  /account/balance   (scope balance:read)

A successful send only means Teleconic queued the message, not that it was delivered.
"""
import logging
import re
import uuid
from dataclasses import dataclass, field
from typing import Iterable, Optional

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

DEFAULT_BASE_URL = 'https://sms.teleconic.com/api/v1'
MAX_MESSAGE_LENGTH = 1600
MAX_BATCH_SIZE = 10000
REQUEST_TIMEOUT = 30

HTTP_ERRORS = {
    400: 'SMS wallet is missing, or the sender ID is unavailable or not approved',
    401: 'Invalid, missing, expired or inactive Teleconic API key',
    402: 'Insufficient Teleconic SMS balance',
    403: 'The Teleconic API key lacks the required scope',
    404: 'Teleconic resource not found',
    409: 'Idempotency key was reused with a different payload',
    422: 'Teleconic rejected the request',
    429: 'Teleconic rate limit exceeded',
}


class SMSNotConfigured(Exception):
    pass


@dataclass
class SMSResult:
    success: bool
    request_id: str = ''
    recipients_count: int = 0
    queued: int = 0
    errored: int = 0
    sms_ids: list = field(default_factory=list)
    remaining_balance: Optional[float] = None
    error: str = ''
    status_code: Optional[int] = None

    def __bool__(self):
        return self.success


def normalize_phone_number(phone: str) -> str:
    """Return the number as international digits (Ghana default), e.g. 0241234567 -> 233241234567."""
    if not phone:
        return ''
    digits = re.sub(r'\D', '', str(phone))
    if digits.startswith('00'):
        digits = digits[2:]
    if digits.startswith('0') and len(digits) == 10:
        digits = '233' + digits[1:]
    elif len(digits) == 9:
        digits = '233' + digits
    return digits


def is_valid_phone(phone: str) -> bool:
    return 10 <= len(normalize_phone_number(phone)) <= 15


def _base_url() -> str:
    url = (getattr(settings, 'TELECONIC_API_URL', None) or DEFAULT_BASE_URL).rstrip('/')
    # Older configs pointed straight at the send endpoint.
    if url.endswith('/sms/send'):
        url = url[: -len('/sms/send')]
    return url


def _headers(idempotency_key: Optional[str] = None) -> dict:
    api_key = getattr(settings, 'TELECONIC_API_KEY', None)
    if not api_key or api_key == 'your_teleconic_api_key_here':
        raise SMSNotConfigured('TELECONIC_API_KEY is not set')
    headers = {
        'Authorization': f'Bearer {api_key}',
        'Accept': 'application/json',
        'Content-Type': 'application/json',
    }
    if idempotency_key:
        headers['Idempotency-Key'] = idempotency_key[:255]
    return headers


def _error_from_response(response) -> str:
    try:
        body = response.json()
    except ValueError:
        body = {}
    detail = body.get('error') or body.get('message') or ''
    field_errors = body.get('errors') or {}
    if field_errors:
        detail += ' ' + '; '.join(
            f"{name}: {', '.join(msgs) if isinstance(msgs, list) else msgs}"
            for name, msgs in field_errors.items()
        )
    base = HTTP_ERRORS.get(response.status_code, f'Teleconic error {response.status_code}')
    if response.status_code == 429 and response.headers.get('Retry-After'):
        base += f" (retry after {response.headers['Retry-After']}s)"
    return f'{base}: {detail.strip()}' if detail.strip() else base


def send_bulk_sms(
    phone_numbers: Iterable[str],
    message: str,
    reference: str = '',
    idempotency_key: Optional[str] = None,
    callback_url: Optional[str] = None,
) -> SMSResult:
    """Send one message to up to 10,000 recipients in a single Teleconic request."""
    recipients = []
    seen = set()
    for phone in phone_numbers:
        number = normalize_phone_number(phone)
        if 10 <= len(number) <= 15 and number not in seen:
            seen.add(number)
            recipients.append(number)

    if not recipients:
        return SMSResult(success=False, error='No valid phone numbers')
    if len(recipients) > MAX_BATCH_SIZE:
        return SMSResult(success=False, error=f'Too many recipients (max {MAX_BATCH_SIZE} per batch)')
    message = (message or '').strip()
    if not message:
        return SMSResult(success=False, error='Message is empty')
    if len(message) > MAX_MESSAGE_LENGTH:
        return SMSResult(success=False, error=f'Message is longer than {MAX_MESSAGE_LENGTH} characters')

    payload = {'to': ','.join(recipients), 'message': message}
    sender_id = getattr(settings, 'TELECONIC_SENDER_ID', None)
    if sender_id:
        payload['sender_id'] = sender_id[:11]
    if reference:
        payload['reference'] = reference[:100]
    if callback_url:
        payload['callback_url'] = callback_url

    try:
        headers = _headers(idempotency_key or uuid.uuid4().hex)
        response = requests.post(f'{_base_url()}/sms/send', json=payload, headers=headers, timeout=REQUEST_TIMEOUT)
    except SMSNotConfigured as exc:
        logger.error('Teleconic SMS not sent: %s', exc)
        return SMSResult(success=False, error=str(exc), recipients_count=len(recipients))
    except requests.RequestException as exc:
        logger.warning('Teleconic SMS request failed: %s', exc)
        return SMSResult(success=False, error=f'Could not reach Teleconic: {exc}', recipients_count=len(recipients))

    if not response.ok:
        error = _error_from_response(response)
        logger.error('Teleconic SMS failed (%s): %s', response.status_code, error)
        return SMSResult(success=False, error=error, status_code=response.status_code,
                         recipients_count=len(recipients))

    try:
        body = response.json()
    except ValueError:
        return SMSResult(success=False, error='Teleconic returned an invalid response',
                         status_code=response.status_code, recipients_count=len(recipients))

    if not body.get('success'):
        error = body.get('error') or body.get('message') or 'Teleconic did not accept the message'
        return SMSResult(success=False, error=error, status_code=response.status_code,
                         recipients_count=len(recipients))

    data = body.get('data') or {}
    result = SMSResult(
        success=True,
        request_id=data.get('request_id', ''),
        recipients_count=data.get('recipients_count', len(recipients)),
        queued=data.get('queued', 0),
        errored=data.get('errored', 0),
        sms_ids=data.get('sms_ids') or [],
        remaining_balance=data.get('remaining_balance'),
        status_code=response.status_code,
    )
    logger.info('Teleconic queued SMS request %s for %s recipient(s)', result.request_id, result.recipients_count)
    return result


def send_sms(phone_number: str, message: str, reference: str = '', idempotency_key: Optional[str] = None) -> bool:
    """Send one SMS. Returns True when Teleconic queued it."""
    return send_bulk_sms([phone_number], message, reference=reference, idempotency_key=idempotency_key).success


def get_account_balance() -> dict:
    """Wallet balance, SMS rate, statistics and approved sender IDs."""
    try:
        response = requests.get(f'{_base_url()}/account/balance', headers=_headers(), timeout=REQUEST_TIMEOUT)
    except SMSNotConfigured as exc:
        return {'configured': False, 'error': str(exc)}
    except requests.RequestException as exc:
        return {'configured': True, 'error': f'Could not reach Teleconic: {exc}'}
    if not response.ok:
        return {'configured': True, 'error': _error_from_response(response)}
    return {'configured': True, **(response.json().get('data') or {})}


def get_sms_status(request_id: str) -> list:
    """Delivery status of every message in a send request."""
    response = requests.get(
        f'{_base_url()}/sms/status', params={'request_id': request_id, 'limit': 100},
        headers=_headers(), timeout=REQUEST_TIMEOUT,
    )
    response.raise_for_status()
    data = response.json().get('data') or []
    return data if isinstance(data, list) else [data]
