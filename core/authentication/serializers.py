from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from djoser.serializers import UserCreateSerializer as BaseUserCreateSerializer, UserSerializer as BaseUserSerializer
from datetime import timedelta
from django.utils import timezone
from .models import *


class ProfileSerializer(serializers.ModelSerializer):
    phone = serializers.CharField(max_length=30, required=False, allow_blank=True, help_text="Phone number for contact and SMS notifications")
    avatar = serializers.ImageField(required=False, allow_null=True, use_url=False)
    
    class Meta:
        model = Profile
        fields = ['phone', 'bio', 'avatar']
        
    def to_representation(self, instance):
        """Return avatar as URL for reading, but accept file for writing"""
        representation = super().to_representation(instance)
        if instance.avatar:
            request = self.context.get('request')
            if request:
                representation['avatar'] = request.build_absolute_uri(instance.avatar.url)
            else:
                representation['avatar'] = instance.avatar.url
        return representation
        
    def validate_phone(self, value):
        """Validate phone number format if provided"""
        # Allow empty phone for updates
        if not value or not value.strip():
            return value
        
        # Basic phone number validation
        clean_phone = value.replace(' ', '').replace('-', '').replace('(', '').replace(')', '')
        if not any(char.isdigit() for char in clean_phone):
            raise serializers.ValidationError('Please provide a valid phone number')
        
        return value

class CustomUserCreateSerializer(BaseUserCreateSerializer):
    class Meta(BaseUserCreateSerializer.Meta):
        model = User
        fields = ('id', 'email', 'username', 'password', 'is_worker')


class InviteRegisterSerializer(serializers.Serializer):
    """
    A worker completing their invitation. Email is how they sign in, so it is required:
    the invite's email when the admin gave one (the view supplies it), else their own.
    """
    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default='')
    username = serializers.CharField(max_length=150)
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, min_length=8, style={'input_type': 'password'})
    re_password = serializers.CharField(write_only=True, style={'input_type': 'password'})

    def validate_first_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError('First name is required')
        return value

    def validate_last_name(self, value):
        return value.strip()

    def validate_username(self, value):
        value = value.strip()
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError('This username is already taken')
        return value

    def validate_email(self, value):
        # Same normalising as every other account (domain lowercased), so sign-in matches.
        value = User.objects.normalize_email(value.strip())
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError('An account with this email already exists')
        return value

    def validate(self, attrs):
        if attrs['password'] != attrs['re_password']:
            raise serializers.ValidationError({'re_password': 'Passwords do not match'})
        candidate = User(username=attrs['username'], email=attrs['email'], first_name=attrs['first_name'])
        try:
            validate_password(attrs['password'], user=candidate)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({'password': list(exc.messages)})
        return attrs


class ManualEmployeeCreateSerializer(serializers.ModelSerializer):
    """Serializer for manually creating employee accounts by admin"""
    phone = serializers.CharField(max_length=30, required=True, help_text="Employee phone number")
    password = serializers.CharField(write_only=True, required=False, help_text="Optional password (will generate if not provided)")
    worker_roles = serializers.ListField(
        child=serializers.ChoiceField(choices=User.WORKER_ROLE_CHOICES),
        required=False,
        allow_empty=False,
    )
    
    class Meta:
        model = User
        fields = ['username', 'email', 'first_name', 'last_name', 'phone', 'password', 'worker_roles']
        extra_kwargs = {
            'first_name': {'required': True},
            'last_name': {'required': True},
            'email': {'required': False},  # Can be generated if not provided
        }
    
    def validate_phone(self, value):
        """Validate phone number format"""
        if not value or not value.strip():
            raise serializers.ValidationError('Phone number is required for employee accounts')
        
        # Basic phone number validation
        clean_phone = value.replace(' ', '').replace('-', '').replace('(', '').replace(')', '')
        if not any(char.isdigit() for char in clean_phone):
            raise serializers.ValidationError('Please provide a valid phone number')
        
        return value
    
    def validate_username(self, value):
        """Ensure username is unique"""
        if User.objects.filter(username=value).exists():
            raise serializers.ValidationError('Username already exists')
        return value
    
    def validate_email(self, value):
        """Validate email if provided"""
        if value and User.objects.filter(email=value).exists():
            raise serializers.ValidationError('Email already exists')
        return value

    def validate_worker_roles(self, value):
        if not value:
            return [User.WORKER_ROLE_GENERALIST]
        return list(dict.fromkeys(value))
    
    def create(self, validated_data):
        """Create employee account with automatic profile creation"""
        from django.utils.crypto import get_random_string
        from authentication.sms_backends import normalize_phone_number
        
        phone = validated_data.pop('phone')
        password = validated_data.pop('password', None)
        
        # Generate password if not provided
        if not password:
            password = get_random_string(12)  # Generate 12-character password
        
        # Generate email if not provided
        if not validated_data.get('email'):
            safe_phone = normalize_phone_number(phone).replace('+', '').replace(' ', '').replace('-', '')
            username = validated_data['username']
            validated_data['email'] = f"{username}-{safe_phone[:6]}@company.local"
        
        # Create user account
        worker_roles = validated_data.pop('worker_roles', [User.WORKER_ROLE_GENERALIST])
        user = User.objects.create_user(
            password=password,
            is_worker=True,
            **validated_data
        )
        user.worker_roles = worker_roles
        user.worker_role = worker_roles[0]
        user.save(update_fields=['worker_roles', 'worker_role'])
        
        # Update or create profile with phone number
        if hasattr(user, 'profile'):
            user.profile.phone = normalize_phone_number(phone)
            user.profile.save()
        else:
            from authentication.models import Profile
            Profile.objects.create(user=user, phone=normalize_phone_number(phone))
        
        # Store password for return (since it might be generated)
        user._generated_password = password
        
        return user

class UserSerializer(BaseUserSerializer):
    is_admin = serializers.BooleanField(read_only=True)
    profile = ProfileSerializer(read_only=True)
    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150)
    is_active = serializers.BooleanField()
    worker_permissions = serializers.SerializerMethodField(read_only=True)

    class Meta(BaseUserSerializer.Meta):
        model = User
        fields = (
            'id', 'email', 'username', 'first_name', 'last_name',
            'is_worker', 'is_admin', 'is_active', 'worker_role', 'worker_roles', 'worker_permissions', 'profile'
        )
        read_only_fields = ('email',)

    def get_worker_permissions(self, obj):
        return obj.get_worker_permissions()


class SelfUserSerializer(UserSerializer):
    """
    The djoser user endpoints (/auth/users/me/ and /auth/users/<id>/), where a user edits
    their own account. Only the name can change here: access (worker flag, roles, active)
    is managed by admins through the workers screens, never by the user themselves.
    """
    date_joined = serializers.DateTimeField(read_only=True)
    last_login = serializers.DateTimeField(read_only=True)
    is_active = serializers.BooleanField(read_only=True)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)

    class Meta(UserSerializer.Meta):
        fields = UserSerializer.Meta.fields + ('date_joined', 'last_login')
        read_only_fields = ('email', 'username', 'is_worker', 'is_active', 'worker_role', 'worker_roles')

    def validate_first_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError('First name is required')
        return value

    def validate_last_name(self, value):
        return value.strip()


class PasswordChangeSerializer(serializers.Serializer):
    """Serializer for password change by authenticated user"""
    old_password = serializers.CharField(write_only=True, required=True, style={'input_type': 'password'})
    new_password = serializers.CharField(write_only=True, required=True, style={'input_type': 'password'})
    confirm_password = serializers.CharField(write_only=True, required=True, style={'input_type': 'password'})
    
    def validate_old_password(self, value):
        """Validate that old password is correct"""
        user = self.context['request'].user
        if not user.check_password(value):
            raise serializers.ValidationError('Current password is incorrect')
        return value
    
    def validate_new_password(self, value):
        """Validate new password strength"""
        if len(value) < 8:
            raise serializers.ValidationError('Password must be at least 8 characters long')
        return value
    
    def validate(self, attrs):
        """Validate that new passwords match"""
        if attrs['new_password'] != attrs['confirm_password']:
            raise serializers.ValidationError({'confirm_password': 'New passwords do not match'})
        
        if attrs['new_password'] == attrs['old_password']:
            raise serializers.ValidationError({'new_password': 'New password must be different from current password'})
        
        return attrs
    
    def save(self):
        """Save the new password"""
        user = self.context['request'].user
        user.set_password(self.validated_data['new_password'])
        user.save()
        return user


class InvitationTokenSerializer(serializers.ModelSerializer):
    phone = serializers.CharField(max_length=30, required=True, help_text="Phone number is required for SMS invitations")
    
    class Meta:
        model = InvitationToken
        fields = ['email', 'phone']

    def validate_phone(self, value):
        """Validate phone number format and ensure it's provided"""
        if not value or not value.strip():
            raise serializers.ValidationError('Phone number is required for employee invitations')
        
        # Basic phone number validation - remove spaces and check if it contains digits
        clean_phone = value.replace(' ', '').replace('-', '').replace('(', '').replace(')', '')
        if not any(char.isdigit() for char in clean_phone):
            raise serializers.ValidationError('Please provide a valid phone number')
        
        return value

    def validate(self, attrs):
        # Phone is now required, so we just ensure it exists
        phone = attrs.get('phone')
        if not phone:
            raise serializers.ValidationError('Phone number is required for employee invitations')
        return attrs

    def create(self, validated_data):
        # one-day expiry
        expires_at = timezone.now() + timedelta(hours=24)
        return InvitationToken.objects.create(expires_at=expires_at, **validated_data)
