from django.db import migrations


def backfill_general(apps, schema_editor):
    """Create the General stream and put every existing record in it."""
    Stream = apps.get_model('services', 'Stream')
    general = Stream.objects.filter(name__iexact='General').first()
    if general is None:
        general = Stream.objects.create(name='General', display_order=0, is_active=True)

    for model_name in ('JobCategory', 'Work', 'Payment', 'CreditWriteOff', 'DailySalesReportItem', 'DailyExpense'):
        model = apps.get_model('services', model_name)
        model.objects.filter(stream__isnull=True).update(stream=general)


def noop(apps, schema_editor):
    # Reversing keeps the data; 0033's reverse drops the columns and the table.
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('services', '0033_streams'),
    ]

    operations = [
        migrations.RunPython(backfill_general, noop),
    ]
