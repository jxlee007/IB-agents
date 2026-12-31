"""User model — authentication and role management."""
from sqlalchemy import Column, String, Integer, CheckConstraint
from backend.app.core.database import Base
from backend.app.models.base import IDMixin, TimestampMixin

ROLE_VALUES = ("admin", "staff", "customer")
REGION_VALUES = ("IN", "US", "EU")


class User(IDMixin, TimestampMixin, Base):
    """Application user with role-based access control."""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "role IN ('admin', 'staff', 'customer')",
            name="ck_user_role",
        ),
        CheckConstraint(
            "region IN ('IN', 'US', 'EU')",
            name="ck_user_region",
        ),
    )

    email = Column(String(255), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(255), nullable=False)
    role = Column(String(20), nullable=False, default="customer")
    region = Column(String(2), nullable=False, default="IN")
    tax_id = Column(String(64), nullable=True)
    token_version = Column(Integer, nullable=False, default=1)
    is_active = Column(String(1), nullable=False, default="Y")
