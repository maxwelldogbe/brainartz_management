import django.db.models.deletion
from django.db import migrations, models


def _required(related_name, help_text=None):
    kwargs = {'on_delete': django.db.models.deletion.PROTECT, 'related_name': related_name, 'to': 'services.stream'}
    if help_text:
        kwargs['help_text'] = help_text
    return models.ForeignKey(**kwargs)


class Migration(migrations.Migration):
    """Make stream required now that 0034 has backfilled every row. Expenses stay nullable (= Shared)."""

    dependencies = [
        ('services', '0034_backfill_general_stream'),
    ]

    operations = [
        migrations.AlterField(
            model_name='jobcategory', name='stream',
            field=_required('categories', 'Business line this category belongs to. New works copy it.'),
        ),
        migrations.AlterField(model_name='work', name='stream', field=_required('works')),
        migrations.AlterField(model_name='payment', name='stream', field=_required('payments')),
        migrations.AlterField(model_name='creditwriteoff', name='stream', field=_required('credit_write_offs')),
        migrations.AlterField(model_name='dailysalesreportitem', name='stream', field=_required('report_items')),
    ]
