"""Agent session and message models for IB Agent (Selling Agent)."""
from sqlalchemy import Column, String, Integer, Text, ForeignKey, CheckConstraint
from sqlalchemy.orm import relationship
from backend.app.core.database import Base
from backend.app.models.base import IDMixin, TimestampMixin


class AgentSession(IDMixin, TimestampMixin, Base):
    """A conversation session between a user and IB Agent."""

    __tablename__ = "agent_sessions"
    __table_args__ = (
        CheckConstraint("channel IN ('text', 'voice')", name="ck_agent_session_channel"),
        CheckConstraint("status IN ('active', 'ended')", name="ck_agent_session_status"),
    )

    user_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False, index=True)
    channel = Column(String(16), nullable=False, default="text")
    status = Column(String(16), nullable=False, default="active")
    title = Column(String(200), nullable=False, default="New IB Agent Session")

    messages = relationship(
        "AgentMessage",
        back_populates="session",
        cascade="all, delete-orphan",
        order_by="AgentMessage.id.asc()",
        lazy="selectin",
    )


class AgentMessage(IDMixin, TimestampMixin, Base):
    """A single turn/message inside an IB Agent session."""

    __tablename__ = "agent_messages"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'assistant', 'tool')", name="ck_agent_message_role"),
    )

    session_id = Column(Integer, ForeignKey("agent_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(16), nullable=False)
    content = Column(Text, nullable=False)
    tool_name = Column(String(100), nullable=True)
    tool_payload_json = Column(Text, nullable=True)

    session = relationship("AgentSession", back_populates="messages")
