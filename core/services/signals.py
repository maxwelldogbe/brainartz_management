import logging

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import transaction
from django.db.models.signals import post_save, pre_save
from django.dispatch import receiver
from .models import Work, Payment, CustomerContact, Material, MaterialUsage, Procurement
from django.utils import timezone

logger = logging.getLogger(__name__)

# Store previous state for comparison
_work_pre_save_state = {}
_procurement_pre_save_state = {}


def publish_system_update(resource, action, record_id):
    """Broadcast a small invalidation event after the database transaction commits."""
    def publish():
        try:
            layer = get_channel_layer()
            if layer:
                async_to_sync(layer.group_send)(
                    'system_updates',
                    {
                        'type': 'system_update',
                        'resource': resource,
                        'action': action,
                        'record_id': str(record_id),
                    },
                )
        except Exception:
            logger.exception('Could not publish %s %s update', resource, action)

    transaction.on_commit(publish)


def publish_model_change(sender, instance, created=None, **kwargs):
    action = 'created' if created is True else 'updated'
    if created is None:
        action = 'deleted'
    publish_system_update(sender._meta.model_name, action, instance.pk)


@receiver(post_save, sender=Work)
def save_customer_contact(sender, instance: Work, created, **kwargs):
    """
    Automatically save or update customer contact information when a work is created/updated.
    This builds a database of customers for marketing purposes.
    """
    # Only process if we have valid customer information
    if not instance.customer_name or not instance.customer_phone:
        return
    
    # Skip if phone is placeholder
    if instance.customer_phone.strip() in ['', 'N/A', 'n/a']:
        return
    
    phone = instance.customer_phone.strip()
    name = instance.customer_name.strip()
    
    try:
        # Get or create customer contact
        customer, is_new = CustomerContact.objects.get_or_create(
            phone=phone,
            defaults={'name': name, 'total_works': 1, 'total_spent': instance.price}
        )
        
        # Update customer information
        if not is_new:
            # Update name if it's different (customer might have provided more details)
            if customer.name != name:
                customer.name = name
            if created:
                customer.total_works += 1
                customer.total_spent += instance.price
            customer.save()
    except Exception as e:
        # Error but don't fail work creation
        pass


@receiver(pre_save, sender=Work)
def work_pre_save(sender, instance: Work, **kwargs):
    """Store the previous state of work before saving"""
    if instance.pk:
        try:
            old_instance = Work.objects.get(pk=instance.pk)
            _work_pre_save_state[instance.pk] = {
                'completed': old_instance.completed,
                'worker': old_instance.worker
            }
        except Work.DoesNotExist:
            pass


@receiver(post_save, sender=Work)
def work_post_save(sender, instance: Work, created, update_fields=None, **kwargs):
    """
    Handle work status changes and send appropriate notifications.
    Queues SMS to customers after completion, outside the request/response cycle.

    Only new work assignments create an in-app notification. Completed and reopened
    works are informational, so they no longer notify (the customer SMS is unchanged).
    """
    from .notification_service import send_new_work_notification
    
    if created:
        if instance.worker:
            send_new_work_notification(instance)
        return
    
    previous_state = _work_pre_save_state.get(instance.pk)
    if not previous_state:
        return
    
    previous_completed = previous_state.get('completed', False)
    current_completed = instance.completed
    
    if not previous_completed and current_completed:
        if (instance.customer_phone and instance.customer_phone != 'N/A' and
                instance.category and instance.category.send_completion_notification):
            def enqueue_completion_sms(work_id=instance.pk):
                try:
                    from .tasks import send_work_completion_sms
                    send_work_completion_sms.delay(work_id)
                except Exception:
                    logger.exception('Could not queue completion SMS for work %s', work_id)

            transaction.on_commit(enqueue_completion_sms)
    
    if instance.pk in _work_pre_save_state:
        del _work_pre_save_state[instance.pk]


# ============== INVENTORY SIGNALS ==============

@receiver(post_save, sender=Material)
def check_low_stock(sender, instance: Material, created, **kwargs):
    """Send notification when material stock is low"""
    from .notification_service import send_low_stock_notification
    
    if instance.archived:
        return
    
    # Refresh from DB if current_stock is an F() expression
    from django.db.models import F, Expression
    if isinstance(instance.current_stock, (F, Expression)):
        instance.refresh_from_db()
    
    if instance.is_low_stock():
        send_low_stock_notification(instance)


@receiver(post_save, sender=Procurement)
def handle_procurement_notifications(sender, instance: Procurement, created, **kwargs):
    """Handle procurement creation and status change notifications"""
    from .notification_service import (
        send_procurement_created_notification,
        send_procurement_delivered_notification
    )
    
    if created:
        send_procurement_created_notification(instance)
        return
    
    previous_state = _procurement_pre_save_state.get(instance.pk)
    if not previous_state:
        return
    
    previous_status = previous_state.get('status')
    current_status = instance.status
    
    if previous_status != 'delivered' and current_status == 'delivered':
        send_procurement_delivered_notification(instance)
    
    if instance.pk in _procurement_pre_save_state:
        del _procurement_pre_save_state[instance.pk]


@receiver(pre_save, sender=Procurement)
def procurement_pre_save(sender, instance: Procurement, **kwargs):
    """Store the previous state of procurement before saving"""
    if instance.pk:
        try:
            old_instance = Procurement.objects.get(pk=instance.pk)
            _procurement_pre_save_state[instance.pk] = {
                'status': old_instance.status,
            }
        except Procurement.DoesNotExist:
            pass
