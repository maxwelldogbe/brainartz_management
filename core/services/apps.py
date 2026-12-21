from django.apps import AppConfig


class ServicesConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'services'

    def ready(self):
        # import signals to register them
        try:
            from django.apps import apps
            from django.db.models.signals import post_delete, post_save
            from . import signals  # noqa: F401

            # Invalidate live dashboard data for every business or account
            # record change, not only work and payment mutations.
            for model in apps.get_models():
                if model._meta.app_label not in {'services', 'authentication'}:
                    continue
                post_save.connect(
                    signals.publish_model_change,
                    sender=model,
                    dispatch_uid=f'realtime-save-{model._meta.label_lower}',
                )
                post_delete.connect(
                    signals.publish_model_change,
                    sender=model,
                    dispatch_uid=f'realtime-delete-{model._meta.label_lower}',
                )
        except Exception:
            pass
