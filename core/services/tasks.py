import logging

from celery import shared_task

logger = logging.getLogger(__name__)


@shared_task(name='services.send_work_completion_sms')
def send_work_completion_sms(work_id):
    """Tell the customer their work is completed (category must allow it)."""
    from services.models import Work
    from services.sms_service import send_completion_sms

    try:
        work = Work.objects.select_related('category').get(pk=work_id)
    except Work.DoesNotExist:
        logger.info('Skipping completion SMS; work %s no longer exists', work_id)
        return False

    if not work.category or not work.category.send_completion_notification:
        return False
    log = send_completion_sms(work)
    return bool(log and log.status == 'queued')


@shared_task(name='services.send_debt_reminders')
def send_debt_reminders():
    """Daily: SMS customers whose credit balance is due soon or overdue."""
    from services.sms_service import send_due_debt_reminders

    return send_due_debt_reminders()
