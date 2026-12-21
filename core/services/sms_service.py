"""Customer SMS: marketing campaigns, work completion notices and debt reminders.

Every send goes through `dispatch_sms`, which records an SMSLog row keyed by an
idempotency key. The same key is sent to Teleconic, so a retried task never
charges twice, and a key that already queued is not sent again.
"""
import logging
import uuid
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from authentication.sms_backends import is_valid_phone, normalize_phone_number, send_bulk_sms

from .models import CustomerContact, SMSLog, Work

logger = logging.getLogger(__name__)


def business_name():
    return getattr(settings, 'SMS_BUSINESS_NAME', 'BrainArtz')


def business_phone():
    return getattr(settings, 'SMS_BUSINESS_PHONE', '')


def _money(amount):
    return f"GHS {Decimal(amount):,.2f}"


def dispatch_sms(kind, phones, message, idempotency_key=None, work=None, marketing_message=None, user=None):
    """Send one message to the given phones and record it. Returns the SMSLog."""
    numbers = []
    for phone in phones:
        number = normalize_phone_number(phone)
        if is_valid_phone(number) and number not in numbers:
            numbers.append(number)

    key = idempotency_key or f'{kind}-{uuid.uuid4().hex}'
    try:
        with transaction.atomic():
            log, created = SMSLog.objects.get_or_create(
                idempotency_key=key,
                defaults={
                    'kind': kind,
                    'message': message,
                    'recipients': ','.join(numbers),
                    'recipients_count': len(numbers),
                    'work': work,
                    'marketing_message': marketing_message,
                    'created_by': user,
                },
            )
    except IntegrityError:
        log, created = SMSLog.objects.get(idempotency_key=key), False

    if not created and log.status == SMSLog.STATUS_QUEUED:
        return log  # already sent under this key

    if not numbers:
        log.status = SMSLog.STATUS_FAILED
        log.error = 'No valid phone numbers'
        log.save(update_fields=['status', 'error'])
        return log

    result = send_bulk_sms(numbers, message, reference=f'{kind}-{log.pk}', idempotency_key=key)
    log.status = SMSLog.STATUS_QUEUED if result.success else SMSLog.STATUS_FAILED
    log.request_id = result.request_id
    log.queued_count = result.queued if result.success else 0
    log.error = result.error
    log.sent_at = timezone.now()
    log.save(update_fields=['status', 'request_id', 'queued_count', 'error', 'sent_at'])
    return log


# ---------------------------------------------------------------- marketing

def marketing_recipients(contact_ids=None):
    contacts = CustomerContact.objects.filter(opted_out=False)
    if contact_ids:
        contacts = contacts.filter(id__in=contact_ids)
    return contacts


def send_marketing_sms(message, contact_ids=None, marketing_message=None, user=None, idempotency_key=None):
    phones = list(marketing_recipients(contact_ids).values_list('phone', flat=True))
    log = dispatch_sms(
        SMSLog.KIND_MARKETING, phones, message,
        idempotency_key=idempotency_key, marketing_message=marketing_message, user=user,
    )
    if marketing_message and log.status == SMSLog.STATUS_QUEUED:
        marketing_message.increment_usage()
    return log


# ------------------------------------------------------- editable templates

TEMPLATE_DEFAULTS = {
    'work_completion': (
        "Hello {customer_name}, your job '{work_title}' at {business_name} is completed and ready."
        "{balance_note} Thank you!{contact_note}"
    ),
    'debt_reminder': (
        "Hello {customer_name}, this is a reminder from {business_name} that your balance of {balance} "
        "for '{work_title}' {due_status}. Kindly make payment.{contact_note} Thank you."
    ),
}

PLACEHOLDERS = {
    'customer_name': "Customer's name",
    'work_title': 'Title of the job',
    'business_name': 'Your business name',
    'business_phone': 'Your business phone (empty if not set)',
    'balance': 'Amount still owed, e.g. GHS 60.00',
    'due_date': 'Due date, e.g. 12 Dec 2026 (empty if none)',
    'due_status': '"is due on 12 Dec 2026", "is due today" or "was due on ... (3 days overdue)"',
    'days_overdue': 'Number of days past the due date (0 if not overdue)',
    'balance_note': 'Sentence like " Balance due: GHS 60.00 by 12 Dec 2026." (empty when fully paid)',
    'contact_note': 'Sentence like " Call 0240000000." (empty if no business phone)',
}


class TemplateError(ValueError):
    pass


def template_fields(body):
    import string
    try:
        return {name for _, name, _, _ in string.Formatter().parse(body) if name is not None}
    except ValueError as exc:
        raise TemplateError(f'Check the curly braces in the message: {exc}')


def validate_template(body):
    body = (body or '').strip()
    if not body:
        raise TemplateError('Message cannot be empty')
    if len(body) > 1600:
        raise TemplateError('Message cannot be longer than 1600 characters')
    unknown = template_fields(body) - set(PLACEHOLDERS)
    if '' in unknown:
        raise TemplateError('Empty {} found. Use a placeholder name inside the braces, e.g. {customer_name}')
    if unknown:
        raise TemplateError('Unknown placeholder(s): ' + ', '.join('{%s}' % n for n in sorted(unknown)))
    return body


def get_template(kind):
    """(body, is_enabled) for an automatic message, falling back to the built-in wording."""
    from .models import SMSTemplate
    row = SMSTemplate.objects.filter(kind=kind).first()
    if row:
        return row.body, row.is_enabled
    return TEMPLATE_DEFAULTS[kind], True


def render_template(body, context):
    try:
        return body.format_map(context).strip()
    except (KeyError, ValueError, IndexError):
        # A bad saved template must never block a customer message.
        return body.strip()


def work_context(work, today=None):
    today = today or timezone.localdate()
    if work.is_credit and not work.credit_cleared:
        owed = work.get_credit_balance()
    else:
        owed = work.get_remaining_balance()
    due = work.due_date
    days_overdue = (today - due).days if due and due < today else 0
    if days_overdue:
        due_status = f"was due on {due:%d %b %Y} ({days_overdue} day{'s' if days_overdue != 1 else ''} overdue)"
    elif due == today:
        due_status = 'is due today'
    elif due:
        due_status = f'is due on {due:%d %b %Y}'
    else:
        due_status = 'is outstanding'
    balance_note = ''
    if owed > 0:
        balance_note = f' Balance due: {_money(owed)}' + (f' by {due:%d %b %Y}' if due else '') + '.'
    return {
        'customer_name': (work.customer_name or '').strip() or 'Customer',
        'work_title': work.title,
        'business_name': business_name(),
        'business_phone': business_phone(),
        'balance': _money(owed),
        'due_date': f'{due:%d %b %Y}' if due else '',
        'due_status': due_status,
        'days_overdue': days_overdue,
        'balance_note': balance_note,
        'contact_note': f' Call {business_phone()}.' if business_phone() else '',
    }


def sample_context():
    """Example values for previews on the dashboard."""
    return {
        'customer_name': 'Ama Mensah',
        'work_title': 'Wedding banner',
        'business_name': business_name(),
        'business_phone': business_phone(),
        'balance': 'GHS 60.00',
        'due_date': '12 Dec 2026',
        'due_status': 'was due on 12 Dec 2026 (3 days overdue)',
        'days_overdue': 3,
        'balance_note': ' Balance due: GHS 60.00 by 12 Dec 2026.',
        'contact_note': f' Call {business_phone()}.' if business_phone() else '',
    }


# ---------------------------------------------------------- work completion

def build_completion_message(work):
    body, _ = get_template('work_completion')
    return render_template(body, work_context(work))


def send_completion_sms(work):
    if not work.completed or not is_valid_phone(work.customer_phone):
        return None
    if not get_template('work_completion')[1]:
        return None
    stamp = int((work.completed_at or timezone.now()).timestamp())
    return dispatch_sms(
        SMSLog.KIND_COMPLETION, [work.customer_phone], build_completion_message(work),
        idempotency_key=f'work-{work.pk}-completed-{stamp}', work=work,
    )


# ------------------------------------------------------------ debt reminders

def reminder_interval_days():
    return max(int(getattr(settings, 'DEBT_REMINDER_INTERVAL_DAYS', 3)), 1)


def reminder_days_before_due():
    return max(int(getattr(settings, 'DEBT_REMINDER_DAYS_BEFORE_DUE', 1)), 0)


def build_debt_reminder_message(work, today=None):
    body, _ = get_template('debt_reminder')
    return render_template(body, work_context(work, today))


def credit_works_with_balance():
    works = Work.objects.filter(is_credit=True, credit_cleared=False).exclude(customer_phone='')
    return [w for w in works if w.get_credit_balance() > 0 and is_valid_phone(w.customer_phone)]


def is_due_for_reminder(work, today=None):
    today = today or timezone.localdate()
    if not work.due_date or work.due_date - timedelta(days=reminder_days_before_due()) > today:
        return False
    if work.last_reminder_sent_at:
        last = timezone.localtime(work.last_reminder_sent_at).date()
        if (today - last).days < reminder_interval_days():
            return False
    return True


def send_debt_reminder(work, user=None, idempotency_key=None, message=None):
    """Send a reminder now (optionally with edited wording). Returns the SMSLog or None if nothing is owed."""
    if not work.is_credit or work.credit_cleared or work.get_credit_balance() <= 0:
        return None
    log = dispatch_sms(
        SMSLog.KIND_DEBT_REMINDER, [work.customer_phone], (message or '').strip() or build_debt_reminder_message(work),
        idempotency_key=idempotency_key, work=work, user=user,
    )
    if log.status == SMSLog.STATUS_QUEUED:
        Work.objects.filter(pk=work.pk).update(
            last_reminder_sent_at=timezone.now(), reminder_count=work.reminder_count + 1,
        )
    return log


def send_due_debt_reminders(today=None):
    """Daily job: remind every customer whose credit is due soon or overdue."""
    today = today or timezone.localdate()
    sent = failed = 0
    if not get_template('debt_reminder')[1]:
        logger.info('Automatic debt reminders are switched off')
        return {'sent': 0, 'failed': 0}
    for work in credit_works_with_balance():
        if not is_due_for_reminder(work, today):
            continue
        log = send_debt_reminder(work, idempotency_key=f'debt-{work.pk}-{today.isoformat()}')
        if log and log.status == SMSLog.STATUS_QUEUED:
            sent += 1
        else:
            failed += 1
    logger.info('Debt reminders for %s: %s sent, %s failed', today, sent, failed)
    return {'sent': sent, 'failed': failed}


def resend(log, user=None):
    """Send a previously logged SMS again to the same recipients."""
    return dispatch_sms(
        log.kind, [p for p in log.recipients.split(',') if p], log.message,
        work=log.work, marketing_message=log.marketing_message, user=user,
    )
