"""Pydantic schemas for IB Agent (Selling Agent)."""
from datetime import datetime
from typing import Any, Optional
from pydantic import BaseModel, ConfigDict, Field


class AgentSessionCreate(BaseModel):
    title: str = Field(default="New IB Agent Session", max_length=200)
    channel: str = Field(default="text", pattern="^(text|voice)$")


class AgentMessageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    session_id: int
    role: str
    content: str
    tool_name: Optional[str] = None
    tool_payload_json: Optional[str] = None
    created_at: datetime


class AgentSessionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    channel: str
    status: str
    title: str
    created_at: datetime
    updated_at: datetime


class AgentChatRequest(BaseModel):
    session_id: Optional[int] = None
    message: str = Field(..., min_length=1, max_length=2000)


class AgentToolCallSummary(BaseModel):
    tool_name: str
    summary: str
    data: Any = None


class AgentChatResponse(BaseModel):
    session_id: int
    user_message: AgentMessageRead
    assistant_message: AgentMessageRead
    tool_calls: list[AgentToolCallSummary] = []
    mode: str = "gemini"
